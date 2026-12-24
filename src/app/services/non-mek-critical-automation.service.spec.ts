// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';

import type { CBTForce } from '../models/cbt-force.model';
import type { CBTRuleset } from '../models/cbt-ruleset.model';
import { StaticEmplacementEntity } from '../models/entity/entities/misc/static-emplacement-entity';
import { buildingLocationName } from '../models/entity/types/building';
import { MountedArmor } from '../models/entity/components/armor';
import { MountedEngine } from '../models/entity/components/engine';
import type { BaseEntity } from '../models/entity/base-entity';
import type { JumpShipEntity } from '../models/entity/entities/largecraft/jumpship-entity';
import type { LocationId } from '../models/entity/entity-identifiers';
import {
    TestAeroSpaceFighterEntity, TestDropShipEntity, TestInfantryEntity, TestJumpShipEntity, TestProtoMekEntity,
    TestConvFighterEntity, TestSmallCraftEntity, TestSpaceStationEntity, TestSupportTankEntity, TestSupportVtolEntity,
    TestTankEntity, TestWarShipEntity,
} from '../models/entity/testing/test-entities';
import type { CBTForceMember } from '../models/force-member.model';
import { attackDamagePreview, readAttackHitLocation } from '../models/runtime/attack-hit-location';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import { addTestEquipment, addTestEquipmentWithFlags } from '../models/entity/testing/test-mounted-equipment';
import type { ArmorType } from '../models/entity/types';
import { AmmoEquipment, ArmorEquipment, MiscEquipment, WeaponEquipment } from '../models/equipment.model';
import { aeroCriticalType } from '../models/rules/aero-critical-rules';
import { systemDamageId, workingBayDoors } from '../models/rules/system-damage-rules';
import { restoreNonMekRuntimeForTest } from '../models/runtime/testing/unit-runtime-owner-fixture';
import { createDirectMekRuntimeFixture } from '../models/runtime/testing/direct-mek-runtime-fixture';
import { internalPassengerLoad } from '../models/runtime/internal-bay-loads';
import { aeroCargoLoss } from './non-mek-critical-automation.service';
import { createNonMekUnit } from '../models/runtime/cbt-non-mek-unit';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import { componentIdForMount } from '../models/runtime/unit-runtime-index';
import { CBTAutomationCheckService, resolveAutomationChecksAutomatically } from './cbt-automation-check.service';
import { CBTAutomationToastService } from './cbt-automation-toast.service';
import { CBTAutomationService } from './cbt-automation.service';
import { DirectNonMekAutomationService, type NonMekDamageGroup } from './direct-non-mek-automation.service';
import { OptionsService } from './options.service';
import { asUnitUuid } from './unit-catalog/unit-catalog.types';

const UUID = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5f2');

