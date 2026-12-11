// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { inject, Injectable, Injector } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  EditPilotDialogComponent,
  type EditPilotDialogData,
  type EditPilotResult,
} from '../components/edit-pilot-dialog/edit-pilot-dialog.component';
import type { CrewEditAction, CrewEditActions } from '../components/force-crew/crew-edit-actions';
import { ASForceUnit } from '../models/as-force-unit.model';
import type { CBTForce } from '../models/cbt-force.model';
import type { Force, UnitGroup } from '../models/force.model';
import type { ForcePerson } from '../models/force-personnel';
import { GameSystem } from '../models/common.model';
import { CrewMember } from '../models/crew-member.model';
import { unitTracksPilotWounds, unitCrewSkillSet } from '../models/unit-crew-policy';
import { asCrewPositionId } from '../models/entity/entity-identifiers';
import { isCBTForceMember } from '../models/force-member.model';
import { classicSkillFactsForEntity } from '../models/entity/utils/battle-value/skill-facts';
import { fixedCBTPilotingSkill } from '../models/entity/utils/battle-value/rules';
import { FormationAbilityAssignmentUtil } from '../utils/formation/formation-ability-assignment.util';
import { DialogsService } from './dialogs.service';
import { UnitNameService } from './unit-name.service';
import { ToastService } from './toast.service';

/** Pilot dialogs edit persistent people; formation choices remain unit/group facts. */
@Injectable({ providedIn: 'root' })
export class ForcePilotEditorService {
  private readonly dialogs = inject(DialogsService);
  private readonly toast = inject(ToastService);
  private readonly injector = inject(Injector);

  /** A unit with one station goes straight to it; several stations are listed to choose from. */
  async editUnit(force: Force, unitId: string, anchor: Element | null = null): Promise<void> {
    const policy = force.getUnitCrewPolicy(unitId);
    if (!policy.canEdit) return;
    if (policy.positions.length === 1) await this.editStation(force, unitId, policy.positions[0].positionId, anchor);
    else await this.openUnitCrew(force, unitId);
  }

  /** Edits the station's occupant; a vacant station lists the reserves at `anchor`, or centered without one. */
  async editStation(force: Force, unitId: string, positionId: string, anchor: Element | null = null): Promise<void> {
    const policy = force.getUnitCrewPolicy(unitId);
    if (!policy.canEdit) return;
    const person = force.getAssignedPerson(unitId, positionId);
    if (person) return this.editPerson(force, person.id);
    // Only swappable stations take a reserve; the crew dialog explains the others.
    if (policy.kind !== 'swappable') return this.openUnitCrew(force, unitId);
    // The reserve list edits people through this service. Load it after service construction.
    const { PilotSelectorService } = await import('../components/force-crew/pilot-selector.component');
    this.injector.get(PilotSelectorService).open(force, unitId, positionId, anchor);
  }

