// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { queryNonMekRuntime } from '../../../models/runtime/non-mek-unit-instance';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { asArmorFaceId,asComponentId,asCrewPositionId,asLocationId } from '../../../models/entity/entity-identifiers';
import { CORE_2026_RULESET, TOTAL_WARFARE_RULESET } from '../../../models/cbt-ruleset.model';
import { gameRulesFor } from '../../../models/rules/game-rules';
import {
    TestAeroSpaceFighterEntity, TestBattleArmorEntity, TestDropShipEntity, TestInfantryEntity, TestJumpShipEntity,
    TestSmallCraftEntity, TestSpaceStationEntity, TestSupportVtolEntity, TestTankEntity, TestVtolEntity, TestWarShipEntity,
} from '../../../models/entity/testing/test-entities';
import { addTestEquipmentWithFlags } from '../../../models/entity/testing/test-mounted-equipment';
import type { ChoicePickerConfig } from '../../../services/picker-factory.service';
import type { CBTForceMember } from '../../../models/force-member.model';
import { createNonMekUnit } from '../../../models/runtime/cbt-non-mek-unit';
import {
    projectNonMekRecordSheet,
    type NonMekRecordSheetCrewPosition,
    type NonMekRecordSheetSnapshot,
} from '../../../models/runtime/non-mek-record-sheet';
import { createUnitEditContextFixture } from '../../../models/runtime/testing/unit-edit-context-fixture';
import { createPristineNonMekUnitState } from '../../../models/runtime/non-mek-unit-instance';
import { DialogsService } from '../../../services/dialogs.service';
import { ForcePilotEditorService } from '../../../services/force-pilot-editor.service';
import { LoggerService } from '../../../services/logger.service';
import { OptionsService } from '../../../services/options.service';
import { OverlayManagerService } from '../../../services/overlay-manager.service';
import { PickerFactoryService,type DirectionalPickerConfig } from '../../../services/picker-factory.service';
import { ToastService } from '../../../services/toast.service';
import { UnitNameService } from '../../../services/unit-name.service';
import { asUnitUuid } from '../../../services/unit-catalog/unit-catalog.types';
import { drawClusterHitsReference } from '../../../utils/sheets/record-sheet-svg-rendering';
import { RecordSheetSvgGenerator } from '../../../utils/sheets/record-sheet-svg-generator';
import { ClusterTableDialogComponent } from '../../cluster-table-dialog/cluster-table-dialog.component';
import { PageViewerZoomPanService } from '../page-viewer-zoom-pan.service';
import {
    PageViewerNonMekRuntimeService,
    nonMekCrewStateCommand,
    nonMekDamageParts,
    nonMekDamagePickerRange,
} from './page-viewer-non-mek-runtime.service';
import { PageViewerOverlayService } from './page-viewer-overlay.service';

