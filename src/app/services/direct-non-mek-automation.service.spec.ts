// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';
import type { CBTNonMekUnit } from '../models/runtime/cbt-unit';
import { crewWoundCommand, type CBTUnitCommand } from '../models/runtime/unit-command';
import { componentIdForMount } from '../models/runtime/unit-runtime-index';

import type { CBTForce } from '../models/cbt-force.model';
import { systemDamageId } from '../models/rules/system-damage-rules';
import type { CBTForceUnitCommandResult } from '../models/cbt-force.types';
import { CORE_2026_RULESET } from '../models/cbt-ruleset.model';
import type { CBTUnitSnapshot } from '../models/cbt-unit-snapshot';
import { MountedEngine } from '../models/entity/components/engine';
import { TestAeroSpaceFighterEntity, TestBattleArmorEntity, TestInfantryEntity, TestTankEntity, TestVtolEntity } from '../models/entity/testing/test-entities';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import {
addTestEquipment,
addTestEquipmentWithFlags,
} from '../models/entity/testing/test-mounted-equipment';
import { AmmoEquipment, WeaponEquipment } from '../models/equipment.model';
import { createNonMekUnit, redeployNonMekCrew } from '../models/runtime/cbt-non-mek-unit';
import type { CrewAssignmentPosition } from '../models/runtime/crew-assignment';
import type { UnitConditionKey } from '../models/unit-condition.model';

import { type InstanceBaselineRef } from '../models/runtime/runtime-state';
import {
CBTAutomationCheckService,
resolveAutomationChecksAutomatically,
} from './cbt-automation-check.service';
import { CBTAutomationToastService } from './cbt-automation-toast.service';
import { CBTAutomationService } from './cbt-automation.service';
import { DirectNonMekAutomationService } from './direct-non-mek-automation.service';
import { OptionsService } from './options.service';
import { DialogsService } from './dialogs.service';
import { SwarmService } from './swarm.service';
import type { CBTForceMember } from '../models/force-member.model';
import {
asUnitUuid,
} from './unit-catalog/unit-catalog.types';

const UUID = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5f1');

