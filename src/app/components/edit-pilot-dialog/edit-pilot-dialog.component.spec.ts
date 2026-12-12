// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { OverlayContainer } from '@angular/cdk/overlay';

import {
  buildCrewSkillPreviewEntries,
  EditPilotDialogComponent,
  getSyntheticCrewSkill,
  type EditPilotDialogData,
} from './edit-pilot-dialog.component';
import { MAX_CREW_WOUNDS, type CrewMemberDetails } from '../../models/crew-member.model';
import { AiContentConsentService } from '../../services/ai-content-consent.service';
import { DialogsService } from '../../services/dialogs.service';
import { LayoutService } from '../../services/layout.service';
import { LoggerService } from '../../services/logger.service';
import { OptionsService } from '../../services/options.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import { PilotNameCatalogService } from '../../services/catalogs/pilot-name-catalog.service';

const CREW: CrewMemberDetails[] = [
  { id: 0, name: 'Pilot', gunnery: 4, piloting: 2 },
  { id: 1, name: 'Gunner', gunnery: 3, piloting: 5 },
  { id: 2, name: 'Officer', gunnery: 5, piloting: 4 },
];

describe('CBT multi-crew pilot dialog logic', () => {
  it('selects independent minimum Gunnery and Piloting values', () => {
    expect(getSyntheticCrewSkill(CREW, 'gunnery')).toBe(3);
    expect(getSyntheticCrewSkill(CREW, 'piloting')).toBe(2);
  });

  it('includes additional non-editable skills and falls back for empty crew', () => {
    expect(getSyntheticCrewSkill(CREW, 'gunnery', [1])).toBe(1);
    expect(getSyntheticCrewSkill([{ ...CREW[0], aeroGunnery: 2 }], 'gunnery')).toBe(2);
    expect(getSyntheticCrewSkill([], 'gunnery')).toBe(4);
    expect(getSyntheticCrewSkill([], 'piloting')).toBe(5);
  });

  it('shows no Piloting BV variation at or above another member minimum', () => {
    const entries = buildCrewSkillPreviewEntries(CREW, 1, 'piloting', (gunnery, piloting) => gunnery * 100 + piloting);

    expect(entries.slice(2).map((entry) => entry.adjustedValue)).toEqual(Array(7).fill(302));
    expect(entries[0].adjustedValue).toBe(300);
    expect(entries[1].adjustedValue).toBe(301);
  });

  it('shows no Gunnery BV variation at or above another member minimum', () => {
    const entries = buildCrewSkillPreviewEntries(CREW, 2, 'gunnery', (gunnery, piloting) => gunnery * 100 + piloting);

    expect(entries.slice(3).map((entry) => entry.adjustedValue)).toEqual(Array(6).fill(302));
    expect(entries[2].adjustedValue).toBe(202);
  });

  it('previews aerospace skill changes against all ground and crew minima', () => {
    const crew = [
      { id: 0, name: 'LAM Pilot', gunnery: 4, piloting: 5, aeroGunnery: 6, aeroPiloting: 7 },
      { id: 1, name: 'LAM Gunner', gunnery: 3, piloting: 4, aeroGunnery: 5, aeroPiloting: 6 },
    ];
    const entries = buildCrewSkillPreviewEntries(
      crew,
      0,
      'aeroGunnery',
      (gunnery, piloting) => gunnery * 100 + piloting,
    );

    expect(entries[2].adjustedValue).toBe(204);
    expect(entries[8].adjustedValue).toBe(304);
  });

  it('uses generic and station-specific crew name labels', () => {
    const single = { crew: [CREW[0]], selectedGroupCommander: () => false };
    expect(EditPilotDialogComponent.prototype.crewNameLabel.call(single, 0)).toBe('Name');
    expect(
      EditPilotDialogComponent.prototype.crewNameLabel.call({ ...single, selectedGroupCommander: () => true }, 0),
    ).toBe('Commander Name');
    expect(EditPilotDialogComponent.prototype.crewNameLabel.call({ crew: CREW }, 0)).toBe('Pilot Name');
    expect(EditPilotDialogComponent.prototype.crewNameLabel.call({ crew: CREW }, 1)).toBe('Gunner Name');
    expect(EditPilotDialogComponent.prototype.crewNameLabel.call({ crew: CREW }, 2)).toBe('Officer Name');
    expect(EditPilotDialogComponent.prototype.crewNameLabel.call({ crew: [...CREW, { ...CREW[0], id: 3 }] }, 3)).toBe(
      'Crew Member 4 Name',
    );
  });

  it('submits every crew member, trims names, and preserves fixed Piloting', () => {
    const close = jasmine.createSpy('close');
    const harness = {
      crew: [
        {
          id: 0,
          name: signal(' Pilot '),
          notes: signal(''),
          portrait: signal('Doctor_M_8'),
          edge: signal(2),
          gunnery: signal(3),
          piloting: signal(1),
        },
        {
          id: 1,
          name: signal('Gunner'),
          notes: signal(''),
          portrait: signal(undefined),
          gunnery: signal(2),
          piloting: signal(2),
        },
      ],
      data: {
        disablePiloting: true,
        crew: [
          { id: 0, name: '', gunnery: 4, piloting: 5 },
          { id: 1, name: '', gunnery: 4, piloting: 6 },
        ],
      },
      selectedGroupCommander: () => true,
      abilities: () => undefined,
      dialogRef: { close },
      crewSnapshot: (EditPilotDialogComponent.prototype as any).crewSnapshot,
    };

    EditPilotDialogComponent.prototype.submit.call(harness as never);

    expect(close).toHaveBeenCalledOnceWith({
      crew: [
        { id: 0, name: 'Pilot', portrait: 'Doctor_M_8', edge: 2, gunnery: 3, piloting: 5 },
        { id: 1, name: 'Gunner', gunnery: 2, piloting: 6 },
      ],
      commander: true,
    });
  });

  it('applies a matrix selection to only the requested skill pair for every crew member', () => {
    const harness = {
      crew: CREW.map((member) => ({
        gunnery: signal(member.gunnery),
        piloting: signal(member.piloting),
        aeroGunnery: signal(8),
        aeroPiloting: signal(8),
      })),
      data: { disablePiloting: false },
    };

    EditPilotDialogComponent.prototype.setAllCrewSkills.call(
      harness as never,
      { gunnery: 2, piloting: 3, bv: 0 },
      'ground',
    );

    expect(harness.crew.map((member) => member.gunnery())).toEqual([2, 2, 2]);
    expect(harness.crew.map((member) => member.piloting())).toEqual([3, 3, 3]);
    expect(harness.crew.map((member) => member.aeroGunnery())).toEqual([8, 8, 8]);
    expect(harness.crew.map((member) => member.aeroPiloting())).toEqual([8, 8, 8]);

    EditPilotDialogComponent.prototype.setAllCrewSkills.call(
      harness as never,
      { gunnery: 4, piloting: 5, bv: 0 },
      'aerospace',
    );

    expect(harness.crew.map((member) => member.gunnery())).toEqual([2, 2, 2]);
    expect(harness.crew.map((member) => member.piloting())).toEqual([3, 3, 3]);
    expect(harness.crew.map((member) => member.aeroGunnery())).toEqual([4, 4, 4]);
    expect(harness.crew.map((member) => member.aeroPiloting())).toEqual([5, 5, 5]);
  });

  it('preserves fixed Piloting when applying a matrix selection', () => {
    const harness = {
      crew: CREW.map((member) => ({
        gunnery: signal(member.gunnery),
        piloting: signal(member.piloting),
        aeroGunnery: signal(8),
        aeroPiloting: signal(7),
      })),
      data: { disablePiloting: true },
    };

    EditPilotDialogComponent.prototype.setAllCrewSkills.call(
      harness as never,
      { gunnery: 1, piloting: 0, bv: 0 },
      'ground',
    );
    EditPilotDialogComponent.prototype.setAllCrewSkills.call(
      harness as never,
      { gunnery: 2, piloting: 0, bv: 0 },
      'aerospace',
    );

    expect(harness.crew.map((member) => member.gunnery())).toEqual([1, 1, 1]);
    expect(harness.crew.map((member) => member.piloting())).toEqual([2, 5, 4]);
    expect(harness.crew.map((member) => member.aeroGunnery())).toEqual([2, 2, 2]);
    expect(harness.crew.map((member) => member.aeroPiloting())).toEqual([7, 7, 7]);
  });

  it('generates a name for only the requested crew member and prevents duplicate requests', async () => {
    const firstInput = document.createElement('input');
    const secondInput = document.createElement('input');
    firstInput.maxLength = secondInput.maxLength = 8;
    const generate = jasmine.createSpy('generate').and.resolveTo('Long Gunner Name');
    const harness = {
      crew: [
        { name: signal('Pilot'), generatingName: signal(false) },
        { name: signal(''), generatingName: signal(false) },
      ],
      nameInputs: () => [{ nativeElement: firstInput }, { nativeElement: secondInput }],
      pilotNames: { generateName: generate },
      logger: { warn: jasmine.createSpy('warn') },
      data: { factionId: null },
      selectedGroupCommander: () => false,
    };

    await EditPilotDialogComponent.prototype.fillRandomName.call(harness as never, 1);

    expect(harness.crew[0].name()).toBe('Pilot');
    expect(harness.crew[1].name()).toBe('Long Gun');
    expect(secondInput.value).toBe('Long Gun');
    expect(harness.crew[1].generatingName()).toBeFalse();
    expect(generate).toHaveBeenCalledTimes(1);

    harness.crew[1].generatingName.set(true);
    await EditPilotDialogComponent.prototype.fillRandomName.call(harness as never, 1);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('passes the commander, faction, era and unit type to name generation and reports a failure', async () => {
    const input = document.createElement('input');
    input.maxLength = 80;
    const generate = jasmine.createSpy('generate').and.resolveTo('Jane "Specter" Smith');
    const harness = {
      crew: [{ name: signal(''), generatingName: signal(false) }],
      nameInputs: () => [{ nativeElement: input }],
      pilotNames: { generateName: generate },
      logger: { warn: jasmine.createSpy('warn') },
      data: {
        factionId: 27,
        isAerospace: true,
        era: { years: { from: 3050, to: 3061 } },
        alphaStrike: { unitType: 'Aero', unitSubtype: 'WarShip' },
      },
      selectedGroupCommander: () => true,
    };

    await EditPilotDialogComponent.prototype.fillRandomName.call(harness as never, 0);

    expect(generate).toHaveBeenCalledOnceWith({
      factionId: 27,
      isAerospace: true,
      isCommander: true,
      unitType: 'Aero',
      unitSubtype: 'WarShip',
      era: { from: 3050, to: 3061 },
    });
    expect(input.value).toBe('Jane "Specter" Smith');

    generate.and.rejectWith(new Error('offline'));
    await EditPilotDialogComponent.prototype.fillRandomName.call(harness as never, 0);

    expect(input.value).toBe('Jane "Specter" Smith');
    expect(harness.crew[0].generatingName()).toBeFalse();
    expect(harness.logger.warn).toHaveBeenCalledOnceWith('Pilot name generation failed: offline');
  });

  it('confirms commander replacement using only detached dialog context', async () => {
    const selected = signal(false);
    const requestConfirmation = jasmine.createSpy('requestConfirmation').and.resolveTo(true);
    const harness = {
      commanderSelectionRequestId: 0,
      selectedGroupCommander: selected,
      data: { commanderContext: { conflictingCommanderDisplayName: 'Marauder (Kara)' } },
      dialogsService: { requestConfirmation },
    };

    await EditPilotDialogComponent.prototype.setGroupCommanderSelected.call(harness as never, true);

    expect(requestConfirmation).toHaveBeenCalledTimes(1);
    expect(selected()).toBeTrue();
  });
});

describe('Pilot dialog skill previews and reserve controls', () => {
  let data: EditPilotDialogData;
  let close: jasmine.Spy;

  beforeEach(() => {
    data = {
      crew: [{ id: 0, name: 'Alex', gunnery: 4, piloting: 5 }],
      personnelActions: { canUnassign: false, canDelete: true },
      preSkillBv: 1200,
      skillFacts: { unitType: 'Mek', unitSubtype: 'BattleMek', canMakeAntiMekAttacks: false, hasAntiMekGear: false },
    };
    close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: DIALOG_DATA, useValue: data },
        { provide: DialogRef, useValue: { close } },
        { provide: DialogsService, useValue: { requestConfirmation: jasmine.createSpy('requestConfirmation') } },
        { provide: PilotNameCatalogService, useValue: { generateName: jasmine.createSpy('generate') } },
        { provide: LoggerService, useValue: { warn: jasmine.createSpy('warn') } },
        {
          provide: LayoutService,
          useValue: { isPhone: signal(false), windowWidth: signal(1024), windowHeight: signal(768) },
        },
        { provide: OptionsService, useValue: { options: () => ({ ASUseHex: false }) } },
      ],
    });
  });

  afterEach(() => TestBed.inject(OverlayManagerService).closeAllManagedOverlays());

  it('keeps the saved portrait when editing Edge with AI content disabled', async () => {
    TestBed.overrideProvider(AiContentConsentService, { useValue: { consent: signal('rejected') } });
    data.editPortrait = true;
    data.crew = [{ ...data.crew[0], portrait: 'Doctor_M_8', edge: 1 }];
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('crew-portrait')).toBeNull();
    expect(root.querySelector('pilot-portrait-field button:disabled')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="Add one Edge point"]')!.click();
    await fixture.componentInstance.submit();
    expect(close.calls.mostRecent().args[0].crew[0]).toEqual(jasmine.objectContaining({ portrait: 'Doctor_M_8', edge: 2 }));
  });

  for (const skillSet of ['ground', 'aerospace', 'both'] as const) {
    it(`edits only ${skillSet} skills and retains inactive ratings with conditional striped groups`, async () => {
      data.skillSet = skillSet;
      data.crew = [{ id: 0, name: 'Alex', gunnery: 2, piloting: 6, aeroGunnery: 5, aeroPiloting: 3 }];
      const fixture = TestBed.createComponent(EditPilotDialogComponent);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const groups = root.querySelectorAll<HTMLFieldSetElement>('.crew-skills');
      expect([...groups].map((group) => group.querySelector('legend')?.textContent)).toEqual(
        skillSet === 'aerospace' ? ['Aerospace', 'Ground'] : ['Ground', 'Aerospace'],
      );
      expect(groups[0].disabled).toBeFalse();
      expect(groups[1].disabled).toBe(skillSet !== 'both');
      for (const group of groups) {
        expect([...group.querySelectorAll('label')].map((label) => label.textContent?.trim())).toEqual([
          'Gunnery Skill',
          'Piloting Skill',
        ]);
        expect(!!group.querySelector('.skill-group-overlay.disabled-entry')).toBe(group.disabled);
        if (group.disabled) {
          for (const button of group.querySelectorAll('button')) {
            expect(button.matches(':disabled')).toBeTrue();
            button.click();
          }
        }
      }
      expect(TestBed.inject(OverlayContainer).getContainerElement().childElementCount).toBe(0);
      if (skillSet !== 'both') {
        const member = fixture.componentInstance.crew[0];
        const inactiveGunnery = skillSet === 'ground' ? member.aeroGunnery! : member.gunnery;
        const inactivePiloting = skillSet === 'ground' ? member.aeroPiloting! : member.piloting!;
        const originalGunnery = inactiveGunnery();
        const originalPiloting = inactivePiloting();
        for (const [gunnery, piloting] of [[4, 5], [0, 5], [4, 0]]) {
          inactiveGunnery.set(gunnery);
          inactivePiloting.set(piloting);
          fixture.detectChanges();
          const hasInactiveGroup = gunnery !== 4 || piloting !== 5;
          expect(!!root.querySelector('fieldset:disabled')).toBe(hasInactiveGroup);
          expect(root.querySelectorAll('.skill-group-title').length).toBe(hasInactiveGroup ? 2 : 1);
          expect(root.querySelector('.crew-member-editor')!.classList.contains('dual-skills')).toBe(hasInactiveGroup);
        }
        inactiveGunnery.set(originalGunnery);
        inactivePiloting.set(originalPiloting);
      }
      fixture.componentInstance.setAllCrewSkills(
        { gunnery: 1, piloting: 2, bv: 0 },
        skillSet === 'aerospace' ? 'aerospace' : 'ground',
      );
      await fixture.componentInstance.submit();
      expect(close.calls.mostRecent().args[0].crew[0]).toEqual(
        jasmine.objectContaining({
          gunnery: skillSet === 'aerospace' ? 2 : 1,
          piloting: skillSet === 'aerospace' ? 6 : 2,
          aeroGunnery: skillSet === 'aerospace' ? 1 : 5,
          aeroPiloting: skillSet === 'aerospace' ? 2 : 3,
        }),
      );
    });
  }

  for (const skillSet of ['ground', 'aerospace'] as const) {
    it(`opens the ${skillSet} matrix with its own ratings and previews and changes only that pair`, async () => {
      data.skillSet = 'both';
      data.labelGunnery = 'Ground Gunnery Skill';
      data.labelPiloting = 'Ground Piloting Skill';
      data.crew = [
        {
          id: 0,
          name: 'Alex',
          gunnery: skillSet === 'ground' ? 6 : 3,
          piloting: skillSet === 'ground' ? 7 : 4,
          aeroGunnery: skillSet === 'aerospace' ? 6 : 3,
          aeroPiloting: skillSet === 'aerospace' ? 7 : 4,
        },
      ];
      const fixture = TestBed.createComponent(EditPilotDialogComponent);
      fixture.detectChanges();
      const root = fixture.nativeElement as HTMLElement;
      const groups = root.querySelectorAll('fieldset');
      expect([...groups].map((group) => group.querySelector('legend')?.textContent)).toEqual(['Ground', 'Aerospace']);
      for (const group of groups) {
        expect([...group.querySelectorAll('label')].map((label) => label.textContent?.trim())).toEqual([
          'Gunnery Skill',
          'Piloting Skill',
        ]);
        expect(group.querySelectorAll('.skill-matrix-toggle').length).toBe(1);
      }
      const groupName = skillSet === 'ground' ? 'Ground' : 'Aerospace';
      root.querySelector<HTMLButtonElement>(`[aria-label="${groupName} Skill Matrix"]`)!.click();
      await fixture.whenStable();
      const overlay = TestBed.inject(OverlayContainer).getContainerElement();
      const cells = overlay.querySelectorAll<HTMLElement>('.matrix-cell');
      expect(cells[6 * 9 + 7].classList.contains('active')).toBeTrue();
      // The unchanged pair (3/4) still determines BV when this pair becomes worse.
      expect(cells[8 * 9 + 8].textContent?.trim()).toBe((1584).toLocaleString());
      cells[1 * 9 + 2].click();
      await fixture.whenStable();
      expect(overlay.querySelector('.matrix-panel')).toBeNull();
      await fixture.componentInstance.submit();
      expect(close.calls.mostRecent().args[0].crew[0]).toEqual(
        jasmine.objectContaining({
          gunnery: skillSet === 'ground' ? 1 : 3,
          piloting: skillSet === 'ground' ? 2 : 4,
          aeroGunnery: skillSet === 'aerospace' ? 1 : 3,
          aeroPiloting: skillSet === 'aerospace' ? 2 : 4,
        }),
      );
    });
  }

  it('edits zero through six wounds locally and clears the selected wound', async () => {
    data.editWounds = true;
    data.crew = [{ ...data.crew[0], wounds: 2 }];
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const segments: NodeListOf<HTMLButtonElement> = fixture.nativeElement.querySelectorAll('.wounds-segment');
    expect(segments.length).toBe(MAX_CREW_WOUNDS);
    expect(fixture.nativeElement.querySelectorAll('.wounds-segment.filled').length).toBe(2);
    // BMM, MechWarrior damage: the sixth wound is fatal; the track ends at six.
    for (let wounds = MAX_CREW_WOUNDS; wounds >= 1; wounds--) {
      segments[wounds - 1].click();
      fixture.detectChanges();
      expect(fixture.componentInstance.crew[0].wounds()).toBe(wounds);
      expect(fixture.nativeElement.querySelectorAll('.wounds-segment.filled').length).toBe(wounds);
      segments[wounds - 1].click();
      expect(fixture.componentInstance.crew[0].wounds()).toBe(wounds - 1);
      // Select another value before checking the next segment.
      if (wounds > 1) segments[MAX_CREW_WOUNDS - 1].click();
    }
    expect(data.crew[0].wounds).toBe(2);
    await fixture.componentInstance.submit();
    expect(close.calls.mostRecent().args[0].crew[0].wounds).toBe(0);
  });

  it('explains untracked wounds and omits the bar for preview pilots', () => {
    data.editWounds = true;
    data.unitTracksWounds = false;
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This unit does not track pilot wounds.');
    fixture.componentInstance.close();
    expect(close).toHaveBeenCalledOnceWith(null);
    fixture.destroy();
    data.editWounds = false;
    const preview = TestBed.createComponent(EditPilotDialogComponent);
    preview.detectChanges();
    expect(preview.nativeElement.querySelector('.wounds-bar')).toBeNull();
  });

  for (const action of ['unassign', 'delete'] as const) {
    it(`keeps edits when ${action} is dismissed and submits only after confirmation`, async () => {
      data.personnelActions = { canUnassign: true, canDelete: true };
      const requestConfirmation = TestBed.inject(DialogsService).requestConfirmation as jasmine.Spy;
      let resolveConfirmation!: (confirmed: boolean) => void;
      requestConfirmation.and.callFake(() => new Promise<boolean>((resolve) => (resolveConfirmation = resolve)));
      const fixture = TestBed.createComponent(EditPilotDialogComponent);
      fixture.detectChanges();
      fixture.componentInstance.crew[0].name.set('Edited Alex');
      const label = action === 'delete' ? 'Delete' : 'Unassign';
      const button = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
        `[aria-label="${label}"]`,
      )!;

      button.click();
      expect(requestConfirmation).toHaveBeenCalledOnceWith(
        jasmine.any(String),
        `${label} Crew Member`,
        action === 'delete' ? 'danger' : 'info',
      );
      expect(close).not.toHaveBeenCalled();
      resolveConfirmation(false);
      await fixture.whenStable();
      expect(close).not.toHaveBeenCalled();
      expect(fixture.componentInstance.crew[0].name()).toBe('Edited Alex');

      button.click();
      expect(close).not.toHaveBeenCalled();
      resolveConfirmation(true);
      await fixture.whenStable();
      expect(close).toHaveBeenCalledOnceWith(jasmine.objectContaining({ action }));
    });
  }

  it('opens the matrix between Gunnery and Piloting and applies a selected pair', async () => {
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.crew-skills button');
    expect(buttons.length).toBe(3);
    expect(buttons[1].getAttribute('aria-label')).toBe('Skill Matrix');

    buttons[1].click();
    await fixture.whenStable();

    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const cells = overlay.querySelectorAll<HTMLElement>('.matrix-cell');
    expect(cells.length).toBe(81);
    expect(cells[3 * 9 + 4].textContent?.trim()).toBe((1584).toLocaleString());
    cells[3 * 9 + 4].click();
    await fixture.whenStable();

    expect(buttons[0].textContent?.trim()).toBe('3');
    expect(buttons[2].textContent?.trim()).toBe('4');
    expect(overlay.querySelector('.matrix-panel')).toBeNull();
    fixture.componentInstance.submit();
    expect(close).toHaveBeenCalledWith(
      jasmine.objectContaining({ crew: [jasmine.objectContaining({ gunnery: 3, piloting: 4 })] }),
    );
  });

  it('renders nonzero BV totals and positive and negative deltas in both dropdowns', async () => {
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('#classic-crew-gunnery-0')!.click();
    await fixture.whenStable();

    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    let options = overlay.querySelectorAll('.skill-option');
    expect(options.length).toBe(9);
    expect(options[3].querySelector('.adjusted-value')?.textContent?.trim()).toBe('BV: 1440');
    expect(options[3].querySelector('.delta')?.textContent?.trim()).toBe('+240');
    expect(options[5].querySelector('.delta')?.textContent?.trim()).toBe('-120');

    root.querySelector<HTMLButtonElement>('#classic-crew-piloting-0')!.click();
    await fixture.whenStable();

    options = overlay.querySelectorAll('.skill-option');
    expect(options.length).toBe(9);
    expect(options[4].querySelector('.adjusted-value')?.textContent?.trim()).toBe('BV: 1320');
    expect(options[4].querySelector('.delta')?.textContent?.trim()).toBe('+120');
    expect(options[6].querySelector('.delta')?.textContent?.trim()).toBe('-60');

    root.querySelector<HTMLButtonElement>('[aria-label="Skill Matrix"]')!.click();
    await fixture.whenStable();
    expect(overlay.querySelector('.dropdown-panel')).toBeNull();
    expect(overlay.querySelector('.matrix-panel')).not.toBeNull();
  });

  it('anchors each dropdown to its own crew field when earlier crew lack aerospace ratings', async () => {
    data.skillSet = 'both';
    data.crew = [
      { id: 0, name: 'Alex', gunnery: 4, piloting: 5 },
      { id: 1, name: 'Sam', gunnery: 1, piloting: 2, aeroGunnery: 0, aeroPiloting: 3 },
    ];
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const createOverlay = spyOn(TestBed.inject(OverlayManagerService), 'createManagedOverlay').and.callThrough();
    const root = fixture.nativeElement as HTMLElement;
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    for (const [field, id] of [
      ['gunnery', 'classic-crew-gunnery-1'],
      ['piloting', 'classic-crew-piloting-1'],
      ['aeroGunnery', 'classic-crew-aero-gunnery-1'],
      ['aeroPiloting', 'classic-crew-aero-piloting-1'],
    ] as const) {
      const button = root.querySelector<HTMLButtonElement>(`[id="${id}"]`)!;
      button.click();
      await fixture.whenStable();
      expect(createOverlay.calls.mostRecent().args[1]).toBe(button.parentElement);
      overlay.querySelectorAll<HTMLButtonElement>('.skill-option')[7].click();
      await fixture.whenStable();
      expect(fixture.componentInstance.crew[1][field]!()).toBe(7);
    }
    await fixture.componentInstance.submit();
    expect(close.calls.mostRecent().args[0].crew).toEqual([
      jasmine.objectContaining({ id: 0, gunnery: 4, piloting: 5 }),
      jasmine.objectContaining({ id: 1, gunnery: 7, piloting: 7, aeroGunnery: 7, aeroPiloting: 7 }),
    ]);
  });

  it('allows a CBT reserve commander toggle and omits unavailable BV values', async () => {
    delete data.preSkillBv;
    delete data.skillFacts;
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const commander = root.querySelector<HTMLButtonElement>('[aria-label="Set as commander"]')!;
    commander.click();
    await fixture.whenStable();

    expect(commander.getAttribute('aria-pressed')).toBe('true');
    root.querySelector<HTMLButtonElement>('#classic-crew-gunnery-0')!.click();
    await fixture.whenStable();
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    expect(overlay.querySelectorAll('.skill-option').length).toBe(9);
    expect(overlay.querySelector('.adjusted-value')).toBeNull();
    expect(overlay.querySelector('.delta')).toBeNull();

    root.querySelector<HTMLButtonElement>('[aria-label="Skill Matrix"]')!.click();
    await fixture.whenStable();
    const cells = overlay.querySelectorAll<HTMLElement>('.matrix-cell');
    expect(cells.length).toBe(81);
    expect(cells[2 * 9 + 3].textContent?.trim()).toBe('2/3');
    expect(cells[3 * 9 + 4].textContent?.trim()).toBe('3/4');
    cells[2 * 9 + 3].click();
    await fixture.whenStable();

    fixture.componentInstance.submit();
    expect(close).toHaveBeenCalledWith(
      jasmine.objectContaining({ commander: true, crew: [jasmine.objectContaining({ gunnery: 2, piloting: 3 })] }),
    );
  });

  it('edits an Alpha Strike pilot as one Skill with a PV preview, abilities and the shared actions', async () => {
    data.crew = [{ id: 0, name: 'Alex', gunnery: 3 }];
    data.personnelActions = { canUnassign: true, canDelete: true };
    data.editWounds = undefined;
    delete data.preSkillBv;
    delete data.skillFacts;
    data.alphaStrike = { basePv: 40, abilities: { unitId: 'reserve', pilotAbilities: ['animal_mimicry', 'marksman'] } };
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    const skills = root.querySelectorAll<HTMLButtonElement>('.crew-skills button');
    expect(skills.length).toBe(1);
    expect(root.querySelector('.crew-skills label')?.textContent?.trim()).toBe('Skill');
    expect(root.querySelector('.wounds-bar')).toBeNull();
    for (const label of ['Set as commander', 'Unassign', 'Delete']) {
      expect(root.querySelector(`.pilot-actions [aria-label="${label}"]`)).not.toBeNull();
    }
    expect([...root.querySelectorAll('.wide-dialog-actions button')].map((button) => button.textContent)).toEqual([
      'CONFIRM',
      'DISMISS',
    ]);
    expect(root.querySelectorAll('as-pilot-abilities .selected-ability-info').length).toBe(2);
    expect(root.querySelector('as-pilot-abilities .formation-section')).toBeNull();

    skills[0].click();
    await fixture.whenStable();
    const options = TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll<HTMLElement>(
      '.skill-option',
    );
    expect(options[3].querySelector('.adjusted-value')?.textContent?.trim()).toBe('PV: 48');
    expect(options[3].querySelector('.delta')?.textContent?.trim()).toBe('+8');
    expect(options[5].querySelector('.delta')?.textContent?.trim()).toBe('-4');
    // Skill 4 allows one ability costing up to 2: the second is dropped.
    options[4].click();
    await fixture.whenStable();
    expect(root.querySelectorAll('as-pilot-abilities .selected-ability-info').length).toBe(1);

    root.querySelector<HTMLButtonElement>('[aria-label="Set as commander"]')!.click();
    await fixture.whenStable();
    await fixture.componentInstance.submit();
    expect(close).toHaveBeenCalledOnceWith({
      crew: [{ id: 0, name: 'Alex', gunnery: 4 }],
      commander: true,
      alphaStrike: { pilotAbilities: ['animal_mimicry'], formationAbilities: [], formationAbilityOverrides: undefined },
    });
  });

  it('keeps Alpha Strike abilities out of a preview that cannot save them', async () => {
    data.crew = [{ id: 0, name: 'Alex', gunnery: 4 }];
    data.personnelActions = undefined;
    data.alphaStrike = {};
    const fixture = TestBed.createComponent(EditPilotDialogComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('as-pilot-abilities')).toBeNull();
    expect(root.querySelector('.pilot-actions')).toBeNull();
    root.querySelector<HTMLButtonElement>('.crew-skills button')!.click();
    await fixture.whenStable();
    expect(TestBed.inject(OverlayContainer).getContainerElement().querySelector('.adjusted-value')).toBeNull();
    await fixture.componentInstance.submit();
    expect(close).toHaveBeenCalledOnceWith({ crew: [{ id: 0, name: 'Alex', gunnery: 4 }], commander: false });
  });
});