describe('PageViewerNonMekRuntimeService sheet interactivity', () => {
    for (const [ruleset, readOnly] of [[CORE_2026_RULESET, false], [TOTAL_WARFARE_RULESET, true]] as const) {
        it(`opens cluster tables with current rules and ammo in ${ruleset}, readOnly=${readOnly}`, () => {
            const entity = new TestTankEntity();
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
            entity.uuid.set(uuid);
            const unit = createNonMekUnit(entity, { instanceId: 'tank', uuid,
                scenario: { id: 'test' }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
            const snapshot = {
                ...projectNonMekRecordSheet(entity, unit.getIndex(), unit.snapshot(), ruleset, unit.query(), 0, 0),
                editContext: { owner: unit, state: unit.snapshot() },
            };
            const dialogs = { createDialog: jasmine.createSpy('createDialog') };
            const ammoId = asComponentId('ammo-bin');
            const ammoHotLoaded = jasmine.createSpy('ammoHotLoaded').and.returnValue(true);
            TestBed.configureTestingModule({ providers: [PageViewerNonMekRuntimeService,
                { provide: DialogsService, useValue: dialogs },
                { provide: LoggerService, useValue: { warn: () => {} } },
                { provide: UnitNameService, useValue: { applyToRecordSheet: () => {} } },
                PageViewerOverlayService,
                ...[ForcePilotEditorService, OptionsService, OverlayManagerService,
                    PickerFactoryService, ToastService, PageViewerZoomPanService].map(provide => ({ provide, useValue: {} })),
            ] });
            const member = { kind: 'cbt', id: 'tank', entity, nonMekRecordSheetSnapshot: () => snapshot,
                force: { readOnly: () => readOnly, getEquipmentPanelSnapshot: () => null,
                    changed: new Subject(), sessionChanged: new Subject(),
                    getUnitSnapshot: () => ({ ruleset, state: { ammo: new Map([[ammoId, {}]]) }, query: { ammoHotLoaded } }),
                },
            } as unknown as CBTForceMember;
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            drawClusterHitsReference(svg, { x: 0, y: 0, width: 200, height: 180 }, [2]);
            const service = TestBed.inject(PageViewerNonMekRuntimeService);
            expect(service.bind(member, svg)).toBeTrue();
            const click = () => svg.querySelector('text')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            click();
            expect(dialogs.createDialog).toHaveBeenCalledOnceWith(ClusterTableDialogComponent, {
                data: { unit: entity, gameRules: gameRulesFor(ruleset), hasHotLoadedAmmo: true },
            });
            expect(ammoHotLoaded).toHaveBeenCalledWith(ammoId);
            ammoHotLoaded.and.returnValue(false);
            click();
            expect(dialogs.createDialog.calls.mostRecent().args[1].data.hasHotLoadedAmmo).toBeFalse();
            service.handle(member, { kind: 'reference-table', context: { ...snapshot.editContext, owner: {} } }, new MouseEvent('click'));
            expect(dialogs.createDialog).toHaveBeenCalledTimes(2);
            service.clear();
            click();
            expect(dialogs.createDialog).toHaveBeenCalledTimes(2);
        });
    }

    for (const [Family, field, expectedPiloting] of [
        [TestAeroSpaceFighterEntity, 'aeroGunnery', 3],
        [TestVtolEntity, 'gunnery', 6],
        [TestInfantryEntity, 'gunnery', 8],
        [TestInfantryEntity, 'piloting', 6],
        [TestBattleArmorEntity, 'gunnery', 5],
        [TestBattleArmorEntity, 'piloting', 6],
    ] as const) {
        it(`${Family.name} edits only ${field} when clicking the digit on the generated sheet`, async () => {
            const entity = new Family();
            if (field === 'piloting') {
                addTestEquipmentWithFlags(entity, entity instanceof TestInfantryEntity ? 'F_ANTI_MEK_GEAR' : 'F_MAGNETIC_CLAMP');
            }
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
            entity.uuid.set(uuid);
            const unit = createNonMekUnit(entity, { instanceId: 'unit', uuid,
                scenario: { id: 'test' }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
            const profile = { positions: unit.getCrewAssignment().positions.map(row => ({
                ...row, gunnery: 2, piloting: 6, aeroGunnery: 5, aeroPiloting: 3,
            })) };
            const snapshot = { ...projectNonMekRecordSheet(entity, unit.getIndex(), unit.snapshot(), unit.ruleset(), queryNonMekRuntime({ ...unit.mechanics(), crewAssignment: profile }, unit.snapshot()), 0, 0),
                editContext: { owner: unit, state: unit.snapshot() } };
            const picker = jasmine.createSpy('createChoicePicker').and.returnValue({ destroy: () => {} });
            TestBed.configureTestingModule({ providers: [PageViewerNonMekRuntimeService,
                { provide: PickerFactoryService, useValue: { createChoicePicker: picker } },
                { provide: OptionsService, useValue: { options: () => ({}) } },
                { provide: PageViewerZoomPanService, useValue: { cancelGesture: () => {} } },
                PageViewerOverlayService,
                { provide: LoggerService, useValue: { warn: () => {} } },
                { provide: UnitNameService, useValue: { applyToRecordSheet: () => {} } },
                ...[DialogsService, ForcePilotEditorService,
                    OverlayManagerService, ToastService].map(provide => ({ provide, useValue: {} })),
            ] });
            const replace = jasmine.createSpy('replaceUnitCrewProfile').and.resolveTo(profile);
            const member = { kind: 'cbt', id: 'unit', entity, nonMekRecordSheetSnapshot: () => snapshot,
                force: { readOnly: () => false, getEquipmentPanelSnapshot: () => null,
                    changed: new Subject(), sessionChanged: new Subject(),
                    getUnitCrewProfile: () => profile, replaceUnitCrewProfile: replace,
                    getUnitSnapshot: () => ({ editContext: snapshot.editContext }) } } as unknown as CBTForceMember;
            const service = TestBed.inject(PageViewerNonMekRuntimeService);
            const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: unit.ruleset(), format: 'auto' });
            svg.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:9999';
            document.body.append(svg);
            const clickDigit = (skill: string) => {
                const rect = svg.getElementById(skill + 'Skill0')!.getBoundingClientRect();
                document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)!
                    .dispatchEvent(new MouseEvent('click', { bubbles: true }));
            };
            try {
                expect(service.bind(member, svg)).toBeTrue();
                if (entity.unitType() === 'Infantry' && field === 'gunnery') {
                    clickDigit('piloting');
                    expect(picker).not.toHaveBeenCalled();
                    expect(svg.querySelector('.crewSkillButton[skill="piloting"]')).toBeNull();
                }
                clickDigit(field === 'piloting' ? 'piloting' : 'gunnery');
                expect(picker).toHaveBeenCalledTimes(1);
                const config = picker.calls.mostRecent().args[0] as ChoicePickerConfig;
                expect(config.selected).toBe(profile.positions[0][field]);
                if (field === 'piloting') expect(config.title).toBe("Anti-'Mech");
                config.onPick({ label: '1', value: 1 });
                await Promise.resolve();
                expect(replace.calls.mostRecent().args[1][0]).toEqual({ ...profile.positions[0], [field]: 1 });
                expect(snapshot.crew[0].piloting).toBe(expectedPiloting);
            } finally {
                service.clear();
                svg.remove();
            }
        });
    }
    it('sets and clears movement through the owning runtime and rejects a stale sheet interaction', async () => {
        const entity = new TestTankEntity();
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        entity.originalWalkMP.set(5);
        const unit = createNonMekUnit(entity, { instanceId: 'tank', uuid,
            scenario: { id: 'megamek', options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const context = () => ({ owner: unit, state: unit.snapshot() });
        const snapshot = () => ({
            ...projectNonMekRecordSheet(entity, unit.getIndex(), unit.snapshot(), unit.ruleset(), unit.query(), 0, 0),
            editContext: context(),
        });
        TestBed.configureTestingModule({ providers: [PageViewerNonMekRuntimeService,
            PageViewerOverlayService,
            ...[LoggerService, UnitNameService, DialogsService, ForcePilotEditorService, OptionsService,
                OverlayManagerService, PickerFactoryService, ToastService, PageViewerZoomPanService,
            ].map(provide => ({ provide, useValue: {} })),
        ] });
        const dispatch = jasmine.createSpy().and.callFake(async (_id, command) => unit.dispatch(command));
        const member = { kind: 'cbt', id: 'tank', entity, nonMekRecordSheetSnapshot: snapshot,
            force: { dispatchUnitCommand: dispatch, getUnitSnapshot: () => ({
                entity, index: unit.getIndex(), state: unit.snapshot(), ruleset: unit.ruleset(),
                crewAssignment: unit.getCrewAssignment(), editContext: context(),
            }) },
        } as unknown as CBTForceMember;
        const service = TestBed.inject(PageViewerNonMekRuntimeService);
        const initial = context();
        service.handle(member, { kind: 'movement', mode: 'walk', context: initial }, new Event('click'));
        await Promise.resolve();
        expect(unit.snapshot().turn.movement?.mode).toBe('walk');
        expect(dispatch.calls.mostRecent().args[2]).toBe(initial);
        service.handle(member, { kind: 'movement', mode: 'walk', context: context() }, new Event('click'));
        await Promise.resolve();
        expect(unit.snapshot().turn.movement).toBeNull();
        service.handle(member, { kind: 'movement', mode: 'run', context: initial }, new Event('click'));
        await Promise.resolve();
        expect(dispatch).toHaveBeenCalledTimes(2);
    });

    for (const readOnly of [false, true]) {
        it(`owns the gate on every live page, including read-only page navigation, when readOnly=${readOnly}`, () => {
            const entity = new TestTankEntity();
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
            entity.uuid.set(uuid);
            const unit = createNonMekUnit(entity, { instanceId: 'tank', uuid,
                scenario: { id: 'megamek', options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
            const snapshot = {
                ...projectNonMekRecordSheet(entity, unit.getIndex(), unit.snapshot(), unit.ruleset(), unit.query(), 0, 0),
                editContext: { owner: unit, state: unit.snapshot() },
            };
            TestBed.configureTestingModule({ providers: [
                PageViewerNonMekRuntimeService,
                { provide: LoggerService, useValue: { warn: () => {} } },
                { provide: UnitNameService, useValue: { applyToRecordSheet: () => {} } },
                PageViewerOverlayService,
                ...[DialogsService, ForcePilotEditorService, OptionsService,
                    OverlayManagerService, PickerFactoryService, ToastService, PageViewerZoomPanService,
                ].map(provide => ({ provide, useValue: {} })),
            ] });
            const service = TestBed.inject(PageViewerNonMekRuntimeService);
            const member = {
                kind: 'cbt', id: 'tank', entity, nonMekRecordSheetSnapshot: () => snapshot, recordSheets: () => pages,
                force: { readOnly: () => readOnly, getEquipmentPanelSnapshot: () => null,
                    changed: new Subject(), sessionChanged: new Subject() },
            } as unknown as CBTForceMember;
            const pages = [0, 1].map(() => document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
            for (const page of pages) {
                page.innerHTML = '<g class="record-sheet-page-flip-control interactive" tabindex="0"></g>';
                expect(page.classList.contains('interactive-sheet')).toBeFalse();
                expect(service.bind(member, page)).toBeTrue();
                expect(page.classList.contains('interactive-sheet')).toBeTrue();
                expect(page.classList.contains('read-only')).toBe(readOnly);
                expect(page.querySelector('.record-sheet-page-flip-control')!.getAttribute('tabindex')).toBe('0');
            }
            service.cleanupUnused(new Set(['tank']));
            expect(pages.every(page => page.classList.contains('interactive-sheet'))).toBeTrue();
            service.clear();
            expect(pages.every(page => !page.classList.contains('interactive-sheet'))).toBeTrue();
        });
    }
});

describe('PageViewerNonMekRuntimeService ammo loadout navigation', () => {
    it('opens the ammo loadout for the current sheet and rejects a stale interaction', () => {
        const overlays = jasmine.createSpyObj<PageViewerOverlayService>('PageViewerOverlayService', ['openAmmoLoadoutDialog']);
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: PageViewerOverlayService, useValue: overlays },
            ...[
                DialogsService, ForcePilotEditorService, LoggerService, OptionsService,
                OverlayManagerService, PickerFactoryService, ToastService, UnitNameService, PageViewerZoomPanService,
            ].map(provide => ({ provide, useValue: {} })),
        ] });
        const service = TestBed.inject(PageViewerNonMekRuntimeService);
        const context = { owner: {}, state: createPristineNonMekUnitState(new TestTankEntity()) };
        const member = {
            id: 'tank-1',
            nonMekRecordSheetSnapshot: () => ({ stateRevision: 3, editContext: context }),
        } as unknown as CBTForceMember;
        const event = new MouseEvent('click');

        service.handle(member, { kind: 'open-ammo-loadout', context }, event);
        expect(overlays.openAmmoLoadoutDialog).toHaveBeenCalledOnceWith('tank-1', event);
        service.handle(member, { kind: 'open-ammo-loadout', context: { ...context, owner: {} } }, event);
        expect(overlays.openAmmoLoadoutDialog).toHaveBeenCalledTimes(1);
    });
});

describe('PageViewerNonMekRuntimeService random hits', () => {
    let config: DirectionalPickerConfig;
    let destroy: jasmine.Spy;

    beforeEach(() => {
        destroy = jasmine.createSpy('destroy');
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: OptionsService, useValue: { options: () => ({ colorScheme: 'day' }) } },
            { provide: PickerFactoryService, useValue: {
                createDirectionalPicker: (value: DirectionalPickerConfig) => {
                    config = value;
                    return { destroy };
                },
            } },
            { provide: PageViewerZoomPanService, useValue: { cancelGesture: () => undefined } },
            PageViewerOverlayService,
            ...[
                DialogsService, ForcePilotEditorService, LoggerService,
                OverlayManagerService, ToastService, UnitNameService,
            ].map(provide => ({ provide, useValue: {} })),
        ] });
    });

    it('rolls a current vehicle hit, highlights its location, and discards stale picker results', () => {
        const entity = new TestTankEntity();
        const originalContext = { owner: {}, state: createPristineNonMekUnitState(entity) };
        let context = originalContext;
        const service = TestBed.inject(PageViewerNonMekRuntimeService);
        const member = { id: 'tank', entity, nonMekRecordSheetSnapshot: () => ({
            editContext: context, locations: [{ code: 'Front', sheetCode: 'FR' }],
        }) } as unknown as CBTForceMember;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.innerHTML = '<g data-mekbay-random-hit="1"></g><g data-mekbay-paperdoll="1" data-type="armor">'
            + '<path class="unitLocation armor" data-loc="FR"></path></g>';
        const button = svg.querySelector<SVGElement>('[data-mekbay-random-hit]')!;
        spyOn(Math, 'random').and.returnValue(0.4);
        service.handle(member, { kind: 'random-hit', element: button, context }, new PointerEvent('pointerdown'));
        expect(button.classList.contains('picker-active')).toBeTrue();
        config.onPick({ label: 'Front', value: 'front' });
        expect(destroy).toHaveBeenCalledTimes(1);
        expect(button.classList.contains('picker-active')).toBeFalse();
        expect(svg.querySelector('.unitLocation')?.classList.contains('random-hit-location-highlight')).toBeTrue();
        expect(svg.querySelector('.mek-random-hit-result-location')?.textContent).toBe('FR');
        expect(svg.querySelector('.mek-random-hit-result-warning')).toBeNull();
        service.clear();
        expect(svg.querySelector('.mek-random-hit-result')).toBeNull();

        service.handle(member, { kind: 'random-hit', element: button, context }, new PointerEvent('pointerdown'));
        context = { ...originalContext, owner: {} };
        config.onPick({ label: 'Front', value: 'front' });
        expect(svg.querySelector('.random-hit-location-highlight')).toBeNull();
        expect(svg.querySelector('.mek-random-hit-result')).toBeNull();
        service.clear();
    });

    for (const [Family, arc, dice, expected] of [
        [TestTankEntity, 'front', [1, 1], ['THROUGH ARMOR', 'CRITICAL HIT CHECK']],
        [TestTankEntity, 'left', [4, 4], ['CRITICAL HIT CHECK']],
        [TestTankEntity, 'front', [1, 2], ['MOTIVE DAMAGE']],
        [TestVtolEntity, 'front', [1, 2], ['ROTOR HIT']],
        [TestVtolEntity, 'front', [6, 6], ['ROTOR HIT', 'CRITICAL HIT CHECK']],
        [TestSupportVtolEntity, 'rear', [5, 5], ['ROTOR HIT']],
        [TestAeroSpaceFighterEntity, 'front', [3, 3], ['POTENTIAL CRITICAL', 'AVIONICS']],
        [TestSmallCraftEntity, 'rear', [4, 4], ['POTENTIAL CRITICAL', 'DOCKING COLLAR']],
        [TestDropShipEntity, 'rear', [1, 1], ['POTENTIAL CRITICAL', 'LIFE SUPPORT']],
        [TestWarShipEntity, 'rear', [1, 1], ['POTENTIAL CRITICAL', 'FUEL']],
        [TestWarShipEntity, 'left', [3, 4], ['POTENTIAL CRITICAL', 'BROADSIDE WEAPON']],
        [TestJumpShipEntity, 'front', [6, 6], ['POTENTIAL CRITICAL', 'K-F DRIVE']],
        [TestJumpShipEntity, 'left', [3, 4], ['POTENTIAL CRITICAL', 'AFT-SIDE WEAPON']],
        [TestSpaceStationEntity, 'front', [3, 3], ['POTENTIAL CRITICAL', 'CIC']],
        [TestSpaceStationEntity, 'right', [3, 4], ['POTENTIAL CRITICAL', 'AFT-SIDE WEAPON']],
        [TestSpaceStationEntity, 'right', [4, 4], ['POTENTIAL CRITICAL', 'GRAV DECK']],
    ] as const) {
        it(`shows ${expected.join(' / ')} on the generated ${Family.name} sheet`, async () => {
            const entity = new Family();
            const context = { owner: {}, state: createPristineNonMekUnitState(entity) };
            const member = { id: 'unit', entity, nonMekRecordSheetSnapshot: () => ({
                editContext: context, locations: entity.damageLocations(),
            }) } as unknown as CBTForceMember;
            const service = TestBed.inject(PageViewerNonMekRuntimeService);
            const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: TOTAL_WARFARE_RULESET, format: 'auto' });
            svg.classList.add('mekbay-sheet', 'interactive-sheet');
            document.body.append(svg);
            try {
                const button = svg.querySelector<SVGElement>('[data-mekbay-random-hit]')!;
                const random = spyOn(Math, 'random').and.returnValues(...dice.map(value => (value - 0.5) / 6));
                service.handle(member, { kind: 'random-hit', element: button, context }, new PointerEvent('pointerdown'));
                config.onPick({ label: arc, value: arc });
                expect(random).toHaveBeenCalledTimes(2);
                expect(svg.querySelector('.mek-random-hit-result-location')).not.toBeNull();
                const warning = svg.querySelector<SVGTextElement>('.mek-random-hit-result-warning')!;
                const lines = [...warning.querySelectorAll('tspan')];
                expect(lines.map(line => line.textContent)).toEqual([...expected]);
                expect(getComputedStyle(warning).fill).toBe('rgb(255, 0, 0)');
                expect(getComputedStyle(lines[0]).pointerEvents).not.toBe('none');
                const armor = svg.querySelector<SVGGElement>('[data-mekbay-paperdoll][data-type="armor"]')!;
                expect(warning.getBBox().width).toBeLessThanOrEqual(Number(armor.dataset['artWidth']));
                if (lines.length === 2) {
                    expect(lines[1].getBBox().y - lines[0].getBBox().y).toBeGreaterThan(20);
                }
                lines[0].dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
                expect(svg.querySelector('.mek-random-hit-result')).toBeNull();
            } finally {
                service.clear();
                svg.remove();
            }
        });
    }
});

