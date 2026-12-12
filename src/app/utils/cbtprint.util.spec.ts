// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestAeroSpaceFighterEntity, TestBattleArmorEntity, TestBipedMekEntity, TestInfantryEntity, TestProtoMekEntity, TestTankEntity } from '../models/entity/testing/test-entities';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import { addTestEquipment } from '../models/entity/testing/test-mounted-equipment';
import { WeaponEquipment } from '../models/equipment.model';
import { componentIdForMount } from '../models/runtime/unit-runtime-index';
import { renderRecordSheetCrewName } from '../components/page-viewer/record-sheet-dom';
import { CBTForce } from '../models/cbt-force.model';
import type { CBTForceBattleValueBreakdown } from '../models/cbt-force-battle-value';
import { CORE_2026_RULESET, TOTAL_WARFARE_RULESET } from '../models/cbt-ruleset.model';
import { CBTForceMember } from '../models/force-member.model';
import { DEFAULT_PRINT_OPTIONS } from '../models/print-options.model';
import { createNonMekUnit } from '../models/runtime/cbt-non-mek-unit';
import { projectNonMekRecordSheet } from '../models/runtime/non-mek-record-sheet';
import { fixtureScenario, loadCBTForceFixture } from '../models/runtime/testing/cbt-force-fixture';
import { createNonMekRuntimeForTest } from '../models/runtime/testing/unit-runtime-owner-fixture';
import { createDirectMekRuntimeFixture } from '../models/runtime/testing/direct-mek-runtime-fixture';
import { isCBTNonMekUnit, type CBTUnit } from '../models/runtime/cbt-unit';
import { asUnitUuid } from '../services/unit-catalog/unit-catalog.types';
import type { RecordSheetSourceService } from '../services/record-sheet-source.service';
import { CBTPrintUtil } from './cbtprint.util';
import { RecordSheetSvgGenerator } from './sheets/record-sheet-svg-generator';
import { recordSheetLayoutProfile } from './sheets/layouts/record-sheet-layout-resolver';
import { recordSheetPageProfile } from './sheets/record-sheet-layout';
import { formatWholeNumber } from './sheets/record-sheet-svg-rendering';

/** A force-adjusted BV with no TAG, C3, stores or skill share. */
function battleValueBreakdown(adjusted: number): CBTForceBattleValueBreakdown {
    return { base: adjusted, tag: 0, c3: 0, externalStores: 0, skills: 0, adjustedPreSkill: adjusted, adjusted };
}