describe('DirectNonMekAutomationService', () => {
    let resolveAutomation: jasmine.Spy;
    let resolveChecksAutomation: jasmine.Spy;
    let showAutomationToast: jasmine.Spy;
    let shakeOff: jasmine.Spy;
    let choose: jasmine.Spy;
    let service: DirectNonMekAutomationService;
    let automationModes: Record<string, 'yes' | 'no' | 'ask'>;

    beforeEach(() => {
        shakeOff = jasmine.createSpy('shakeOff').and.returnValue(true);
        choose = jasmine.createSpy('choose');
        automationModes = {
            heatAndDissipationResolution: 'yes',
            heatEffectsCheck: 'ask',
            pilotHitsAndConsciousnessCheck: 'ask',
        };
        resolveAutomation = jasmine.createSpy('resolve').and.callFake(
            async (_key: string, events: readonly { readonly id: string }[]) =>
                new Set(events.map(event => event.id)),
        );
        resolveChecksAutomation = jasmine.createSpy('resolveChecks').and.callFake(
            async (_key: string, checks: Parameters<typeof resolveAutomationChecksAutomatically>[0]) =>
                resolveAutomationChecksAutomatically(checks),
        );
        showAutomationToast = jasmine.createSpy('show');
        TestBed.configureTestingModule({
            providers: [
                DirectNonMekAutomationService,
                { provide: CBTAutomationService, useValue: { resolve: resolveAutomation } },
                { provide: CBTAutomationCheckService, useValue: { resolve: resolveChecksAutomation } },
                { provide: CBTAutomationToastService, useValue: { show: showAutomationToast } },
                { provide: SwarmService, useValue: { shakeOff, removalModifier: () => 1 } },
                { provide: DialogsService, useValue: { choose } },
                {
                    provide: OptionsService,
                    useValue: {
                        cbtAutomationMode: (key: string) => automationModes[key] ?? 'ask',
                        options: () => ({ displayUnitNameFormat: 'innerSphereClan' }),
                    },
                },
            ],
        });
        service = TestBed.inject(DirectNonMekAutomationService);
    });

    function vehicle(entity: TestTankEntity | TestVtolEntity) {
        entity.uuid.set(UUID);
        entity.setTonnage(20);
        entity.originalWalkMP.set(1);
        for (const location of entity.locationOrder) entity.setArmorValue(location, 'front', 10);
        return deployed(entity);
    }

    function deployed(entity: TestTankEntity | TestVtolEntity | TestInfantryEntity) {
        const runtime = createNonMekRuntimeForTest('vehicle', baseline(), entity, CORE_2026_RULESET);
        const snapshot = (): CBTUnitSnapshot => ({ instanceId: runtime.instanceId, entity, index: runtime.getIndex(), uuid: UUID,
            ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(), editContext: { owner: runtime, state: runtime.snapshot() },
            state: runtime.snapshot(), query: runtime.query() });
        const force = { getUnitSnapshot: snapshot } as unknown as CBTForce;
        const dispatch = async (command: CBTUnitCommand) => runtime.dispatch(command);
        const location = (code: string) => [...runtime.getIndex().locations.values()].find(loc => loc.code === code)!;
        return { runtime, snapshot, force, dispatch, location };
    }

    it('three Infernos in a turn eliminate the last armored trooper across separate attacks', async () => {
        const entity = new TestBattleArmorEntity();
        entity.uuid.set(UUID);
        entity.trooperCount.set(1);
        entity.setArmorValue('Squad', 'front', 5);
        const runtime = createNonMekRuntimeForTest('last-suit', baseline(), entity, CORE_2026_RULESET);
        const snapshot = (): CBTUnitSnapshot => ({ instanceId: runtime.instanceId, entity, index: runtime.getIndex(), uuid: UUID,
            ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(), editContext: { owner: runtime, state: runtime.snapshot() },
            state: runtime.snapshot(), query: runtime.query() });
        const force = { getUnitSnapshot: snapshot } as unknown as CBTForce;
        const hit = (count: number) => service.applyWeaponHits(force, runtime.instanceId, [], 'committed',
            async command => runtime.dispatch(command), Array.from({ length: count }, () => ({ location: null })));
        spyOn(Math, 'random').and.returnValue(0);
        expect(await hit(2)).toBeTrue();
        expect(runtime.query().destroyed()).toBeFalse();
        expect(await hit(1)).toBeTrue();
        expect(runtime.query().destroyed()).toBeTrue();
        const suit = [...runtime.getIndex().locations.values()].find(loc => loc.code === 'Trooper 1')!;
        expect(runtime.query().remainingArmor(suit.armorFaceIds[0], 'committed')).toBe(5);
    });

    it('takes accepted weapon hits off a conventional platoon, which has no armor material', async () => {
        const entity = new TestInfantryEntity();
        entity.uuid.set(UUID);
        entity.squadSize.set(7);
        entity.squadCount.set(4);
        const unit = deployed(entity);
        const platoon = unit.location('Infantry');
        const hit = { locationId: platoon.id, arc: 'front' as const, damage: 6,
            effects: [], source: { kind: 'weapon' as const, types: ['M' as const] } };
        expect(await service.applyWeaponHits(unit.force, 'vehicle', [hit, hit], 'pending', unit.dispatch)).toBeTrue();
        expect(unit.runtime.query().remainingInternal(platoon.id, 'preview')).toBe(16);
        expect(unit.runtime.query().remainingInternal(platoon.id, 'committed')).toBe(28);
    });

    it('applies the TW fuel tank errata to actual tank and VTOL power plants', async () => {
        spyOn(Math, 'random').and.returnValue(0.99); // A roll of 12 on each side critical table.
        const powerPlants = [
            { type: 'ICE', installed: true, result: 'fuel-tank' },
            { type: 'Fuel Cell', installed: true, result: 'fuel-tank' },
            { type: 'Fission', installed: true, result: 'engine' },
            { type: 'Fusion', installed: true, result: 'engine' },
            { type: 'Fuel Cell', installed: false, result: null },
        ] as const;
        for (const Vehicle of [TestTankEntity, TestVtolEntity]) {
            for (const { type, installed, result } of powerPlants) {
                const design = new Vehicle();
                design.mountedEngine.set(new MountedEngine({ type, installed, rating: 100, techBase: 'IS' }));
                const context = `${design.entityType} ${type} (installed: ${installed})`;
                const unit = vehicle(design);
                const hit = { locationId: unit.location('Left').id, arc: 'left' as const, damage: 1,
                    effects: ['critical' as const], source: { kind: 'weapon' as const, types: [] } };
                expect(await service.applyWeaponHits(unit.force, 'vehicle', [hit], 'committed', unit.dispatch)).toBeTrue();
                const tracks = unit.runtime.snapshot().damageTracks;
                expect(tracks.has(systemDamageId('fuel-tank', 1))).withContext(context).toBe(result === 'fuel-tank');
                expect(tracks.has(systemDamageId('engine', 1))).withContext(context).toBe(result === 'engine');
                expect(unit.runtime.query().destroyed()).withContext(context).toBe(result === 'fuel-tank');
            }
        }
    });

    it('lands a VTOL after its last rotor MP is lost without creating an engine critical', async () => {
        const vtol = vehicle(new TestVtolEntity());
        vtol.runtime.dispatch({ type: 'set-airborne', airborne: true });
        const before = vtol.snapshot();
        const command = { type: 'damage-track', damageTrackId: systemDamageId('rotor'), amount: 1, target: 'committed', timestamp: 1 } as const;
        const changed = vtol.runtime.dispatch(command);
        choose.and.resolveTo('clear');
        resolveChecksAutomation.and.resolveTo([{ outcome: 'success' }]);
        expect(await service.afterCommand(vtol.force, 'vehicle', before, { command }, changed, vtol.dispatch)).toBeTrue();
        expect(vtol.runtime.snapshot().turn.airborne).toBeFalse();
        expect(vtol.runtime.snapshot().damageTracks.has(systemDamageId('engine', 1))).toBeFalse();
        expect(resolveChecksAutomation.calls.mostRecent().args[1][0].targetNumber).toBe(9);
    });

    it('uses the unmodified Driving Skill Roll for an airborne WiGE engine hit', async () => {
        const entity = new TestTankEntity();
        entity.motiveType.set('WiGE');
        const wige = vehicle(entity);
        wige.runtime.dispatch({ type: 'set-airborne', airborne: true });
        const before = wige.snapshot();
        const command = { type: 'damage-track', damageTrackId: systemDamageId('engine', 1), amount: 1, target: 'committed', timestamp: 1 } as const;
        const changed = wige.runtime.dispatch(command);
        choose.and.resolveTo('clear');
        resolveChecksAutomation.and.resolveTo([{ outcome: 'success' }]);
        expect(await service.afterCommand(wige.force, 'vehicle', before, { command }, changed, wige.dispatch)).toBeTrue();
        expect(wige.runtime.snapshot().turn.airborne).toBeFalse();
        expect(resolveChecksAutomation.calls.mostRecent().args[1][0].targetNumber).toBe(5);
    });

    it('destroys rotor structure through armor and stages it until phase commit', async () => {
        const vtol = vehicle(new TestVtolEntity());
        const rotor = vtol.location('Rotor');
        expect(await service.applyWeaponHits(vtol.force, 'vehicle', [{ locationId: rotor.id, arc: 'front', damage: 1,
            effects: ['rotor-destroyed'], source: { kind: 'physical' } }], 'pending', vtol.dispatch)).toBeTrue();
        expect(vtol.runtime.query().remainingInternal(rotor.id, 'preview')).toBe(0);
        expect(vtol.runtime.query().remainingInternal(rotor.id, 'committed')).toBeGreaterThan(0);
        expect(vtol.runtime.query().remainingArmor(rotor.armorFaceIds[0]!, 'preview')).toBe(10);
    });

    it('checks a surface vessel breach once on the actual hit, including an automatic breach when stripped', async () => {
        const entity = new TestTankEntity();
        entity.motiveType.set('Naval');
        const naval = vehicle(entity);
        const front = naval.location('Front');
        const hit = { locationId: front.id, arc: 'front' as const, damage: 10, effects: [], source: { kind: 'weapon' as const, types: [] } };
        expect(await service.applyWeaponHits(naval.force, 'vehicle', [hit], 'pending', naval.dispatch)).toBeTrue();
        expect(naval.runtime.snapshot().pendingCombat.damageTrackHits.has(systemDamageId('hull-breach', undefined, 'Front'))).toBeTrue();
        expect(naval.runtime.query().destroyed()).toBeFalse();
        expect(naval.runtime.dispatch({ type: 'end-phase' }).changed).toBeTrue();
        expect(naval.runtime.query().destroyed()).toBeTrue();
    });

    it('reviews vehicle launcher explosions and honors declined or cancelled automation', async () => {
        const ammo = new AmmoEquipment({ id: 'LRMAmmo', name: 'LRM Ammo', type: 'ammo', flags: ['F_HOT_LOAD'],
            ammo: { type: 'LRM', rackSize: 10, shots: 12, damagePerShot: 1 } });
        const launcher = new WeaponEquipment({ id: 'LRM10', name: 'LRM 10', type: 'weapon',
            weapon: { ammoType: 'LRM', rackSize: 10 } });
        const entity = new TestTankEntity(createTestEquipmentRegistry({ [ammo.id]: ammo, [launcher.id]: launcher }));
        entity.uuid.set(UUID);
        entity.setTonnage(200);
        const weaponId = componentIdForMount(addTestEquipment(entity, launcher, { location: entity.locationOrder[0] }));
        const ammoId = componentIdForMount(addTestEquipment(entity, ammo, { shotsCount: 12 }));
        const runtime = createNonMekUnit(entity, { instanceId: 'hot-load-vehicle', uuid: UUID,
            scenario: { id: 'megamek', options: { hotLoadedAmmo: true } },
            deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        runtime.dispatch({ type: 'configure-ammo-source', componentId: ammoId,
            munitionKey: ammo.id, remaining: 12, hotLoaded: true });
        const locationId = [...runtime.getIndex().locations.values()]
            .find(location => location.code === entity.locationOrder[0])!.id;
        const force = { getUnitSnapshot: () => ({ instanceId: runtime.instanceId, entity,
            index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(),
            editContext: { owner: runtime, state: runtime.snapshot() }, state: runtime.snapshot(), query: runtime.query(),
        }) } as unknown as CBTForce;
        const command = { type: 'hit-components', componentIds: [weaponId], target: 'pending' } as const;

        const accepted = await service.prepareCommand(force, runtime.instanceId, command);
        expect(accepted.command).toEqual({ ...command, applyExplosion: true });
        expect(resolveAutomation.calls.mostRecent().args[0]).toBe('internalExplosionsCheck');
        expect(resolveAutomation.calls.mostRecent().args[1][0].effects[0]).toContain('10 base damage');
        expect(resolveAutomation.calls.mostRecent().args[2].interactive).toBeTrue();
        resolveAutomation.and.resolveTo(null);
        expect((await service.prepareCommand(force, runtime.instanceId, command)).cancelled).toBeTrue();
        resolveAutomation.and.resolveTo(new Set());
        const declined = await service.prepareCommand(force, runtime.instanceId, command);
        runtime.dispatch(declined.command);
        expect(runtime.query().remainingInternal(locationId, 'preview')).toBe(20);
        runtime.dispatch({ type: 'set-component-status', componentId: weaponId, status: 'available', target: 'pending' });
        runtime.dispatch(accepted.command);
        expect(runtime.query().remainingInternal(locationId, 'preview')).toBe(10);
        expect(runtime.query().remainingAmmo(ammoId)).toBe(12);
    });

    it('shakes swarming infantry off a vehicle making erratic manoeuvres at flank speed (TW p. 222)', async () => {
        const entity = new TestTankEntity(createTestEquipmentRegistry({}));
        entity.uuid.set(UUID);
        entity.setTonnage(40);
        entity.originalWalkMP.set(4);
        const runtime = createNonMekUnit(entity, { instanceId: 'erratic-vehicle', uuid: UUID,
            scenario: { id: 'megamek', options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        setCondition(runtime, 'swarmed', true);
        const member = { id: runtime.instanceId } as CBTForceMember;
        const force = { getCBTMembers: () => [member], getUnitSnapshot: () => ({ instanceId: runtime.instanceId, entity,
            index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(),
            editContext: { owner: runtime, state: runtime.snapshot() }, state: runtime.snapshot(), query: runtime.query(),
        }) } as unknown as CBTForce;
        const flank = { type: 'set-movement', movement: { mode: 'run', distance: 1, boosterComponentIds: [] } } as const;
        spyOn(Math, 'random').and.returnValue(0.99);

        choose.and.resolveTo('flank');
        expect((await service.prepareCommand(force, runtime.instanceId, flank)).shookOffSwarm).toBeUndefined();
        expect(resolveChecksAutomation).not.toHaveBeenCalled();

        choose.and.resolveTo('erratic');
        const prepared = await service.prepareCommand(force, runtime.instanceId, flank);
        // Driving 5, +4 for the manoeuvres, +1 for magnetic claws.
        expect(resolveChecksAutomation.calls.mostRecent().args[1]).toEqual([jasmine.objectContaining({
            label: 'Driving Skill Check', targetNumber: 10, failureOutcome: 'Infantry holds on',
        })]);
        expect(prepared.shookOffSwarm).toBeTrue();
        // The vehicle is at flank speed on its Cruising MP, every Driving Skill Roll 1 harder.
        expect(prepared.command).toEqual({ type: 'set-movement', movement: { ...flank.movement, erratic: true } });
        const result = runtime.dispatch(prepared.command);
        expect(runtime.snapshot().turn.movement).toEqual(jasmine.objectContaining({ erratic: true }));
        expect(await service.afterCommand(force, runtime.instanceId, null, prepared, result,
            async command => runtime.dispatch(command))).toBeTrue();
        expect(shakeOff).toHaveBeenCalledOnceWith(member, { kind: 'erratic', waterDepth: 0 });
        expect(runtime.query().hasCondition('swarmed')).toBeFalse();
        // Already at flank speed, a new distance asks nothing again.
        choose.calls.reset();
        setCondition(runtime, 'swarmed', true);
        // Past the Cruising MP the manoeuvres keep the vehicle at its Cruising MP.
        expect((await service.prepareCommand(force, runtime.instanceId,
            { ...flank, movement: { ...flank.movement, distance: 6 } })).command)
            .toEqual({ type: 'set-movement', movement: { ...flank.movement, distance: 4, erratic: true } });
        expect(choose).not.toHaveBeenCalled();
    });

    it('ends the turn of a unit with no heat to review instead of stalling at the phase boundary', async () => {
        const entity = new TestTankEntity();
        entity.uuid.set(UUID);
        entity.setTonnage(20);
        const runtime = createNonMekUnit(entity, { instanceId: 'heatless-vehicle', uuid: UUID,
            scenario: { id: 'megamek', options: {} }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const force = { getUnitSnapshot: () => ({ instanceId: runtime.instanceId, entity,
            index: runtime.getIndex(), uuid: UUID, ruleset: runtime.ruleset(), crewAssignment: runtime.getCrewAssignment(),
            editContext: { owner: runtime, state: runtime.snapshot() }, state: runtime.snapshot(), query: runtime.query(),
        }) } as unknown as CBTForce;
        const dispatch = async (command: Parameters<typeof runtime.dispatch>[0]) => runtime.dispatch(command);

        const prepared = await service.prepareCommand(force, runtime.instanceId, { type: 'end-turn', policy: 'automatic' });
        expect(prepared.cancelled).toBeFalsy();
        const settled = await service.settleBeforeCommand(force, runtime.instanceId, prepared, dispatch);
        expect(settled).not.toBeNull();
        runtime.dispatch(settled!.command);
        expect(runtime.snapshot().turn.turnCounter).toBe(1);
    });

    it('reports automatically resolved aerospace heat through the shared notifier', async () => {
        const harness = createHarness();
        harness.runtime.dispatch({ type: 'add-outside-heat', amount: 5, target: 'committed' });
        setHeat(harness.runtime, 10, 'pending');
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();
        expect(showAutomationToast).toHaveBeenCalledOnceWith(
            String(harness.instanceId),
            jasmine.any(String),
            'Heat and dissipation: Heat 0 → 5',
            'info',
        );
    });

    it('selects automatic or manual aerospace heat settlement from review', async () => {
        const harness = createHarness();
        harness.runtime.dispatch({ type: 'add-outside-heat', amount: 15, target: 'committed' });
        const automatic = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });
        expect(automatic.command).toEqual(jasmine.objectContaining({
            type: 'end-turn',
            policy: 'automatic',
        }));

        resolveAutomation.and.callFake(async () => new Set<string>());
        const manual = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });
        expect(manual.command).toEqual(jasmine.objectContaining({
            type: 'end-turn',
            policy: 'manual',
        }));
    });

    it('discards unapplied heat when the player declines the calculation or turns automation off', async () => {
        automationModes['heatAndDissipationResolution'] = 'ask';
        resolveAutomation.and.resolveTo(new Set<string>());
        const skippedHarness = createHarness();
        skippedHarness.runtime.dispatch({ type: 'add-outside-heat', amount: 5, target: 'committed' });
        setHeat(skippedHarness.runtime, 10, 'pending');
        const skipped = await service.prepareCommand(skippedHarness.force, skippedHarness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(await service.settleBeforeCommand(
            skippedHarness.force,
            skippedHarness.instanceId,
            skipped,
            skippedHarness.dispatch,
        )).not.toBeNull();
        expect(skippedHarness.runtime.snapshot().heat.current).toBe(0);
        expect(skippedHarness.runtime.snapshot().heat.pendingOverride).toBeUndefined();

        automationModes['heatAndDissipationResolution'] = 'no';
        const manualHarness = createHarness();
        manualHarness.runtime.dispatch({ type: 'add-outside-heat', amount: 5, target: 'committed' });
        setHeat(manualHarness.runtime, 10, 'pending');
        const manual = await service.prepareCommand(manualHarness.force, manualHarness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(await service.settleBeforeCommand(
            manualHarness.force,
            manualHarness.instanceId,
            manual,
            manualHarness.dispatch,
        )).not.toBeNull();
        expect(manualHarness.runtime.snapshot().heat.current).toBe(0);
        expect(manualHarness.runtime.snapshot().heat.pendingOverride).toBeUndefined();
    });

    it('does not create a heat review event for a pristine heatless aerospace unit', async () => {
        const harness = createHarness();

        await executeEndTurn(service, harness);

        const heatReview = resolveAutomation.calls.allArgs()
            .find(args => args[0] === 'heatAndDissipationResolution');
        expect(heatReview?.[1]).toEqual([]);
        expect(harness.runtime.snapshot().turn.turnCounter).toBe(1);
    });

    it('cancels end turn when the heat review is closed', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 10);
        resolveAutomation.and.resolveTo(null);
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'automatic',
        };

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared).toEqual(jasmine.objectContaining({ command, cancelled: true }));
        expect(resolveAutomation).toHaveBeenCalledWith(
            'heatAndDissipationResolution',
            jasmine.any(Array),
            jasmine.objectContaining({ allowCancel: true }),
        );
    });

    it('cancels an aerospace heat-effect review before mutating the turn', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 30);
        resolveAutomation.and.callFake(async (key: string, events: readonly { readonly id: string }[]) =>
            key === 'heatEffectsCheck' ? null : new Set(events.map(event => event.id)));
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'automatic',
        };
        const revisionBefore = harness.runtime.revision();

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared).toEqual(jasmine.objectContaining({ command, cancelled: true }));
        expect(harness.runtime.revision()).toBe(revisionBefore);
        expect(harness.runtime.query().hasCondition('shutdown')).toBeFalse();
    });

    it('cancels the dedicated aerospace heat checks without mutating the turn', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 30);
        resolveChecksAutomation.and.callFake(async (key: string) =>
            key === 'heatEffectsCheck' ? null : []);
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'automatic',
        };
        const revisionBefore = harness.runtime.revision();

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared).toEqual(jasmine.objectContaining({ command, cancelled: true }));
        expect(harness.runtime.revision()).toBe(revisionBefore);
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'heatEffectsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ title: 'Resolve Pending Checks' }),
        );
    });

    it('keeps badge-driven aerospace heat checks interactive through the inner rolls', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 30);
        spyOn(Math, 'random').and.returnValue(0);

        const preparedRows = await service.prepareEndTurnCommands(
            harness.force,
            [{
                instanceId: harness.instanceId,
                command: { type: 'end-turn', policy: 'automatic' },
            }],
            { interactive: true },
        );

        expect(preparedRows).not.toBeNull();
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'heatEffectsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ interactive: true }),
        );
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            preparedRows![0].prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'pilotHitsAndConsciousnessCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ interactive: true }),
        );
    });

    it('rolls only for the wounded fighter crew member and reports an automatic knockout', async () => {
        const h = createHarness(false, 'crew-wounds', true);
        const before = h.snapshot();
        const [pilot, officer] = before.crewAssignment.positions;
        automationModes['pilotHitsAndConsciousnessCheck'] = 'yes';
        spyOn(Math, 'random').and.returnValue(0);
        const command = crewWoundCommand(officer.positionId, before.query.crewState(officer.positionId), 1);
        const prepared = await service.prepareCommand(h.force, h.instanceId, command);
        const result = await h.dispatch(prepared.command);
        await service.afterCommand(h.force, h.instanceId, before, prepared, result, h.dispatch);
        expect(h.runtime.query().crewState(pilot.positionId).wounds).toBe(0);
        expect(h.runtime.query().crewState(officer.positionId).unconscious).toBeTrue();
        expect(showAutomationToast).toHaveBeenCalledTimes(1);
    });

    it('reviews non-Mek consciousness recovery before committing End Phase', async () => {
        const harness = createHarness();
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        const command: CBTUnitCommand = {
            type: 'end-phase',

        };

        const prepared = await service.prepareCommand(
            harness.force,
            harness.instanceId,
            command,
        );
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(settled).not.toBeNull();
        const result = await harness.dispatch(settled!.command);
        expect(result.accepted).toBeTrue();

        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeFalse();
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'pilotHitsAndConsciousnessCheck',
            [jasmine.objectContaining({
                label: 'Consciousness recovery',
                description: 'Restores consciousness; the unit may act next turn.',
                successLabel: 'WAKES UP',
                failedLabel: 'STAYS UNCONSCIOUS',
            })],
            jasmine.objectContaining({ title: 'Recover Consciousness' }),
        );
    });

    it('does not offer a manually-created consciousness recovery until the following turn', async () => {
        const harness = createHarness();
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'set-crew-state',
            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        });
        expect((await harness.dispatch(prepared.command)).accepted).toBeTrue();
        expect(harness.runtime.query().crewState(pilotId).recoveryReadyTurn).toBe(1);

        const sameTurn = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            sameTurn,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeTrue();
        expect(resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck')
            .flatMap(args => args[1] as readonly unknown[])).toEqual([]);

        expect((await harness.dispatch({
            type: 'end-turn',

            policy: 'manual',
        })).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        const nextTurn = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            nextTurn,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeFalse();
    });

    it('defers a failed non-Mek consciousness recovery until the following turn', async () => {
        const harness = createHarness(false, 'recovery-retry');
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'set-crew-state',
            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        });
        expect((await harness.dispatch(prepared.command)).accepted).toBeTrue();
        expect((await harness.dispatch({
            type: 'end-turn',

            policy: 'manual',
        })).accepted).toBeTrue();
        const random = spyOn(Math, 'random').and.returnValue(0);

        const failed = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            failed,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeTrue();
        expect(harness.runtime.query().crewState(pilotId).recoveryReadyTurn).toBe(2);

        resolveChecksAutomation.calls.reset();
        const sameTurn = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            sameTurn,
            harness.dispatch,
        )).not.toBeNull();
        expect(resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck')
            .flatMap(args => args[1] as readonly unknown[])).toEqual([]);

        expect((await harness.dispatch({
            type: 'end-turn',

            policy: 'manual',
        })).accepted).toBeTrue();
        random.and.returnValue(0.99);
        const retried = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            retried,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeFalse();
    });

    it('keeps a non-Mek phase uncommitted when recovery review closes', async () => {
        const harness = createHarness();
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        const revision = harness.runtime.revision();
        resolveChecksAutomation.and.resolveTo(null);
        const command: CBTUnitCommand = {
            type: 'end-phase',

        };

        const prepared = await service.prepareCommand(
            harness.force,
            harness.instanceId,
            command,
        );

        expect(prepared.cancelled).toBeTrue();
        expect(harness.runtime.revision()).toBe(revision);
        expect(harness.runtime.query().crewState(pilotId).unconscious).toBeTrue();
    });

    it('groups End Phase consciousness recoveries across non-Mek units', async () => {
        const first = createHarness(false, 'phase-first');
        const second = createHarness(false, 'phase-second');
        for (const harness of [first, second]) {
            const positionId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
            expect(harness.runtime.dispatch({
                type: 'set-crew-state',

                positionId,
                wounds: 1,
                unconscious: true,
                ejected: false,
            }).accepted).toBeTrue();
        }
        const force = {
            getUnitSnapshot: (instanceId: typeof first.instanceId) => instanceId === first.instanceId
                ? first.snapshot()
                : instanceId === second.instanceId ? second.snapshot() : null,
        } as unknown as CBTForce;

        const prepared = await service.prepareEndPhaseCommands(force, [first, second].map(harness => ({
            instanceId: harness.instanceId,
            command: {
                type: 'end-phase' as const,
            },
        })));

        expect(prepared).toHaveSize(2);
        const recoveryCalls = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck');
        expect(recoveryCalls).toHaveSize(1);
        expect(recoveryCalls[0][1]).toHaveSize(2);
    });

    it('uses one aerospace review when heat, effects, and pilot hits all ask', async () => {
        automationModes['heatAndDissipationResolution'] = 'ask';
        const harness = createHarness();
        setHeat(harness.runtime, 30);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(prepared.cancelled).toBeUndefined();
        expect(resolveAutomation).toHaveBeenCalledTimes(1);
        expect(resolveAutomation.calls.argsFor(0)[1][0]).toEqual(jasmine.objectContaining({
            event: 'Heat, dissipation, effects, and pilot hits',
            effects: jasmine.arrayContaining([jasmine.stringMatching(/^(Automatic shutdown!|Shutdown check \d+\+)$/)]),
        }));
    });

    it('applies aerospace shutdown, random movement, and pilot damage as typed commands', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 30);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('shutdown')).toBeTrue();
        expect(harness.runtime.query().hasCondition('random-movement')).toBeTrue();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.query().crewState(pilotId)).toEqual(jasmine.objectContaining({
            wounds: 1,
            unconscious: true,
        }));
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .toContain('heatEffectsCheck');
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('pilotHitsAndConsciousnessCheck');
        const heatEffectEvents = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly event: string }[]);
        expect(heatEffectEvents).toHaveSize(1);
        expect(heatEffectEvents[0].event).toBe('Heat effects and pilot hits');
    });

    it('settles aerospace heat consequences before resetting the turn', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 30);
        spyOn(Math, 'random').and.returnValue(0);
        const turn = harness.runtime.snapshot().turn.turnCounter;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn', policy: 'automatic',

        });

        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(harness.runtime.query().hasCondition('shutdown')).toBeTrue();
        expect(harness.runtime.snapshot().turn.turnCounter).toBe(turn);
        const result = await harness.dispatch(settled!.command);
        expect(result.accepted).toBeTrue();
        expect(harness.runtime.snapshot().turn.turnCounter).toBe(turn + 1);
    });

    it('resolves a later aerospace Control Roll after heat-induced random movement', async () => {
        const harness = createHarness();
        setHeat(harness.runtime, 10);
        const random = spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('random-movement')).toBeTrue();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
        expect(harness.runtime.snapshot().turn.controlRecovery).toEqual({
            readyTurn: harness.runtime.snapshot().turn.turnCounter,
            cause: 'heat-random-movement',
        });
        const endTurnChecks = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly description: string }[]);
        expect(endTurnChecks.map(check => check.description))
            .not.toContain('Regain control after heat-induced random movement.');

        random.and.returnValue(0.99);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        expect(harness.runtime.query().hasCondition('random-movement')).toBeFalse();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeFalse();
        expect(harness.runtime.snapshot().turn.controlRecovery).toBeUndefined();
        const phaseChecks = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly description: string }[]);
        expect(phaseChecks.map(check => check.description))
            .toContain('Regain control after heat-induced random movement.');
    });

    it('uses another healthy aerospace crew member when the primary pilot is unconscious', async () => {
        const harness = createHarness(false, 'alternate-controller', true);
        const [primary] = [...harness.runtime.getIndex().crewPositions.values()]
            .sort((left, right) => left.occurrence - right.occurrence);
        expect(harness.runtime.dispatch({
            type: 'set-crew-state',

            positionId: primary.id,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        setHeat(harness.runtime, 14);
        spyOn(Math, 'random').and.returnValue(0.99);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('shutdown')).toBeFalse();
        const shutdown = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly label: string; readonly automaticOutcome?: string }[])
            .find(check => check.label === 'Shutdown');
        expect(shutdown?.automaticOutcome).toBeUndefined();
    });

    it('automatically shuts down an aerospace unit whose only station is vacant', async () => {
        const harness = createHarness(false, 'vacant-only-station', false, () => []);
        setHeat(harness.runtime, 14);
        spyOn(Math, 'random').and.returnValue(0.99);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('shutdown')).toBeTrue();
        const shutdown = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly label: string; readonly automaticOutcome?: string }[])
            .find(check => check.label === 'Shutdown');
        expect(shutdown?.automaticOutcome).toBe('failed');
    });

    it('rolls aerospace Control for the occupied station when the primary station is vacant', async () => {
        const harness = createHarness(false, 'vacant-primary-control', true, positions =>
            positions.slice(1).map(position => ({ ...position, aeroPiloting: 2 })));
        setHeat(harness.runtime, 10);
        const random = spyOn(Math, 'random').and.returnValue(0);
        await executeEndTurn(service, harness);
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();

        random.and.returnValue(0.99);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',
        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        const control = resolveChecksAutomation.calls.allArgs()
            .flatMap(args => args[1] as readonly { readonly label: string; readonly targetNumber?: number }[])
            .find(check => check.label === 'Regain aerospace control');
        expect(control?.targetNumber).toBe(2);
    });

    it('loses aerospace control when the only occupied station is knocked out beside a vacant one', async () => {
        const harness = createHarness(false, 'vacant-primary-loss', true, positions => positions.slice(1));
        const occupied = harness.runtime.getCrewAssignment().positions[0]!.positionId;
        setHeat(harness.runtime, 21);
        spyOn(Math, 'random').and.returnValues(
            0.99, 0.99,
            0.99, 0.99,
            0, 0,
            0, 0,
        );

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().crewState(occupied).unconscious).toBeTrue();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
        expect(resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck')
            .flatMap(args => args[1] as readonly unknown[])).toHaveSize(1);
    });

    it('keeps unrelated random movement while resolving control lost to unconsciousness', async () => {
        const harness = createHarness(false, 'controller-loss');
        setCondition(harness.runtime, 'random-movement', true);
        setHeat(harness.runtime, 21);
        spyOn(Math, 'random').and.returnValues(
            0.99, 0.99,
            0.99, 0.99,
            0, 0,
            0, 0,
        );

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
        expect(harness.runtime.query().hasCondition('random-movement')).toBeTrue();

        (Math.random as jasmine.Spy).and.returnValue(0.99);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        expect(harness.runtime.query().hasCondition('out-of-control')).toBeFalse();
        expect(harness.runtime.query().hasCondition('random-movement')).toBeTrue();
        const phaseChecks = resolveChecksAutomation.calls.allArgs()
            .flatMap(args => args[1] as readonly { readonly description: string }[]);
        expect(phaseChecks.map(check => check.description))
            .toContain('Regain control after going out of control.');
    });

    it('does not treat manually-set control conditions as heat-created state', async () => {
        const harness = createHarness(false, 'unrelated-control-state');
        setCondition(harness.runtime, 'random-movement', true);
        setCondition(harness.runtime, 'out-of-control', true);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().hasCondition('random-movement')).toBeTrue();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
    });

    it('retries a failed aerospace Control Roll only on the following turn', async () => {
        const harness = createHarness(false, 'control-retry');
        setHeat(harness.runtime, 10);
        const random = spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);
        const failed = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            failed,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeTrue();
        expect(harness.runtime.snapshot().turn.controlRecovery).toEqual({
            readyTurn: harness.runtime.snapshot().turn.turnCounter + 1,
            cause: 'heat-random-movement',
        });

        resolveChecksAutomation.calls.reset();
        const sameTurn = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            sameTurn,
            harness.dispatch,
        )).not.toBeNull();
        expect(resolveChecksAutomation.calls.allArgs()
            .flatMap(args => args[1] as readonly { readonly label: string }[])
            .some(check => check.label === 'Regain aerospace control')).toBeFalse();

        expect((await harness.dispatch({
            type: 'end-turn',

            policy: 'manual',
        })).accepted).toBeTrue();
        random.and.returnValue(0.99);
        const retried = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            retried,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.runtime.query().hasCondition('out-of-control')).toBeFalse();
        expect(harness.runtime.query().hasCondition('random-movement')).toBeFalse();
    });

    it('drops aerospace Control recovery when no controller can return', async () => {
        const harness = createHarness(false, 'control-no-controller');
        setHeat(harness.runtime, 10);
        spyOn(Math, 'random').and.returnValue(0);
        await executeEndTurn(service, harness);
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect((await harness.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 0,
            unconscious: false,
            ejected: true,
        })).accepted).toBeTrue();

        resolveChecksAutomation.calls.reset();
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
                type: 'end-phase',

            });
            expect(await service.settleBeforeCommand(
                harness.force,
                harness.instanceId,
                prepared,
                harness.dispatch,
            )).not.toBeNull();
        }

        expect(resolveChecksAutomation.calls.allArgs()
            .flatMap(args => args[1] as readonly { readonly label: string }[])
            .some(check => check.label === 'Regain aerospace control')).toBeFalse();
    });

    it('uses operational CASE to reduce aerospace ammunition explosions to one SI per 20 damage', async () => {
        const harness = createHarness(true);
        expect(harness.ammoId).toBeDefined();
        expect(harness.runtime.query().remainingAmmo(harness.ammoId!)).toBe(10);
        setHeat(harness.runtime, 19);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        const heatEvents = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly effects?: readonly string[] }[]);
        expect(heatEvents).toHaveSize(1);
        expect(heatEvents.flatMap(event => event.effects ?? []))
            .toContain(jasmine.stringMatching(/^Ammunition explosion check \d+\+$/));
        expect(harness.runtime.query().componentStatus(harness.ammoId!, 'committed'))
            .toBe('destroyed');
        const si = [...harness.runtime.getIndex().locations.values()]
            .find(location => location.code === 'SI')!;
        expect(si.internalPoints - harness.runtime.query().remainingInternal(si.id, 'committed'))
            .toBe(5);
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.query().crewState(pilotId).wounds).toBe(1);
    });

    it('reduces a fighter ammunition explosion to 1 SI with operational CASE II (TO:AUE p.111)', async () => {
        const harness = createHarness(true, 'case-ii', false, undefined, 'F_CASE_II');
        setHeat(harness.runtime, 19);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().componentStatus(harness.ammoId!, 'committed')).toBe('destroyed');
        const si = [...harness.runtime.getIndex().locations.values()]
            .find(location => location.code === 'SI')!;
        expect(si.internalPoints - harness.runtime.query().remainingInternal(si.id, 'committed')).toBe(1);
    });

    it('always applies an aerospace ammunition-explosion crew hit when consciousness automation is off', async () => {
        automationModes['pilotHitsAndConsciousnessCheck'] = 'no';
        const harness = createHarness(true, 'pilot-automation-off');
        setHeat(harness.runtime, 19);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.query().crewState(pilotId).wounds).toBe(1);
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('pilotHitsAndConsciousnessCheck');
    });

    it('uses canonical origin/next labels for automatic aerospace heat results', async () => {
        automationModes['heatEffectsCheck'] = 'yes';
        automationModes['pilotHitsAndConsciousnessCheck'] = 'no';
        const harness = createHarness(false, 'automatic-labels');
        setHeat(harness.runtime, 14);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        expect(showAutomationToast.calls.allArgs().map(args => args[2]))
            .toContain('Shutdown: FAILED (2 vs 4+) — unit shut down');
    });

    it('leaves an aerospace ammunition explosion wholly unapplied when consciousness is closed', async () => {
        const harness = createHarness(true, 'cancelled-consciousness');
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        const si = [...harness.runtime.getIndex().locations.values()]
            .find(location => location.code === 'SI')!;
        const initialSi = harness.runtime.query().remainingInternal(si.id, 'committed');
        setHeat(harness.runtime, 19);
        let consciousnessAttempts = 0;
        resolveChecksAutomation.and.callFake(async (
            key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
        ) => {
            if (key === 'pilotHitsAndConsciousnessCheck'
                && consciousnessAttempts++ === 0) return null;
            return resolveAutomationChecksAutomatically(checks);
        });
        spyOn(Math, 'random').and.returnValue(0);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn', policy: 'automatic',

        });

        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).toBeNull();
        expect(harness.runtime.query().componentStatus(harness.ammoId!, 'committed'))
            .toBe('available');
        expect(harness.runtime.query().remainingInternal(si.id, 'committed')).toBe(initialSi);
        expect(harness.runtime.query().crewState(pilotId).wounds).toBe(0);

        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();
        expect(consciousnessAttempts).toBe(2);
        expect(harness.runtime.query().componentStatus(harness.ammoId!, 'committed'))
            .toBe('destroyed');
        expect(harness.runtime.query().remainingInternal(si.id, 'committed')).toBeLessThan(initialSi);
        expect(harness.runtime.query().crewState(pilotId).wounds).toBe(1);
    });

    it('applies aerospace pilot damage without rerolling an already-unconscious crew member', async () => {
        const harness = createHarness(true);
        const pilotId = [...harness.runtime.getIndex().crewPositions.keys()][0]!;
        expect(harness.runtime.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        automationModes['pilotHitsAndConsciousnessCheck'] = 'yes';
        setHeat(harness.runtime, 19);
        spyOn(Math, 'random').and.returnValue(0);

        await executeEndTurn(service, harness);

        expect(harness.runtime.query().crewState(pilotId)).toEqual(jasmine.objectContaining({
            wounds: 2,
            unconscious: true,
        }));
        expect(showAutomationToast.calls.allArgs().some(args =>
            String(args[2]).startsWith('Consciousness check:'))).toBeFalse();
    });
});