describe('NonMekCriticalAutomationService', () => {
    let mode: 'yes' | 'no' | 'ask';
    let service: DirectNonMekAutomationService;

    beforeEach(() => {
        mode = 'yes';
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: CBTAutomationService,
                    useValue: { resolve: async (_key: string, events: readonly { id: string }[]) => new Set(events.map(event => event.id)) },
                },
                {
                    provide: CBTAutomationCheckService,
                    useValue: { resolve: async (_key: string, checks: Parameters<typeof resolveAutomationChecksAutomatically>[0]) =>
                        resolveAutomationChecksAutomatically(checks) },
                },
                { provide: CBTAutomationToastService, useValue: { show: () => undefined } },
                {
                    provide: OptionsService,
                    useValue: {
                        cbtAutomationMode: () => mode,
                        options: () => ({ displayUnitNameFormat: 'innerSphereClan' }),
                    },
                },
            ],
        });
        service = TestBed.inject(DirectNonMekAutomationService);
    });

    const ammo = new AmmoEquipment({ id: 'Ammo_AC_5_Critical_Test', name: 'AC/5 Ammo', type: 'ammo',
        stats: { explosive: true }, ammo: { type: 'AC', rackSize: 5, shots: 20, damagePerShot: 1 } });
    const gauss = new WeaponEquipment({ id: 'Critical_Test_Gauss', name: 'Gauss Rifle', type: 'weapon',
        flags: ['F_BALLISTIC', 'F_DIRECT_FIRE'], stats: { explosive: true, criticalSlots: 7 },
        weapon: { ammoType: 'GAUSS', rackSize: 15, damage: '15', ranges: [7, 15, 22], explosionDamage: 20 } });

    function tank(withAmmo = false, withAutocannon = false, armorType?: ArmorType, ruleset: CBTRuleset = 'core-2026',
        caseFlag?: 'F_CASE' | 'F_CASE_P' | 'F_CASE_II', troopBay = false) {
        // Catalogued explosive with an explosion damage, as the shipped AC/5 is, though no autocannon explodes
        const autocannon = new WeaponEquipment({ id: 'Critical_Test_AC5', name: 'AC/5', type: 'weapon',
            flags: ['F_AC', 'F_BALLISTIC', 'F_DIRECT_FIRE'], stats: { explosive: true, criticalSlots: 4 },
            weapon: { ammoType: 'AC', rackSize: 5, damage: '5', ranges: [3, 6, 12], explosionDamage: 5 } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [ammo.id]: ammo, [autocannon.id]: autocannon }));
        entity.setTonnage(caseFlag ? 200 : 20);
        if (troopBay) entity.transporters.set([{ id: 'hold', kind: 'troop-space', totalSpace: 10, omni: false }]);
        if (caseFlag) {
            entity.hasTurret.set(true);
            addTestEquipmentWithFlags(entity, caseFlag, { location: caseFlag === 'F_CASE_II' ? 'Turret' : 'Body' });
        }
        if (armorType) {
            entity.setUniformArmor(new MountedArmor({ armor: new ArmorEquipment({
                id: armorType, name: armorType, type: 'armor', armor: { type: armorType } }) }));
        }
        for (const location of entity.locationOrder) entity.setArmorValue(location, 'front', caseFlag ? 20 : 10);
        const ammoId = withAmmo ? componentIdForMount(addTestEquipment(entity, ammo, { location: 'Rear', shotsCount: caseFlag ? 20 : 2 })) : null;
        const acId = withAutocannon ? componentIdForMount(addTestEquipment(entity, autocannon, { location: 'Rear' })) : null;
        return { ...criticalRuntime(entity, ruleset), ammoId, acId };
    }

    function criticalRuntime<T extends BaseEntity>(entity: T, ruleset: CBTRuleset) {
        entity.uuid.set(UUID);
        const runtime = createNonMekUnit(entity, { instanceId: 'critical-unit', uuid: UUID,
            scenario: { id: 'megamek', ruleset, options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const force = { getUnitSnapshot: () => ({ instanceId: runtime.instanceId, entity,
            index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(),
            editContext: { owner: runtime, state: runtime.snapshot() }, state: runtime.snapshot(), query: runtime.query(),
        }) } as unknown as CBTForce;
        const location = (code: string) => [...runtime.getIndex().locations.values()].find(row => row.code === code)!.id;
        const apply = (groups: readonly NonMekDamageGroup[], target: 'committed' | 'pending' = 'committed') =>
            service.applyWeaponHits(force, runtime.instanceId, groups, target,
                async (command: CBTUnitCommand) => runtime.dispatch(command));
        const hits = (id: ReturnType<typeof systemDamageId>) => runtime.snapshot().damageTracks.get(id)?.hits ?? 0;
        return { entity, runtime, force, location, apply, hits };
    }

    /** A 5-ton ProtoMech with `armor` on the left arm, a torso laser filling die faces 1-2 of torso critical weapon rolls. */
    function protoMek(autocannon = false, armor = 0, ruleset: CBTRuleset = 'core-2026', torsoArmor = 0) {
        const laser = autocannon
            ? new WeaponEquipment({ id: 'Critical_Test_PAC', name: 'ProtoMech AC/2', type: 'weapon',
                flags: ['F_AC', 'F_BALLISTIC', 'F_DIRECT_FIRE'], weapon: { ammoType: 'PAC', rackSize: 2, damage: '2', ranges: [4, 8, 12] } })
            : new WeaponEquipment({ id: 'Critical_Test_Laser', name: 'ER Small Laser', type: 'weapon',
                weapon: { damage: '5', ranges: [2, 4, 5] } });
        const entity = new TestProtoMekEntity(createTestEquipmentRegistry({ [laser.id]: laser }));
        entity.uuid.set(UUID);
        entity.setTonnage(5);
        entity.setArmorValue('Left Arm', 'front', armor);
        entity.setArmorValue('Torso', 'front', torsoArmor);
        const laserId = componentIdForMount(addTestEquipment(entity, laser, { location: 'Torso' }));
        const runtime = createNonMekUnit(entity, { instanceId: 'critical-protomek', uuid: UUID,
            scenario: { id: 'megamek', ruleset, options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const force = { getUnitSnapshot: () => ({ instanceId: runtime.instanceId, entity,
            index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(),
            editContext: { owner: runtime, state: runtime.snapshot() }, state: runtime.snapshot(), query: runtime.query(),
        }) } as unknown as CBTForce;
        const location = (code: string) => [...runtime.getIndex().locations.values()].find(row => row.code === code)!.id;
        const apply = (groups: readonly NonMekDamageGroup[]) => service.applyWeaponHits(force, runtime.instanceId, groups,
            'committed', async (command: CBTUnitCommand) => runtime.dispatch(command));
        const hits = (id: ReturnType<typeof systemDamageId>) => runtime.snapshot().damageTracks.get(id)?.hits ?? 0;
        const pilot = () => runtime.query().crewState(runtime.getCrewAssignment().positions[0]!.positionId);
        const applyInferno = (missiles: readonly import('../models/rules/inferno-rules').InfernoMissile[]) =>
            service.applyWeaponHits(force, runtime.instanceId, [], 'committed', async command => runtime.dispatch(command), missiles);
        return { runtime, location, apply, hits, pilot, laserId, applyInferno };
    }

    /** A fighter with 20 points of nose armor (Damage Threshold 2) and SI 10, and a nose Gauss rifle if asked. */
    function fighter(withGauss = false, ruleset: CBTRuleset = 'core-2026', transport = false,
        passenger?: ReturnType<typeof createDirectMekRuntimeFixture> | ReturnType<typeof tank>) {
        const registry = createTestEquipmentRegistry({ [gauss.id]: gauss });
        const entity = transport ? new TestDropShipEntity(registry) : new TestAeroSpaceFighterEntity(registry);
        entity.heatSinkType.set('Double');
        entity.heatSinkCount.set(10);
        if (transport) entity.transporters.set([{ id: 'hold', kind: 'bay', doors: 2, capacity: 600, bayNumber: 1,
            configuration: { type: 'cargo' }, omni: false },
            ...(passenger ? [{ id: 'mek', kind: 'bay' as const, doors: 1, capacity: 1, bayNumber: 2,
                configuration: { type: 'instance' in passenger ? 'mek' as const : 'light-vehicle' as const }, omni: false }] : [])]);
        entity.uuid.set(UUID);
        entity.structuralIntegrity.set(10);
        entity.setArmorValue('Nose', 'front', 20);
        const gaussId = withGauss ? componentIdForMount(addTestEquipment(entity, gauss, { location: 'Nose' })) : null;
        const runtime = createNonMekUnit(entity, { instanceId: 'critical-fighter', uuid: UUID,
            scenario: { id: 'megamek', ruleset, options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const carried = passenger && ('instance' in passenger ? passenger.instance : passenger.runtime);
        const force = {
            getUnitSnapshot: (id: string) => passenger && carried && id === carried.instanceId
                ? { entity: passenger.entity, index: carried.getIndex(), query: carried.query() }
                : { instanceId: runtime.instanceId, entity, index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(),
                    crewAssignment: runtime.getCrewAssignment(), editContext: { owner: runtime, state: runtime.snapshot() },
                    state: runtime.snapshot(), query: runtime.query() },
            dispatchUnitCommand: (id: string, command: CBTUnitCommand) => carried && id === carried.instanceId
                ? carried.dispatch(command) : { accepted: false },
        } as unknown as CBTForce;
        const location = (code: string) => [...runtime.getIndex().locations.values()].find(row => row.code === code)!.id;
        const apply = (groups: readonly NonMekDamageGroup[], target: 'pending' | 'committed' = 'committed') =>
            service.applyWeaponHits(force, runtime.instanceId, groups, target, async (command: CBTUnitCommand) => runtime.dispatch(command));
        const hits = (id: ReturnType<typeof systemDamageId>) => runtime.snapshot().damageTracks.get(id)?.hits ?? 0;
        return { entity, runtime, force, location, apply, hits, gaussId };
    }

    function rolls(...dice: number[]): void {
        const random = jasmine.isSpy(Math.random) ? Math.random as jasmine.Spy : spyOn(Math, 'random');
        random.calls.reset();
        random.and.returnValues(...dice.map(die => (die - 0.5) / 6));
    }

    const group = (locationId: LocationId, damage: number, overrides: Partial<NonMekDamageGroup> = {}): NonMekDamageGroup => ({
        locationId, damage, arc: 'front', effects: [], source: { kind: 'weapon', types: ['DE'] }, ...overrides,
    });

    it('rolls a critical for internal structure damage, moving down past results that cannot apply', async () => {
        const unit = tank();
        // 7 on the front column: no weapons for a malfunction or a stabilizer, so the sensors take the hit.
        rolls(3, 4);
        expect(await unit.apply([group(unit.location('Front'), 11)])).toBeTrue();
        expect(unit.runtime.query().remainingInternal(unit.location('Front'))).toBeLessThan(
            unit.runtime.getIndex().locations.get(unit.location('Front'))!.internalPoints);
        expect(unit.hits(systemDamageId('sensors', 1))).toBe(1);
    });

    for (const [Vehicle, result] of [[TestSupportTankEntity, 'engine'], [TestSupportVtolEntity, 'fuel-tank']] as const) {
        it(`applies a battery-powered ${Vehicle.name} rear critical of 12 as ${result} when damage commits`, async () => {
            const entity = new Vehicle();
            entity.setTonnage(20);
            entity.setArmorValue('Rear', 'front', 10);
            entity.barRating.set(5);
            entity.mountedEngine.set(new MountedEngine({ type: 'Battery', rating: 0, techBase: 'IS' }));
            const unit = criticalRuntime(entity, 'total-warfare');
            const track = systemDamageId(result, 1);
            rolls(6, 6);
            expect(await unit.apply([group(unit.location('Rear'), 1, { effects: ['critical'] })], 'pending')).toBeTrue();
            expect(Math.random).toHaveBeenCalledTimes(2);
            expect(unit.hits(track)).toBe(0);
            expect(unit.runtime.query().destroyed()).toBeFalse();
            expect(unit.runtime.dispatch({ type: 'end-phase' }).accepted).toBeTrue();
            expect(unit.hits(track)).toBe(1);
            expect(unit.runtime.query().destroyed()).toBe(result === 'fuel-tank');
        });
    }

    it('rolls for the hit-location critical even when armor holds, and skips everything when automation is off', async () => {
        const unit = tank();
        rolls(5, 5);
        expect(await unit.apply([group(unit.location('Front'), 2, { effects: ['critical'] })])).toBeTrue();
        expect(unit.hits(systemDamageId('commander'))).toBe(1);
        expect(unit.runtime.snapshot().vehicleCrewStun).toEqual([1, 1]);

        mode = 'no';
        expect(await unit.apply([group(unit.location('Front'), 2, { effects: ['critical'] })])).toBeTrue();
        expect(unit.hits(systemDamageId('commander'))).toBe(1);
    });

    it('applies ablation and hardened armor to vehicle critical checks by ruleset and armor-piercing ammo', async () => {
        // 5 + 5 = 10 hits the commander; 8 moves down past the stabilizer to the sensors. A hit-location 2 is a
        // through-armor check; an 8 or 12 is another critical. Total Warfare: ablation gives the 2 -2 (IO:AE p.80),
        // hardened every hit-location check -2 even against armor-piercing rounds, never the check for structure damage
        // (TO:AUE p.93). Core: ablation blocks the 2,
        // hardened gives -2 to the 2 only (Core p.91, errata v0.2), and armor-piercing rounds strip both (Core p.191).
        const ap = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing' } as const;
        const tac = ['critical', 'through-armor'] as const;
        const cases = [
            ['ANTI_PENETRATIVE_ABLATION', 'total-warfare', 2, tac, undefined, [0, 1]],
            ['ANTI_PENETRATIVE_ABLATION', 'total-warfare', 10, tac, undefined, [1, 0]],
            ['ANTI_PENETRATIVE_ABLATION', 'total-warfare', 2, ['critical'], undefined, [1, 0]],
            ['HARDENED', 'total-warfare', 2, tac, ap, [0, 1]],
            ['HARDENED', 'total-warfare', 2, ['critical'], undefined, [0, 1]],
            ['HARDENED', 'total-warfare', 21, [], undefined, [1, 0]],
            ['HARDENED', 'core-2026', 2, tac, undefined, [0, 1]],
            ['HARDENED', 'core-2026', 2, ['critical'], undefined, [1, 0]],
            ['HARDENED', 'core-2026', 21, [], undefined, [1, 0]],
            ['HARDENED', 'core-2026', 2, tac, ap, [1, 0]],
            ['ANTI_PENETRATIVE_ABLATION', 'core-2026', 2, tac, undefined, [0, 0]],
            ['ANTI_PENETRATIVE_ABLATION', 'core-2026', 10, tac, undefined, [0, 0]],
            ['ANTI_PENETRATIVE_ABLATION', 'core-2026', 2, ['critical'], undefined, [1, 0]],
            ['ANTI_PENETRATIVE_ABLATION', 'core-2026', 2, tac, ap, [1, 0]],
        ] as const;
        for (const [armor, ruleset, damage, effects, source, expected] of cases) {
            const unit = tank(false, false, armor, ruleset);
            rolls(5, 5);
            expect(await unit.apply([group(unit.location('Front'), damage, { effects, ...(source ? { source } : {}) })]))
                .toBeTrue();
            expect([unit.hits(systemDamageId('commander')), unit.hits(systemDamageId('sensors', 1))])
                .withContext(`${armor} ${ruleset} ${damage}${source ? ' armor-piercing' : ''}`).toEqual([...expected]);
        }
    });

    it('resolves a battle armor swarm separately from a vehicle hit-location 2', async () => {
        const swarm = { kind: 'physical', infantryCritical: 'swarm-damage' } as const;
        // Both checks roll 10. A modified 8 hits the sensors and an unmodified 10 hits the commander.
        for (const [ruleset, armor, sensors, commanders] of [
            ['core-2026', 'ANTI_PENETRATIVE_ABLATION', 0, 1], // TAC blocked, swarm unmodified
            ['total-warfare', 'ANTI_PENETRATIVE_ABLATION', 1, 1], // only the TAC takes -2
            ['core-2026', 'HARDENED', 1, 1], // only the TAC takes -2
            ['total-warfare', 'HARDENED', 2, 0], // both rolls take -2
        ] as const) {
            const unit = tank(false, false, armor, ruleset);
            rolls(5, 5, 5, 5);
            expect(await unit.apply([group(unit.location('Front'), 2,
                { source: swarm, effects: ['critical', 'through-armor'] })])).toBeTrue();
            expect(unit.hits(systemDamageId('commander'))).withContext(ruleset + armor).toBe(commanders);
            expect(unit.hits(systemDamageId('sensors', 1))).withContext(ruleset + armor).toBe(sensors > 0 ? 1 : 0);
            expect(unit.hits(systemDamageId('sensors', 2))).withContext(ruleset + armor).toBe(sensors > 1 ? 1 : 0);
        }
    });

    it('rolls a swarm critical against a grounded fighter even below its damage threshold', async () => {
        const unit = fighter();
        expect(unit.runtime.dispatch({ type: 'set-airborne', airborne: false }).accepted).toBeTrue();
        const nose = unit.location('Nose');
        rolls(4, 4);
        expect(await unit.apply([group(nose, 1, { source: { kind: 'physical' }, aeroCritical: 'avionics' })])).toBeTrue();
        expect(unit.hits(systemDamageId('avionics', 1))).toBe(0);
        expect(await unit.apply([group(nose, 1, { source: { kind: 'physical', infantryCritical: 'swarm-damage' },
            aeroCritical: 'avionics' })])).toBeTrue();
        expect(unit.hits(systemDamageId('avionics', 1))).toBe(1);
        expect(Math.random).toHaveBeenCalledTimes(2);
    });

    it('rolls an armor-piercing vehicle critical for a hit that damages only armor, and none past the armor', async () => {
        const armorPiercing = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 5 } as const;
        // 6 + 6 = 12 on the front column: TW -3 makes 9, the sensors; Core -2 makes 10, the commander (TW p.140, Core p.191).
        for (const [ruleset, expected] of [['total-warfare', [0, 1]], ['core-2026', [1, 0]]] as const) {
            const unit = tank(false, false, undefined, ruleset);
            rolls(6, 6);
            expect(await unit.apply([group(unit.location('Front'), 5, { source: armorPiercing })])).toBeTrue();
            expect([unit.hits(systemDamageId('commander')), unit.hits(systemDamageId('sensors', 1))])
                .withContext(ruleset).toEqual([...expected]);
        }
        // Damage past the armor rolls only the internal structure check: one 2D6, 3 + 4 moving down to the sensors.
        const unit = tank(false, false, undefined, 'total-warfare');
        rolls(3, 4);
        expect(await unit.apply([group(unit.location('Front'), 11, { source: armorPiercing })])).toBeTrue();
        expect(unit.hits(systemDamageId('sensors', 1))).toBe(1);
        expect((Math.random as jasmine.Spy).calls.count()).toBe(2);
    });

    it('rolls a ProtoMech armor-piercing check on the Determining Critical Hits Table', async () => {
        const unit = protoMek(false, 3);
        // 5 + 5 = 10, less 2 for a Core AC/5: 8 crosses off one box of the arm.
        rolls(5, 5);
        expect(await unit.apply([group(unit.location('Left Arm'), 3,
            { source: { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 5 } })])).toBeTrue();
        expect(unit.hits(systemDamageId('left-arm', 1))).toBe(1);
        expect(unit.hits(systemDamageId('left-arm', 2))).toBe(0);
    });

    for (const ruleset of ['total-warfare', 'core-2026'] as const) {
        it(`checks the ProtoMech torso armor a tandem-charge SRM hits through a missing arm under ${ruleset}`, async () => {
            const source = { kind: 'weapon', types: ['M'], ammo: 'tandem-charge' } as const;
            const unit = protoMek(false, 3, ruleset, 5);
            const arm = unit.location('Left Arm');
            const torso = unit.location('Torso');
            const torsoFace = [...unit.runtime.getIndex().armorFaces.values()].find(face => face.locationId === torso)!;
            expect(unit.runtime.dispatch({ type: 'damage-internal', locationId: arm,
                amount: unit.runtime.query().remainingInternal(arm), target: 'committed' }).accepted).toBeTrue();

            rolls(4, 5); // 9 − 2 = 7. The roll is made but does not mark a box.
            expect(await unit.apply([group(arm, 2, { source })])).toBeTrue();
            expect(unit.runtime.query().remainingArmor(torsoFace.id)).toBe(3);
            expect((Math.random as jasmine.Spy).calls.count()).toBe(2);
            expect(unit.hits(systemDamageId('torso', 1))).toBe(0);

            rolls(5, 5, 1, 6, 6); // 10 − 2 = 8. Apply the one critical to the torso.
            expect(await unit.apply([group(torso, 2, { source, transferred: true })])).toBeTrue();
            expect(unit.runtime.query().remainingArmor(torsoFace.id)).toBe(1);
            expect(unit.hits(systemDamageId('torso', 1))).toBe(1);
            expect(unit.hits(systemDamageId('torso', 2))).toBe(0);
        });
        it(`applies the AP autocannon transfer rule when the hit table already redirected a missing ProtoMech arm under ${ruleset}`, async () => {
            const unit = protoMek(false, 0, ruleset, 5);
            const source = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 5 } as const;
            rolls(5, 4);
            expect(await unit.apply([group(unit.location('Torso'), 2, { source, transferred: true })])).toBeTrue();
            expect(Math.random).toHaveBeenCalledTimes(ruleset === 'core-2026' ? 2 : 0);
        });
    }

    it('does not start a second tandem-charge check where damage spills out of a newly destroyed arm', async () => {
        const unit = protoMek(false, 0, 'total-warfare', 5);
        const arm = unit.location('Left Arm');
        rolls(6, 6, 6, 6); // Crew injury from losing the arm can require its own check.
        expect(await unit.apply([group(arm, unit.runtime.query().remainingInternal(arm) + 1,
            { source: { kind: 'weapon', types: ['M'], ammo: 'tandem-charge' } })])).toBeTrue();
        expect(unit.runtime.query().remainingInternal(arm)).toBe(0);
        expect(unit.hits(systemDamageId('torso', 1))).toBe(0);
    });

    it('makes the tandem-charge armor check on a tank and resolves a standard SRM hit on a fighter', async () => {
        const source = { kind: 'weapon', types: ['M'], ammo: 'tandem-charge' } as const;
        const vehicle = tank(false, false, undefined, 'total-warfare');
        rolls(6, 6); // Front column: 12 − 2 = 10 (commander).
        expect(await vehicle.apply([group(vehicle.location('Front'), 2, { source })])).toBeTrue();
        expect(vehicle.hits(systemDamageId('commander'))).toBe(1);

        const aero = fighter();
        rolls(6, 6);
        expect(await aero.apply([group(aero.location('Nose'), 2, { source, aeroCritical: 'avionics' })])).toBeTrue();
        expect((Math.random as jasmine.Spy).calls.count()).toBe(0);
    });

    it('adds a modified fighter AP check for armor-only damage under Core', async () => {
        const source = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 2 } as const;
        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            const unit = fighter(false, ruleset);
            const nose = unit.location('Nose');
            const hit = (damage: number) => group(nose, damage, { source, aeroCritical: 'avionics' });
            // Below or at the damage threshold, only Core rolls. The AC/2 needs 11 to score an 8.
            rolls(5, 5);
            expect(await unit.apply([hit(2)])).toBeTrue();
            expect(Math.random).toHaveBeenCalledTimes(ruleset === 'core-2026' ? 2 : 0);
            expect(unit.hits(systemDamageId('avionics', 1))).toBe(0);
            rolls(5, 6);
            expect(await unit.apply([hit(2)])).toBeTrue();
            expect(unit.hits(systemDamageId('avionics', 1))).toBe(ruleset === 'core-2026' ? 1 : 0);
            // The AC/5 exceeds the threshold. The threshold roll succeeds and the separate AP roll (9 - 2) misses.
            rolls(4, 4, 5, 4);
            expect(await unit.apply([group(nose, 5,
                { source: { ...source, rackSize: 5 }, aeroCritical: 'avionics' })])).toBeTrue();
            expect(Math.random).toHaveBeenCalledTimes(ruleset === 'core-2026' ? 4 : 2);
            expect(unit.hits(systemDamageId('avionics', ruleset === 'core-2026' ? 2 : 1))).toBe(1);
            // Eleven points of armor remain. Damage that reaches SI gives only the threshold and SI checks.
            rolls(3, 4, 3, 4);
            expect(await unit.apply([hit(13)])).toBeTrue();
            expect(Math.random).toHaveBeenCalledTimes(4);
        }
    });

    it('modifies a TW vehicle AP check only while the struck face keeps ablation armor', async () => {
        const source = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 10 } as const;
        for (const [damage, expected] of [[9, [0, 1]], [10, [1, 0]]] as const) {
            const unit = tank(false, false, 'ANTI_PENETRATIVE_ABLATION', 'total-warfare');
            rolls(6, 6); // AC/10: 12 - 2 hits the commander; 12 - 2 - 2 hits the sensors.
            expect(await unit.apply([group(unit.location('Front'), damage, { source })])).toBeTrue();
            expect([unit.hits(systemDamageId('commander')), unit.hits(systemDamageId('sensors', 1))]).toEqual([...expected]);
        }
    });

    it('makes neither a TAC nor an AP check when ferro-lamellor absorbs the whole hit', async () => {
        const source = { kind: 'weapon', types: ['DB'], ammo: 'armor-piercing', rackSize: 5 } as const;
        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            const unit = tank(false, false, 'FERRO_LAMELLOR', ruleset);
            rolls();
            expect(await unit.apply([group(unit.location('Front'), 1, { source, effects: ['critical', 'through-armor'] })])).toBeTrue();
            expect(Math.random).withContext(ruleset).not.toHaveBeenCalled();
        }
    });

    for (const target of ['committed', 'pending'] as const) {
        it(`destroys a Core autocannon on a second ${target} hit later in the same batch`, async () => {
            const unit = tank(false, true);
            // 11 on the rear column without ammunition: Weapon Destroyed; each 1D6 then picks the only weapon
            rolls(5, 6, 1, 5, 6, 1);
            const rear = unit.location('Rear');
            const perspective = target === 'pending' ? 'preview' : 'committed';
            expect(await unit.apply([group(rear, 2, { effects: ['critical'] })], target)).toBeTrue();
            // Core pp.92, 183: the first is only noted
            expect(unit.runtime.query().componentStatus(unit.acId!, perspective)).toBe('available');
            rolls(5, 6, 1, 5, 6, 1);
            const batch = tank(false, true);
            const batchRear = batch.location('Rear');
            expect(await batch.apply([
                group(batchRear, 2, { effects: ['critical'] }),
                group(batchRear, 2, { effects: ['critical'] }),
            ], target)).toBeTrue();
            expect(batch.runtime.query().componentStatus(batch.acId!, perspective)).toBe('destroyed');
            // A standard autocannon is not explosive (Core p.183, "Type: DB, S"): the destroyed gun deals no damage
            expect(batch.runtime.query().remainingInternal(batchRear, perspective))
                .toBe(batch.runtime.getIndex().locations.get(batchRear)!.internalPoints);
        });
    }

    it('explodes all ammunition into the struck location', async () => {
        const unit = tank(true);
        const notice = spyOn(TestBed.inject(CBTAutomationToastService), 'show');
        // 11 on the rear column: Ammunition, 2 shots × 5 damage into the rear structure.
        rolls(5, 6);
        const rear = unit.location('Rear');
        const before = unit.runtime.query().remainingInternal(rear);
        expect(await unit.apply([group(rear, 2, { effects: ['critical'] })])).toBeTrue();
        expect(unit.runtime.query().componentStatus(unit.ammoId!)).toBe('destroyed');
        expect(unit.runtime.query().remainingInternal(rear)).toBe(Math.max(0, before - 10));
        expect(notice).toHaveBeenCalledWith(unit.runtime.instanceId, jasmine.any(String),
            jasmine.stringMatching(/AC\/5 Ammo explosion · 10 base damage/), 'error');
    });

    it('reviews a manual extended fuel tank critical as a 20-point explosion', async () => {
        const fuel = new MiscEquipment({ id: 'Test Fuel', name: 'Extended Fuel Tank', type: 'misc',
            flags: ['F_FUEL'], stats: { explosive: true } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [fuel.id]: fuel }));
        entity.setTonnage(50);
        const componentId = componentIdForMount(addTestEquipment(entity, fuel, { location: 'Rear' }));
        const { runtime, force } = criticalRuntime(entity, 'total-warfare');
        const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.callThrough();
        await service.prepareCommand(force, runtime.instanceId, {
            type: 'set-component-status', componentId, status: 'destroyed', target: 'pending',
        });
        const [key, events, options] = resolve.calls.mostRecent().args;
        expect(key).toBe('internalExplosionsCheck');
        expect(options?.interactive).toBeTrue();
        expect(events[0]!.description).toBe('20 base damage.');
    });

    it('resolves a vehicle Ammunition result once for all loaded bins at the struck location, excluding one-shots', async () => {
        const single = new WeaponEquipment({ id: 'One-shot AC/5', name: 'One-shot AC/5', type: 'weapon',
            flags: ['F_ONE_SHOT'], weapon: { ammoType: 'AC', rackSize: 5 } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [ammo.id]: ammo, [single.id]: single }));
        entity.setTonnage(200);
        entity.hasTurret.set(true);
        entity.setArmorValue('Turret', 'front', 20);
        const body = componentIdForMount(addTestEquipment(entity, ammo, { location: 'Body', shotsCount: 1 }));
        const rear = componentIdForMount(addTestEquipment(entity, ammo, { location: 'Rear', shotsCount: 2 }));
        const weapon = componentIdForMount(addTestEquipment(entity, single, { location: 'Front' }));
        const { runtime, location, apply } = criticalRuntime(entity, 'total-warfare');
        const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.callThrough();
        const turret = location('Turret');
        rolls(5, 6);
        expect(await apply([group(turret, 1, { effects: ['critical'] })], 'pending')).toBeTrue();
        const reviews = resolve.calls.allArgs().filter(([key]) => key === 'internalExplosionsCheck');
        expect(reviews.length).toBe(1);
        expect(reviews[0]![1][0]!.description).toContain('15 base damage');
        expect(runtime.query().componentStatus(body, 'preview')).toBe('destroyed');
        expect(runtime.query().componentStatus(rear, 'preview')).toBe('destroyed');
        expect(runtime.query().componentStatus(weapon, 'preview')).toBe('available');
        expect(runtime.query().remainingAmmo(weapon)).toBe(1);
        expect(runtime.query().remainingInternal(turret, 'preview')).toBe(5);
        expect(runtime.query().remainingInternal(location('Rear'), 'preview')).toBe(20);
        expect(runtime.query().remainingInternal(turret, 'committed')).toBe(20);
    });

    for (const Unit of [TestTankEntity, TestAeroSpaceFighterEntity]) {
        it(`does not turn a ${Unit.name} bin edit into an ammunition critical`, async () => {
            const entity = new Unit(createTestEquipmentRegistry({ [ammo.id]: ammo }));
            const componentId = componentIdForMount(addTestEquipment(entity, ammo, {
                location: Unit === TestTankEntity ? 'Rear' : 'Nose', shotsCount: 5,
            }));
            const { runtime, force } = criticalRuntime(entity, 'total-warfare');
            const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve');
            const command = { type: 'hit-components', componentIds: [componentId], target: 'pending' } as const;
            expect(await service.prepareCommand(force, runtime.instanceId, command)).toEqual({ command });
            expect(resolve).not.toHaveBeenCalled();
        });
    }

    it('reviews a manual vehicle Gauss hit under Auto and damages its mount without destroying other ammunition', async () => {
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [ammo.id]: ammo, [gauss.id]: gauss }));
        entity.setTonnage(200);
        const bin = componentIdForMount(addTestEquipment(entity, ammo, { location: 'Body', shotsCount: 2 }));
        const weapon = componentIdForMount(addTestEquipment(entity, gauss, { location: 'Front' }));
        const { runtime, force, location } = criticalRuntime(entity, 'total-warfare');
        const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.callThrough();
        const before = force.getUnitSnapshot(runtime.instanceId)!;
        const prepared = await service.prepareCommand(force, runtime.instanceId, {
            type: 'hit-components', componentIds: [weapon], target: 'pending',
        });
        const [key, events, options] = resolve.calls.mostRecent().args;
        expect(key).toBe('internalExplosionsCheck');
        expect(options?.interactive).toBeTrue();
        expect(events[0]!.description).toContain('20 base damage');
        const result = runtime.dispatch(prepared.command);
        expect(await service.afterCommand(force, runtime.instanceId, before, prepared, result,
            async command => runtime.dispatch(command))).toBeTrue();
        expect(runtime.query().remainingInternal(location('Front'), 'preview')).toBe(0);
        expect(runtime.query().remainingInternal(location('Rear'), 'preview')).toBe(20);
        expect(runtime.query().componentStatus(bin, 'preview')).toBe('available');
    });

    it('lets combat mark ammunition destroyed without applying the explosion or forcing an interactive review', async () => {
        const unit = tank(true);
        const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.callFake(async (key, events) =>
            new Set(key === 'internalExplosionsCheck' ? [] : events.map(event => event.id)));
        const rear = unit.location('Rear');
        const before = unit.runtime.query().remainingInternal(rear);
        rolls(5, 6);
        expect(await unit.apply([group(rear, 2, { effects: ['critical'] })])).toBeTrue();
        expect(resolve.calls.allArgs().map(args => args[0])).toEqual(['criticalHitChanceCheck', 'internalExplosionsCheck']);
        expect(resolve.calls.mostRecent().args[2]?.interactive).toBeUndefined();
        // Closing would drop the rest of the attack, which keeps no owed hit to come back to.
        expect(resolve.calls.mostRecent().args[2]?.allowCancel).toBeFalse();
        expect(unit.runtime.query().componentStatus(unit.ammoId!)).toBe('destroyed');
        expect(unit.runtime.query().remainingInternal(rear)).toBe(before);
    });

    it('applies the Core explosion caps to turret structure and armor, including a CASE-P vent roll', async () => {
        for (const [flag, die, internalLeft, armorLeft] of [
            ['F_CASE', 6, 10, 9], ['F_CASE_II', 6, 19, 9],
            ['F_CASE_P', 3, 10, 9], ['F_CASE_P', 2, 0, 19],
        ] as const) {
            const unit = tank(true, false, undefined, 'core-2026', flag);
            const turret = unit.location('Turret');
            const face = unit.runtime.getIndex().locations.get(turret)!.armorFaceIds[0]!;
            // 11 on the turret column explodes the ammunition. The attack itself takes one turret armor.
            rolls(5, 6, die);
            expect(await unit.apply([group(turret, 1, { effects: ['critical'] })], 'pending')).toBeTrue();
            expect(unit.runtime.query().remainingInternal(turret, 'preview')).withContext(flag).toBe(internalLeft);
            expect(unit.runtime.query().remainingArmor(face, 'preview')).withContext(flag).toBe(armorLeft);
            expect(unit.runtime.query().remainingInternal(turret, 'committed')).toBe(20);
            const rear = unit.runtime.getIndex().locations.get(unit.location('Rear'))!.armorFaceIds[0]!;
            expect(unit.runtime.query().remainingArmor(rear, 'preview')).toBe(20);
            expect(unit.runtime.query().crewState(unit.runtime.getCrewAssignment().positions[0]!.positionId).unconscious).toBeFalse();
            expect((Math.random as jasmine.Spy).calls.count()).toBe(flag === 'F_CASE_P' ? 3 : 2);
        }
    });

    it('vents Total Warfare vehicle CASE into the rear armor and stuns the crew', async () => {
        const unit = tank(true, false, undefined, 'total-warfare', 'F_CASE');
        const turret = unit.location('Turret');
        rolls(5, 6);
        expect(await unit.apply([group(turret, 1, { effects: ['critical'] })])).toBeTrue();
        expect(unit.runtime.query().remainingInternal(turret)).toBe(20);
        const rear = unit.runtime.getIndex().locations.get(unit.location('Rear'))!.armorFaceIds[0]!;
        expect(unit.runtime.query().remainingArmor(rear)).toBe(0);
        expect(unit.runtime.snapshot().vehicleCrewStun).toEqual([1, 1]);
    });

    it('delivers the triggering projectile damage to the infantry actually in the bay', async () => {
        const unit = tank(false, false, undefined, 'total-warfare', undefined, true);
        const infantry = new TestInfantryEntity();
        infantry.uuid.set(UUID);
        infantry.squadSize.set(10);
        infantry.squadCount.set(3);
        const passenger = createNonMekUnit(infantry, { instanceId: 'aboard', uuid: UUID,
            scenario: { id: 'megamek', ruleset: 'total-warfare', options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const original = unit.force.getUnitSnapshot.bind(unit.force);
        spyOn(unit.force, 'getUnitSnapshot').and.callFake(id => id === 'aboard' ? { ...original(unit.runtime.instanceId)!,
            instanceId: id, entity: infantry, index: passenger.getIndex(), state: passenger.snapshot(), query: passenger.query(),
            crewAssignment: passenger.getCrewAssignment() } : original(id));
        (unit.force as unknown as { dispatchUnitCommand: (id: string, command: CBTUnitCommand) => unknown }).dispatchUnitCommand =
            async (id, command) => id === 'aboard' && passenger.dispatch(command);
        expect(unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [{ bay: 'hold', unitId: 'aboard', tons: 3 }] }).changed).toBeTrue();
        const loc = [...passenger.getIndex().locations.values()].find(l => l.code === 'Infantry')!;
        const strength = passenger.query().remainingInternal(loc.id);
        for (const damage of [2, 15]) {
            rolls(3, 3, 1, 1);
            expect(await unit.apply([group(unit.location('Left'), 1, { projectileDamage: damage, effects: ['critical'] })])).toBeTrue();
        }
        expect(passenger.query().remainingInternal(loc.id)).toBe(strength - 17);
    });

    it('rolls motive damage with the direction and motive modifiers', async () => {
        const unit = tank();
        // 3 + 3 from the side (+2) on tracks = 8: moderate damage.
        rolls(3, 3);
        expect(await unit.apply([group(unit.location('Left'), 2, { arc: 'left', effects: ['motive'] })])).toBeTrue();
        expect(unit.hits(systemDamageId('motive', 2))).toBe(1);
    });

    it('applies linked building hits to the shared CF of its struck hex without damaging an adjoining hex', async () => {
        const entity = new StaticEmplacementEntity(createTestEquipmentRegistry({}));
        entity.uuid.set(UUID);
        entity.height.set(2);
        entity.buildingType.set(2);
        entity.constructionFactor.set(40);
        const hexes = [{ q: 0, r: 0 }, { q: 1, r: 0 }];
        entity.coordinates.set(hexes);
        const unit = createNonMekUnit(entity, { instanceId: 'building', uuid: UUID,
            scenario: { id: 'megamek', ruleset: 'total-warfare' }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const getUnitSnapshot = () => ({ entity, index: unit.getIndex(), state: unit.snapshot(),
            crewAssignment: unit.getCrewAssignment(), editContext: { owner: unit, state: unit.snapshot() },
            query: unit.query(), ruleset: unit.ruleset(), instanceId: unit.instanceId, uuid: UUID });
        const force = { getUnitSnapshot } as unknown as CBTForce;
        const location = (hex: number, floor: number) => [...unit.getIndex().locations.values()]
            .find(row => row.code === buildingLocationName(hexes[hex], floor))!.id;
        for (const [target, floor, amount] of [['pending', 1, 4], ['committed', 0, 3]] as const) {
            expect(await service.applyWeaponHits(force, unit.instanceId, [group(location(0, floor), amount)], target,
                async command => unit.dispatch(command))).toBeTrue();
            unit.dispatch({ type: 'end-phase' });
        }
        expect([location(0, 0), location(0, 1), location(1, 0), location(1, 1)]
            .map(id => unit.query().remainingInternal(id))).toEqual([33, 33, 40, 40]);
    });

    it('marks ProtoMech critical boxes, destroying the arm on its second box and wounding the pilot on shaded boxes', async () => {
        const unit = protoMek();
        // 10: two critical hits; the arm's second (shaded) box destroys it and wounds the pilot. Then a consciousness roll.
        rolls(5, 5, 6, 6);
        expect(await unit.apply([group(unit.location('Left Arm'), 1)])).toBeTrue();
        expect(unit.hits(systemDamageId('left-arm', 1))).toBe(1);
        expect(unit.hits(systemDamageId('left-arm', 2))).toBe(1);
        expect(unit.runtime.query().remainingInternal(unit.location('Left Arm'))).toBe(0);
        expect(unit.pilot().wounds).toBe(1);
    });

    it('wounds a ProtoMech pilot once across a weapon’s groups but again for a different weapon', async () => {
        for (const separate of [false, true]) {
            const unit = protoMek(false, 0, 'total-warfare');
            // Each arm loses its only internal point, crossing both boxes; the rolls are consciousness checks.
            rolls(6, 6, 6, 6, 6, 6);
            expect(await unit.apply([group(unit.location('Right Arm'), 1, { attackIndex: 0 }),
                group(unit.location('Left Arm'), 1, { attackIndex: separate ? 1 : 0 })])).toBeTrue();
            expect(unit.pilot().wounds).toBe(separate ? 2 : 1);
        }
    });

    it('keeps the per-attack pilot wound limit when inferno missiles destroy multiple ProtoMech locations', async () => {
        for (const separate of [false, true]) {
            const unit = protoMek(false, 0, 'total-warfare');
            rolls(6, 6, 6, 6);
            const missiles = ['Right Arm', 'Left Arm'].flatMap((arm, index) => Array.from({ length: 3 }, () => ({
                attackIndex: separate ? index : 0,
                location: { kind: 'non-mek' as const, locationId: unit.location(arm), label: arm, arc: 'front' as const, effects: [] },
            })));
            expect(await unit.applyInferno(missiles)).toBeTrue();
            expect(unit.pilot().wounds).toBe(separate ? 2 : 1);
        }
    });

    it('rolls for a torso weapon on a ProtoMech torso critical', async () => {
        const unit = protoMek();
        // 8: one critical hit; torso weapon roll 1 destroys the laser; the shaded box wounds the pilot.
        rolls(4, 4, 1, 6, 6);
        expect(await unit.apply([group(unit.location('Torso'), 1)])).toBeTrue();
        expect(unit.hits(systemDamageId('torso', 1))).toBe(1);
        expect(unit.runtime.query().componentStatus(unit.laserId)).toBe('destroyed');
        expect(unit.pilot().wounds).toBe(1);
    });

    it('leaves a Core autocannon working on its first torso weapon critical and destroys it on the second', async () => {
        const unit = protoMek(true);
        rolls(4, 4, 1, 6, 6);
        expect(await unit.apply([group(unit.location('Torso'), 1)])).toBeTrue();
        // Core pp.92, 183: the first critical hit to an autocannon is noted and the gun keeps working
        expect(unit.runtime.query().componentStatus(unit.laserId)).toBe('available');
        expect(unit.runtime.snapshot().components.get(unit.laserId)?.autocannonHit).toBeTrue();
        expect(unit.runtime.dispatch({ type: 'set-system-damage-level', system: 'torso', level: 0, target: 'committed',
            timestamp: 1 }).accepted).toBeTrue();
        rolls(4, 4, 1, 6, 6);
        expect(await unit.apply([group(unit.location('Torso'), 1)])).toBeTrue();
        expect(unit.runtime.query().componentStatus(unit.laserId)).toBe('destroyed');
    });

    for (const [Unit, feedback] of [
        [TestAeroSpaceFighterEntity, true], [TestSmallCraftEntity, true],
        [TestConvFighterEntity, false], [TestDropShipEntity, false],
    ] as const) {
        it(`applies explosive weapon SI damage ${feedback ? 'with' : 'without'} feedback for ${Unit.name}`, async () => {
            const entity = new Unit(createTestEquipmentRegistry({ [gauss.id]: gauss }));
            entity.structuralIntegrity.set(10);
            const gaussId = componentIdForMount(addTestEquipment(entity, gauss, { location: 'Nose' }));
            const { runtime, force, location } = criticalRuntime(entity, 'total-warfare');
            const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.callThrough();
            const before = force.getUnitSnapshot(runtime.instanceId)!;
            const prepared = await service.prepareCommand(force, runtime.instanceId, {
                type: 'hit-components', componentIds: [gaussId], target: 'committed',
            });
            const effects = resolve.calls.mostRecent().args[1][0]!.effects!;
            expect(effects).toContain('2 structural integrity damage');
            expect(effects.includes('1 pilot hit')).toBe(feedback);
            const result = runtime.dispatch(prepared.command);
            rolls(6, 6);
            expect(await service.afterCommand(force, runtime.instanceId, before, prepared, result,
                async command => runtime.dispatch(command))).toBeTrue();
            expect(runtime.query().remainingInternal(location('SI'))).toBe(8);
            expect(runtime.query().crewState(runtime.getCrewAssignment().positions[0]!.positionId).wounds).toBe(feedback ? 1 : 0);
        });
    }

    it('cancels a manual aerospace Gauss hit before any changes and skips just the explosion on Skip', async () => {
        const { force, runtime, gaussId, location } = fighter(true);
        const resolve = spyOn(TestBed.inject(CBTAutomationService), 'resolve').and.resolveTo(null);
        const command = { type: 'hit-components', componentIds: [gaussId!], target: 'committed' } as const;
        const before = force.getUnitSnapshot(runtime.instanceId)!;
        const si = location('SI');
        const remaining = runtime.query().remainingInternal(si);
        expect((await service.prepareCommand(force, runtime.instanceId, command)).cancelled).toBeTrue();
        expect(resolve.calls.mostRecent().args[2]?.interactive).toBeTrue();
        expect(resolve.calls.mostRecent().args[2]?.allowCancel).toBeTrue();
        expect(resolve.calls.mostRecent().args[1][0]!.effects).toEqual(['1 structural integrity damage', '1 pilot hit']);
        expect(runtime.query().componentStatus(gaussId!)).toBe('available');
        resolve.and.resolveTo(new Set());
        const prepared = await service.prepareCommand(force, runtime.instanceId, command);
        const result = runtime.dispatch(prepared.command);
        expect(await service.afterCommand(force, runtime.instanceId, before, prepared, result,
            async edit => runtime.dispatch(edit))).toBeTrue();
        expect(runtime.query().componentStatus(gaussId!)).toBe('destroyed');
        expect(runtime.query().remainingInternal(si)).toBe(remaining);
        expect(runtime.query().crewState(runtime.getCrewAssignment().positions[0]!.positionId).wounds).toBe(0);
    });

    it('applies an exploding aerospace weapon as an ammunition explosion of its location', async () => {
        const unit = fighter(true);
        // 4 + 4 = 8 destroys the only weapon, which explodes: Core 2 per slot is 14, a tenth of it to the SI (TW pp.161,
        // 240), and the pilot takes 1 hit (TW p.41), then rolls consciousness
        rolls(4, 4, 1, 6, 6);
        expect(await unit.apply([group(unit.location('Nose'), 5, { aeroCritical: 'weapon' })])).toBeTrue();
        expect(unit.runtime.query().componentStatus(unit.gaussId!)).toBe('destroyed');
        const si = [...unit.runtime.getIndex().locations.values()].find(location => location.code === 'SI')!;
        expect(unit.runtime.query().remainingInternal(si.id)).toBe(si.internalPoints - 1);
        expect(unit.runtime.query().crewState(unit.runtime.getCrewAssignment().positions[0]!.positionId).wounds).toBe(1);
    });

    it('reduces double heat sink dissipation by two per sink, retaining damage after reload', async () => {
        const unit = fighter();
        const capacity = () => unit.runtime.query().projection().aero!.heat.dissipation;
        expect(capacity()).toBe(20);
        rolls(5, 5);
        await unit.apply([group(unit.location('Nose'), 3, { aeroCritical: 'heat-sink' })]);
        expect(capacity()).toBe(18);
        const restored = restoreNonMekRuntimeForTest(unit.runtime.serialize(), unit.entity, 'core-2026');
        expect(restored.query().projection().aero!.heat.dissipation).toBe(18);
        rolls(5, 5);
        await unit.apply([group(unit.location('Nose'), 3, { aeroCritical: 'heat-sink',
            source: { kind: 'weapon', types: ['DE'], capitalScale: true } })]);
        expect(capacity()).toBe(0);
    });

    it('damages an operational transport door and removes cargo actually carried', async () => {
        const unit = fighter(false, 'total-warfare', true);
        const hold = unit.entity.transporters()[0]!;
        if (hold.kind !== 'bay') throw new Error('Expected a bay');
        expect(unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [{ bay: hold.id, cargo: 'food', tons: 100 }] }).changed).toBeTrue();
        rolls(5, 5, 3);
        await unit.apply([group(unit.location('Nose'), 4, { aeroCritical: 'door' })]);
        expect(workingBayDoors(hold, unit.runtime.snapshot().damageTracks)).toBe(1);
        rolls(5, 5, 1, 2);
        await unit.apply([group(unit.location('Nose'), 4, { aeroCritical: 'cargo' })]);
        expect(unit.runtime.snapshot().internalBayLoads).toEqual([{ bay: hold.id, cargo: 'food', tons: 80 }]);
        const restored = restoreNonMekRuntimeForTest(unit.runtime.serialize(), unit.entity, 'total-warfare');
        expect(workingBayDoors(hold, restored.snapshot().damageTracks)).toBe(1);
        expect(restored.snapshot().internalBayLoads).toEqual(unit.runtime.snapshot().internalBayLoads);
    });

    it('uses the generic cargo tonnage for a foot LRM platoon and design tonnage for a custom formation of the same size', () => {
        const carrier = fighter(false, 'total-warfare', true).entity;
        const infantry = new TestInfantryEntity();
        infantry.squadSize.set(5);
        infantry.squadCount.set(4);
        infantry.chassis.set('Foot Platoon');
        infantry.model.set('(LRM)');
        const load = () => internalPassengerLoad(carrier, 'hold', infantry, 'troops');
        expect(load()).toEqual({ bay: 'hold', unitId: 'troops', tons: infantry.tonnage(), spaces: 3 });
        infantry.chassis.set('Custom Scouts');
        expect(load()).toEqual({ bay: 'hold', unitId: 'troops', tons: infantry.tonnage(), spaces: infantry.tonnage() });
    });

    it('destroys the carried Mek selected by a unit-bay cargo critical', async () => {
        const passenger = createDirectMekRuntimeFixture('total-warfare', 'carried-mek');
        const unit = fighter(false, 'total-warfare', true, passenger);
        expect(unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [
            { bay: 'mek', unitId: passenger.instance.instanceId, tons: passenger.entity.tonnage() },
        ] }).changed).toBeTrue();
        rolls(5, 5, 6, 1);
        expect(await unit.apply([group(unit.location('Nose'), 3, { aeroCritical: 'cargo' })])).toBeTrue();
        expect(passenger.instance.query().destroyed()).toBeTrue();
        expect(unit.runtime.snapshot().internalBayLoads).toBeUndefined();
    });

    it('discards pending aerospace cargo loss after reload and commits only the lost tonnage', async () => {
        const unit = fighter(false, 'total-warfare', true);
        const load = { bay: 'hold', cargo: 'food', tons: 100 };
        unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [load] });
        rolls(5, 5, 1, 1);
        expect(await unit.apply([group(unit.location('Nose'), 4, { aeroCritical: 'cargo' })], 'pending')).toBeTrue();
        expect(unit.runtime.snapshot().internalBayLoads).toEqual([load]);
        const saved = unit.runtime.serialize();
        const losses = saved.pendingCombat?.lostCargo;
        expect(losses?.length).toBe(1);
        const restored = restoreNonMekRuntimeForTest(saved, unit.entity, 'total-warfare');
        restored.dispatch({ type: 'cancel-pending' });
        expect(restored.snapshot().internalBayLoads).toEqual([load]);
        unit.runtime.dispatch({ type: 'end-phase' });
        expect(unit.runtime.snapshot().internalBayLoads).toEqual([{ ...load, tons: 100 - losses![0].tons }]);
    });

    it('keeps a carried tank operational until a unit-bay critical commits and releases its berth', async () => {
        const passenger = tank();
        const unit = fighter(false, 'total-warfare', true, passenger);
        const load = { bay: 'mek', unitId: passenger.runtime.instanceId, tons: passenger.entity.tonnage() };
        expect(unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [{ ...load, spaces: 0.5 }, { ...load, spaces: 0.5, unitId: 'another' }] }).changed).toBeFalse();
        expect(unit.runtime.dispatch({ type: 'set-internal-bay-loads', loads: [load] }).changed).toBeTrue();
        rolls(5, 5, 6, 1);
        expect(await unit.apply([group(unit.location('Nose'), 4, { aeroCritical: 'cargo' })], 'pending')).toBeTrue();
        expect(passenger.runtime.query().destroyed()).toBeFalse();
        expect(passenger.runtime.serialize().pendingCombat?.destroyed).toBeTrue();
        const saved = passenger.runtime.serialize();
        passenger.runtime.dispatch({ type: 'cancel-pending' });
        unit.runtime.dispatch({ type: 'cancel-pending' });
        expect(unit.runtime.snapshot().internalBayLoads).toEqual([load]);
        expect(passenger.runtime.serialize().pendingCombat).toBeUndefined();
        const restored = restoreNonMekRuntimeForTest(saved, passenger.entity, 'total-warfare');
        restored.dispatch({ type: 'end-phase' });
        expect(restored.query().destroyed()).toBeTrue();
    });

    it('rounds both stages of the published cargo loss example', () => {
        const loads = [{ bay: 'hold', cargo: 'supplies', tons: 586 },
            ...Array.from({ length: 10 }, (_, n) => ({ bay: 'mek', unitId: String(n), tons: 50 }))];
        expect(aeroCargoLoss(loads, 10, 30, 3).tons).toBe(100);
        expect(aeroCargoLoss(loads, 10, 30, 4).unitIds.length).toBe(2);
    });

    it('reads the critical an aerospace hit-location roll threatens', () => {
        const unit = fighter();
        expect(aeroCriticalType(unit.entity, 'front', 6)).toBe('avionics');
        expect(aeroCriticalType(unit.entity, 'rear', 4)).toBe('fuel');
        expect(aeroCriticalType(unit.entity, 'left', 8)).toBe('bomb');
    });

    function capital(entity: JumpShipEntity) {
        entity.setTonnage(100000);
        entity.structuralIntegrity.set(20);
        for (const code of entity.locationOrder) entity.setArmorValue(code, 'front', 20);
        const unit = criticalRuntime(entity, 'total-warfare');
        const locations = entity.damageLocations().map(row => ({ ...row, locationId: unit.location(row.code) }));
        const member = { id: unit.runtime.instanceId, force: unit.force, entity,
            nonMekRecordSheetSnapshot: () => ({ locations }) } as unknown as CBTForceMember;
        const hit = (arc: 'front' | 'rear' | 'left' | 'right', roll: number, damage = 3) => {
            const location = readAttackHitLocation(member, arc, [Math.floor(roll / 2), Math.ceil(roll / 2)], 1);
            if (location?.kind !== 'non-mek') throw new Error('Missing capital ship hit');
            return { ...location, damage, source: { kind: 'weapon', types: ['DE'], capitalScale: true } } as const;
        };
        return { ...unit, member, hit };
    }

    it('rounds standard hits once per facing and compares each hit to the threshold in its own scale', async () => {
        const unit = capital(new TestWarShipEntity());
        const standard = (arc: 'front' | 'rear', damage: number) => ({
            ...unit.hit(arc, 6, damage), source: { kind: 'weapon', types: ['DE'] } as const,
        });
        const groups = [standard('front', 4), standard('rear', 4), standard('front', 1),
            unit.hit('front', 6, 2), standard('front', 20), standard('front', 21)];
        const preview = attackDamagePreview(unit.member, 'total-warfare');
        expect(groups.map(hit => preview(hit, hit.damage, hit.source))).toEqual([0, 0, 1, 2, 2, 2]);
        rolls(4, 4);
        expect(await unit.apply(groups)).toBeTrue();
        const armor = (code: string) => unit.runtime.query().remainingArmor(
            unit.runtime.getIndex().locations.get(unit.location(code))!.armorFaceIds[0]!);
        expect(armor('Nose')).toBe(13);
        expect(armor('Aft')).toBe(20);
        expect(Math.random).toHaveBeenCalledTimes(2);
        expect(unit.hits(systemDamageId('combat-information', 1))).toBe(1);
    });

    it('applies capital CIC criticals only for successful checks and stops weapon fire after three', async () => {
        const unit = capital(new TestSpaceStationEntity());
        const cic = unit.hit('front', 6);
        rolls(3, 4, 4, 4, 5, 5, 6, 6);
        expect(await unit.apply([unit.hit('front', 6, 2), cic])).toBeTrue();
        expect(Math.random).toHaveBeenCalledTimes(2);
        expect(unit.hits(systemDamageId('combat-information', 1))).toBe(0);
        expect(await unit.apply([cic, cic, cic])).toBeTrue();
        expect(unit.hits(systemDamageId('combat-information', 3))).toBe(1);
        expect(unit.runtime.query().projection().aero!.fireControlDestroyed).toBeTrue();
        expect(unit.runtime.query().destroyed()).toBeFalse();
    });

    it('damages drive integrity and individual collars, preserving pending state across save and undo', async () => {
        const ship = new TestJumpShipEntity();
        ship.transporters.set([1, 2].map(collarNumber => ({
            id: 'collar-' + collarNumber, kind: 'docking-collar', collarNumber, omni: false,
        })));
        const unit = capital(ship);
        const drive = unit.location('KF');
        const collars = unit.location('DC');
        rolls(4, 4, 4, 4);
        expect(await unit.apply([unit.hit('rear', 12), unit.hit('right', 5)], 'pending')).toBeTrue();
        const restored = restoreNonMekRuntimeForTest(unit.runtime.serialize(), ship, 'total-warfare');
        expect(restored.query().remainingInternal(drive, 'preview')).toBe(ship.kfIntegrity() - 1);
        expect(restored.query().remainingInternal(collars, 'preview')).toBe(1);
        restored.dispatch({ type: 'cancel-pending' });
        expect(restored.query().remainingInternal(drive, 'preview')).toBe(ship.kfIntegrity());
        expect(restored.query().remainingInternal(collars, 'preview')).toBe(2);
        unit.runtime.dispatch({ type: 'end-phase' });
        expect(unit.runtime.query().remainingInternal(drive)).toBe(ship.kfIntegrity() - 1);
        expect(unit.runtime.query().remainingInternal(collars)).toBe(1);
    });

    it('leaves SI intact for absent drives, collars, decks and aft-side bays', async () => {
        const unit = capital(new TestSpaceStationEntity());
        rolls(4, 4, 4, 4, 4, 4, 4, 4);
        expect(await unit.apply([unit.hit('front', 12), unit.hit('left', 5), unit.hit('left', 8), unit.hit('left', 7)])).toBeTrue();
        expect(unit.runtime.query().remainingInternal(unit.location('SI'))).toBe(20);
        expect(unit.runtime.snapshot().damageTracks.size).toBe(0);
        expect(Math.random).toHaveBeenCalledTimes(8);
    });

    it('chooses a working grav deck, excluding other pending losses, and persists the individual hits', async () => {
        const ship = new TestWarShipEntity();
        ship.gravDecks.set([70, 80]);
        const unit = capital(ship);
        const deck = unit.hit('right', 8);
        const first = systemDamageId('grav-deck', undefined, '1');
        const second = systemDamageId('grav-deck', undefined, '2');
        rolls(4, 4, 6, 4, 4, 6, 4, 4);
        expect(await unit.apply([deck], 'pending')).toBeTrue();
        expect(unit.runtime.snapshot().pendingCombat.damageTrackHits.has(second)).toBeTrue();
        expect(await unit.apply([deck, deck], 'pending')).toBeTrue();
        expect(Math.random).toHaveBeenCalledTimes(8);
        const restored = restoreNonMekRuntimeForTest(unit.runtime.serialize(), ship, 'total-warfare');
        restored.dispatch({ type: 'end-phase' });
        expect(restored.snapshot().damageTracks.get(first)?.hits).toBe(1);
        expect(restored.snapshot().damageTracks.get(second)?.hits).toBe(1);
    });

    it('uses the fore and aft facing codes for left and right thruster hits', async () => {
        const unit = capital(new TestWarShipEntity());
        rolls(4, 4, 4, 4, 4, 4, 4, 4);
        expect(await unit.apply([unit.hit('front', 9), unit.hit('rear', 9), unit.hit('front', 5), unit.hit('rear', 5)])).toBeTrue();
        expect(unit.hits(systemDamageId('left-thruster', 2))).toBe(1);
        expect(unit.hits(systemDamageId('right-thruster', 2))).toBe(1);
    });

    const capitalLaser = new WeaponEquipment({ id: 'TestCapitalLaser', name: 'Capital Laser', type: 'weapon',
        weapon: { atClass: 'CAPITAL_LASER', capital: true, damage: 1, ranges: [12, 24, 40, 50], av: [1, 1, 1, 0] } });

    for (const Family of [TestJumpShipEntity, TestSpaceStationEntity]) {
        it(`hits the matching aft-side bay on a side 7 for ${Family.name}`, async () => {
            const ship = new Family(createTestEquipmentRegistry({ [capitalLaser.id]: capitalLaser }));
            const [left, right] = ['ALS', 'ARS']
                .map(location => componentIdForMount(addTestEquipment(ship, capitalLaser, { location })));
            const unit = capital(ship);
            rolls(4, 4, 3, 4, 4, 3);
            expect(await unit.apply([unit.hit('left', 7)])).toBeTrue();
            expect(unit.runtime.query().componentStatus(left)).toBe('destroyed');
            expect(unit.runtime.query().componentStatus(right)).toBe('available');
            expect(await unit.apply([unit.hit('right', 7)])).toBeTrue();
            expect(unit.runtime.query().componentStatus(right)).toBe('destroyed');
        });
    }

    it('takes out one entire broadside bay while striking the aft-side armor and keeps adjacent arcs separate', async () => {
        const ship = new TestWarShipEntity(createTestEquipmentRegistry({ [capitalLaser.id]: capitalLaser }));
        const [left, other, right, fore, aft] = ['Left Broadside', 'Left Broadside', 'Right Broadside', 'FLS', 'ALS']
            .map(location => componentIdForMount(addTestEquipment(ship, capitalLaser, { location })));
        const unit = capital(ship);
        const broadside = unit.hit('left', 7);
        expect(broadside.locationId).toBe(unit.location('ALS'));
        rolls(4, 4, 3, 4, 4, 4, 4, 4, 3);
        expect(await unit.apply([broadside])).toBeTrue();
        const status = (id: typeof left) => unit.runtime.query().componentStatus(id);
        expect([left, other, right, fore, aft].map(status)).toEqual(['destroyed', 'destroyed', 'available', 'available', 'available']);
        expect(await unit.apply([unit.hit('left', 4), unit.hit('left', 10)])).toBeTrue();
        expect([right, fore, aft].map(status)).toEqual(['available', 'destroyed', 'destroyed']);
    });

    it('rolls an aerospace critical for a hit over the Damage Threshold, and again for a lucky natural 12', async () => {
        const unit = fighter();
        const nose = unit.location('Nose');
        // 5 damage exceeds the threshold of 2: 4 + 4 = 8 hits the avionics.
        rolls(4, 4);
        expect(await unit.apply([group(nose, 5, { aeroCritical: 'avionics' })])).toBeTrue();
        expect(unit.hits(systemDamageId('avionics', 1))).toBe(1);
        // 2 damage does not exceed the threshold, but a lucky hit still rolls: 7 misses.
        rolls(3, 4);
        expect(await unit.apply([group(nose, 2, { aeroCritical: 'avionics', luckyHit: true })])).toBeTrue();
        expect(unit.hits(systemDamageId('avionics', 2))).toBe(0);
        expect(Math.random).toHaveBeenCalledTimes(2);
    });
});
