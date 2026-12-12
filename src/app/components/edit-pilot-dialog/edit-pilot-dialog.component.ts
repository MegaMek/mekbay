// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
  viewChildren,
  type WritableSignal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { ComponentPortal } from '@angular/cdk/portal';
import { outputToObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DialogsService } from '../../services/dialogs.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import {
  SkillDropdownPanelComponent,
  type SkillPreviewEntry,
} from '../skill-dropdown-panel/skill-dropdown-panel.component';
import { SkillMatrixPanelComponent, type SkillMatrixCell } from '../skill-dropdown-panel/skill-matrix-panel.component';
import { adjustCBTBattleValueForSkills, type CBTSkillUnitFacts } from '../../models/entity/utils/battle-value/rules';
import type { Era } from '../../models/eras.model';
import type { CrewPositionId } from '../../models/entity/entity-identifiers';
import { PilotNameCatalogService } from '../../services/catalogs/pilot-name-catalog.service';
import { LoggerService } from '../../services/logger.service';
import { LayoutService } from '../../services/layout.service';
import { PilotEdgeFieldComponent } from '../pilot-edge-field/pilot-edge-field.component';
import { PilotNotesFieldComponent } from '../pilot-notes-field/pilot-notes-field.component';
import { PilotPortraitFieldComponent } from '../pilot-portrait-field/pilot-portrait-field.component';
import { CommanderIconComponent } from '../commander-icon/commander-icon.component';
import type { CrewEditAction, CrewEditActions } from '../force-crew/crew-edit-actions';
import { DEFAULT_GUNNERY_SKILL, DEFAULT_PILOTING_SKILL, MAX_CREW_WOUNDS } from '../../models/crew-member.model';
import type { CrewSkillSet } from '../../models/unit-crew-policy';
import type { UnitSubtype, UnitType } from '../../models/entity/types/classification';
import { adjustPointValueForSkill } from '../../utils/pv-skill-adjustment.util';
import {
  ASPilotAbilitiesComponent,
  type ASPilotAbilitiesData,
  type ASPilotAbilitiesResult,
} from '../as-pilot-abilities/as-pilot-abilities.component';

export interface EditPilotDialogData {
  /** Omitted for detached generator previews whose primary pair is already unit-specific. */
  skillSet?: CrewSkillSet;
  editWounds?: boolean;
  unitTracksWounds?: boolean;
  /** Generator previews have no persistent person to receive these notes. */
  editNotes?: boolean;
  /** Enabled for persistent personnel, including reserves and assigned crew. */
  editPortrait?: boolean;
  personnelActions?: CrewEditActions;
  unitId?: string;
  crew: readonly EditPilotCrewPosition[];
  /** Skills that affect BV but are not editable here, such as LAM aerospace skills. */
  additionalGunnerySkills?: readonly number[];
  additionalPilotingSkills?: readonly number[];
  labelGunnery?: string;
  labelPiloting?: string;
  disablePiloting?: boolean;
  /** Entity-derived override; the editable value remains this person's own rating. */
  fixedPiloting?: number;
  commander?: boolean;
  /** Detached commander context; no force/group/runtime object enters the dialog. */
  commanderContext?: {
    readonly conflictingCommanderDisplayName?: string;
  };
  factionId?: number | null;
  isAerospace?: boolean;
  era?: Era | null;
  /** Pre-skill BV (base + TAG + C3) for BV preview calculation. */
  preSkillBv?: number;
  /** Detached unit facts for effective piloting and BV calculations. */
  skillFacts?: CBTSkillUnitFacts;
  /** Alpha Strike: the pilot has one Skill, kept in `gunnery`, and no `piloting`. */
  alphaStrike?: {
    /** PV at Skill 4, for the PV preview. */
    basePv?: number;
    unitType?: UnitType;
    unitSubtype?: UnitSubtype;
    /** Omitted when the caller cannot persist ability changes. */
    abilities?: ASPilotAbilitiesData;
  };
}

export interface EditPilotResult {
  action?: CrewEditAction;
  crew: EditPilotCrewPosition[];
  commander: boolean;
  /** Present when the Alpha Strike abilities were editable. */
  alphaStrike?: ASPilotAbilitiesResult;
}