function createHarness(
    withAmmo = false,
    suffix = '',
    commandConsole = false,
    seats?: (defaults: readonly CrewAssignmentPosition[]) => readonly CrewAssignmentPosition[],
    caseFlag: 'F_CASE' | 'F_CASE_II' = 'F_CASE',
) {
    const ammo = new AmmoEquipment({
        id: 'Ammo_AC_10_Aero_Automation_Test',
        name: 'AC/10 Ammo',
        type: 'ammo',
        stats: { explosive: true },
        ammo: { type: 'AC', rackSize: 10, shots: 10, damagePerShot: 1 },
    });
    const entity = new TestAeroSpaceFighterEntity(createTestEquipmentRegistry(
        withAmmo ? { [ammo.id]: ammo } : {},
    ));
    if (commandConsole) entity.cockpitType.set('Command Console');
    entity.uuid.set(UUID);
    entity.structuralIntegrity.set(10);
    entity.heatSinkCount.set(0);
    let ammoId: ReturnType<typeof componentIdForMount> | undefined;
    if (withAmmo) {
        ammoId = componentIdForMount(addTestEquipment(entity, ammo, {
            location: 'Nose',
            shotsCount: 10,
        }));
        addTestEquipmentWithFlags(entity, caseFlag, { location: 'Nose' });
    }
    const instanceId = `${withAmmo
        ? 'unit:aero-automation-ammo'
        : 'unit:aero-automation'}${suffix ? `:${suffix}` : ''}`;
    const created = createNonMekRuntimeForTest(
        instanceId,
        baseline(),
        entity,
        CORE_2026_RULESET,
    );
    const defaults = created.getCrewAssignment();
    const runtime = seats === undefined
        ? created
        : redeployNonMekCrew(created, { ...defaults, positions: seats(defaults.positions) });
    const snapshot = (): CBTUnitSnapshot => Object.freeze({
        instanceId,
        entity,
        index: runtime.getIndex(),
        uuid: baseline().entity,
        ruleset: CORE_2026_RULESET,
        crewAssignment: runtime.getCrewAssignment(),
        editContext: { owner: runtime, state: runtime.snapshot() },
        state: runtime.snapshot(),
        query: runtime.query(),
    });
    const force = { getUnitSnapshot: () => snapshot() } as unknown as CBTForce;
    const dispatch = async (command: CBTUnitCommand): Promise<CBTForceUnitCommandResult> => {
        return runtime.dispatch(command);
    };
    return { entity, runtime, instanceId, ammoId, force, snapshot, dispatch };
}