describe('PageViewerNonMekRuntimeService async heat edits', () => {
    function setup(trackPhaseAndTurn: boolean) {
        const closed = new Subject<number>();
        const dialogs = { createDialog: jasmine.createSpy('createDialog').and.returnValue({ closed }) };
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({ accepted: true, changed: true });
        const context = { owner: {}, state: createPristineNonMekUnitState(new TestTankEntity()) };
        let currentContext = context;
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: DialogsService, useValue: dialogs },
            { provide: OptionsService, useValue: { options: () => ({ trackPhaseAndTurn }) } },
            PageViewerOverlayService,
            ...[
                ForcePilotEditorService, LoggerService,
                OverlayManagerService, PickerFactoryService, ToastService, UnitNameService, PageViewerZoomPanService,
            ].map(provide => ({ provide, useValue: {} })),
        ] });
        const member = {
            id: 'aero-1',
            force: { dispatchUnitCommand: dispatch },
            nonMekRecordSheetSnapshot: () => ({
                editContext: currentContext,
                heat: { tracked: true, current: 0, pending: null },
            }),
        } as unknown as CBTForceMember;
        TestBed.inject(PageViewerNonMekRuntimeService).handle(
            member, { kind: 'heat-overflow', context }, new MouseEvent('click'),
        );
        expect(dialogs.createDialog).toHaveBeenCalledTimes(1);
        return { closed, dispatch, context, replaceOwner: () => { currentContext = { ...context, owner: {} }; } };
    }

    it('keeps pending heat and the source context when a dialog completes', async () => {
        const { closed, dispatch, context } = setup(true);
        closed.next(40);
        await new Promise(resolve => setTimeout(resolve));
        expect(dispatch).toHaveBeenCalledOnceWith('aero-1', { type: 'set-pending-heat', heat: 40 }, context);
    });

    it('still requires Apply when phase tracking is disabled', async () => {
        const { closed, dispatch, context } = setup(false);
        closed.next(40);
        await new Promise(resolve => setTimeout(resolve));
        expect(dispatch).toHaveBeenCalledOnceWith('aero-1', { type: 'set-pending-heat', heat: 40 }, context);
    });

    it('discards a dialog result after same-revision owner replacement', async () => {
        const { closed, dispatch, replaceOwner } = setup(true);
        replaceOwner();
        closed.next(40);
        await new Promise(resolve => setTimeout(resolve));
        expect(dispatch).not.toHaveBeenCalled();
    });
});