/** Detached dialog DTO; the dialog never receives a CrewMember instance. */
export interface EditPilotCrewPosition {
  readonly id: CrewPositionId | number;
  readonly name: string;
  readonly notes?: string;
  readonly portrait?: string;
  readonly wounds?: number;
  /** Present for persistent people, who own their Edge points. */
  readonly edge?: number;
  /** The one Skill of an Alpha Strike pilot. */
  readonly gunnery: number;
  /** Absent for Alpha Strike pilots. */
  readonly piloting?: number;
  readonly aeroGunnery?: number;
  readonly aeroPiloting?: number;
}

type CrewSkillType = 'gunnery' | 'piloting';
type CrewSkillField = CrewSkillType | 'aeroGunnery' | 'aeroPiloting';

interface EditableCrewMember {
  readonly id: CrewPositionId | number;
  readonly aeroGunnery?: WritableSignal<number>;
  readonly aeroPiloting?: WritableSignal<number>;
  readonly name: WritableSignal<string>;
  readonly notes: WritableSignal<string>;
  readonly portrait: WritableSignal<string | undefined>;
  readonly wounds: WritableSignal<number>;
  readonly edge?: WritableSignal<number>;
  readonly gunnery: WritableSignal<number>;
  readonly piloting?: WritableSignal<number>;
  readonly generatingName: WritableSignal<boolean>;
}

const CREW_NAME_LABELS = ['Pilot Name', 'Gunner Name', 'Officer Name'] as const;
const SKILL_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

const SKILL_GROUPS = {
  ground: {
    skillSet: 'ground',
    label: 'Ground',
    idPrefix: 'classic-crew',
    gunneryField: 'gunnery',
    pilotingField: 'piloting',
  },
  aerospace: {
    skillSet: 'aerospace',
    label: 'Aerospace',
    idPrefix: 'classic-crew-aero',
    gunneryField: 'aeroGunnery',
    pilotingField: 'aeroPiloting',
  },
} as const;

export function getSyntheticCrewSkill(
  crew: readonly EditPilotCrewPosition[],
  skillType: CrewSkillType,
  additionalSkills: readonly number[] = [],
  skillSet: CrewSkillSet = 'both',
): number {
  const aeroSkill = skillType === 'gunnery' ? 'aeroGunnery' : 'aeroPiloting';
  const skills = [
    ...crew.flatMap((member) =>
      (skillSet === 'ground'
        ? [member[skillType]]
        : skillSet === 'aerospace'
          ? [member[aeroSkill]]
          : [member[skillType], member[aeroSkill]]
      ).filter((skill): skill is number => skill !== undefined),
    ),
    ...additionalSkills,
  ];
  return skills.length > 0
    ? Math.min(...skills)
    : skillType === 'gunnery'
      ? DEFAULT_GUNNERY_SKILL
      : DEFAULT_PILOTING_SKILL;
}

export function buildCrewSkillPreviewEntries(
  crew: readonly EditPilotCrewPosition[],
  crewIndex: number,
  skillField: CrewSkillField,
  calculateBv: (gunnery: number, piloting: number) => number,
  additionalGunnerySkills: readonly number[] = [],
  additionalPilotingSkills: readonly number[] = [],
  skillSet: CrewSkillSet = 'both',
): SkillPreviewEntry[] {
  const skillType: CrewSkillType = skillField === 'gunnery' || skillField === 'aeroGunnery' ? 'gunnery' : 'piloting';
  const defaultSkill = skillType === 'gunnery' ? DEFAULT_GUNNERY_SKILL : DEFAULT_PILOTING_SKILL;
  const calculateCandidate = (value: number): number => {
    const candidateCrew = crew.map((member, index) =>
      index === crewIndex ? { ...member, [skillField]: value } : member,
    );
    return calculateBv(
      getSyntheticCrewSkill(candidateCrew, 'gunnery', additionalGunnerySkills, skillSet),
      getSyntheticCrewSkill(candidateCrew, 'piloting', additionalPilotingSkills, skillSet),
    );
  };
  const baseValue = calculateCandidate(defaultSkill);
  return SKILL_VALUES.map((skill) => {
    const adjustedValue = calculateCandidate(skill);
    return { skill, adjustedValue, delta: adjustedValue - baseValue };
  });
}