async function executeEndTurn(
    service: DirectNonMekAutomationService,
    harness: ReturnType<typeof createHarness>,
): Promise<void> {
    const before = harness.snapshot();
    const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
        type: 'end-turn', policy: 'automatic',

    });
    const settled = await service.settleBeforeCommand(
        harness.force,
        harness.instanceId,
        prepared,
        harness.dispatch,
    );
    if (settled === null) throw new Error('Failed to settle reviewed end-turn effects');
    const result = await harness.dispatch(settled.command);
    await service.afterCommand(
        harness.force,
        harness.instanceId,
        before,
        settled,
        result,
        harness.dispatch,
    );
}

function setHeat(
    runtime: CBTNonMekUnit,
    heat: number,
    target: 'committed' | 'pending' = 'committed',
): void {
    const result = runtime.dispatch({
        type: target === 'pending' ? 'set-pending-heat' : 'set-heat',
        heat,
    });
    if (!result.accepted) throw new Error('Failed to seed test heat');
}

function setCondition(runtime: CBTNonMekUnit, condition: UnitConditionKey, active: boolean): void {
    const result = runtime.dispatch({
        type: 'set-condition',

        condition,
        active,
    });
    if (!result.accepted) throw new Error('Failed to seed test condition');
}

function baseline(): InstanceBaselineRef {
    return Object.freeze({
        entity: UUID,
        ruleset: CORE_2026_RULESET,
        initialStateProfile: Object.freeze({
            profileId: 'pristine-non-mek',
        }),
    });
}

import { createNonMekRuntimeForTest } from '../models/runtime/testing/unit-runtime-owner-fixture';