describe('PageViewerNonMekRuntimeService Elevation picker', () => {
    it('lists Elevations 0 to 20, and its last choice asks for a higher one', async () => {
        const closed = new Subject<number>();
        const dialogs = { createDialog: jasmine.createSpy('createDialog').and.returnValue({ closed }) };
        const picker = jasmine.createSpy('createChoicePicker').and.returnValue({ destroy: () => {} });
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({ accepted: true, changed: true });
        const context = { owner: {}, state: createPristineNonMekUnitState(new TestVtolEntity()) };
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: DialogsService, useValue: dialogs },
            { provide: PickerFactoryService, useValue: { createChoicePicker: picker } },
            { provide: OptionsService, useValue: { options: () => ({}) } },
            { provide: PageViewerZoomPanService, useValue: { cancelGesture: () => {} } },
            PageViewerOverlayService,
            ...[ForcePilotEditorService, LoggerService, OverlayManagerService, ToastService, UnitNameService]
                .map(provide => ({ provide, useValue: {} })),
        ] });
        const member = {
            id: 'vtol-1',
            force: { dispatchUnitCommand: dispatch },
            nonMekRecordSheetSnapshot: () => ({
                editContext: context, elevation: 3, elevationRecord: [{ turn: 1, value: 3 }], currentTurn: 1,
            }),
        } as unknown as CBTForceMember;
        TestBed.inject(PageViewerNonMekRuntimeService).handle(member, { kind: 'elevation', context }, new MouseEvent('click'));

        const config = picker.calls.mostRecent().args[0] as ChoicePickerConfig;
        expect(config.values.map(choice => choice.label))
            .toEqual([...Array.from({ length: 21 }, (_, value) => String(value)), '...']);
        config.onPick(config.values.at(-1)!);
        expect(dialogs.createDialog).toHaveBeenCalledTimes(1);
        closed.next(35);
        await new Promise(resolve => setTimeout(resolve));
        expect(dispatch).toHaveBeenCalledOnceWith('vtol-1', { type: 'set-elevation', elevation: 35 }, context);
    });
});