  async editPerson(force: Force, personId: string): Promise<void> {
    if (!force.canEditPersonnel()) return;
    const person = force.personnel().people.find((candidate) => candidate.id === personId);
    if (!person) return;
    const assignment = force.personnel().assignments.find((candidate) => candidate.personId === personId);
    if (assignment && !force.getUnitCrewPolicy(assignment.unitId).canEdit) return;
    if (force.gameSystem === GameSystem.AS) {
      const unit = assignment && force.units().find((candidate) => candidate.id === assignment.unitId);
      await this.editAlphaStrikePerson(force, person, unit instanceof ASForceUnit ? unit : undefined);
    } else {
      const member = assignment && force.members().find((candidate) => candidate.id === assignment.unitId);
      const skillFacts = isCBTForceMember(member) ? classicSkillFactsForEntity(member.entity) : undefined;
      const cbtForce = force as CBTForce;
      const health = assignment
        ? cbtForce.getUnitSnapshot(assignment.unitId)?.query.crewState(asCrewPositionId(assignment.positionId))
        : CrewMember.from(person.health);
      const ref = this.dialogs.createDialog<EditPilotResult | null, EditPilotDialogComponent, EditPilotDialogData>(
        EditPilotDialogComponent,
        {
          data: {
            unitId: assignment?.unitId,
            skillSet: skillFacts ? unitCrewSkillSet(skillFacts.unitType, skillFacts.unitSubtype) : 'both',
            editNotes: true,
            editPortrait: true,
            editWounds: true,
            unitTracksWounds: skillFacts ? unitTracksPilotWounds(skillFacts.unitType) : undefined,
            crew: [
              {
                id: asCrewPositionId(assignment?.positionId ?? 'reserve'),
                name: person.name ?? '',
                notes: person.notes,
                portrait: person.portrait,
                wounds: health?.wounds ?? 0,
                edge: person.edge ?? 0,
                gunnery: person.gunnery ?? 4,
                piloting: person.piloting ?? 5,
                aeroGunnery: person.aeroGunnery ?? 4,
                aeroPiloting: person.aeroPiloting ?? 5,
              },
            ],
            personnelActions: this.actions(force, personId),
            commander: person.commander,
            ...(assignment ? { commanderContext: {} } : {}),
            labelGunnery: 'Ground Gunnery Skill',
            labelPiloting: 'Ground Piloting Skill',
            skillFacts,
            ...(isCBTForceMember(member) && skillFacts
              ? {
                  fixedPiloting: fixedCBTPilotingSkill(skillFacts) ?? undefined,
                  preSkillBv:
                    (member.currentBaseBattleValue() ?? member.pristineBattleValue()) +
                    (member.tagBattleValue() ?? 0) +
                    (member.c3BattleValue() ?? 0) +
                    (member.externalStoresBattleValue() ?? 0),
                  isAerospace: skillFacts.unitType === 'Aero',
                }
              : {}),
            factionId: force.faction()?.id,
            era: force.era(),
          },
        },
      );
      const result = await firstValueFrom(ref.closed);
      if (!result) return;
      if (result.action) {
        await this.applyAction(force, personId, result.action);
        return;
      }
      const edited = result.crew[0];
      if (!edited) return;
      const applied = await this.savePerson(force, personId, {
        name: edited.name.trim() || undefined,
        notes: edited.notes || undefined,
        portrait: edited.portrait,
        edge: edited.edge,
        gunnery: edited.gunnery,
        piloting: edited.piloting,
        aeroGunnery: edited.aeroGunnery,
        aeroPiloting: edited.aeroPiloting,
        commander: result.commander ? true : undefined,
      });
      if (applied && edited.wounds !== undefined && edited.wounds !== (health?.wounds ?? 0)) {
        const currentAssignment = force.personnel().assignments.find((candidate) => candidate.personId === personId);
        if (currentAssignment) {
          const snapshot = cbtForce.getUnitSnapshot(currentAssignment.unitId);
          if (!snapshot) {
            this.failed();
            return;
          }
          const positionId = asCrewPositionId(currentAssignment.positionId);
          const current = snapshot.query.crewState(positionId);
          const saved = await cbtForce.dispatchUnitCommand(
            currentAssignment.unitId,
            {
              type: 'set-crew-state',
              positionId,
              wounds: edited.wounds,
              unconscious: current.unconscious,
              ejected: current.ejected,
            },
            snapshot.editContext,
          );
          if (!saved.accepted) this.failed();
        } else {
          const current = CrewMember.from(
            force.personnel().people.find((candidate) => candidate.id === personId)?.health,
          );
          const updated = current.withWoundTrackedState({ ...current, wounds: edited.wounds });
          await this.savePerson(force, personId, {
            health: updated.isPristine() ? undefined : updated.toRuntimeState(),
          });
        }
      }
    }
  }

  private async openUnitCrew(force: Force, unitId: string): Promise<void> {
    // This dialog composes the shared controls, which call this service only
    // when a particular person is edited. Load it after service construction.
    const { UnitCrewDialogComponent } = await import('../components/force-crew/unit-crew-dialog.component');
    await firstValueFrom(this.dialogs.createDialog(UnitCrewDialogComponent, { data: { force, unitId } }).closed);
  }