describe('bulk record sheet pagination and printing', () => {
    afterEach(() => window.dispatchEvent(new Event('afterprint')));

    for (const printPilotData of [true, false]) {
        for (const name of ['', 'Morgan']) {
            it(`shows only missing-field blanks with pilot data ${printPilotData} and name "${name}"`, async () => {
                const svg = await RecordSheetSvgGenerator.generate(new TestBipedMekEntity(), { ruleset: 'total-warfare' });
                renderRecordSheetCrewName(svg, 0, name);
                document.body.appendChild(svg);
                try {
                    const skills = [...svg.querySelectorAll('.skillValue')];
                    const blanks = [...svg.querySelectorAll('.skillBlank')];
                    expect(skills.length).toBe(2);
                    expect(blanks.length).toBe(2);
                    for (const blank of blanks) expect(getComputedStyle(blank).display).toBe('none');
                    (CBTPrintUtil as unknown as { applyPilotDataPrintOption: (svg: SVGSVGElement, show: boolean) => void })
                        .applyPilotDataPrintOption(svg, printPilotData);
                    svg.classList.add('print-preview');
                    for (const skill of skills) expect(getComputedStyle(skill).display === 'none').toBe(!printPilotData);
                    for (const blank of blanks) expect(getComputedStyle(blank).display === 'none').toBe(printPilotData);
                    const showName = printPilotData && name.length > 0;
                    expect(getComputedStyle(svg.getElementById('pilotName0')!).visibility)
                        .toBe(showName ? 'visible' : 'hidden');
                    expect(getComputedStyle(svg.getElementById('blankCrewName0')!).visibility)
                        .toBe(showName ? 'hidden' : 'visible');
                } finally {
                    svg.remove();
                }
            });
        }
    }

    it('retains generated per-trooper battle value when printing without pilot data', async () => {
        const entity = new TestBattleArmorEntity();
        entity.setArmorValue('Squad', 'front', 6);
        const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', pageFormat: 'letter' });
        const bv = svg.getElementById('bv')!;
        const suffix = bv.getAttribute('data-mekbay-bv-suffix');
        expect(suffix).toMatch(/^\/\d+$/);
        (CBTPrintUtil as unknown as { applyPilotDataPrintOption: (svg: SVGSVGElement, show: boolean, bv: number) => void })
            .applyPilotDataPrintOption(svg, false, 123);
        expect(bv.textContent).toBe(`123${suffix}`);
    });

    for (const ruleset of [CORE_2026_RULESET, TOTAL_WARFARE_RULESET]) {
        for (const family of ['Mek', 'Tank'] as const) {
            it(`reprojects clean ${family} movement, crew and BV without changing live ${ruleset} damage`, async () => {
                let unit: CBTUnit;
                if (family === 'Mek') {
                    unit = createDirectMekRuntimeFixture(ruleset).instance;
                } else {
                    const tank = new TestTankEntity();
                    tank.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'));
                    tank.setTonnage(50);
                    tank.originalWalkMP.set(4);
                    unit = createNonMekUnit(tank, { instanceId: 'clean-print-unit', uuid: tank.uuid(),
                        deployment: { id: 'default' }, scenario: fixtureScenario(ruleset), initialStateProfileId: 'pristine-non-mek' });
                }
                const id = unit.instanceId;
                const crewPosition = unit.getCrewAssignment().positions[0];
                const { force } = await loadCBTForceFixture([unit], ruleset);
                const member = force.getCBTMember(id)!;
                const pristineBattleValue = member.pristineBattleValue();
                // Only the force-adjusted totals are stubbed: the force itself picks the clean or the damaged one.
                spyOn(force, 'getUnitBattleValueBreakdown').and.callFake((_id, pristine) => battleValueBreakdown(pristine ? 1200 : 350));
                const source = jasmine.createSpyObj<RecordSheetSourceService>('recordSheets', ['load', 'applyUnitName']);
                source.load.and.callFake(async (loadedEntity, options) => ({
                    svgs: await RecordSheetSvgGenerator.generatePages(loadedEntity, { ...options, ruleset }),
                }));
                const prepare = (clean: boolean) => (CBTPrintUtil as unknown as {
                    createPrintSheets: (member: CBTForceMember, clean: boolean, paper: 'letter', source: RecordSheetSourceService)
                        => Promise<readonly { svg: SVGSVGElement }[]>;
                }).createPrintSheets(member, clean, 'letter', source);
                const pristineSheet = (await prepare(true))[0].svg;
                const pristineWalk = pristineSheet.getElementById('mpWalk')!.textContent;
                expect(Number(pristineWalk)).toBeGreaterThan(0);

                if (family === 'Mek') {
                    expect((await force.dispatchUnitCommand(id, { type: 'set-heat', heat: 15 })).accepted).toBeTrue();
                } else if (isCBTNonMekUnit(unit)) {
                    const track = [...unit.getIndex().damageTracks.values()].find(row => row.system === 'engine')!;
                    expect((await force.dispatchUnitCommand(id, { type: 'damage-track', damageTrackId: track.id,
                        amount: 1, target: 'committed', timestamp: 1 })).accepted).toBeTrue();
                }
                expect((await force.dispatchUnitCommand(id, { type: 'set-crew-state', positionId: crewPosition.positionId,
                    wounds: 2, unconscious: true, ejected: false })).accepted).toBeTrue();
                const damagedState = force.getUnitSnapshot(id)!.state;
                const damagedSheet = (await prepare(false))[0].svg;
                const cleanSheet = (await prepare(true))[0].svg;

                expect(damagedSheet.getElementById('mpWalk')!.textContent).not.toBe(pristineWalk);
                expect(cleanSheet.getElementById('mpWalk')!.textContent).toBe(pristineWalk);
                expect(cleanSheet.getElementById('mpRun')!.textContent)
                    .toBe(pristineSheet.getElementById('mpRun')!.textContent);
                expect(damagedSheet.getElementById('bv')!.textContent).toBe(`350 (${formatWholeNumber(pristineBattleValue)})`);
                expect(cleanSheet.getElementById('bv')!.textContent).toBe(`1,200 (${formatWholeNumber(pristineBattleValue)})`);
                const cleanProjection = family === 'Mek'
                    ? force.getMekRecordSheetSnapshot(id, true)!
                    : force.getNonMekRecordSheetSnapshot(id, true)!;
                expect(cleanProjection.crew[0].state.wounds).toBe(0);
                expect(cleanProjection.crew[0].effectiveState).toBe('healthy');
                expect(cleanProjection.crew[0].gunnery).toBe(crewPosition.gunnery);
                expect(cleanProjection.editContext.state).not.toBe(damagedState);
                expect(force.getUnitSnapshot(id)!.state).toBe(damagedState);
                (CBTPrintUtil as unknown as { applyPilotDataPrintOption: (svg: SVGSVGElement, show: boolean, bv: number) => void })
                    .applyPilotDataPrintOption(cleanSheet, false, 1000);
                expect(cleanSheet.getElementById('bv')!.textContent).toBe('1,000');
            });
        }
    }

    it('prints a grouped inventory in its current state, damaged weapons on a row of their own', async () => {
        const laser = new WeaponEquipment({ id: 'ISMediumLaser', name: 'Medium Laser', type: 'weapon',
            weapon: { heat: 3, damage: 5, ranges: [3, 6, 9] } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [laser.id]: laser }));
        entity.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'));
        entity.setTonnage(50);
        const ids = [0, 1, 2].map(() => componentIdForMount(addTestEquipment(entity, laser, { location: entity.locationOrder[0] })));
        const runtime = createNonMekRuntimeForTest('grouped-print-unit', {
            entity: entity.uuid(), ruleset: CORE_2026_RULESET,
            initialStateProfile: { profileId: 'pristine-non-mek' },
        }, entity, CORE_2026_RULESET);
        expect(runtime.dispatch({ type: 'set-component-status', componentId: ids[2], status: 'destroyed', target: 'committed' })
            .accepted).toBeTrue();
        const force = {
            getEquipmentPanelSnapshot: () => null,
            getUnitSnapshot: () => ({ entity, ruleset: CORE_2026_RULESET }),
            getNonMekRecordSheetSnapshot: () => ({
                ...projectNonMekRecordSheet(entity, runtime.getIndex(), runtime.snapshot(), CORE_2026_RULESET, runtime.query(), 100, 100),
                editContext: { owner: runtime, state: runtime.snapshot() },
            }),
        } as unknown as CBTForce;
        const source = jasmine.createSpyObj<RecordSheetSourceService>('recordSheets', ['load', 'applyUnitName']);
        source.load.and.callFake(async (loadedEntity, options) => ({
            svgs: await RecordSheetSvgGenerator.generatePages(loadedEntity, { ...options, ruleset: CORE_2026_RULESET, groupWeapons: true }),
        }));

        const sheets = await (CBTPrintUtil as unknown as {
            createPrintSheets: (member: CBTForceMember, clean: boolean, paper: 'letter', source: RecordSheetSourceService)
                => Promise<readonly { svg: SVGSVGElement }[]>;
        }).createPrintSheets(new CBTForceMember('grouped-print-unit', force, entity), false, 'letter', source);

        const lasers = [...sheets[0].svg.querySelectorAll('.inventoryEntry')]
            .filter(row => row.querySelector(':scope > .name')?.textContent === 'Medium Laser');
        expect(lasers.map(row => [row.querySelector(':scope > .quantity')?.textContent, row.classList.contains('damaged')]))
            .toEqual([['2', false], ['1', true]]);
    });

    it('prints each weapon\'s hit modifier, * for a variable speed pulse laser, and a clean sheet\'s from its pristine state', async () => {
        const pulse = new WeaponEquipment({ id: 'ISMediumPulseLaser', name: 'Medium Pulse Laser', type: 'weapon',
            stats: { toHitModifier: -2 }, weapon: { heat: 4, damage: 6, ranges: [2, 4, 6] } });
        const variable = new WeaponEquipment({ id: 'ISMediumVSPLaser', name: 'Medium VSP Laser', type: 'weapon',
            stats: { toHitModifier: [-3, -2, -1] }, weapon: { heat: 7, damage: 9, ranges: [2, 5, 9] } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [pulse.id]: pulse, [variable.id]: variable }));
        entity.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'));
        entity.setTonnage(50);
        const pulseId = componentIdForMount(addTestEquipment(entity, pulse, { location: entity.locationOrder[0] }));
        addTestEquipment(entity, variable, { location: entity.locationOrder[0] });
        const unit = createNonMekUnit(entity, { instanceId: 'hit-print-unit', uuid: entity.uuid(), deployment: { id: 'default' },
            scenario: fixtureScenario(CORE_2026_RULESET), initialStateProfileId: 'pristine-non-mek' });
        const { force } = await loadCBTForceFixture([unit], CORE_2026_RULESET);
        const member = force.getCBTMember(unit.instanceId)!;
        const source = jasmine.createSpyObj<RecordSheetSourceService>('recordSheets', ['load', 'applyUnitName']);
        source.load.and.callFake(async (loadedEntity, options) => ({
            svgs: await RecordSheetSvgGenerator.generatePages(loadedEntity, { ...options, ruleset: CORE_2026_RULESET }),
        }));
        const hitModifiers = async (clean: boolean) => {
            const sheets = await (CBTPrintUtil as unknown as {
                createPrintSheets: (member: CBTForceMember, clean: boolean, paper: 'letter', source: RecordSheetSourceService)
                    => Promise<readonly { svg: SVGSVGElement }[]>;
            }).createPrintSheets(member, clean, 'letter', source);
            return Object.fromEntries([...sheets[0].svg.querySelectorAll('.inventoryEntry')].map(row => [
                row.querySelector(':scope > .name')?.textContent,
                row.querySelector(':scope > .hitMod-rect')?.getAttribute('display') === 'block'
                    ? row.querySelector(':scope > .hitMod-text')?.textContent : null,
            ]));
        };

        expect(await hitModifiers(false)).toEqual(jasmine.objectContaining({ 'Medium Pulse Laser': '-2', 'Medium VSP Laser': '*' }));
        expect((await force.dispatchUnitCommand(unit.instanceId,
            { type: 'set-component-status', componentId: pulseId, status: 'destroyed', target: 'committed' })).accepted).toBeTrue();
        expect(await hitModifiers(false)).toEqual(jasmine.objectContaining({ 'Medium Pulse Laser': null, 'Medium VSP Laser': '*' }));
        expect(await hitModifiers(true)).toEqual(jasmine.objectContaining({ 'Medium Pulse Laser': '-2', 'Medium VSP Laser': '*' }));
    });

    for (const [layout, counts, numbers] of [
        ['single', [1, 1, 1], [1, 1]],
        ['grouped', [1, 2], [1, 2]],
        ['mixed', [3], [1, 2]],
    ] as const) {
        it(`prints a tank and two battle armor units with the ${layout} layout`, async () => {
            const units = [new TestTankEntity(), new TestBattleArmorEntity(), new TestBattleArmorEntity()].map((entity, index) => {
                entity.uuid.set(asUnitUuid(`019f6767-0dcb-7bb8-992f-aef08202f5e${index}`));
                if (entity instanceof TestBattleArmorEntity) entity.trooperCount.set(6);
                return createNonMekUnit(entity, {
                    instanceId: `print-${index}`, uuid: entity.uuid(), deployment: { id: 'default' },
                    scenario: fixtureScenario(TOTAL_WARFARE_RULESET), initialStateProfileId: 'pristine-non-mek',
                });
            });
            const { force } = await loadCBTForceFixture(units, TOTAL_WARFARE_RULESET);
            const source = jasmine.createSpyObj<RecordSheetSourceService>('recordSheets', ['load', 'applyUnitName']);
            source.load.and.callFake(async (entity, options) => ({
                svgs: await RecordSheetSvgGenerator.generatePages(entity, { ...options, ruleset: TOTAL_WARFARE_RULESET }),
            }));

            await CBTPrintUtil.multipagePrint(force.getCBTMembers(),
                { ...DEFAULT_PRINT_OPTIONS, recordSheetPageLayout: layout }, source, false);

            const overlay = document.getElementById('record-sheet-print-container')!;
            const pages = [...overlay.querySelectorAll('.record-sheet-print-page > svg')];
            expect(pages.map(page => page.querySelectorAll('.compact-sheet-block').length)).toEqual([...counts]);
            expect(pages[0].textContent?.includes('GROUND COMBAT VEHICLE HIT LOCATION TABLE')).toBe(layout !== 'mixed');
            expect(Array.from(overlay.querySelectorAll('.compact-battle-armor-frame .svg-frame-title'), title => title.textContent))
                .toEqual(numbers.map(number => `BATTLE ARMOR: LEVEL I ${number}`));
        });
    }

    for (const format of ['letter', 'a4'] as const) {
        for (const Factory of [TestAeroSpaceFighterEntity, TestTankEntity]) {
            it(`generates and prints ${Factory.name} using ${format} for both SVG geometry and @page`, async () => {
                const entity = new Factory();
                entity.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'));
                const runtime = createNonMekRuntimeForTest('print-unit', {
                    entity: entity.uuid(), ruleset: CORE_2026_RULESET,
                    initialStateProfile: { profileId: 'pristine-non-mek' },
                }, entity, CORE_2026_RULESET);
                const force = {
                    getEquipmentPanelSnapshot: () => null,
                    getUnitSnapshot: () => ({ entity, ruleset: CORE_2026_RULESET }),
                    getNonMekRecordSheetSnapshot: () => ({
                        ...projectNonMekRecordSheet(entity, runtime.getIndex(), runtime.snapshot(),
                            CORE_2026_RULESET,
                            runtime.query(), 100, 100),
                        editContext: { owner: runtime, state: runtime.snapshot() },
                    }),
                } as unknown as CBTForce;
                const member = new CBTForceMember('print-unit', force, entity);
                const source = jasmine.createSpyObj<RecordSheetSourceService>('recordSheets', ['load', 'applyUnitName']);
                source.load.and.callFake(async (loadedEntity, options) => ({
                    svgs: [await RecordSheetSvgGenerator.generate(loadedEntity, { ruleset: 'total-warfare', ...options })],
                }));
                const options = { ...DEFAULT_PRINT_OPTIONS, paperSize: format };
                const print = spyOn(window, 'print').and.stub();

                await CBTPrintUtil.multipagePrint([member], options, source);

                const profile = recordSheetLayoutProfile(entity, format);
                expect(source.load).toHaveBeenCalledOnceWith(entity, {
                    format: profile.compact ? 'compact' : format, pageFormat: format, ruleset: CORE_2026_RULESET,
                });
                const overlay = document.getElementById('record-sheet-print-container')!;
                const pages = overlay.querySelectorAll(':scope > .record-sheet-print-page > svg');
                const page = recordSheetPageProfile(format);
                expect(pages.length).toBe(1);
                expect(pages[0].getAttribute('viewBox')).toBe(`0 0 ${page.width} ${page.height}`);
                expect(overlay.querySelector(':scope > style')!.textContent)
                    .toContain(`size: ${format === 'a4' ? 'A4' : 'Letter'} portrait`);
                expect(print).toHaveBeenCalledOnceWith();
            });
        }

        for (const [Factory, capacity] of [[TestBattleArmorEntity, 5], [TestInfantryEntity, 4], [TestProtoMekEntity, 5], [TestTankEntity, 2]] as const) {
            it(`prints ${capacity} ${Factory.name} units together on ${format}`, async () => {
                const entity = new Factory();
                if (entity instanceof TestInfantryEntity) entity.squadSize.set(7);
                const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', format: 'compact', pageFormat: format });
                const profile = recordSheetLayoutProfile(entity, format);
                // Isolate runtime binding while exercising the bulk print planner, compositor, and print overlay.
                spyOn(CBTPrintUtil as unknown as { createPrintSheets: () => Promise<unknown[]> }, 'createPrintSheets').and.callFake(async () => [{
                    profile, svg: svg.cloneNode(true), pristineBattleValue: 0,
                }]);
                const options = { ...DEFAULT_PRINT_OPTIONS, paperSize: format, clean: true };
                await CBTPrintUtil.multipagePrint(Array.from({ length: capacity + 1 }, () => ({} as CBTForceMember)),
                    options, {} as RecordSheetSourceService, false);
                const overlay = document.getElementById('record-sheet-print-container')!;
                const pages = [...overlay.querySelectorAll('svg')];
                expect(pages.map(page => page.querySelectorAll('.compact-sheet-block').length)).toEqual([capacity, 1]);
                if (Factory === TestBattleArmorEntity || Factory === TestInfantryEntity) {
                    expect(pages[0].querySelector('[data-mekbay-reference="cluster-hits"]')).toBeNull();
                    expect(pages[1].querySelector('[data-mekbay-reference="cluster-hits"]')).not.toBeNull();
                }
                expect(pages[0].getAttribute('width')).toBe(String(recordSheetPageProfile(format).width));
                expect(pages[0].getAttribute('height')).toBe(String(recordSheetPageProfile(format).height));
                expect(overlay.querySelector(':scope > style')!.textContent).toContain('margin: 0 !important');
                expect(overlay.querySelector(':scope > style')!.textContent).not.toContain('0.16in');
            });
        }
    }
});