describe('PageViewerNonMekRuntimeService velocity record picker', () => {
    it('picks from a vertical list whatever the picker style', () => {
        const picker = jasmine.createSpy('createChoicePicker').and.returnValue({ destroy: () => {} });
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({ accepted: true, changed: true });
        const context = { owner: {}, state: createPristineNonMekUnitState(new TestAeroSpaceFighterEntity()) };
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: PickerFactoryService, useValue: { createChoicePicker: picker } },
            { provide: OptionsService, useValue: { options: () => ({ pickerStyle: 'default' }) } },
            { provide: PageViewerZoomPanService, useValue: { cancelGesture: () => {} } },
            PageViewerOverlayService,
            ...[DialogsService, ForcePilotEditorService, LoggerService, OverlayManagerService, ToastService, UnitNameService]
                .map(provide => ({ provide, useValue: {} })),
        ] });
        const member = {
            id: 'asf-1',
            entity: { motiveType: () => 'Aerodyne' },
            force: { dispatchUnitCommand: dispatch },
            nonMekRecordSheetSnapshot: () => ({ editContext: context, velocityRecord: [{ turn: 1, field: 'velocity', value: 3 }] }),
        } as unknown as CBTForceMember;
        TestBed.inject(PageViewerNonMekRuntimeService).handle(member,
            { kind: 'velocity-record', turn: 2, field: 'velocity', context }, new MouseEvent('click'));

        const config = picker.calls.mostRecent().args[0] as ChoicePickerConfig;
        expect(config.style).toBe('linear');
        expect(config.horizontal).toBeFalse();
        expect(config.selected).toBe(3);
        expect(config.values.map(choice => choice.value)).toEqual(Array.from({ length: 31 }, (_, value) => value));
        config.onPick({ label: '4', value: 4 });
        expect(dispatch).toHaveBeenCalledOnceWith('asf-1', { type: 'set-velocity-record', turn: 2, field: 'velocity', value: 4 }, context);
    });
});