@Component({
  selector: 'edit-pilot-dialog',
  imports: [
    NgTemplateOutlet,
    CommanderIconComponent,
    PilotEdgeFieldComponent,
    PilotNotesFieldComponent,
    PilotPortraitFieldComponent,
    ASPilotAbilitiesComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'fullscreen-dialog-host glass',
    '[class.phone-layout]': 'layoutService.isPhone()',
  },
  templateUrl: './edit-pilot-dialog.component.html',
  styleUrl: './edit-pilot-dialog.component.scss',
})
export class EditPilotDialogComponent {
  private commanderSelectionRequestId = 0;
  nameInputs = viewChildren<ElementRef<HTMLInputElement>>('nameInput');
  private readonly abilities = viewChild(ASPilotAbilitiesComponent);

  public dialogRef = inject(DialogRef<EditPilotResult | null, EditPilotDialogComponent>);
  readonly data: EditPilotDialogData = inject(DIALOG_DATA) as EditPilotDialogData;
  private readonly skillGroups =
    this.data.skillSet === 'aerospace'
      ? [SKILL_GROUPS.aerospace, SKILL_GROUPS.ground]
      : [SKILL_GROUPS.ground, SKILL_GROUPS.aerospace];
  readonly layoutService = inject(LayoutService);
  private overlayManager = inject(OverlayManagerService);
  private dialogsService = inject(DialogsService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);
  private pilotNames = inject(PilotNameCatalogService);
  private logger = inject(LoggerService);

  readonly crew = this.data.crew.map<EditableCrewMember>((member) => ({
    id: member.id,
    aeroGunnery: member.aeroGunnery === undefined ? undefined : signal(member.aeroGunnery),
    aeroPiloting: member.aeroPiloting === undefined ? undefined : signal(member.aeroPiloting),
    name: signal(member.name),
    notes: signal(member.notes ?? ''),
    portrait: signal(member.portrait),
    wounds: signal(member.wounds ?? 0),
    edge: member.edge === undefined ? undefined : signal(member.edge),
    gunnery: signal(member.gunnery),
    piloting: member.piloting === undefined ? undefined : signal(member.piloting),
    generatingName: signal(false),
  }));
  selectedGroupCommander = signal<boolean>(this.data.commander ?? false);
  readonly maxCrewWounds = MAX_CREW_WOUNDS;
  readonly woundsSegments = Array.from({ length: MAX_CREW_WOUNDS }, (_, index) => index + 1);

  setWounds(index: number, wounds: number): void {
    this.crew[index].wounds.update((current) => (current === wounds ? wounds - 1 : wounds));
  }

