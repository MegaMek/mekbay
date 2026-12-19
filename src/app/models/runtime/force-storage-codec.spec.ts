// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { GameSystem } from '../common.model';
import { MAX_EMBEDDED_CUSTOM_DESIGNS, CustomDesignCapacityError, decompressEmbeddedCustomDesigns } from '../custom-design-policy';
import { forceWithUnit, personnelForUnits } from './testing/force-with-unit';
import type { ASSerializedForce,SerializedCBTForce,SerializedForce } from '../force-serialization';
import { createMekUnit,restoreMekUnit } from './cbt-mek-unit';
import { createNonMekUnit,restoreNonMekUnit } from './cbt-non-mek-unit';
import {
validateSerializedCBTForceV2,
type SerializedCBTUnitV2,
} from './persistence-v2';
import { componentIdForMount } from './unit-runtime-index';
import { componentAutocannonHit } from './component-state-change';

import { TestAeroSpaceFighterEntity,TestInfantryEntity,TestTankEntity } from '../entity/testing/test-entities';
import { addTestEquipment, addTestEquipmentWithFlags } from '../entity/testing/test-mounted-equipment';
import { createTestEquipmentRegistry } from '../entity/testing/test-equipment-registry';
import { WeaponEquipment } from '../equipment.model';
import { encodeNativeEntity } from '../entity/write-entity';
import { isSerializedNonMekUnit,type SerializedNonMekUnit } from './non-mek-unit-persistence';
import {
createDirectMekRuntimeFixture,
createDirectHotLoadedAmmoRuntimeFixture,
createDirectModularArmorRuntimeFixture,
} from './testing/direct-mek-runtime-fixture';

import { asUnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { asComponentId,asCrewPositionId } from '../entity/entity-identifiers';
import { asSourceHashCanary } from '../source-hash-canary';
import {
decodeForceFromStorage as decodeStorageRecord,
encodeForceForStorage as encodeStorageRecord,
} from './force-storage-codec';
import {
CBT_HISTORY_MUTATION_TARGET_CODE,
CBT_UNIT_FIELD,
} from './force-storage-vocabulary';
import { deserializeMekTurnStateV2,serializeMekTurnStateV2 } from './mek-turn-state-v2';
import { serializeUnitCover } from '../unit-cover.model';
import { RUNTIME_HISTORY_MESSAGE } from './runtime-history';
import {
DEFAULT_FORCE_DEPLOYMENT_ID,
DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
} from './unit-state-initializer';

describe('force storage codec', () => {
    it('stores an unfinished volley as remaining groups sharing one damage source', () => {
        const unit = createDirectMekRuntimeFixture('total-warfare').instance.serialize();
        const save = (turn: SerializedCBTUnitV2['turn']) => JSON.stringify(encodeForceForStorage(
            forceWithUnit({ ...unit, turn }, 'volley', 'Volley')));
        const hit = { location: 'LT', rear: false, damage: 2, arc: 'front', throughArmorCritical: false,
            source: { kind: 'weapon', types: ['DE'] } } as const;
        const attack = { target: 'pending', hits: Array.from({ length: 20 }, () => hit) } as const;
        const baseline = save(unit.turn);
        const file = save({ ...unit.turn, weaponAttack: attack });
        const restored = decodeForceFromStorage(JSON.parse(file)).cbt!.units;
        expect(restored.length).toBe(1);
        expect((restored[0]!.unit as SerializedCBTUnitV2).turn.weaponAttack).toEqual(attack);
        expect(file.match(/"kind":"weapon"/g)?.length).toBe(1);
        expect(file.length - baseline.length).toBeLessThan(260);
        expect(baseline).not.toContain('"wa"');
        const sources: import('../rules/armor-damage-rules').DamageSource[] = [
            { kind: 'fall' }, { kind: 'physical' }, { kind: 'physical', infantryCritical: 'leg-attack' },
            { kind: 'physical', infantryCritical: 'swarm-damage' },
            { kind: 'weapon', types: ['DB'], rifle: true, capitalScale: true, rackSize: 10, ammo: 'armor-piercing' },
            { kind: 'weapon', types: ['M'], ammo: 'tandem-charge' }, { kind: 'weapon', types: ['DE'], reEngineered: true, ammo: 'acid' },
        ];
        const mixed = { ...attack, hits: sources.map(source => ({ ...hit, source })) };
        const copy = decodeForceFromStorage(JSON.parse(save({ ...unit.turn, weaponAttack: mixed }))).cbt!.units[0]!.unit as SerializedCBTUnitV2;
        expect(copy.turn.weaponAttack).toEqual(mixed);
    });

    it('stores a converted unit\u2019s mode as one field and nothing for BattleMech mode', () => {
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        const battleMek = fixture.instance.serialize() as SerializedCBTUnitV2;
        const store = (unit: SerializedCBTUnitV2) =>
            JSON.parse(JSON.stringify(encodeForceForStorage(forceWithUnit(unit, 'force:conversion', 'Mode')))) as Record<string, unknown>;
        const load = (stored: unknown) => decodeForceFromStorage(stored).cbt!.units[0].unit as SerializedCBTUnitV2;
        expect('cm' in storedUnitState(store(battleMek))).toBeFalse();

        const stored = store({ ...battleMek, conversionMode: 'fighter' });
        expect(storedUnitState(stored)['cm']).toBe('fighter');
        expect(load(stored).conversionMode).toBe('fighter');
        storedUnitState(stored)['cm'] = 'submarine';
        expect(() => load(stored)).toThrowError(/converted Mek mode/u);
    });

    it('restores water entered before a movement declaration through compact force storage', async () => {
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        fixture.instance.dispatch({ type: 'replace-turn-state', turn: { ...fixture.instance.query().turnState(), cover: 'underwater-depth-2' } });
        const unit = fixture.instance.serialize() as SerializedCBTUnitV2;
        const saved = encodeForceForStorage(forceWithUnit(unit, 'force:water', 'Water'));
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(saved))).cbt!.units[0]!.unit as SerializedCBTUnitV2;
        expect(decoded.movementPsr.undeclaredWaterEntries).toEqual([2]);
        const restored = await restoreMekUnit(decoded, fixture.entity, fixture.identity, {
            profileId: DEFAULT_MEK_INITIAL_STATE_PROFILE_ID, deployment: decoded.deployment.values,
            scenario: { id: 'megamek', ruleset: 'total-warfare' },
        });
        restored.dispatch({ type: 'declare-mek-movement', declaration: { mode: 'walk', distance: 1, boosterComponentIds: [] } });
        expect(restored.query().mekPilotChecks().map(check => check.reason)).toEqual(['Entered water']);
    });

    it('round-trips the takeoff depth and number of jets fired alongside a sparse booster field', () => {
        const unit = createDirectMekRuntimeFixture('total-warfare').instance.serialize() as SerializedCBTUnitV2;
        const movement = { mode: 'jump', distance: 2, boosterComponentIds: [], jumpJetsFired: 5, jumpFromDepth: 1 } as const;
        const saved = { ...unit, movementPsr: { ...unit.movementPsr, movement } };
        const stored = JSON.parse(JSON.stringify(encodeForceForStorage(forceWithUnit(saved, 'force:donor-jets', 'Donor jets'))));
        const restored = decodeForceFromStorage(stored).cbt!.units[0].unit as SerializedCBTUnitV2;
        expect(restored.movementPsr?.movement).toEqual(movement);
    });

    it('round-trips a jump on mechanical jump boosters', () => {
        const unit = createDirectMekRuntimeFixture('total-warfare').instance.serialize() as SerializedCBTUnitV2;
        const movement = { mode: 'jump', distance: 2, boosterComponentIds: [], mechanicalJumpBoosters: true } as const;
        const saved = { ...unit, movementPsr: { ...unit.movementPsr, movement } };
        const stored = JSON.parse(JSON.stringify(encodeForceForStorage(forceWithUnit(saved, 'force:boosters', 'Boosters'))));
        const restored = decodeForceFromStorage(stored).cbt!.units[0].unit as SerializedCBTUnitV2;
        expect(restored.movementPsr?.movement).toEqual(movement);
    });

    it('stores whether a check is immediate, and loads a row saved without it as an end-of-phase check', () => {
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        const gyro = [...fixture.index.slots.values()].find(candidate => candidate.componentIds.some(componentId => {
            const component = fixture.index.components.get(componentId);
            return component?.kind === 'system' && component.systemType === 'Gyro';
        }))!;
        expect(fixture.instance.dispatch({ type: 'hit-critical', slotId: gyro.id, hits: 1, target: 'committed' })
            .accepted).toBeTrue();
        expect(fixture.instance.dispatch({
            type: 'declare-mek-movement',
            declaration: { mode: 'run', distance: 2, boosterComponentIds: [] },
            realPhases: true,
        }).changed).toBeTrue();
        const unit = fixture.instance.serialize() as SerializedCBTUnitV2;
        const stored = JSON.parse(JSON.stringify(encodeForceForStorage(forceWithUnit(unit, 'force:immediate-psr', 'PSR')))) as Record<string, unknown>;
        const rows = (storedUnitState(stored)['m'] as Record<string, unknown[][]>)['k']!;
        // [id, source, revision, ordinal, reason, status, resolution (null while pending), immediate]
        expect(rows.map(row => row.slice(5))).toEqual([['pending'], ['pending', null, 1]]);

        const decode = () => (decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0].unit as SerializedCBTUnitV2)
            .movementPsr;
        expect(decode()).toEqual(unit.movementPsr);
        rows[1] = rows[1]!.slice(0, 6);
        expect(decode().checks!.map(check => check.immediate)).toEqual([undefined, undefined]);
    });

    it('stores NEXT with the offset it keeps from the calculated heat', () => {
        const fixture = createDirectMekRuntimeFixture('core-2026');
        const unit = fixture.instance.serialize() as SerializedCBTUnitV2;
        const heat = { heat: 5, previous: 2, pendingOverride: 13, pendingOffset: -3 };
        const stored = encodeForceForStorage(forceWithUnit({ ...unit, heat }, 'force:next-offset', 'Next'));
        expect((decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0].unit as SerializedCBTUnitV2).heat)
            .toEqual(heat);
    });

    it('keeps omitted aerospace ratings at their defaults independently of ground ratings', () => {
        const force = damagedForce();
        const people = force.personnel!.people.map(person => ({ ...person, gunnery: 2, piloting: 3 }));
        const stored = encodeForceForStorage({ ...force, personnel: { ...force.personnel!, people } });
        const crew = (storedUnit(stored)['crew'] as Record<string, unknown>[])[0];
        expect(crew['ag']).toBeUndefined();
        expect(crew['ap']).toBeUndefined();
        const independent = decodeForceFromStorage(stored).personnel!.people[0];
        expect(independent.gunnery).toBe(2);
        expect(independent.aeroGunnery).toBeUndefined(); // canonical standard 4
        expect(independent.piloting).toBe(3);
        expect(independent.aeroPiloting).toBeUndefined(); // canonical standard 5
        crew['ag'] = null;
        expect(() => decodeForceFromStorage(stored)).toThrow();
    });
    for (const skills of [[4, 5, 4, 5], [2, 3, 4, 5], [4, 5, 2, 3], [2, 3, 6, 7], [3, 4, 3, 4], [0, 0, 0, 0]]) {
        it(`stores independent sparse skills and round trips ${skills.join('/')}`, () => {
            const [gunnery, piloting, aeroGunnery, aeroPiloting] = skills;
            const force = damagedForce();
            const people = force.personnel!.people.map(person => ({ ...person, gunnery, piloting, aeroGunnery, aeroPiloting }));
            const stored = encodeForceForStorage({ ...force, personnel: { ...force.personnel!, people } });
            const crew = (storedUnit(stored)['crew'] as Record<string, unknown>[])[0];
            for (const [key, index, standard] of [['g', 0, 4], ['p', 1, 5], ['ag', 2, 4], ['ap', 3, 5]] as const) {
                expect(crew[key]).toBe(skills[index] === standard ? undefined : skills[index]);
            }
            const person = decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).personnel!.people[0];
            expect([person.gunnery ?? 4, person.piloting ?? 5, person.aeroGunnery ?? 4, person.aeroPiloting ?? 5]).toEqual(skills);
        });
    }

    for (const family of ['mek', 'non-mek'] as const) {
        it(`stores shared ${family} turn facts byte-identically whatever order the turn wire lists them in`, () => {
            const shared = { turnCounter: 2, cover: serializeUnitCover('light'), weaponsHeat: 4, outsideHeat: 6,
                spotting: true as const, phaseStateChanged: true as const, endTurnCheckpoint: 'heat-staged' as const,
                settledHeat: [{ sourceId: 'weapons', heat: 4 }],
                heatDissipationConsumed: 2 };
            const tank = new TestTankEntity();
            tank.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'));
            const base = family === 'mek' ? damagedForce() : forceWithUnit(createNonMekUnit(tank, {
                instanceId: 'unit:turn-wire-tank', uuid: tank.uuid(), deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'core-2026' }, initialStateProfileId: 'pristine',
            }).serialize(), 'force:turn-wire', 'Turn wire');
            // The current serializer lists the shared facts first; the earlier ones interleaved family facts.
            const [current, earlier] = family === 'mek'
                ? [serializeMekTurnStateV2(deserializeMekTurnStateV2({ ...shared })),
                { turnCounter: 2, cover: shared.cover, weaponsHeat: 4, outsideHeat: 6,
                    settledHeat: [{ sourceId: 'weapons', heat: 4 }],
                    heatDissipationConsumed: 2, spotting: true, phaseStateChanged: true, endTurnCheckpoint: 'heat-staged' }]
                : [{ ...shared, infernoMissiles: 4 },
                    { turnCounter: 2, weaponsHeat: 4, outsideHeat: 6, infernoMissiles: 4,
                        settledHeat: shared.settledHeat, heatDissipationConsumed: 2,
                        cover: shared.cover,
                        spotting: true, phaseStateChanged: true, endTurnCheckpoint: 'heat-staged' }];
            expect(Object.keys(current)).not.toEqual(Object.keys(earlier));
            const withTurn = (turn: unknown): SerializedCBTForce => ({ ...base, cbt: { ...base.cbt!, units: base.cbt!.units
                .map(entry => ({ ...entry, unit: { ...entry.unit, turn } as typeof entry.unit })) } });

            const stored = encodeForceForStorage(withTurn(current));
            expect(JSON.stringify(encodeForceForStorage(withTurn(earlier)))).toBe(JSON.stringify(stored));
            expect(decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0].unit.turn).toEqual(current);

            const artillery = [{ id: 'launch', componentId: asComponentId('mount:1'), weaponId: 'ISArrowIV', ammoId: 'ISArrowIVAmmo',
                targetId: 'hex-0712', targetName: 'Hex 0712', targetNumber: 8, impactTurn: 4, ruleset: 'core-2026' as const }];
            const inFlight = encodeForceForStorage(withTurn({ ...current, artillery }));
            expect(decodeForceFromStorage(JSON.parse(JSON.stringify(inFlight))).cbt!.units[0].unit.turn?.artillery).toEqual(artillery);

            const taggedTurn = { ...current, spotting: 'tag' as const };
            const tagged = encodeForceForStorage(withTurn(taggedTurn));
            expect(decodeForceFromStorage(JSON.parse(JSON.stringify(tagged))).cbt!.units[0].unit.turn).toEqual(taggedTurn);
        });
    }

    it('rejects null Aerospace piloting skills', () => {
        const stored = encodeForceForStorage(damagedForce());
        const crew = (storedUnit(stored)['crew'] as Record<string, unknown>[])[0];
        crew['ap'] = null;
        expect(() => decodeForceFromStorage(stored)).toThrow();
    });
    for (const family of ['mek', 'non-mek'] as const) {
        it(`preserves full hot-loaded ammo bins in compact ${family} saves`, () => {
            const fixture = createDirectHotLoadedAmmoRuntimeFixture();
            const bin = fixture.equipmentComponent('Test Artemis Ammo');
            const tank = new TestTankEntity(fixture.equipment);
            tank.uuid.set(fixture.identity);
            const ammoMount = addTestEquipment(tank, bin.mount.equipment!, { shotsCount: 12 });
            const runtime = family === 'mek' ? fixture.instance : createNonMekUnit(tank, {
                instanceId: 'unit:hot-tank', uuid: fixture.identity, deployment: { id: 'default' },
                scenario: { id: 'megamek', options: { hotLoadedAmmo: true } }, initialStateProfileId: 'pristine',
            });
            expect(runtime.dispatch({ type: 'configure-ammo-source',
                componentId: family === 'mek' ? bin.id : componentIdForMount(ammoMount),
                munitionKey: 'Test Artemis Ammo', remaining: 12, hotLoaded: true }).changed).toBeTrue();
            const unit = runtime.serialize();
            const stored = encodeForceForStorage(forceWithUnit(unit, 'force:hot-loaded', 'Hot-loaded'));
            const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
            expect(decoded.cbt!.units[0].unit.ammoState).toEqual(unit.ammoState);
            expect(decoded.cbt!.units[0].unit.ammoState?.[0].hotLoaded).toBeTrue();
        });
    }
    for (const family of ['mek', 'non-mek'] as const) {
        it(`keeps a ${family} custom native source portable through compact force JSON`, async () => {
            const fixture = createDirectMekRuntimeFixture();
            const tank = new TestTankEntity();
            tank.uuid.set(fixture.identity);
            const entity = family === 'mek' ? fixture.entity : tank;
            const runtime = family === 'mek' ? fixture.instance : createNonMekUnit(tank, {
                instanceId: 'unit:portable-custom-tank', uuid: fixture.identity,
                deployment: { id: 'default' }, scenario: { id: 'megamek', ruleset: 'core-2026' },
                initialStateProfileId: 'pristine-non-mek',
            });
            const customSource = { format: family === 'mek' ? 'mtf' as const : 'blk' as const,
                source: encodeNativeEntity(entity), preview: [entity.chassis(), entity.model(), entity.clanName(), 'meks/custom.png'] as const };
            const unit = { ...runtime.serialize(), customSource };
            const stored = encodeForceForStorage(forceWithUnit(unit, `force:portable-${family}`, 'Portable custom'));
            expect(storedUnit(stored)['customDesign']).toBe(0);
            expect((stored['customDesigns'] as { previews: unknown }).previews).toEqual([customSource.preview]);
            const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
            expect(decoded.cbt!.units[0].unit.customSource).toEqual(customSource);
            await expectAsync(validateSerializedCBTForceV2(decoded.cbt)).toBeResolved();

            const missingDesign = JSON.parse(JSON.stringify(stored));
            delete missingDesign.customDesigns;
            expect(() => decodeForceFromStorage(missingDesign)).toThrowError('Invalid embedded custom design reference');
        });
    }

    it('keeps the unit an infantry platoon is swarming through compact force JSON and a reload', () => {
        const identity = createDirectMekRuntimeFixture().identity;
        const entity = new TestInfantryEntity();
        entity.uuid.set(identity);
        entity.squadSize.set(7);
        entity.squadCount.set(4);
        const scenario = { id: 'megamek', ruleset: 'total-warfare' } as const;
        const runtime = createNonMekUnit(entity, {
            instanceId: 'unit:swarming-platoon', uuid: identity, deployment: { id: 'default' }, scenario,
            initialStateProfileId: 'pristine-non-mek',
        });
        expect(runtime.dispatch({ type: 'set-swarming', target: 'opfor:7:force:b:unit:mek' }).changed).toBeTrue();
        const unit = runtime.serialize();
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(
            encodeForceForStorage(forceWithUnit(unit, 'force:swarming', 'Swarming')))));
        const saved = decoded.cbt!.units[0].unit as SerializedNonMekUnit;
        expect(saved.swarming).toBe('opfor:7:force:b:unit:mek');
        const restored = restoreNonMekUnit(saved, entity, identity, scenario);
        expect(restored.snapshot().swarming).toBe('opfor:7:force:b:unit:mek');
        // Letting go leaves nothing behind in the save.
        expect(restored.dispatch({ type: 'set-swarming', target: null }).changed).toBeTrue();
        expect(restored.serialize().swarming).toBeUndefined();
    });

    it('writes every custom design at the cap and refuses a twenty-first design', () => {
        const fixture = createDirectMekRuntimeFixture();
        const original = fixture.instance.serialize();
        const base = forceWithUnit(original, 'force:custom-cap', 'Custom cap');
        const makeForce = (count: number): SerializedCBTForce => {
            const units = Array.from({ length: count }, (_, i) => {
                const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-' + String(i + 1).padStart(12, '0'));
                fixture.entity.uuid.set(uuid);
                const instanceId = 'unit:cap:' + i;
                const unit = { ...original, entity: uuid, instanceId, customSource: { format: 'mtf' as const, source: encodeNativeEntity(fixture.entity) } };
                return { instanceId, stateRevision: unit.stateRevision, unit };
            });
            return { ...base, personnel: { people: [], assignments: [] }, cbt: { ...base.cbt, units,
                roster: { ...base.cbt.roster, groups: [{ ...base.cbt.roster.groups[0], members: units.map((row, order) => ({ instanceId: row.instanceId, order })) }] } } };
        };
        const stored = encodeForceForStorage(makeForce(MAX_EMBEDDED_CUSTOM_DESIGNS));
        expect(decompressEmbeddedCustomDesigns(stored['customDesigns'])).toHaveSize(MAX_EMBEDDED_CUSTOM_DESIGNS);
        expect((stored['units'] as Record<string, unknown>[]).map(u => u['customDesign'])).toEqual(Array.from({ length: MAX_EMBEDDED_CUSTOM_DESIGNS }, (_, i) => i));
        expect(() => encodeForceForStorage(makeForce(MAX_EMBEDDED_CUSTOM_DESIGNS + 1))).toThrowError(CustomDesignCapacityError);
    });

    it('owns queued Alpha Strike state independently of later source edits', () => {
        const force: ASSerializedForce = {
            version: 2, timestamp: '2026-09-01T12:00:00.000Z',
            instanceId: '019f6767-0dcb-7bb8-992f-aef08202f5e3', type: GameSystem.AS, name: 'Queued save',
            personnel: { people: [], assignments: [] },
            groups: [{ id: '019f6767-0dcb-7bb8-992f-aef08202f5e4', units: [{
                id: '019f6767-0dcb-7bb8-992f-aef08202f5e5', uuid: asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2'),
                state: { armor: [2, 1], consumed: { BOMB1: [0, 1] } },
            }] }],
        };
        const stored = encodeForceForStorage(force);
        force.groups[0].units[0].state!.armor![0] = 99;
        force.groups[0].units[0].state!.consumed!['BOMB1'][1] = 99;
        const restored = decodeForceFromStorage(stored) as ASSerializedForce;
        expect(restored.groups[0].units[0].state).toEqual({ armor: [2, 1], consumed: { BOMB1: [0, 1] } });
    });

    it('round-trips lossless Alpha Strike state with authoritative projected headers', () => {
        const firstId = '019f6767-0dcb-7bb8-992f-aef08202f5e4';
        const secondId = '~legacy-unit-id';
        const force: ASSerializedForce = {
            version: 2,
            timestamp: '2026-09-01T12:00:00.000Z',
            instanceId: '019f6767-0dcb-7bb8-992f-aef08202f5e7',
            type: GameSystem.AS,
            name: 'Compact AS',
            note: 'Lossless mutable facts',
            tags: ['Test'],
            factionId: 5,
            eraId: 'CLAN',
            pv: 84,
            owned: false,
            personnel: {
                people: [{ id: 'person:lead', name: 'Lead', portrait: 'Doctor_M_8', gunnery: 3, commander: true,
                    abilities: ['Melee Master', { name: 'Custom', cost: 2, summary: 'Summary' }] },
                    { id: 'person:reserve', name: 'Reserve', portrait: 'Doctor_F_1' }],
                assignments: [{ unitId: firstId, positionId: 'pilot', personId: 'person:lead' }],
            },
            groups: [{
                id: '019f6767-0dcb-7bb8-992f-aef08202f5e6',
                name: 'Lance',
                color: '#123456',
                formationId: 'battle-lance',
                formationLock: true,
                formationTargetGroupId: '~legacy-target',
                units: [{
                    id: firstId,
                    uuid: asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2'),
                    sourceHashCanary: asSourceHashCanary('k8zQ'),
                    updatedTs: 42,
                    formationAbilities: ['LEAD'],
                    state: {
                        modified: true,
                        destroyed: true,
                        conditions: ['shutdown', { key: 'tagged', value: 2, pending: true }],
                        c3Position: { x: 12, y: -4 },
                        heat: [2, 1],
                        armor: [4, 2],
                        internal: [3, 1],
                        crits: [['engine', 11]],
                        pCrits: [['weapons', -12]],
                        consumed: { BOMB4: [2, 1] },
                        exhausted: [['OVL'], ['TSEMP'], ['ENE']],
                    },
                }, {
                    id: secondId,
                    uuid: asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e3'),
                }],
            }, { id: '~legacy-target', units: [] }],
            c3Networks: [{
                id: '019f6767-0dcb-7bb8-992f-aef08202f5e5',
                type: 'c3i',
                color: '#abcdef',
                peerIds: [firstId, secondId],
            }],
        };

        const stored = encodeForceForStorage(force);
        expect(stored['timestamp']).toBe(Date.parse(force.timestamp));
        expect(stored['c3Networks']).toBeUndefined();
        expect(stored['eraId']).toBe('CLAN');
        expect(decodeForceFromStorage({ ...stored, eraId: 13 })).toEqual(force);
        const group = (stored['groups'] as Record<string, unknown>[])[0]!;
        const unit = (stored['units'] as Record<string, unknown>[])[0]!;
        expect(group['unitIndices']).toEqual([0, 1]);
        expect(group['formationTarget']).toBe(1);
        expect(unit['uuid']).toMatch(/^[A-Za-z0-9_-]{22}$/u);
        expect(unit['sourceHash']).toBe('k8zQ');
        expect(unit['commander']).toBeUndefined();
        expect(unit['crew']).toEqual([jasmine.objectContaining({ commander: true, portrait: 'Doctor_M_8' })]);
        expect(stored['personnel']).toEqual([{ id: 'person:reserve', name: 'Reserve', portrait: 'Doctor_F_1' }]);
        expect(unit['destroyed']).toBeTrue();
        expect((unit['state'] as Record<string, unknown>)['c3']).toEqual([12, -4]);
        expect((unit['state'] as Record<string, unknown>)['d']).toBeUndefined();
        expect((unit['state'] as Record<string, unknown>)['p']).toBeUndefined();
        expect(byteLength(stored)).toBeLessThan(byteLength(force));

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        expect(decoded).toEqual(force);
    });

    it('restores sparse state while rebuilding omitted Entity references at load', async () => {
        const force = damagedForce();
        const stored = encodeForceForStorage(force);
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));

        const originalEntry = force.cbt!.units[0]!;
        const decodedEntry = decoded.cbt!.units[0]!;
        const originalUnit = originalEntry.unit as SerializedCBTUnitV2;
        const decodedUnit = decodedEntry.unit as SerializedCBTUnitV2;
        expect(decodedUnit.locationState).toEqual(originalUnit.locationState);
        expect(decodedUnit.turn.endTurnCheckpoint).toBe('phase-ended');
        expect(decodedUnit.turn.pendingFallConsequences)
            .toEqual(originalUnit.turn.pendingFallConsequences);
        expect(decodedUnit.blueprintReferences.targets).toEqual({});
        await expectAsync(validateSerializedCBTForceV2(decoded.cbt)).toBeResolved();

        const fixture = createDirectMekRuntimeFixture();
        const restored = await restoreMekUnit(
            decodedUnit,
            fixture.entity,
            fixture.identity,
            {
                profileId: 'pristine',
                deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'core-2026' },
            },
        );
        const restoredUnit = restored.serialize();
        expect(restoredUnit.locationState).toEqual(originalUnit.locationState);
        expect(restoredUnit.turn.pendingFallConsequences)
            .toEqual(originalUnit.turn.pendingFallConsequences);
        expect(Object.keys(restoredUnit.blueprintReferences.targets).length).toBeGreaterThan(0);

        const compact = stored['cbt'] as Record<string, unknown>;
        expect(compact['forceId']).toBeUndefined();
        expect(compact['history']).toBeUndefined();
        expect(compact['encounter']).toBeUndefined();

        const unit = storedUnitState(stored);
        expect(storedUnit(stored)['sourceHash']).toBe('k8zQ');
        expect(unit['c3']).toEqual([203, 392]);
        expect(unit['q']).toBeUndefined();
        expect(unit['baselineRefAtSave']).toBeUndefined();
        expect(unit['blueprintReferences']).toBeUndefined();
        expect(unit['family']).toBeUndefined();
        expect(unit['movementPsr']).toBeUndefined();
        expect(unit['attackerTargeting']).toBeUndefined();
        expect((unit['t'] as Record<string, unknown>)['f']).toBeDefined();
        expect(((unit['l'] as unknown[][])[0]![0] as string)).toMatch(/^[fr]:[a-z]+$/u);
        expect(((unit['s'] as unknown[][])[0]![0] as string)).toMatch(/^s:/u);
        expect(JSON.stringify(unit)).not.toMatch(/(?:location|armor|slot|critical|mek):/u);
        expect(byteLength(stored)).toBeLessThan(byteLength(force) * 0.55);
    });

    it('stores C3 networks as unit-indexed encounter tuples', () => {
        const source = damagedForce();
        const instanceId = source.cbt!.units[0].instanceId;
        const force: SerializedCBTForce = {
            ...source,
            cbt: {
                ...source.cbt!,
                encounter: {
                    ...source.cbt!.encounter,
                    networks: [{
                        id: 'network:compact',
                        networkType: 'c3',
                        color: '#123456',
                        endpoints: [{
                            instanceId,
                            componentId: asComponentId('component:c3-master'),
                            role: 'master',
                        }],
                    }],
                },
            },
        };

        const stored = encodeForceForStorage(force);
        expect((stored['cbt'] as Record<string, unknown>)['e']).toEqual([[
            'network:compact',
            'c3',
            '#123456',
            [[0, 'component:c3-master', 'master']],
        ]]);

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        expect(decoded.cbt!.encounter).toEqual(force.cbt!.encounter);
    });

    it('persists an ordered critical continuation cursor through compact storage', async () => {
        const fixture = createDirectMekRuntimeFixture();
        const locationId = [...fixture.index.locations.keys()][0]!;
        const turn = fixture.instance.query().turnState();
        expect(fixture.instance.dispatch({
            type: 'replace-turn-state',
            turn: {
                ...turn,
                pendingCriticalEvents: [{
                    type: 'critical-chance',
                    eventId: 'critical:compact-storage',
                    locationId,
                    target: 'committed',
                    roll: [3, 4],
                    modifier: 1,
                    total: 8,
                    result: 1,
                    breakdown: [{ label: 'IndustrialMech', value: 1 }],
                    effects: ['1 critical hit'],
                    caseIIDiscards: [false],
                }],
            },
        }).accepted).toBeTrue();
        const unit = new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined }).serialize();
        const force = forceWithUnit(unit, 'force:critical-storage', 'Critical storage');

        const stored = encodeForceForStorage(force);
        const compactUnit = storedUnitState(stored);
        expect((compactUnit['t'] as Record<string, unknown>)['q']).toBeDefined();
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const decodedUnit = decoded.cbt!.units[0]!.unit as SerializedCBTUnitV2;

        expect(decodedUnit.turn.pendingCriticalEvents).toEqual(unit.turn.pendingCriticalEvents);
        const restored = await restoreMekUnit(
            decodedUnit,
            fixture.entity,
            fixture.identity,
            {
                profileId: 'pristine',
                deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'core-2026' },
            },
        );
        expect(restored.serialize().turn.pendingCriticalEvents)
            .toEqual(unit.turn.pendingCriticalEvents);
    });

    it('stores committed and pending Modular Armor damage in compact component rows', () => {
        const fixture = createDirectModularArmorRuntimeFixture();
        const panel = [...fixture.index.components.values()].find(component =>
            component.kind === 'equipment'
            && component.mount.equipment?.hasFlag('F_MODULAR_ARMOR') === true)!;
        const slot = [...fixture.index.slots.values()].find(candidate =>
            candidate.componentIds.includes(panel.id))!;
        const face = [...fixture.index.armorFaces.values()].find(candidate =>
            candidate.locationId === slot.locationId && candidate.face === 'front')!;
        expect(fixture.instance.dispatch({
            type: 'damage-armor',

            faceId: face.id, amount: 6, target: 'committed',
        }).accepted).toBeTrue();
        expect(fixture.instance.dispatch({
            type: 'damage-armor',

            faceId: face.id, amount: 3, target: 'pending',
        }).accepted).toBeTrue();
        const ready = new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined });
        const unit = ready.serialize();
        const force = forceWithUnit(unit, 'force:compact-modular', 'Compact Modular Armor');
        const stored = encodeForceForStorage(force);
        const compactUnit = storedUnitState(stored);
        expect((compactUnit['c'] as unknown[][]).some(row =>
            (row[1] as Record<string, unknown>)['r'] === 6)).toBeTrue();
        expect((compactUnit['p'] as Record<string, unknown>)['m']).toEqual(jasmine.any(Array));

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const entry = decoded.cbt!.units[0]!;
        if (isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Compact Modular Armor fixture did not decode as a Mek');
        }
        expect(entry.unit.componentState?.some(row => row.modularArmorDamage === 6)).toBeTrue();
        expect(entry.unit.pendingCombat?.modularArmorDamage?.[0]?.damage).toBe(3);
    });

    it('round-trips current compact history through the IndexedDB record', () => {
        const source = damagedForce();
        const instanceId = 'unit:019f6767-0dcb-7bb8-992f-aef08202f5e4';
        const groupId = '019f6767-0dcb-7bb8-992f-aef08202f5e5';
        const originalEntry = source.cbt!.units[0]!;
        const unit = { ...originalEntry.unit, instanceId };
        const history = {
            u: [instanceId],
            t: [{
                n: 7,
                p: [[
                    [
                        RUNTIME_HISTORY_MESSAGE.DAMAGE_ARMOR,
                        0,
                        'f:la',
                        2,
                        'pending',
                    ],
                    [
                        RUNTIME_HISTORY_MESSAGE.REPAIR_ARMOR,
                        0,
                        'f:la',
                        1,
                        'committed',
                    ],
                ]],
            }],
        } as const;
        const force: SerializedCBTForce = {
            ...source,
            personnel: personnelForUnits([unit]),
            cbt: {
                ...source.cbt!,
                history,
                units: [{ ...originalEntry, instanceId, unit }],
                roster: {
                    ...source.cbt!.roster,
                    groups: [{
                        ...source.cbt!.roster.groups[0]!,
                        groupId,
                        members: [{ instanceId, order: 0 }],
                    }],
                },
            },
        };

        const stored = encodeForceForStorage(force);
        const compact = stored['cbt'] as Record<string, unknown>;
        const compactUnit = storedUnitState(stored);
        const compactHistory = compact['h'] as Array<{ p: unknown[][][] }>;
        const compactGroup = (stored['groups'] as Record<string, unknown>[])[0]!;
        expect(stored['timestamp']).toBe(Date.parse(force.timestamp));
        expect(compactUnit['k']).toBeUndefined();
        expect(storedUnit(stored)['id']).toMatch(/^~u[A-Za-z0-9_-]{22}$/u);
        expect(storedUnit(stored)['uuid']).toMatch(/^[A-Za-z0-9_-]{22}$/u);
        expect(compactHistory[0]!.p[0]![0]).toEqual([
            RUNTIME_HISTORY_MESSAGE.DAMAGE_ARMOR,
            0,
            'f:la',
            2,
            CBT_HISTORY_MUTATION_TARGET_CODE.pending,
        ]);
        expect(compactHistory[0]!.p[0]![1]).toEqual([
            RUNTIME_HISTORY_MESSAGE.REPAIR_ARMOR,
            0,
            'f:la',
            1,
            CBT_HISTORY_MUTATION_TARGET_CODE.committed,
        ]);
        expect(compactGroup['id']).toMatch(/^~[A-Za-z0-9_-]{22}$/u);

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        expect(decoded.cbt!.history).toEqual(history);
        expect(decoded.cbt!.roster.groups[0]!.groupId).toBe(groupId);
        expect(decoded.cbt!.units[0]!.instanceId).toBe(instanceId);
        expect(decoded.cbt!.units[0]!.unit.entity).toBe(originalEntry.unit.entity);
    });

    it('drops log entries of a kind this version does not know, and the phases or turns they leave empty', async () => {
        const source = damagedForce();
        const instanceId = source.cbt!.units[0]!.instanceId;
        const force: SerializedCBTForce = {
            ...source,
            cbt: {
                ...source.cbt!,
                history: {
                    u: [instanceId],
                    t: [{ n: 7, p: [[[RUNTIME_HISTORY_MESSAGE.DAMAGE_ARMOR, 0, 'f:la', 2, 'pending']]] }],
                },
            },
        };
        const stored = structuredClone(encodeForceForStorage(force));
        const compactHistory = (stored['cbt'] as Record<string, unknown>)['h'] as { n: number; p: unknown[][][] }[];
        const retired = [9999, 'retired payload'];
        compactHistory[0]!.p[0]!.push(retired);
        compactHistory[0]!.p.push([retired]);
        compactHistory.unshift({ n: 6, p: [[retired]] });

        const decoded = decodeForceFromStorage(stored) as SerializedCBTForce;
        expect(decoded.cbt.history).toEqual(force.cbt.history);
        await expectAsync(validateSerializedCBTForceV2(decoded.cbt)).toBeResolved();
    });

    it('round-trips a compact movement declaration together with its pending PSR', async () => {
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        expect(fixture.instance.dispatch({
            type: 'declare-mek-movement',
            declaration: {
                mode: 'walk',
                distance: 3,
                boosterComponentIds: [],
            },
        })).toEqual(jasmine.objectContaining({ accepted: true, changed: true }));
        const footActuator = [...fixture.index.slots.values()].find(slot =>
            fixture.index.locations.get(slot.locationId)?.code === 'LL'
            && slot.componentIds.some(componentId => {
                const component = fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(fixture.instance.dispatch({
            type: 'hit-critical',
            slotId: footActuator.id,
            hits: 1,
            target: 'committed',
        })).toEqual(jasmine.objectContaining({ accepted: true, changed: true }));
        expect(fixture.instance.query().mekPilotChecks()).toEqual([
            jasmine.objectContaining({ reason: 'Leg Actuator hit', status: 'pending' }),
        ]);

        const unit = new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined }).serialize();
        const stored = encodeForceForStorage(forceWithUnit(
            unit,
            'force:movement-psr',
            'Movement and PSR',
        ));
        const compactUnit = storedUnitState(stored);
        const compactMovement = compactUnit['m'] as Record<string, unknown>;
        expect(compactMovement['m']).toEqual(['walk', 3]);
        expect(compactMovement['k']).toEqual(jasmine.any(Array));

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const entry = decoded.cbt!.units[0]!;
        if (isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Movement/PSR fixture did not decode as a Mek');
        }
        expect(entry.unit.movementPsr).toEqual(unit.movementPsr);
        const restored = await restoreMekUnit(
            entry.unit,
            fixture.entity,
            fixture.identity,
            {
                profileId: DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
                deployment: entry.unit.deployment.values,
                scenario: { id: 'megamek', ruleset: 'total-warfare' },
            },
        );
        expect(restored.query().mekPilotChecks()).toEqual(
            fixture.instance.query().mekPilotChecks(),
        );
    });

    it('keeps recent history for a unit that is no longer in the force', () => {
        const source = damagedForce();
        const removedInstanceId = 'unit:019f6767-0dcb-7bb8-992f-aef08202f5e4';
        const history = {
            u: [removedInstanceId],
            t: [{
                n: 1,
                p: [[[
                    RUNTIME_HISTORY_MESSAGE.UNIT_ACTION,
                    0,
                    'removed',
                ]]],
            }],
        } as const;
        const force: SerializedCBTForce = {
            ...source,
            cbt: {
                ...source.cbt!,
                history,
            },
        };

        const stored = encodeForceForStorage(force);
        const compact = stored['cbt'] as Record<string, unknown>;
        const compactHistory = compact['h'] as Array<{ p: unknown[][][] }>;
        expect(compactHistory[0]!.p[0]![0]![1]).toMatch(/^~u[A-Za-z0-9_-]{22}$/u);

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        expect(decoded.cbt!.history).toEqual(history);
    });

    it('stores production defaults implicitly and roster membership by unit index', async () => {
        const fixture = createDirectMekRuntimeFixture();
        const ready = await createMekUnit({
            uuid: fixture.identity,
            instanceId: 'unit:implicit-defaults',
        }, fixture.entity, fixture.identity, {
                profileId: DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
                deployment: { id: DEFAULT_FORCE_DEPLOYMENT_ID },
                scenario: { id: 'megamek', ruleset: 'core-2026' },
        });
        const force = forceWithUnit(ready.serialize(), 'force:implicit-defaults', 'Implicit defaults');
        const stored = encodeForceForStorage(force);
        const compact = stored['cbt'] as Record<string, unknown>;
        const unit = storedUnitState(stored);

        expect(unit['b']).toBeUndefined();
        expect(unit['d']).toBeUndefined();
        expect(unit['r']).toBeUndefined();
        expect(unit['k']).toBeUndefined();
        expect(storedUnit(stored)['uuid']).toMatch(/^[A-Za-z0-9_-]{22}$/u);
        expect((stored['groups'] as Record<string, unknown>[])[0]!['unitIndices']).toEqual([0]);
        expect(compact['u']).toBeUndefined();
        expect(compact['g']).toBeUndefined();
        expect(byteLength(stored)).toBeLessThan(400);

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        await expectAsync(validateSerializedCBTForceV2(decoded.cbt)).toBeResolved();
        const entry = decoded.cbt!.units[0]!;
        if (isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Implicit-default fixture did not decode as a ready Mek');
        }
        expect(entry.unit.deployment.values.crewAssignment.positions).toEqual(ready.getCrewAssignment().positions);
        const restored = await restoreMekUnit(
            entry.unit,
            fixture.entity,
            fixture.identity,
            {
                profileId: DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
                deployment: entry.unit.deployment.values,
                scenario: { id: 'megamek', ruleset: 'core-2026' },
            },
        );
        expect(restored.getCrewAssignment()).toEqual(ready.getCrewAssignment());
    });

    it('stores Mek row order as a compact integer permutation', async () => {
        const fixture = createDirectMekRuntimeFixture();
        expect(fixture.instance.setEquipmentRowOrder(
            'ranged',
            [1, 0],
            2,
            false,
        )).toEqual(jasmine.objectContaining({ accepted: true, changed: true }));
        const ready = new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined });
        const unit = ready.serialize();
        const stored = encodeForceForStorage(forceWithUnit(
            unit,
            'force:row-order',
            'Row order',
        ));
        const compactUnit = storedUnitState(stored);

        expect(compactUnit['y']).toEqual({ r: [1, 0] });
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const entry = decoded.cbt!.units[0]!;
        if (isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Row-order fixture did not decode as a ready Mek');
        }
        expect(entry.unit.equipmentRowOrder).toEqual({ ranged: [1, 0] });
        const restored = await restoreMekUnit(
            entry.unit,
            fixture.entity,
            fixture.identity,
            {
                profileId: 'pristine',
                deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'core-2026' },
            },
        );
        expect(restored.snapshot().equipmentRowOrder).toEqual({ ranged: [1, 0] });
    });

    it('round-trips formation target groups under one compact metadata key', () => {
        const source = damagedForce();
        const sourceGroup = source.cbt.roster.groups[0];
        const force: SerializedCBTForce = {
            ...source,
            cbt: {
                ...source.cbt,
                roster: {
                    groups: [
                        { ...sourceGroup, formationTargetGroupId: 'group:target' },
                        { groupId: 'group:target', order: 1, members: [] },
                    ],
                },
            },
        };

        const stored = encodeForceForStorage(force);
        const compactGroups = stored['groups'] as Record<string, unknown>[];
        expect(compactGroups[0]['formationTarget']).toBe(1);

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        expect(decoded.cbt!.roster.groups[0].formationTargetGroupId).toBe('group:target');
    });

    it('round-trips a non-Mek autocannon first hit, committed and pending', () => {
        const ac = new WeaponEquipment({ id: 'TestCodecAC5', name: 'Test AC/5', type: 'weapon',
            flags: ['F_AC', 'F_BALLISTIC', 'F_DIRECT_FIRE'], weapon: { ammoType: 'AC', rackSize: 5, damage: 5, ranges: [3, 6, 9, 12] } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [ac.id]: ac }));
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e3');
        entity.uuid.set(uuid);
        entity.setTonnage(20);
        const committedId = componentIdForMount(addTestEquipment(entity, ac, { location: entity.locationOrder[0] }));
        const pendingId = componentIdForMount(addTestEquipment(entity, ac, { location: entity.locationOrder[0] }));
        const ready = createNonMekUnit(entity, {
            instanceId: 'unit:codec-ac-hit', uuid, deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'core-2026' }, initialStateProfileId: 'pristine-non-mek',
        });
        expect(ready.dispatch({ type: 'hit-components', componentIds: [committedId], target: 'committed' }).changed)
            .toBeTrue();
        expect(ready.dispatch({ type: 'hit-components', componentIds: [pendingId], target: 'pending' }).changed)
            .toBeTrue();

        const unit = ready.serialize();
        const stored = encodeForceForStorage(forceWithUnit(unit, 'force:codec-ac-hit', 'AC hit'));
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0]!.unit as SerializedNonMekUnit;
        expect(decoded.componentState).toEqual(unit.componentState);
        expect(decoded.pendingCombat).toEqual(unit.pendingCombat);
        expect(storedUnitState(stored)['c']).toEqual([[committedId, { a: 1 }]]);
        const restored = restoreNonMekUnit(decoded, entity, uuid, { id: 'megamek', ruleset: 'core-2026' });
        expect(restored.serialize().componentState).toEqual(unit.componentState);
        expect(restored.serialize().pendingCombat).toEqual(unit.pendingCombat);
        // Restored under Total Warfare, which has no surviving first hit, both notes drop and nothing throws
        const underTw = restoreNonMekUnit(decoded, entity, uuid, { id: 'megamek', ruleset: 'total-warfare' });
        expect([committedId, pendingId].map(id => componentAutocannonHit(underTw.snapshot(), id, 'preview')))
            .toEqual([false, false]);
        // The phase's pending damage, the noted hit included, commits at the end of the phase
        expect(restored.dispatch({ type: 'end-phase' }).accepted).toBeTrue();
        expect(restored.snapshot().components.get(pendingId)?.autocannonHit).toBeTrue();
        // Total Warfare has no surviving first hit
        const tw = createNonMekUnit(entity, {
            instanceId: 'unit:codec-ac-hit-tw', uuid, deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'total-warfare' }, initialStateProfileId: 'pristine-non-mek',
        });
        expect(tw.dispatch({ type: 'hit-components', componentIds: [committedId], target: 'committed' }).changed).toBeTrue();
        expect(tw.query().componentStatus(committedId)).toBe('destroyed');
        expect(componentAutocannonHit(tw.snapshot(), committedId, 'committed')).toBeFalse();
    });

    it('retains pending vehicle stuns and cargo loss through unit and force saves, then discards or commits them', () => {
        const entity = new TestTankEntity();
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2');
        entity.uuid.set(uuid);
        entity.setTonnage(20);
        entity.transporters.set([{ id: 'hold', kind: 'bay', doors: 1, capacity: 10, bayNumber: 1,
            configuration: { type: 'cargo' }, omni: false }]);
        const scenario = { id: 'megamek', ruleset: 'core-2026' } as const;
        const ready = createNonMekUnit(entity, {
            instanceId: 'unit:veh-critical', uuid, deployment: { id: 'default' },
            scenario, initialStateProfileId: 'pristine-non-mek',
        });
        expect(ready.dispatch({ type: 'set-internal-bay-loads',
            loads: [{ bay: 'hold', cargo: 'large', tons: 11 }] }).changed).toBeFalse();
        expect(ready.dispatch({ type: 'set-destroyed', destroyed: true, target: 'pending' }).changed).toBeTrue();
        expect(ready.query().destroyed()).toBeFalse();
        const supplies = { bay: 'hold', cargo: 'supplies', tons: 3 };
        const spares = { bay: 'hold', cargo: 'spares', tons: 2 };
        expect(ready.dispatch({ type: 'set-internal-bay-loads', loads: [spares, supplies] }).changed).toBeTrue();
        for (let i = 0; i < 2; i++) {
            expect(ready.dispatch({ type: 'stun-vehicle-crew', target: 'pending' }).changed).toBeTrue();
        }
        const loss = { type: 'destroy-bay-cargo', bay: 'hold', cargo: 'spares', target: 'pending' } as const;
        expect(ready.dispatch(loss).changed).toBeTrue();
        expect(ready.dispatch(loss).changed).toBeFalse();
        const saved = ready.serialize();
        const record = encodeForceForStorage(forceWithUnit(saved, 'force:vehicle', 'Vehicle'));
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(record))).cbt!.units[0]!.unit as SerializedNonMekUnit;
        for (const wire of [saved, decoded]) {
            expect(wire.pendingCombat).toEqual(jasmine.objectContaining({ crewStuns: 2, lostCargo: [spares] }));
            const runtime = restoreNonMekUnit(wire, entity, uuid, scenario);
            expect(runtime.snapshot().internalBayLoads).toEqual([spares, supplies]);
            expect(runtime.snapshot().vehicleCrewStun).toBeUndefined();
            expect(runtime.dispatch({ type: 'cancel-pending' }).changed).toBeTrue();
            expect(runtime.serialize().pendingCombat).toBeUndefined();
            expect(runtime.snapshot().internalBayLoads).toEqual([spares, supplies]);
            expect(runtime.snapshot().vehicleCrewStun).toBeUndefined();
            expect(runtime.query().destroyed()).toBeFalse();

            const committed = restoreNonMekUnit(wire, entity, uuid, scenario);
            const turn = committed.snapshot().turn.turnCounter;
            expect(committed.dispatch({ type: 'end-phase' }).changed).toBeTrue();
            expect(committed.snapshot().internalBayLoads).toEqual([supplies]);
            expect(committed.query().destroyed()).toBeTrue();
            expect(committed.snapshot().vehicleCrewStun).toEqual([turn + 1, turn + 2]);
            expect(committed.serialize().pendingCombat).toBeUndefined();
        }
    });

    it('round-trips non-Mek damage and ordered damage-track timestamps', () => {
        const entity = new TestTankEntity();
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2');
        entity.uuid.set(uuid);
        entity.setTonnage(20);
        entity.originalWalkMP.set(8);
        entity.setArmorValue(entity.locationOrder[0], 'front', 5);
        const boosterId = componentIdForMount(addTestEquipmentWithFlags(
            entity,
            ['F_MASC', 'S_SUPERCHARGER'],
            { location: entity.locationOrder[0] },
        ));
        const identity = uuid;
        const ready = createNonMekUnit(entity, {
            instanceId: 'unit:compact-tank',
            uuid: identity,
            deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'core-2026' },
            initialStateProfileId: 'pristine-non-mek',
        });
        const runtime = ready;
        const faceId = [...ready.getIndex().armorFaces.keys()][0]!;
        const damageTrackId = [...ready.getIndex().damageTracks.keys()][0]!;
        const crewPositionId = [...ready.getIndex().crewPositions.keys()][0]!;
        expect(runtime.dispatch({
            type: 'end-phase', endTurnBoundary: true,
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'edit-escalating-failure',
            componentId: boosterId, edit: { kind: 'select-sequence', index: 0 },
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'damage-armor', faceId,
            amount: 2, target: 'committed',
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'damage-track', damageTrackId,
            amount: 1, target: 'pending', timestamp: 17,
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'set-movement',
            movement: { mode: 'run', distance: 5, boosterComponentIds: [] },
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'set-cover', cover: 'heavy',
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'set-spotting', spotting: true,
        }).accepted).toBeTrue();
        expect(runtime.dispatch({
            type: 'set-crew-state', positionId: crewPositionId,
            wounds: 0, unconscious: true, ejected: false,
        }).accepted).toBeTrue();
        expect(runtime.setEquipmentRowOrder(
            'physical', [1, 0], 2, false,
        ).accepted).toBeTrue();

        const unit = ready.serialize();
        const force = forceWithUnit(unit, 'force:compact-tank', 'Compact tank');
        const stored = encodeForceForStorage(force);
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const entry = decoded.cbt!.units[0]!;
        if (!isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Compact non-Mek fixture did not decode as a ready non-Mek unit');
        }
        expect(entry.unit.family.kind).toBe('non-mek');
        expect(entry.unit).toEqual(unit);
        expect(entry.unit.componentState).toEqual(jasmine.arrayContaining([
            jasmine.objectContaining({
                componentId: boosterId,
                escalatingFailure: { sequence: 1, active: true },
            }),
        ]));
        expect(restoreNonMekUnit(
            entry.unit,
            entity,
            identity,
            { id: 'megamek', ruleset: 'core-2026' },
        ).serialize()).toEqual(unit);
        expect(entry.unit.pendingCombat?.damageTrackHits?.[0]?.hitTimestamps).toEqual([17]);

        const compactUnit = storedUnitState(stored);
        expect(compactUnit['baselineRefAtSave']).toBeUndefined();
        expect(compactUnit['attackerTargeting']).toBeUndefined();
        expect(compactUnit['q']).toBeUndefined();
        expect(compactUnit['p']).toBeDefined();
        expect(compactUnit['w']).toBeUndefined();
        expect(storedPerson(stored)['health']).toEqual({ unconscious: true });
        expect(compactUnit['v']).toEqual([0, 0, ['run', 5], 0, 2, 1, 1, undefined, 1]);
        expect(compactUnit['y']).toEqual({ p: [1, 0] });
        expect(compactUnit['c']).toEqual([[boosterId, { e: [1, 1] }]]);
    });

    it('keeps the outside heat and inferno missiles of a pending attack through compact storage', () => {
        const mek = createDirectMekRuntimeFixture().instance;
        expect(mek.dispatch({ type: 'add-outside-heat', amount: 4, target: 'pending' }).accepted).toBeTrue();
        const fighter = new TestAeroSpaceFighterEntity();
        fighter.uuid.set(asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e4'));
        const aero = createNonMekUnit(fighter, {
            instanceId: 'unit:pending-aero-heat', uuid: fighter.uuid(), deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'core-2026' }, initialStateProfileId: 'pristine-non-mek',
        });
        expect(aero.dispatch({ type: 'add-outside-heat', amount: 6, target: 'pending' }).accepted).toBeTrue();
        expect(aero.dispatch({ type: 'add-inferno-missiles', count: 3, target: 'pending' }).accepted).toBeTrue();
        const aeroUnit = aero.serialize();
        if (!isSerializedNonMekUnit(aeroUnit)) throw new Error('Expected a non-Mek unit');
        expect(aeroUnit.pendingCombat).toEqual({ outsideHeat: 6, infernoMissiles: 3 });
        expect((mek.serialize() as SerializedCBTUnitV2).pendingCombat).toEqual({ outsideHeat: 4 });
        for (const unit of [mek.serialize(), aeroUnit]) {
            const stored = encodeForceForStorage(forceWithUnit(unit, 'force:pending-heat', 'Pending heat'));
            expect(decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0]!.unit.pendingCombat)
                .toEqual(unit.pendingCombat);
        }
    });

    it('omits pristine non-Mek heat and stores only changed aerospace heat fields', () => {
        const entity = new TestAeroSpaceFighterEntity();
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e3');
        entity.uuid.set(uuid);
        entity.heatSinkCount.set(10);
        const identity = uuid;
        const ready = createNonMekUnit(entity, {
            instanceId: 'unit:compact-aero-heat',
            uuid: identity,
            deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'core-2026' },
            initialStateProfileId: 'pristine-non-mek',
        });
        const pristine = encodeForceForStorage(forceWithUnit(
            ready.serialize(),
            'force:compact-aero-pristine',
            'Compact pristine aero',
        ));
        expect(storedUnitState(pristine)['z'])
            .toBeUndefined();

        const runtime = ready;
        runtime.dispatch({
            type: 'set-pending-heat',

            heat: 19,

        });
        runtime.dispatch({
            type: 'set-heatsinks-off',

            heatsinksOff: 2,
        });
        runtime.dispatch({
            type: 'set-condition',

            condition: 'out-of-control',
            active: true,
        });
        runtime.dispatch({
            type: 'set-control-recovery',

            workflow: { readyTurn: 1, cause: 'heat-random-movement' },
        });
        const pilotId = [...runtime.getIndex().crewPositions.keys()][0]!;
        runtime.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
            recoveryReadyTurn: 1,
        });
        const unit = ready.serialize();
        const stored = encodeForceForStorage(forceWithUnit(
            unit,
            'force:compact-aero-heat',
            'Compact aero heat',
        ));
        const compactUnit = storedUnitState(stored);
        expect(compactUnit['z']).toEqual({ o: 19, s: 2 });
        expect((compactUnit['v'] as unknown[])[7]).toEqual([1, 0]);
        expect(compactUnit['w']).toBeUndefined();
        expect(storedPerson(stored)['health']).toEqual({ wounds: 1, unconscious: true, recoveryReadyTurn: 1 });

        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(stored)));
        const entry = decoded.cbt!.units[0]!;
        if (!isSerializedNonMekUnit(entry.unit)) {
            throw new Error('Compact Aero fixture did not decode as a ready Entity');
        }
        expect(entry.unit.heat).toEqual(unit.heat);
        expect(entry.unit.turn?.controlRecovery).toEqual(unit.turn?.controlRecovery);
        expect(entry.unit.crewState?.[0]?.recoveryReadyTurn).toBe(1);
        expect(restoreNonMekUnit(
            entry.unit,
            entity,
            identity,
            { id: 'megamek', ruleset: 'core-2026' },
        ).serialize()).toEqual(unit);
    });

    it('preserves independent unit and group order, commanders, and history references', () => {
        const source = damagedForce();
        const first = source.cbt.units[0]!;
        const secondId = 'unit:second';
        const second = { ...first, instanceId: secondId, unit: { ...first.unit, instanceId: secondId } };
        const force: SerializedCBTForce = { ...source,
            personnel: personnelForUnits([first.unit, second.unit], new Set([secondId])),
            cbt: { ...source.cbt,
            units: [first, second],
            roster: { groups: [
                { groupId: 'group:first', order: 0, members: [{ instanceId: secondId, order: 0, commander: true }] },
                { groupId: 'group:second', order: 1, members: [{ instanceId: first.instanceId, order: 0 }] },
            ] },
            history: { u: [secondId, first.instanceId], t: [{ n: 1, p: [[
                [RUNTIME_HISTORY_MESSAGE.UNIT_ACTION, 0, 'second'],
                [RUNTIME_HISTORY_MESSAGE.UNIT_ACTION, 1, 'first'],
            ]] }] },
        } };
        const stored = encodeForceForStorage(force);
        expect((stored['groups'] as Record<string, unknown>[]).map(group => group['unitIndices'])).toEqual([[1], [0]]);
        expect(storedUnit(stored, 0)['commander']).toBeUndefined();
        expect(storedUnit(stored, 1)['commander']).toBeUndefined();
        expect(storedPerson(stored, 1)['commander']).toBeTrue();
        const restored = decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!;
        expect(restored.units.map(unit => unit.instanceId)).toEqual([first.instanceId, secondId]);
        expect(restored.roster).toEqual(force.cbt.roster);
        expect(restored.history).toEqual(force.cbt.history);
        expect(restored.encounter).toEqual(force.cbt.encounter);
    });

    it('stores each crew profile once and binds multiple stations independently of deployment metadata', () => {
        const source = damagedForce();
        const entry = source.cbt.units[0]!;
        const positions = [{ positionId: asCrewPositionId('crew:0'), name: 'Morgan', gunnery: 3, piloting: 5 },
            { positionId: asComponentId('crew:1'), name: '', gunnery: 4, piloting: 2 }];
        const unit = { ...entry.unit, deployment: { ...entry.unit.deployment, values: {
            id: 'scenario-deployment', initialHeat: 2,
            crewAssignment: { positions },
        } } } as SerializedCBTUnitV2;
        const force = forceWithUnit(unit, 'force:crew-header', 'Crew');
        const stored = encodeForceForStorage(force);
        expect(storedUnit(stored)['crew']).toEqual([
            jasmine.objectContaining({ name: 'Morgan' }), jasmine.objectContaining({ p: 2 }),
        ]);
        expect(stored['personnel']).toBeUndefined();
        expect(storedPerson(stored)).toEqual(jasmine.objectContaining({ g: 3, name: 'Morgan' }));
        expect(storedPerson(stored, 1)['p']).toBe(2);
        expect(storedUnitState(stored)['d']).toEqual({ i: 'scenario-deployment', h: 2 });
        positions[0]!.name = 'Later edit';
        const restored = decodeForceFromStorage(JSON.parse(JSON.stringify(stored))).cbt!.units[0]!.unit;
        expect(restored.deployment.values.crewAssignment.positions[0]!.name).toBe('Morgan');
        expect(restored.deployment.values.crewAssignment.positions.map(position => [position.gunnery, position.piloting])).toEqual([[3, 5], [4, 2]]);
    });

    it('stores occupied stations even when every personal skill is standard', async () => {
        const source = damagedForce();
        const original = source.cbt.units[0]!.unit as SerializedCBTUnitV2;
        const unit = { ...original, deployment: { ...original.deployment, values: {
            ...original.deployment.values, id: 'custom-deployment', initialHeat: 2,
        } } };
        const stored = encodeForceForStorage(forceWithUnit(unit, 'force:pristine-crew', 'Pristine crew'));
        expect(storedUnit(stored)['crew']).toBeDefined();
        expect(storedPerson(stored)['g']).toBeUndefined();
        expect(storedPerson(stored)['p']).toBeUndefined();
        expect(storedUnitState(stored)['d']).toEqual({ i: 'custom-deployment', h: 2 });
        const decoded = decodeForceFromStorage(stored).cbt!.units[0]!.unit as SerializedCBTUnitV2;
        expect(decoded.deployment.values.crewAssignment.positions).toEqual(original.deployment.values.crewAssignment.positions);
        const fixture = createDirectMekRuntimeFixture();
        const restored = await restoreMekUnit(decoded, fixture.entity, fixture.identity, {
            profileId: DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
            deployment: decoded.deployment.values,
            scenario: { id: 'megamek', ruleset: 'core-2026' },
        });
        expect(restored.getCrewAssignment().positions).toEqual(original.deployment.values.crewAssignment.positions);
    });

    it('keeps the AS destruction flag once and omits an empty system payload', () => {
        const force: ASSerializedForce = { version: 2, timestamp: '2026-09-01T12:00:00.000Z', instanceId: 'force:as-minimal', type: GameSystem.AS, name: 'Minimal',
            personnel: { people: [], assignments: [] },
            groups: [{ id: 'group:first', units: [{ id: 'unit:first', uuid: asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2'), state: { destroyed: true } }] }] };
        const stored = encodeForceForStorage(force);
        expect(stored['a']).toBeUndefined();
        expect(storedUnit(stored)['destroyed']).toBeTrue();
        expect(storedUnit(stored)['state']).toBeUndefined();
        expect(decodeForceFromStorage(stored)).toEqual(force);
    });

    it('rejects dangling or duplicate roster membership', () => {
        const stored = encodeForceForStorage(damagedForce());
        for (const indices of [[1], [0, 0], []]) {
            const invalid = structuredClone(stored);
            (invalid['groups'] as Record<string, unknown>[])[0]!['unitIndices'] = indices;
            expect(() => decodeForceFromStorage(invalid)).toThrow();
        }
    });

    it('round-trips reserves and an abandoned CBT unit without manufacturing occupants', async () => {
        const source = damagedForce();
        const original = source.cbt.units[0].unit as SerializedCBTUnitV2;
        const unit: SerializedCBTUnitV2 = { ...original,
            deployment: { ...original.deployment, values: { ...original.deployment.values,
                crewAssignment: { positions: [] } } },
            crew: { positions: [] },
        };
        const force = forceWithUnit(unit, 'force:reserve', 'Reserve');
        force.personnel = { people: [{ id: 'person:reserve', name: 'Morgan', portrait: 'Doctor_M_8', notes: 'Medical notes\nReady for duty', gunnery: 3, commander: true, edge: 2,
            abilities: ['future-cbt-ability'], health: { wounds: 2, unconscious: false, ejected: false } }], assignments: [] };
        const stored = encodeForceForStorage(force);
        expect(storedUnit(stored)['crew']).toBeUndefined();
        expect(storedPerson(stored)).toEqual({ id: 'person:reserve', name: 'Morgan', portrait: 'Doctor_M_8', notes: 'Medical notes\nReady for duty', g: 3, commander: true, edge: 2,
            abilities: ['future-cbt-ability'], health: { wounds: 2 } });
        const decoded = decodeForceFromStorage(stored);
        expect(decoded.personnel).toEqual(force.personnel);
        expect(encodeForceForStorage(decoded)).toEqual(stored);
        const fixture = createDirectMekRuntimeFixture();
        const restored = await restoreMekUnit(decoded.cbt!.units[0].unit as SerializedCBTUnitV2, fixture.entity, fixture.identity, {
            profileId: 'pristine', deployment: { id: 'default' }, scenario: { id: 'megamek', ruleset: 'core-2026' },
        });
        expect(restored.getCrewAssignment().positions).toEqual([]);
        expect(restored.query().crewState([...fixture.index.crewPositions.keys()][0]!).isAvailable()).toBeFalse();
    });

    it('rejects invalid person objects and duplicate identities across stations and reserves', () => {
        const stored = encodeForceForStorage(damagedForce());
        for (const person of [-1, 99, 0.5, {}, { id: 12 }]) {
            const invalid = structuredClone(stored);
            storedUnit(invalid)['crew'] = [person];
            expect(() => decodeForceFromStorage(invalid)).toThrow();
        }
        const repeated = structuredClone(stored);
        const person = storedPerson(repeated);
        storedUnit(repeated)['crew'] = [person, person];
        expect(() => decodeForceFromStorage(repeated)).toThrowError(/duplicate person/u);
        const assignedReserve = { ...stored, personnel: [storedPerson(stored)] };
        expect(() => decodeForceFromStorage(assignedReserve)).toThrowError(/duplicate person/u);
    });

    it('drops fields this version does not know wherever the saved force carries them', () => {
        const stored = encodeForceForStorage(damagedForce());
        const extended = structuredClone(stored) as Record<string, unknown>;
        extended['retired'] = 1;
        (extended['cbt'] as Record<string, unknown>)['retired'] = 1;
        (extended['groups'] as Record<string, unknown>[])[0]!['retired'] = 1;
        storedUnit(extended)['retired'] = 1;
        storedUnitState(extended)['retired'] = 1;
        storedPerson(extended)['retired'] = 1;

        const decoded = decodeForceFromStorage(extended);
        expect(decoded).toEqual(decodeForceFromStorage(stored));
        // The next save no longer carries them.
        expect(encodeForceForStorage(decoded)).toEqual(stored);
    });

    it('loads a unit whose saved state cannot be read pristine when asked, keeping the unit, its crew and the force', async () => {
        const force = damagedForce() as SerializedCBTForce;
        const broken = structuredClone(encodeForceForStorage(force));
        storedUnitState(broken)[CBT_UNIT_FIELD.locationState] = 'not rows';
        expect(() => decodeForceFromStorage(broken)).toThrow();

        const reset: string[] = [];
        const decoded = decodeForceFromStorage(broken, unitId => reset.push(unitId)) as SerializedCBTForce;
        const before = force.cbt.units[0]!.unit as SerializedCBTUnitV2;
        const after = decoded.cbt.units[0]!.unit as SerializedCBTUnitV2;
        expect(reset).toEqual([before.instanceId]);
        expect([after.instanceId, after.entity, after.sourceHashCanary])
            .toEqual([before.instanceId, before.entity, before.sourceHashCanary]);
        expect(after.deployment.values.crewAssignment).toEqual(before.deployment.values.crewAssignment);
        expect([after.locationState, after.slotState]).toEqual([undefined, undefined]);
        expect(decoded.cbt.roster).toEqual(force.cbt.roster);
        expect(decoded.cbt.encounter.c3Positions ?? []).toEqual([]);
        await expectAsync(validateSerializedCBTForceV2(decoded.cbt)).toBeResolved();

        // A non-Mek stays a non-Mek of its entity type, ready to rebuild from its Entity.
        const identity = createDirectMekRuntimeFixture().identity;
        const tank = new TestTankEntity();
        tank.uuid.set(identity);
        const scenario = { id: 'megamek', ruleset: 'total-warfare' } as const;
        const runtime = createNonMekUnit(tank, {
            instanceId: 'unit:reset-tank', uuid: identity, deployment: { id: 'default' }, scenario,
            initialStateProfileId: 'pristine-non-mek',
        });
        const brokenTank = structuredClone(encodeForceForStorage(forceWithUnit(runtime.serialize(), 'force:reset-tank', 'Tank')));
        storedUnitState(brokenTank)[CBT_UNIT_FIELD.locationState] = 'not rows';
        const tankUnit = (decodeForceFromStorage(brokenTank, () => undefined) as SerializedCBTForce).cbt.units[0]!.unit;
        expect((tankUnit as SerializedNonMekUnit).family).toEqual(runtime.serialize().family);
        expect(() => restoreNonMekUnit(tankUnit as SerializedNonMekUnit, tank, identity, scenario)).not.toThrow();
    });

    it('keeps V1 as the sole compatibility load format', () => {
        const force: SerializedForce = {
            version: 1,
            timestamp: '2026-09-01T12:00:00.000Z',
            instanceId: 'force:v1',
            type: GameSystem.CBT,
            name: 'Legacy force',
            groups: [],
        };

        expect(decodeForceFromStorage(JSON.parse(JSON.stringify(force)))).toEqual(force);
        const { version: _version, ...preVersionForce } = force;
        expect(decodeForceFromStorage(preVersionForce)).toEqual(force);
        expect(decodeForceFromStorage({ ...preVersionForce, eraId: 9 })).toEqual({ ...force, eraId: 'AOW' });
        expect(decodeForceFromStorage({ ...force, eraId: '255' })).toEqual({ ...force, eraId: 'SW-LL' });
    });

    it('keeps pending and committed Mek crew death distinct on the compact wire', () => {
        const fixture = createDirectMekRuntimeFixture();
        const positionId = [...fixture.index.crewPositions.keys()][0]!;
        expect(fixture.instance.dispatch({
            type: 'set-crew-state',
            positionId,
            wounds: 6,
            unconscious: false,
            ejected: false,
        })).toEqual(jasmine.objectContaining({ accepted: true, changed: true }));
        const ready = () => new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined });

        const pendingStored = encodeForceForStorage(forceWithUnit(
            ready().serialize(),
            'force:pending-crew-death',
            'Pending crew death',
        ));
        const pendingUnit = storedUnitState(pendingStored);
        expect(pendingUnit['w']).toBeUndefined();
        expect(storedPerson(pendingStored)['health']).toEqual({ wounds: 6 });

        expect(fixture.instance.dispatch({ type: 'end-phase' }))
            .toEqual(jasmine.objectContaining({ accepted: true, changed: true }));
        const committedStored = encodeForceForStorage(forceWithUnit(
            ready().serialize(),
            'force:committed-crew-death',
            'Committed crew death',
        ));
        const committedUnit = storedUnitState(committedStored);
        expect(committedUnit['w']).toBeUndefined();
        expect(storedPerson(committedStored)['health']).toEqual({ wounds: 6, dead: true });
        const decoded = decodeForceFromStorage(JSON.parse(JSON.stringify(committedStored)));
        expect((decoded.cbt!.units[0]!.unit as SerializedCBTUnitV2).crew.positions[0]?.dead).toBeTrue();
    });
});

function damagedForce(): SerializedCBTForce {
    const fixture = createDirectMekRuntimeFixture();
    const face = [...fixture.index.armorFaces.values()].find(candidate => candidate.maximumPoints > 2)!;
    expect(fixture.instance.dispatch({
        type: 'damage-armor',

        faceId: face.id,
        amount: 2,
        target: 'committed',
    }).accepted).toBeTrue();
    const slot = [...fixture.index.slots.values()].find(candidate => candidate.componentIds.length > 0)!;
    expect(fixture.instance.dispatch({
        type: 'hit-critical',

        slotId: slot.id,
        hits: 1,
        target: 'committed',
    }).accepted).toBeTrue();
    expect(fixture.instance.dispatch({
        type: 'end-phase',

        endTurnBoundary: true,
    }).accepted).toBeTrue();
    const pilotId = [...fixture.index.crewPositions.keys()][0]!;
    expect(fixture.instance.dispatch({
        type: 'set-pending-fall-consequences',

        pending: {
            eventId: 'fall:compact-storage',
            totalDamage: 10,
            hitArcLabel: 'Front',
            applyPilotHits: true,
            forceSeatbeltFailure: false,
            seatbeltPositionIds: [pilotId],
            headHits: 1,
            stage: 'crew-hits',
            seatbeltFailures: [pilotId],
        },
    }).accepted).toBeTrue();
    const ready = new CBTUnit<'mek'>({ uuid: fixture.identity, instanceId: fixture.instance.instanceId, baselineRef: fixture.instance.baselineRef, runtime: { kind: 'mek', binding: fixture.instance.mechanics(), state: fixture.instance.snapshot(), deployment: { values: fixture.initialized.deployment } }, nativeSource: undefined });
    const unit: SerializedCBTUnitV2 = {
        ...ready.serialize(),
        sourceHashCanary: asSourceHashCanary('k8zQ'),
    };
    return forceWithUnit(unit, 'force:compact-storage', 'Compact storage', { x: 203, y: 392 });
}

function byteLength(value: unknown): number {
    return new TextEncoder().encode(JSON.stringify(value)).length;
}

function storedPerson(stored: Readonly<Record<string, unknown>>, index = 0): Record<string, unknown> {
    const assigned = (stored['units'] as Record<string, unknown>[]).flatMap(unit =>
        (unit['crew'] ?? []) as (Record<string, unknown> | null)[]).filter(person => person !== null);
    return [...assigned, ...((stored['personnel'] ?? []) as Record<string, unknown>[])][index]!;
}

// Every existing round-trip fixture also exercises the codec ownership boundary,
// including rich Mek/non-Mek continuation state, crew, row order, and C3 history.
function encodeForceForStorage(force: SerializedForce) {
    const stored = encodeStorageRecord(force);
    expectDetachedObjects(force, stored);
    return stored;
}

function decodeForceFromStorage(value: unknown, onUnreadableUnitState?: (unitId: string) => void): SerializedForce {
    const decoded = decodeStorageRecord(value, onUnreadableUnitState);
    expectDetachedObjects(value, decoded);
    return decoded;
}

function expectDetachedObjects(source: unknown, result: unknown): void {
    const sourceObjects = new Set<object>();
    const visit = (value: unknown, inspect: (object: object, path: string) => void, path = '$'): void => {
        if (value === null || typeof value !== 'object') return;
        inspect(value, path);
        for (const [key, child] of Object.entries(value)) visit(child, inspect, `${path}.${key}`);
    };
    visit(source, object => sourceObjects.add(object));
    const sharedPaths: string[] = [];
    visit(result, (object, path) => { if (sourceObjects.has(object)) sharedPaths.push(path); });
    expect(sharedPaths).withContext('Storage bytes must not retain caller-owned objects').toEqual([]);
}

function storedUnit(stored: Readonly<Record<string, unknown>>, index = 0): Record<string, unknown> {
    return (stored['units'] as Record<string, unknown>[])[index]!;
}

function storedUnitState(stored: Readonly<Record<string, unknown>>, index = 0): Record<string, unknown> {
    return (storedUnit(stored, index)['state'] ?? {}) as Record<string, unknown>;
}

import { CBTUnit } from './cbt-unit';