describe('PageViewerNonMekRuntimeService aggregate infantry edits', () => {
    function select(maximum: number, committed: number, preview: number, strength: number, pending: boolean) {
        const context = { owner: {}, state: createPristineNonMekUnitState(new TestInfantryEntity()) };
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({ accepted: true, changed: true, state: context.state });
        TestBed.configureTestingModule({ providers: [
            PageViewerNonMekRuntimeService,
            { provide: OptionsService, useValue: { options: () => ({ trackPhaseAndTurn: pending }) } },
            { provide: ToastService, useValue: { showToast: () => undefined } },
            PageViewerOverlayService,
            ...[
                DialogsService, ForcePilotEditorService, LoggerService,
                OverlayManagerService, PickerFactoryService, UnitNameService, PageViewerZoomPanService,
            ].map(provide => ({ provide, useValue: {} })),
        ] });
        const locationId = asLocationId('infantry');
        const member = {
            id: 'infantry-1',
            force: { dispatchUnitCommand: dispatch },
            nonMekRecordSheetSnapshot: () => ({
                editContext: context,
                locations: [{ locationId, maximumInternal: maximum, remainingInternal: committed,
                    previewRemainingInternal: preview, code: 'Infantry', armor: [] }],
            }),
        } as unknown as CBTForceMember;
        TestBed.inject(PageViewerNonMekRuntimeService).handle(member, {
            kind: 'infantry-strength', locationId, context,
            strength,
        }, new MouseEvent('click'));
        return { dispatch, context, locationId };
    }

    it('uses committed strength when phase tracking is disabled despite a pending preview', () => {
        const { dispatch, context, locationId } = select(30, 30, 25, 28, false);
        expect(dispatch).toHaveBeenCalledOnceWith('infantry-1', {
            type: 'damage-internal', locationId, amount: 3, target: 'committed',
        }, context);
    });

    it('hits the last committed active point instead of treating the pending preview as already damaged', () => {
        const { dispatch, context, locationId } = select(30, 28, 25, 28, false);
        expect(dispatch).toHaveBeenCalledOnceWith('infantry-1', {
            type: 'damage-internal', locationId, amount: 1, target: 'committed',
        }, context);
    });

    it('uses the pending perspective to repair the same aggregate selection', () => {
        const { dispatch, context, locationId } = select(30, 30, 25, 28, true);
        expect(dispatch).toHaveBeenCalledOnceWith('infantry-1', {
            type: 'repair-internal', locationId, amount: 3, target: 'pending',
        }, context);
    });

    it('can remove one troop at the thirty-troop limit', () => {
        const { dispatch, context, locationId } = select(30, 30, 30, 30, false);
        expect(dispatch).toHaveBeenCalledOnceWith('infantry-1', {
            type: 'damage-internal', locationId, amount: 1, target: 'committed',
        }, context);
    });

    it('can remove the last troop exactly', () => {
        const { dispatch, context, locationId } = select(30, 1, 1, 1, false);
        expect(dispatch).toHaveBeenCalledOnceWith('infantry-1', {
            type: 'damage-internal', locationId, amount: 1, target: 'committed',
        }, context);
    });

    for (const strength of [0, 31, 1.5]) {
        it(`rejects invalid strength selection ${strength}`, () => {
            expect(select(30, 30, 30, strength, false).dispatch).not.toHaveBeenCalled();
        });
    }
});