  /** PV for Alpha Strike, BV otherwise. */
  readonly hasValuePreview = this.data.alphaStrike
    ? this.data.alphaStrike.basePv != null
    : this.data.preSkillBv != null && this.data.skillFacts != null;
  /** Preview changing only the selected skill pair, retaining the other skills. */
  private buildBvMatrix(skillSet: 'ground' | 'aerospace'): number[][] {
    if (!this.hasValuePreview) return [];
    const crew = this.crewSnapshot();
    const { gunneryField, pilotingField } = SKILL_GROUPS[skillSet];
    return SKILL_VALUES.map((gunnery) =>
      SKILL_VALUES.map((piloting) => {
        const candidateCrew = crew.map((member) => ({
          ...member,
          ...(member[gunneryField] === undefined ? {} : { [gunneryField]: gunnery }),
          ...(member[pilotingField] === undefined || this.data.disablePiloting ? {} : { [pilotingField]: piloting }),
        }));
        return this.calculateBv(
          getSyntheticCrewSkill(candidateCrew, 'gunnery', this.data.additionalGunnerySkills, this.data.skillSet),
          getSyntheticCrewSkill(candidateCrew, 'piloting', this.data.additionalPilotingSkills, this.data.skillSet),
        );
      }),
    );
  }

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.closeSkillDropdowns();
      this.overlayManager.closeManagedOverlay('skill-matrix');
    });
  }

  crewNameLabel(index: number): string {
    if (this.crew.length === 1) return this.selectedGroupCommander() ? 'Commander Name' : 'Name';
    return CREW_NAME_LABELS[index] ?? `Crew Member ${index + 1} Name`;
  }

  canEditSkills(skillSet: 'ground' | 'aerospace'): boolean {
    return this.data.skillSet === undefined || this.data.skillSet === 'both' || this.data.skillSet === skillSet;
  }

  visibleSkillGroups(member: EditableCrewMember) {
    return this.skillGroups.filter((group) => {
      const gunnery = member[group.gunneryField];
      const piloting = member[group.pilotingField];
      return (
        gunnery &&
        (this.canEditSkills(group.skillSet) ||
          gunnery() !== DEFAULT_GUNNERY_SKILL ||
          (piloting && piloting() !== DEFAULT_PILOTING_SKILL))
      );
    });
  }

  toggleMatrixView(skillSet: 'ground' | 'aerospace'): void {
    this.closeSkillDropdowns();
    this.overlayManager.closeManagedOverlay('skill-matrix');

    const portal = new ComponentPortal(SkillMatrixPanelComponent, null, this.injector);

    const { componentRef } = this.overlayManager.createManagedOverlay('skill-matrix', null, portal, {
      closeOnOutsideClick: true,
    });

    componentRef.setInput('matrix', this.buildBvMatrix(skillSet));
    componentRef.setInput('showBv', this.hasValuePreview);
    const crew = this.crewSnapshot();
    componentRef.setInput('selectedGunnery', getSyntheticCrewSkill(crew, 'gunnery', [], skillSet));
    componentRef.setInput('selectedPiloting', getSyntheticCrewSkill(crew, 'piloting', [], skillSet));

    outputToObservable(componentRef.instance.selected)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((cell: SkillMatrixCell) => {
        this.setAllCrewSkills(cell, skillSet);
        this.overlayManager.closeManagedOverlay('skill-matrix');
      });
  }

  setAllCrewSkills(cell: SkillMatrixCell, skillSet: 'ground' | 'aerospace'): void {
    const { gunneryField, pilotingField } = SKILL_GROUPS[skillSet];
    for (const member of this.crew) {
      member[gunneryField]?.set(cell.gunnery);
      if (!this.data.disablePiloting) member[pilotingField]?.set(cell.piloting);
    }
  }

  async setGroupCommanderSelected(value: boolean): Promise<void> {
    const requestId = ++this.commanderSelectionRequestId;
    if (value && !this.selectedGroupCommander()) {
      const otherCommanderName = this.data.commanderContext?.conflictingCommanderDisplayName;
      if (otherCommanderName) {
        const formationNote = this.data.alphaStrike?.abilities?.group
          ? ' and may also remove commander-only formation abilities from that unit'
          : '';
        const confirmed = await this.dialogsService.requestConfirmation(
          `${otherCommanderName} is currently marked as the group commander. Making this unit the commander will remove that flag from ${otherCommanderName}${formationNote}. Continue?`,
          'Replace Group Commander',
          'warning',
        );
        if (requestId !== this.commanderSelectionRequestId) return;
        if (!confirmed) {
          this.selectedGroupCommander.set(false);
          return;
        }
      }
    }

    this.selectedGroupCommander.set(value);
  }

  toggleSkillDropdown(index: number, field: CrewSkillField, trigger: HTMLElement, title: string): void {
    const member = this.crew[index];
    const value = member[field];
    if (!value) return;
    const key = this.skillOverlayKey(field, member.id);
    this.closeSkillDropdowns();
    this.overlayManager.closeManagedOverlay('skill-matrix');

    const portal = new ComponentPortal(SkillDropdownPanelComponent, null, this.injector);

    const { componentRef } = this.overlayManager.createManagedOverlay(key, trigger, portal, {
      closeOnOutsideClick: true,
      matchTriggerWidth: true,
      anchorActiveSelector: '.skill-option.active',
    });

    componentRef.setInput('entries', this.buildEntries(index, field));
    componentRef.setInput('selectedSkill', value());
    componentRef.setInput('valueLabel', this.data.alphaStrike ? 'PV' : 'BV');
    componentRef.setInput('showPreview', this.hasValuePreview);
    componentRef.setInput('title', title);

    outputToObservable(componentRef.instance.selected)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((skill: number) => {
        value.set(skill);
        this.overlayManager.closeManagedOverlay(key);
      });
  }

  private skillOverlayKey(skillType: CrewSkillField, crewId: CrewPositionId | number): string {
    return `skill-${skillType}-dropdown-${crewId}`;
  }

  private closeSkillDropdowns(): void {
    for (const member of this.crew) {
      for (const group of this.skillGroups) {
        this.overlayManager.closeManagedOverlay(this.skillOverlayKey(group.gunneryField, member.id));
        this.overlayManager.closeManagedOverlay(this.skillOverlayKey(group.pilotingField, member.id));
      }
    }
  }

  private crewSnapshot(): EditPilotCrewPosition[] {
    return this.crew.map((member) => ({
      id: member.id,
      name: member.name(),
      ...(member.notes() ? { notes: member.notes() } : {}),
      ...(member.portrait() ? { portrait: member.portrait() } : {}),
      ...(this.data.editWounds ? { wounds: member.wounds() } : {}),
      ...(member.edge === undefined ? {} : { edge: member.edge() }),
      gunnery: member.gunnery(),
      ...(member.piloting === undefined ? {} : { piloting: member.piloting() }),
      ...(member.aeroGunnery === undefined ? {} : { aeroGunnery: member.aeroGunnery() }),
      ...(member.aeroPiloting === undefined ? {} : { aeroPiloting: member.aeroPiloting() }),
    }));
  }

  private calculateBv(gunnery: number, piloting: number): number {
    if (!this.hasValuePreview) return 0;
    return adjustCBTBattleValueForSkills(this.data.preSkillBv!, gunnery, piloting, this.data.skillFacts!);
  }

  private buildEntries(index: number, skillType: CrewSkillField): SkillPreviewEntry[] {
    if (!this.hasValuePreview) {
      return SKILL_VALUES.map((skill) => ({ skill, adjustedValue: 0, delta: 0 }));
    }
    const basePv = this.data.alphaStrike?.basePv;
    if (basePv != null) {
      const baseValue = adjustPointValueForSkill(basePv, DEFAULT_GUNNERY_SKILL);
      return SKILL_VALUES.map((skill) => {
        const adjustedValue = adjustPointValueForSkill(basePv, skill);
        return { skill, adjustedValue, delta: adjustedValue - baseValue };
      });
    }
    return buildCrewSkillPreviewEntries(
      this.crewSnapshot(),
      index,
      skillType,
      (gunnery, piloting) => this.calculateBv(gunnery, piloting),
      this.data.additionalGunnerySkills,
      this.data.additionalPilotingSkills,
      this.data.skillSet,
    );
  }

  async fillRandomName(index: number): Promise<void> {
    const member = this.crew[index];
    if (member.generatingName()) return;
    member.generatingName.set(true);
    const unit = this.data.skillFacts ?? this.data.alphaStrike;
    try {
      const name = await this.pilotNames.generateName({
        factionId: this.data.factionId,
        isAerospace: !!this.data.isAerospace,
        isCommander: this.selectedGroupCommander(),
        unitType: unit?.unitType,
        unitSubtype: unit?.unitSubtype,
        era: this.data.era?.years,
      });
      if (!name) {
        this.logger.warn('Pilot name generation returned no name.');
        return;
      }
      const input = this.nameInputs()[index].nativeElement;
      member.name.set(name.slice(0, input.maxLength));
      input.value = member.name();
      input.focus();
      input.select();
    } catch (error) {
      this.logger.warn(`Pilot name generation failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      member.generatingName.set(false);
    }
  }

  clearName(index: number): void {
    const input = this.nameInputs()[index].nativeElement;
    input.value = '';
    this.crew[index].name.set('');
    input.focus();
  }

  onNameInput(index: number, event: Event): void {
    this.crew[index].name.set((event.target as HTMLInputElement).value);
  }

  async submit(action?: CrewEditAction): Promise<void> {
    if (action) {
      const confirmed = await this.dialogsService.requestConfirmation(
        action === 'delete'
          ? 'Delete this crew member from the force? This cannot be undone.'
          : 'Unassign this crew member and move them to reserves?',
        action === 'delete' ? 'Delete Crew Member' : 'Unassign Crew Member',
        action === 'delete' ? 'danger' : 'info',
      );
      if (!confirmed || this.destroyRef.destroyed) return;
    }
    const abilities = this.abilities();
    this.dialogRef.close({
      ...(action ? { action } : {}),
      crew: this.crewSnapshot().map((member, index) => ({
        ...member,
        name: member.name.trim(),
        ...(this.data.disablePiloting ? { piloting: this.data.crew[index].piloting } : {}),
      })),
      commander: this.selectedGroupCommander(),
      ...(abilities ? { alphaStrike: abilities.result() } : {}),
    });
  }

  close(value: null = null): void {
    this.dialogRef.close(value);
  }
}