  private actions(force: Force, personId: string): CrewEditActions {
    const assignment = force.personnel().assignments.find((candidate) => candidate.personId === personId);
    const policy = assignment && force.getUnitCrewPolicy(assignment.unitId);
    const canMove = force.canEditPersonnel() && (!policy || (policy.canEdit && policy.kind === 'swappable'));
    return { canUnassign: canMove && !!assignment, canDelete: canMove };
  }

  private async applyAction(force: Force, personId: string, action: CrewEditAction): Promise<void> {
    const assignment = force.personnel().assignments.find((candidate) => candidate.personId === personId);
    const applied =
      action === 'delete'
        ? await force.deletePerson(personId)
        : assignment
          ? await force.unassignPerson(assignment.unitId, assignment.positionId)
          : false;
    if (!applied) this.failed();
  }

  private async editAlphaStrikePerson(force: Force, person: ForcePerson, unit?: ASForceUnit): Promise<void> {
    const group = unit?.getGroup() as UnitGroup<ASForceUnit> | null | undefined;
    const summary = unit?.getSummary();
    const otherCommander = group?.units().find((candidate) => candidate.id !== unit!.id && candidate.commander());
    const ref = this.dialogs.createDialog<EditPilotResult | null, EditPilotDialogComponent, EditPilotDialogData>(
      EditPilotDialogComponent,
      {
        data: {
          editNotes: true,
          editPortrait: true,
          crew: [
            {
              id: 0,
              name: person.name ?? '',
              notes: person.notes,
              portrait: person.portrait,
              edge: person.edge ?? 0,
              gunnery: person.gunnery ?? 4,
            },
          ],
          personnelActions: this.actions(force, person.id),
          commander: person.commander,
          commanderContext: {
            conflictingCommanderDisplayName: otherCommander && this.commanderDisplayName(otherCommander),
          },
          factionId: force.faction()?.id,
          isAerospace: unit?.isAerospace(),
          era: force.era(),
          alphaStrike: {
            basePv: summary?.as?.PV,
            unitType: summary?.type,
            unitSubtype: summary?.subtype,
            abilities: {
              unitId: unit?.id ?? person.id,
              pilotAbilities: structuredClone([...(person.abilities ?? [])]),
              formationAbilities: unit?.formationAbilities(),
              group,
              unitTypeCode: summary?.as?.TP,
            },
          },
        },
      },
    );
    const result = await firstValueFrom(ref.closed);
    if (!result) return;
    if (result.action) {
      await this.applyAction(force, person.id, result.action);
      return;
    }
    const edited = result.crew[0];
    const abilities = result.alphaStrike;
    if (!edited || !abilities) return;
    const applied = await this.savePerson(force, person.id, {
      name: edited.name.trim() || undefined,
      notes: edited.notes || undefined,
      portrait: edited.portrait,
      edge: edited.edge,
      gunnery: edited.gunnery,
      abilities: abilities.pilotAbilities,
      commander: result.commander ? true : undefined,
    });
    if (!applied || !unit || unit.pilot()?.id !== person.id) return;
    if (group) {
      FormationAbilityAssignmentUtil.reconcileGroupFormationAssignments(group, {
        abilityOverrides: abilities.formationAbilityOverrides ?? new Map([[unit.id, abilities.formationAbilities]]),
        commanderUnitId: result.commander
          ? unit.id
          : (group.units().find((candidate) => candidate.id !== unit.id && candidate.commander())?.id ?? null),
      });
    } else {
      unit.setFormationAbilities(abilities.formationAbilities);
      unit.setFormationCommander(result.commander);
    }
  }

  private commanderDisplayName(unit: ASForceUnit): string {
    const unitName = this.injector.get(UnitNameService).name(unit.getSummary());
    const pilotName = unit.alias()?.trim();
    return pilotName ? `${unitName} (${pilotName})` : unitName;
  }

  private async savePerson(force: Force, personId: string, patch: Partial<Omit<ForcePerson, 'id'>>): Promise<boolean> {
    const applied = await force.updatePerson(personId, patch);
    if (!applied) this.failed();
    return applied;
  }

  private failed(): void {
    this.toast.showToast('The crew change could not be saved.', 'error');
  }
}