describe('PageViewerNonMekRuntimeService crew state command', () => {
    it('maps the non-Mek stunned label to canonical unconscious state', () => {
        expect(nonMekCrewStateCommand(
            position('healthy'),
            ['stunned'],
            'stunned',
        )).toEqual({
            type: 'set-crew-state',
            
            positionId: CREW_ID,
            wounds: 0,
            unconscious: true,
            ejected: false,
        });

        expect(nonMekCrewStateCommand(
            position('stunned'),
            ['stunned'],
            'stunned',
        )).toEqual(jasmine.objectContaining({
            unconscious: false,
            ejected: false,
        }));
    });

    it('keeps vehicle killed/stunned controls and rejects display-only states', () => {
        expect(nonMekCrewStateCommand(
            position('healthy'),
            ['killed', 'stunned'],
            'killed',
        )).toEqual(jasmine.objectContaining({ dead: true, unconscious: false }));
        expect(nonMekCrewStateCommand(
            position('dead'),
            ['unconscious'],
            'dead',
        )).toBeNull();
    });
});

const CREW_ID = asCrewPositionId('crew:0');

function position(effectiveState: NonMekRecordSheetCrewPosition['effectiveState']): NonMekRecordSheetCrewPosition {
    return Object.freeze({
        positionId: CREW_ID,
        occurrence: 0,
        name: 'Crew 1',
        gunnery: 4,
        piloting: 5,
        state: Object.freeze({
            wounds: effectiveState === 'dead' || effectiveState === 'killed' ? 6 : 0,
            unconscious: effectiveState === 'unconscious' || effectiveState === 'stunned',
            ejected: false,
            ...(effectiveState === 'dead' || effectiveState === 'killed'
                ? { dead: true as const }
                : {}),
        }),
        effectiveState,
    });
}

describe('Battle Armor trooper damage picker', () => {
    const locationId = asLocationId('trooper-1');
    const faceId = asArmorFaceId(`armor:${locationId}:front`);
    const armor = { kind: 'armor' as const, faceId, locationId, context: createUnitEditContextFixture()(1) };
    // One internal pip and three armor pips, as on a Battle Armor trooper row.
    const trooper = (armorRemaining: number, internalRemaining: number, combinedPips = true) => ({
        locations: [{
            locationId, code: 'Trooper 1', sheetCode: 'T1', combinedPips,
            maximumInternal: 1, remainingInternal: internalRemaining, previewRemainingInternal: internalRemaining,
            armor: [{ faceId, locationId, face: 'front', maximum: 3,
                remaining: armorRemaining, previewRemaining: armorRemaining }],
        }],
    }) as unknown as NonMekRecordSheetSnapshot;
    const parts = (snapshot: NonMekRecordSheetSnapshot, delta: number) =>
        nonMekDamageParts(armor, snapshot, delta, false).map(part => [part.interaction.kind, part.delta]);

    it('lets the single trooper picker repair internal structure as well as armor', () => {
        expect(nonMekDamagePickerRange(armor, trooper(0, 0), false))
            .toEqual(jasmine.objectContaining({ min: -4, max: 0, threshold: 0 }));
        expect(nonMekDamagePickerRange(armor, trooper(2, 1), false))
            .toEqual(jasmine.objectContaining({ min: -1, max: 3, threshold: 2 }));
        // Other units keep repairing armor only from their armor picker.
        expect(nonMekDamagePickerRange(armor, trooper(0, 0, false), false).min).toBe(-3);
    });

    it('damages armor before internal structure and repairs internal structure before armor', () => {
        expect(parts(trooper(2, 1), 3)).toEqual([['armor', 2], ['internal', 1]]);
        expect(parts(trooper(0, 0), -2)).toEqual([['internal', -1], ['armor', -1]]);
        expect(parts(trooper(0, 0), -1)).toEqual([['internal', -1]]);
        expect(parts(trooper(1, 1), -2)).toEqual([['armor', -2]]);
        expect(parts(trooper(0, 0, false), -2)).toEqual([['armor', -2]]);
        // Damage beyond the location's remaining structure is not applied there.
        expect(parts(trooper(2, 1), 20)).toEqual([['armor', 2], ['internal', 1]]);
    });
});
