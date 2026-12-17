// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { StaticEmplacementEntity } from '../models/entity/entities/misc/static-emplacement-entity';
import { shelterDamage, shelterHitReport } from '../models/runtime/attack-hit-location';
import { TestBed } from '@angular/core/testing';
import { EMPTY, of, Subject } from 'rxjs';
import type { AttackResolutionDialogData, AttackResolutionTarget } from '../components/attack-resolution-dialog/attack-resolution-dialog.component';
import { artilleryHexAttackProfile } from '../models/rules/artillery-impact';
import { CBTForceMember } from '../models/force-member.model';
import { CBTForce } from '../models/cbt-force.model';
import { AmmoEquipment, WeaponEquipment } from '../models/equipment.model';
import { addTestEquipment } from '../models/entity/testing/test-mounted-equipment';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import { createNonMekUnit, restoreNonMekUnit } from '../models/runtime/cbt-non-mek-unit';
import { entityTargetRosterRow } from '../models/runtime/cbt-force-target-roster';
import { projectNonMekEquipmentPanel } from '../models/runtime/non-mek-equipment-panel';
import { componentIdForMount } from '../models/runtime/unit-runtime-index';
import { asUnitUuid } from './unit-catalog/unit-catalog.types';
import { resolveWeaponAttack } from '../models/rules/weapon-attack-resolution';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import { TestAeroSpaceFighterEntity, TestDropShipEntity, TestTankEntity } from '../models/entity/testing/test-entities';
import { asEncounterTargetId } from '../models/runtime/encounter-runtime';
import { projectMekEquipmentPanel, type EquipmentPanelSnapshot } from '../models/runtime/equipment-panel';
import { createDirectMachineGunArrayRuntimeFixture, createDirectMekRuntimeFixture } from '../models/runtime/testing/direct-mek-runtime-fixture';
import { MGA_UNLINKING_MODE } from '../models/runtime/component-machine-gun-array';
import { AttackResolutionService } from './attack-resolution.service';
import { DialogsService } from './dialogs.service';
import { buildEquipmentRegistry } from './catalogs/equipment-catalog-builder';
import { ForceWorkspaceStateService } from './force-workspace-state.service';
import { GameEventsService, type ReceivedGameEvent } from './game-events.service';
import { ForceWorkspaceCommandsService } from './force-workspace-commands.service';
import { weaponHitLocation } from '../models/runtime/attack-hit-location';
import { InventoryControlOpforService } from './inventory-control-opfor.service';
import { GameTurnService } from './game-turn.service';
import { OptionsService } from './options.service';
import { ToastService } from './toast.service';
import { UnitNameService } from './unit-name.service';

describe('AttackResolutionService hit locations', () => {
    const dialog = jasmine.createSpy('createDialog').and.returnValue({ closed: of(undefined) });
    beforeEach(() => {
        dialog.calls.reset();
        TestBed.configureTestingModule({ providers: [
            { provide: OptionsService, useValue: { options: () => ({ attackResolution: true, CBTOptionalRules: {} }) } },
            { provide: DialogsService, useValue: { createDialog: dialog } },
            { provide: GameEventsService, useValue: { received: EMPTY } },
            { provide: InventoryControlOpforService, useValue: { resolveOpforTarget: () => null } },
            { provide: ForceWorkspaceStateService, useValue: {} },
            { provide: UnitNameService, useValue: { name: () => 'Attacker' } },
            { provide: ToastService, useValue: {} },
        ] });
    });

    it('keeps the equipment Fire button from rolling before the final phase declaration', async () => {
        const member = {} as CBTForceMember;
        const turns = { unitFor: () => ({ step: { kind: 'declaration' }, position: { step: 2 }, status: 'done' }) };
        TestBed.overrideProvider(OptionsService, { useValue: { options: () => ({ realPhases: true, trackPhaseAndTurn: true,
            attackResolution: true, CBTOptionalRules: {} }) } });
        TestBed.overrideProvider(GameTurnService, { useValue: turns });
        TestBed.overrideProvider(ToastService, { useValue: { showToast: jasmine.createSpy('toast') } });
        const service = TestBed.inject(AttackResolutionService);
        expect(service.allowsAttackDeclaration(member, 'weapons')).toBeFalse();
        expect(await service.rollAttacks(member, {} as EquipmentPanelSnapshot, null)).toBe('dismissed');
        expect(dialog).not.toHaveBeenCalled();
    });

    it('chooses guided or unguided at launch, then acquires friendly TAG only on arrival', async () => {
        const choose = jasmine.createSpy('choose');
        TestBed.overrideProvider(DialogsService, { useValue: { choose } });
        const service = TestBed.inject(AttackResolutionService);
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        const weapon = catalog.equipment['ISArrowIV'] as WeaponEquipment;
        const ammo = catalog.equipment['ISArrowIVHomingAmmo'] as AmmoEquipment;
        const round = artilleryHexAttackProfile(weapon, ammo, 'indirect', 4, null);
        const hex: AttackResolutionTarget = { targetId: 'launch-hex', name: 'Hex 0712', letter: 'A', color: '#fff',
            defender: null, delivery: null, arc: 'front', ruleset: 'total-warfare',
            profiles: [{ ...round, artilleryImpact: { ...round.artilleryImpact, unguidedTargetNumber: 11 } }] };
        const designated = { targetId: asEncounterTargetId('tagged-mek'), name: 'Tagged Mek', unitType: 'mek-biped',
            letter: 'B', color: '#abc', calculator: { tagged: true }, local: { distance: 2, calculator: { attackDirection: 'rear' } } };
        const member = { force: { getEquipmentPanelSnapshot: () => ({
            targets: [designated, { ...designated, targetId: 'untagged', calculator: { tagged: false } }],
        }) } } as unknown as CBTForceMember;
        choose.and.resolveTo('unguided');
        const declaration = await service['declareHomingFire']([hex]);
        if (declaration === 'dismissed') throw new Error('Unguided shot must be selectable');
        expect(declaration[0].profiles[0].targetNumber).toBe(11);
        expect(declaration[0].profiles[0].artilleryImpact).toEqual({ mode: 'indirect', damageRings: [5] });
        const core = [{ ...hex, profiles: [round], ruleset: 'core-2026' as const }];
        expect(await service['declareHomingFire'](core)).toBe(core);
        choose.and.resolveTo('none');
        expect(await service['chooseHomingTargets'](member, core)).toEqual([]);
        expect(choose.calls.mostRecent().args[2].map((button: { label: string }) => button.label))
            .toContain('B · Tagged Mek');
        expect(choose.calls.mostRecent().args[2].filter((button: { value: unknown }) => typeof button.value === 'object').length).toBe(1);
        choose.and.resolveTo(designated);
        const result = await service['chooseHomingTargets'](member, core);
        if (result === 'dismissed') throw new Error('Tagged unit should acquire the missile');
        expect(result[0].targetId).toBe(designated.targetId);
        expect(result[0].arc).toBe('rear');
        const strike = result[0].profiles[0];
        expect(strike.targetNumber).toBe(4);
        expect(strike.types).toEqual(['DB']);
        expect(resolveWeaponAttack(strike, [2, 2], null).groups).toEqual([20]);
        expect(resolveWeaponAttack(strike, [1, 2], null).groups).toEqual([5]);
    });

    it('with undeclared movement offers unguided TW fire only for the distant homing round in a mixed salvo', async () => {
        const choose = jasmine.createSpy('choose').and.returnValues(Promise.resolve('unguided'), Promise.resolve('none'));
        TestBed.overrideProvider(DialogsService, { useValue: { choose } });
        const service = TestBed.inject(AttackResolutionService);
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        const entity = new TestTankEntity(catalog);
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        const launchers = ['Front', 'Rear'].map(location => componentIdForMount(
            addTestEquipment(entity, catalog.equipment['ISArrowIV'], { location })));
        const bin = componentIdForMount(addTestEquipment(entity, catalog.equipment['ISArrowIVHomingAmmo'], { location: 'Body', shotsCount: 5 }));
        const registry = { revision: 0, targets: [7, 18].map((distance, i) => ({ id: asEncounterTargetId(String(distance)),
            name: `Hex at ${distance}`, letter: ['A', 'B'][i], color: '#abc', unitType: 'terrain' as const })) };
        const unit = createNonMekUnit(entity, { instanceId: 'launcher', uuid, deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'total-warfare' }, initialStateProfileId: 'pristine' });
        registry.targets.forEach((target, i) => {
            const componentId = launchers[i];
            unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit: { kind: 'set-target-facts',
                targetId: target.id, facts: { distance: Number(target.id) } } }, registry, false);
            unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit: { kind: 'set-component-ammo',
                componentId, ammo: { munitionKey: 'ISArrowIVHomingAmmo', preferredSourceId: bin } } }, registry, false);
            unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit: { kind: 'set-component-selection',
                componentId, selection: { kind: 'target', targetId: target.id } } }, registry, false);
        });
        const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), 'total-warfare', unit.snapshot(), unit.query(), registry, {});
        const member = { entity, id: unit.instanceId, force: { getEquipmentPanelSnapshot: () => panel,
            getUnitSnapshot: () => ({ state: unit.snapshot(), query: unit.query() }) } } as unknown as CBTForceMember;
        const launch = await service.rollAttacks(member, panel, { gunnery: 4, pilotingSkill: 5, movementMode: null,
            allowExtremeRange: false, missingMovementModifier: true, attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none' });
        if (!launch || launch === 'dismissed') throw new Error('Expected the two artillery launches');
        expect(choose.calls.allArgs().map(args => args[0])).toEqual(['Declare homing artillery', 'Arrow IV arrives at Hex at 7']);
        expect(launch.artillery).toEqual([jasmine.objectContaining({ componentId: launchers[1], unguided: true, targetNumber: 11 })]);
    });

    it('spends ammunition on launch, retains the shell across reload and rolls only its acknowledged impact', async () => {
        let trackPhaseAndTurn = false;
        const prompt = jasmine.createSpy('prompt').and.returnValues(Promise.resolve(null), Promise.resolve('12'));
        TestBed.overrideProvider(DialogsService, { useValue: { createDialog: dialog, prompt } });
        TestBed.overrideProvider(OptionsService, { useValue: { options: () => ({
            attackResolution: true, trackPhaseAndTurn, CBTOptionalRules: {},
        }) } });
        const service = TestBed.inject(AttackResolutionService);
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        const entity = new TestTankEntity(catalog);
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        const weaponId = componentIdForMount(addTestEquipment(entity, catalog.equipment['ISArrowIV'], { location: 'Front' }));
        const bin = componentIdForMount(addTestEquipment(entity, catalog.equipment['ISArrowIVAmmo'], { location: 'Body', shotsCount: 5 }));
        const targetId = asEncounterTargetId('hex');
        const registry = { revision: 0, targets: [{ id: targetId, letter: 'A', color: '#abc', name: 'Hex 0712', unitType: 'terrain' }] } as const;
        const scenario = { id: 'megamek', ruleset: 'core-2026' } as const;
        let unit = createNonMekUnit(entity, { instanceId: 'artillery', uuid, deployment: { id: 'default' }, scenario, initialStateProfileId: 'pristine' });
        const member = { entity, id: unit.instanceId, force: {
            readOnly: () => false, instanceId: () => 'force',
            getUnitSnapshot: () => ({ entity, state: unit.snapshot(), query: unit.query() }),
            getEquipmentPanelSnapshot: () => ({ targets: [] }),
            dispatchUnitCommand: (_id: string, command: CBTUnitCommand) => unit.dispatch(command),
        } } as unknown as CBTForceMember;
        unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
            edit: { kind: 'set-target-facts', targetId, facts: { distance: 18 } } }, registry, false);
        unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
            edit: { kind: 'set-component-selection', componentId: weaponId, selection: { kind: 'target', targetId } } }, registry, false);
        unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit: {
            kind: 'set-component-ammo', componentId: weaponId, ammo: { munitionKey: 'ISArrowIVAmmo', preferredSourceId: bin },
        } }, registry, false);
        const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), scenario.ruleset, unit.snapshot(), unit.query(), registry, {});
        const attack = { gunnery: 4, pilotingSkill: 5, movementMode: 'stationary',
            allowExtremeRange: false, missingMovementModifier: false, attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none' } as const;
        expect(await service.rollAttacks(member, panel, attack)).toBe('dismissed');
        const tabletop = await service.rollAttacks(member, panel, attack);
        if (!tabletop || tabletop === 'dismissed') throw new Error('Expected a launch on tabletop turn 12');
        expect(tabletop.artillery?.[0].impactTurn).toBe(13);
        trackPhaseAndTurn = true;
        const launch = await service.rollAttacks(member, panel, attack);
        if (!launch || launch === 'dismissed' || !launch.artillery) throw new Error('Expected a delayed artillery shot');
        expect(dialog).not.toHaveBeenCalled();
        expect(unit.dispatchSelectedWeaponFire({ type: 'fire-selected-weapons', artillery: launch.artillery }, registry, false, false).changed).toBeTrue();
        expect(unit.query().remainingAmmo(bin)).toBe(4);
        expect(service.artilleryArrival(member)).toEqual({ shots: [...launch.artillery], turn: 2, currentTurn: 1, due: false });
        trackPhaseAndTurn = false;
        expect(service.artilleryArrival(member)?.currentTurn).toBeNull();
        trackPhaseAndTurn = true;
        expect(unit.dispatch({ type: 'end-turn', policy: 'manual' }).changed).toBeTrue();
        unit = restoreNonMekUnit(unit.serialize(), entity, uuid, scenario);
        expect(service.artilleryArrival(member)).toEqual({ shots: [...launch.artillery], turn: 2, currentTurn: 2, due: true });
        dialog.and.returnValue({ closed: of(undefined) });
        await service.resolveArtillery(member);
        expect(unit.snapshot().turn.artillery).toEqual(launch.artillery);
        const data = dialog.calls.mostRecent().args[1].data as AttackResolutionDialogData;
        expect(data.targets[0].name).toBe('Hex 0712');
        expect(data.targets[0].profiles[0].targetNumber).toBe(8);
        dialog.and.returnValue({ closed: of({ deliveries: [], jammed: [], insulatorFailed: [], burnedOutPpcs: [], noLock: [], physical: [] }) });
        await service.resolveArtillery(member);
        expect(service.artilleryArrival(member)).toBeNull();
        expect(unit.query().remainingAmmo(bin)).toBe(4);
    });

    it('orders pending impacts and follows the battlefield clock when real phases are enabled', () => {
        const clock = { turn: 2, step: 0 };
        TestBed.overrideProvider(GameTurnService, { useValue: { game: () => clock } });
        TestBed.overrideProvider(OptionsService, { useValue: { options: () => ({ realPhases: true, trackPhaseAndTurn: true }) } });
        const service = TestBed.inject(AttackResolutionService);
        const early = { id: 'early', impactTurn: 4, ruleset: 'core-2026' };
        const late = { id: 'late', impactTurn: 5, ruleset: 'core-2026' };
        const member = { force: { getUnitSnapshot: () => ({ state: { turn: { turnCounter: 4, artillery: [late, early] } } }) } } as unknown as CBTForceMember;
        expect(service.artilleryArrival(member)).toEqual(jasmine.objectContaining({
            turn: 4, currentTurn: 3, due: false, shots: [early, late],
        }));
        clock.turn++;
        expect(service.artilleryArrival(member)).toEqual(jasmine.objectContaining({ due: false, waitingForPhase: 'Weapons To-Hit' }));
        clock.step = 2; // Weapons To-Hit
        expect(service.artilleryArrival(member)).toEqual(jasmine.objectContaining({ due: true, waitingForPhase: null }));
    });

    it('resolves the catalog MRM 30 in both Apollo modes against an immobile target under Core', async () => {
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        const entity = new TestTankEntity(catalog);
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        const mount = addTestEquipment(entity, catalog.findEquipment('ISMRM30')!, { location: 'Front' });
        entity.linkEquipment(addTestEquipment(entity, catalog.findEquipment('ISApollo')!, { location: 'Front' }), mount);
        addTestEquipment(entity, catalog.findEquipment('IS MRM 30 Ammo')!, { location: 'Body', shotsCount: 8 });
        const componentId = componentIdForMount(mount);
        const unit = createNonMekUnit(entity, { instanceId: 'apollo', uuid, deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'core-2026' }, initialStateProfileId: 'pristine' });
        const targetId = asEncounterTargetId('target');
        const registry = { revision: 0, targets: [{ id: targetId, letter: 'A', color: '#abc', name: 'Target',
            unitType: 'mek-biped', tnCalculator: { immobile: true } }] } as const;
        for (const edit of [{ kind: 'set-target-facts', targetId, facts: { distance: 5 } },
            { kind: 'set-component-selection', componentId, selection: { kind: 'target', targetId } }] as const) {
            expect(unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit }, registry, false).accepted).toBeTrue();
        }
        const member = { entity, id: unit.instanceId, force: { getUnitSnapshot: () => null } } as unknown as CBTForceMember;
        const attack = () => {
            const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), 'core-2026', unit.snapshot(), unit.query(), registry, {});
            return TestBed.inject(AttackResolutionService)['attackTargets'](member, panel, {
                gunnery: 5, pilotingSkill: 5, movementMode: 'stationary', allowExtremeRange: false, missingMovementModifier: false,
                attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none',
            })[0].profiles[0];
        };
        const standard = attack();
        expect(resolveWeaponAttack(standard, [6, 6], [2, 3]).groups).toEqual([5, 5, 5, 3]);
        expect(unit.dispatch({ type: 'set-component-mode', componentId, mode: 'Saturation' }).changed).toBeTrue();
        const saturation = attack();
        expect(saturation.targetNumber).toBe(standard.targetNumber + 4);
        expect(resolveWeaponAttack(saturation, [6, 6], [2, 3]).groups).toEqual([5, 1]);
        expect(resolveWeaponAttack(saturation, [6, 6], [2, 3], 0, [], 5).groups).toEqual([]);
    });

    it('resolves an Arrow IV against the entered hex distance through the last mapsheet', async () => {
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        const entity = new TestTankEntity(catalog);
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        const weaponId = componentIdForMount(addTestEquipment(entity, catalog.equipment['ISArrowIV'], { location: 'Front' }));
        addTestEquipment(entity, catalog.equipment['ISArrowIVAmmo'], { location: 'Body', shotsCount: 5 });
        const targetId = asEncounterTargetId('artillery-target');
        const registry = { revision: 0, targets: [{ id: targetId, letter: 'A', color: '#abc', name: 'Target hex',
            unitType: 'terrain' }] } as const;
        for (const ruleset of ['total-warfare', 'core-2026'] as const) {
            const unit = createNonMekUnit(entity, { instanceId: 'artillery', uuid, deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset }, initialStateProfileId: 'pristine' });
            const member = { entity, id: unit.instanceId, force: {
                getUnitSnapshot: () => ({ state: unit.snapshot(), query: unit.query() }),
            } } as unknown as CBTForceMember;
            for (const distance of [6, 7, 17, 18, 136, 137]) {
                unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                    edit: { kind: 'set-target-facts', targetId, facts: { distance, c3Distance: 1, useC3: true } } }, registry, false);
                unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                    edit: { kind: 'set-component-selection', componentId: weaponId, selection: { kind: 'target', targetId } } },
                    registry, false);
                const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), ruleset, unit.snapshot(), unit.query(), registry, {});
                const weapon = panel.components.find(row => row.componentId === weaponId)!.weapon!;
                const inRange = distance >= 7 && distance <= 136;
                expect(weapon.selection?.kind === 'target').withContext(`${ruleset} at ${distance}`).toBe(inRange);
                const targets = TestBed.inject(AttackResolutionService)['attackTargets'](member, panel, {
                    gunnery: 4, pilotingSkill: 5, movementMode: 'stationary', allowExtremeRange: true, missingMovementModifier: false,
                    attackModifierBreakdown: [], c3Available: true, c3DegradationSource: 'unit' });
                expect(targets.flatMap(target => target.profiles.map(profile => profile.targetNumber)))
                    .withContext(`${ruleset} at ${distance}`).toEqual(inRange ? [ruleset === 'total-warfare' && distance > 17 ? 11 : 8] : []);
            }
        }
    });

    it('shows and spends maximum Ultra and Rotary bursts for an airborne fighter', () => {
        for (const [ammoType, bursts] of [['AC_ULTRA', 2], ['AC_ROTARY', 6]] as const) {
            const modes = ammoType === 'AC_ULTRA' ? ['Single', 'Ultra'] : ['1', '2', '3', '4', '5', '6'];
            const gun = new WeaponEquipment({ id: 'rapid', name: 'Rapid-fire AC', type: 'weapon', modes,
                flags: ['F_AC', 'F_BALLISTIC', 'F_DIRECT_FIRE'], weapon: { heat: 1, damage: 5, ammoType, rackSize: 5 } });
            const ammo = new AmmoEquipment({ id: 'rounds', name: 'AC ammo', type: 'ammo',
                ammo: { type: ammoType, rackSize: 5, shots: 20, damagePerShot: 5 } });
            const entity = new TestAeroSpaceFighterEntity(createTestEquipmentRegistry({ rapid: gun, rounds: ammo }));
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
            entity.uuid.set(uuid);
            entity.structuralIntegrity.set(10);
            const weaponId = componentIdForMount(addTestEquipment(entity, gun, { location: 'Nose' }));
            const bin = componentIdForMount(addTestEquipment(entity, ammo, { location: 'Nose', shotsCount: 20 }));
            const unit = createNonMekUnit(entity, { instanceId: 'rapid', uuid, deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'total-warfare' }, initialStateProfileId: 'pristine' });
            unit.dispatch({ type: 'set-airborne', airborne: true });
            const registry = { revision: 0, targets: [] };
            for (const edit of [
                { kind: 'set-component-selection', componentId: weaponId, selection: { kind: 'selected' } },
                { kind: 'set-component-ammo', componentId: weaponId, ammo: { munitionKey: ammo.id, preferredSourceId: bin } },
            ] as const) unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit }, registry, false);
            const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), 'total-warfare', unit.snapshot(), unit.query(), registry, {});
            const row = panel.components.find(component => component.componentId === weaponId)!;
            expect(row.weapon?.firingHeat).toBe(bursts);
            expect(row.modes).toEqual([]);
            expect(row.mode).toBe(modes.at(-1));
            expect(unit.dispatchSelectedWeaponFire({ type: 'fire-selected-weapons' }, registry, false, false).changed).toBeTrue();
            expect(unit.query().remainingAmmo(bin)).toBe(20 - bursts);
            expect(unit.snapshot().turn.weaponsHeat).toBe(bursts);
        }
    });

    it('fires a fighter LRM at fixed AV and delivers one combined DropShip laser bay from its operating members', () => {
        const lrm = new WeaponEquipment({ id: 'lrm', name: 'LRM 15', type: 'weapon', flags: ['F_LRM', 'F_MISSILE'],
            weapon: { damage: 'cluster', rackSize: 15, ammoType: 'LRM', av: [9, 9, 9, 0], ranges: [7, 14, 21, 28] } });
        const ammo = new AmmoEquipment({ id: 'lrm-ammo', name: 'LRM 15 Ammo', type: 'ammo',
            ammo: { type: 'LRM', rackSize: 15, shots: 8, damagePerShot: 1 } });
        const laser = new WeaponEquipment({ id: 'laser', name: 'Large Laser', type: 'weapon', flags: ['F_ENERGY', 'F_LASER'],
            weapon: { damage: 8, ammoType: 'NA', av: [8, 8, 0, 0], ranges: [5, 10, 15, 20] } });
        const equipment = createTestEquipmentRegistry({ lrm, 'lrm-ammo': ammo, laser });
        for (const entity of [new TestAeroSpaceFighterEntity(equipment), new TestDropShipEntity(equipment)]) {
            const bay = entity instanceof TestDropShipEntity;
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
            entity.uuid.set(uuid);
            entity.structuralIntegrity.set(10);
            const mounts = Array.from({ length: bay ? 3 : 1 }, () => addTestEquipment(entity, bay ? laser : lrm,
                { location: entity.locationOrder[0] }));
            if (bay) entity.addEquipmentBay('weapon-bay', { mounts });
            else addTestEquipment(entity, ammo, { location: 'Nose', shotsCount: 8 });
            const unit = createNonMekUnit(entity, { instanceId: 'airborne', uuid, deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset: 'total-warfare' }, initialStateProfileId: 'pristine' });
            unit.dispatch({ type: 'set-airborne', airborne: true });
            const targetId = asEncounterTargetId('fighter');
            const registry = { revision: 0, targets: [{ id: targetId, letter: 'A', color: '#abc', name: 'Fighter',
                unitType: 'aero', tnCalculator: { isAirborne: true } }] } as const;
            if (bay) unit.dispatch({ type: 'set-component-status', componentId: componentIdForMount(mounts[0]),
                status: 'destroyed', target: 'committed' });
            const components = bay ? mounts.slice(1) : mounts;
            for (const mount of components) unit.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                edit: { kind: 'set-component-selection', componentId: componentIdForMount(mount), selection: { kind: 'target', targetId } } },
                registry, false);
            const panel = projectNonMekEquipmentPanel(entity, unit.getIndex(), 'total-warfare', unit.snapshot(), unit.query(), registry, {});
            const member = { entity, id: unit.instanceId, force: { getUnitSnapshot: () => ({ state: unit.snapshot(), query: unit.query() }) } } as unknown as CBTForceMember;
            const target = TestBed.inject(AttackResolutionService)['attackTargets'](member, panel, {
                gunnery: 4, pilotingSkill: 5, movementMode: null, allowExtremeRange: false, missingMovementModifier: false,
                attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none' })[0];
            expect(target.profiles).toHaveSize(1);
            expect(resolveWeaponAttack(target.profiles[0], [6, 6], null).groups).toEqual(bay ? [16] : [5, 4]);
        }
    });

    it('debits only the linked hex for occupied-building protection and discards or commits CF with its phase', async () => {
        const entity = new StaticEmplacementEntity(createTestEquipmentRegistry({}));
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5f2');
        entity.uuid.set(uuid);
        entity.height.set(2);
        entity.buildingType.set(2);
        entity.constructionFactor.set(38);
        entity.coordinates.set([{ q: 0, r: 0 }, { q: 1, r: 0 }]);
        const unit = createNonMekUnit(entity, { instanceId: 'building', uuid,
            scenario: { id: 'megamek', ruleset: 'total-warfare' }, deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
        const building = { id: unit.instanceId, entity, force: {
            getUnitSnapshot: () => ({ entity, index: unit.getIndex(), state: unit.snapshot(), query: unit.query() }),
            dispatchUnitCommand: async (_: string, command: CBTUnitCommand) => unit.dispatch(command),
        } } as unknown as CBTForceMember;
        const cells = [...unit.getIndex().locations.values()];
        const left = cells.filter(cell => cell.code.endsWith('0.0,0.0,0.0'));
        const adjacent = cells.filter(cell => !left.includes(cell));
        expect(left.length).toBe(2);
        const hit = shelterHitReport('AC/10', 4, left[0].code);
        const apply = () => TestBed.inject(AttackResolutionService)['applyBuildingCf'](building, hit, 'pending');
        expect(await apply()).toBeTrue();
        expect(left.map(cell => unit.query().remainingInternal(cell.id, 'committed'))).toEqual([38, 38]);
        expect(left.map(cell => unit.query().remainingInternal(cell.id, 'preview'))).toEqual([34, 34]);
        unit.dispatch({ type: 'cancel-pending' });
        expect(left.map(cell => unit.query().remainingInternal(cell.id, 'preview'))).toEqual([38, 38]);
        expect(await apply()).toBeTrue();
        unit.dispatch({ type: 'end-phase' });
        expect(left.map(cell => unit.query().remainingInternal(cell.id, 'committed'))).toEqual([34, 34]);
        expect(adjacent.every(cell => unit.query().remainingInternal(cell.id) === 38)).toBeTrue();
    });

    it('reads a defending pilot only from the currently linked unit and follows crew edits', () => {
        const fixture = createDirectMekRuntimeFixture();
        const targetId = asEncounterTargetId('opfor:unit');
        let piloting: number | undefined = 3;
        const force = {
            getUnitSnapshot: () => ({
                crewAssignment: { positions: piloting === undefined ? [] : [{ piloting }] },
                query: fixture.instance.query(),
            }),
        } as unknown as CBTForce;
        const member = new CBTForceMember('unit', force, fixture.entity);
        TestBed.overrideProvider(InventoryControlOpforService, { useValue: {
            resolveOpforTarget: (id: string) => id === targetId ? { forceId: 'enemy', member } : null,
        } });
        const service = TestBed.inject(AttackResolutionService);
        expect(service.defenderPiloting(asEncounterTargetId('manual'))).toBeUndefined();
        expect(service.defenderPiloting(targetId)).toEqual({ piloting: 3, immobile: false });
        piloting = 0;
        member.bindRuntime({}, 1);
        expect(service.defenderPiloting(targetId)?.piloting).toBe(0);
        piloting = undefined;
        member.bindRuntime({}, 2);
        expect(service.defenderPiloting(targetId)).toBeUndefined();
    });

    it('resolves manual TW building charges and DFAs without a defending pilot and distinguishes shelter from interior hits', () => {
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        const targetId = asEncounterTargetId('unit-target');
        const member = { id: 'attacker', entity: fixture.entity, defenderPiloting: () => ({ piloting: 5, immobile: false }), force: {
            getUnitSnapshot: () => ({ state: fixture.instance.snapshot(), query: fixture.instance.query() }),
        } } as unknown as CBTForceMember;
        let linked = false;
        TestBed.overrideProvider(InventoryControlOpforService, { useValue: {
            resolveOpforTarget: () => linked ? { forceId: 'opfor', member } : null,
        } });
        const service = TestBed.inject(AttackResolutionService);
        const base = projectMekEquipmentPanel(fixture.entity, fixture.index, 'total-warfare', fixture.instance.query(), { revision: 0, targets: [] }, {});
        const resolve = (kind: 'charge' | 'death-from-above' | 'kick', unitType: 'building' | 'mek-biped', inside = false) => {
            const physical = { ...base.physicalAttacks[0], kind, ruleset: 'total-warfare' as const, jumpMp: 8,
                reach: undefined, insideBuilding: inside, selectable: true, available: true, hitTable: 'standard' as const,
                hitModifiers: kind === 'kick' ? [0] as const : ['versus'] as const,
                effect: { kind: 'damage' as const, damage: 10, baseDamage: 10, maximumDamage: 10, weakened: false, boosted: false },
                selection: { kind: 'target' as const, targetId } };
            const target = { targetId, unitType, name: 'Target', letter: 'A', color: '', readOnly: false,
                ...(unitType === 'building' ? {} : { calculator: { buildingCover: 'building-1' as const,
                    buildingCf: 38, ...(inside ? { insideTargetBuilding: true as const } : {}) } }) };
            return service['attackTargets'](member, { ...base, components: [], physicalAttacks: [physical], targets: [target] }, {
                gunnery: 4, pilotingSkill: 5, movementMode: null, allowExtremeRange: false, missingMovementModifier: false,
                attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none',
            })[0];
        };
        for (const kind of ['charge', 'death-from-above'] as const) {
            const target = resolve(kind, 'building');
            expect(target.profiles[0]).toEqual(jasmine.objectContaining({ physical: kind, automaticBuildingHit: true, targetNumber: 2 }));
            expect(target.buildingChargeHexes).toEqual(kind === 'charge' ? [] : undefined);
        }
        linked = true;
        const charge = resolve('charge', 'mek-biped').profiles[0];
        expect(charge.partialCover).toBeTrue();
        const hit = resolveWeaponAttack(charge, [6, 6], null);
        expect(hit.groups).toEqual([1, 1]);
        expect(hit.absorbed).toEqual([4, 4]);
        expect(shelterDamage(null, 'front', { name: 'Charge', types: [], physical: 'charge', targetNumber: 2, toHit: [6, 6], partialCover: true,
            groups: [{ damage: 1, buildingDamage: 4, location: [3, 3], aux: 1 }, { damage: 1, buildingDamage: 4, location: [3, 4], aux: 1 }],
        }, 'total-warfare', 'mek-biped')).toBe(8);
        expect(shelterDamage(null, 'front', { name: 'Charge', types: [], physical: 'charge', targetNumber: 2, toHit: [6, 6], partialCover: true,
            groups: [{ damage: 1, buildingDamage: 4, location: [2, 3], aux: 1 }, { damage: 1, buildingDamage: 4, location: [3, 4], aux: 1 }],
        }, 'total-warfare', 'mek-biped')).toBe(9);
        for (const kind of ['charge', 'kick'] as const) {
            const interior = resolve(kind, 'mek-biped', true).profiles[0];
            expect(interior.partialCover).toBeFalse();
            expect(interior.buildingAbsorption).toBe(4);
        }
    });

    it('absorbs the BattleMaster’s two-point machine-gun hit on the Locust inside a CF 60 building (BMM p. 72)', () => {
        const fixture = createDirectMachineGunArrayRuntimeFixture('total-warfare');
        const ref = { forceId: 'owner', unitId: 'building', location: 'Level 2 0.0,0.0,0.0' };
        TestBed.overrideProvider(InventoryControlOpforService, { useValue: { resolveOpforTarget: () => null,
            buildingFloors: () => [{ ref, cf: 60 }] } });
        const targetId = asEncounterTargetId('locust');
        const registry = { revision: 1, targets: [{ id: targetId, letter: 'A', name: 'Locust', color: '#abc',
            unitType: 'mek-biped', tnCalculator: { buildingCover: 'building-1' } }] } as const;
        fixture.instance.dispatch({ type: 'set-component-mode', componentId: fixture.equipmentComponent('Test MGA').id, mode: MGA_UNLINKING_MODE });
        fixture.instance.dispatch({ type: 'end-phase' });
        const gun = fixture.equipmentComponent('Test Machine Gun');
        for (const edit of [{ kind: 'set-target-facts', targetId, facts: { distance: 1,
            calculator: { targetLevelDifference: 1, insideTargetBuilding: true, shelteringBuilding: ref, buildingCf: 10 } } },
            { kind: 'set-component-selection', componentId: gun.id, selection: { kind: 'target', targetId } }] as const) {
            expect(fixture.instance.dispatchAttackerTargeting({ type: 'edit-attacker-targeting', edit }, registry, false).accepted).toBeTrue();
        }
        const member = { id: 'battlemaster', entity: fixture.entity, force: { getUnitSnapshot: () => null } } as unknown as CBTForceMember;
        const panel = projectMekEquipmentPanel(fixture.entity, fixture.index, 'total-warfare', fixture.instance.query(), registry, {});
        const [target] = TestBed.inject(AttackResolutionService)['attackTargets'](member, panel, {
            gunnery: 4, pilotingSkill: 5, movementMode: 'run', allowExtremeRange: false, missingMovementModifier: false,
            attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none',
        });
        const [profile] = target.profiles;
        expect(profile.shelteringBuilding).toEqual(ref);
        expect(profile.buildingAbsorption).toBe(6);
        expect(profile.adjacentShelter).toBeUndefined();
        expect(profile.partialCover).toBeFalse();
        const outcome = resolveWeaponAttack(profile, [6, 6], null);
        expect(outcome.groups).toEqual([0]);
        expect(outcome.absorbed).toEqual([2]);
    });

    for (const ruleset of ['total-warfare', 'core-2026'] as const) {
        it(`projects fire against a sheltered tank at one and two hexes under ${ruleset}`, async () => {
            const entity = new TestTankEntity();
            const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5f1');
            entity.uuid.set(uuid);
            entity.setTonnage(40);
            const tank = createNonMekUnit(entity, { instanceId: 'tank', uuid, deployment: { id: 'default' },
                scenario: { id: 'megamek', ruleset }, initialStateProfileId: 'pristine-non-mek' });
            expect(tank.dispatch({ type: 'set-cover', cover: 'building-1' }).changed).toBeTrue();
            const { targetId, name, unitType, tnCalculator } = entityTargetRosterRow('defender', tank);
            const registry = { revision: 1, targets: [{ id: targetId, name, unitType, tnCalculator,
                letter: 'A', color: '#abc', source: 'opfor', readOnly: true }] } as const;
            const fixture = createDirectMekRuntimeFixture(ruleset);
            const gun = fixture.equipmentComponent('ISMediumLaser');
            const member = { id: fixture.instance.instanceId, entity: fixture.entity, force: {
                getUnitSnapshot: () => null } } as unknown as CBTForceMember;
            expect(fixture.instance.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                edit: { kind: 'set-component-selection', componentId: gun.id, selection: { kind: 'target', targetId } },
            }, registry, false).changed).toBeTrue();
            for (const distance of [1, 2]) {
                expect(fixture.instance.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                    edit: { kind: 'set-target-facts', targetId, facts: { distance, calculator: { buildingCf: 38 } } },
                }, registry, false).changed).toBeTrue();
                const panel = projectMekEquipmentPanel(fixture.entity, fixture.index, ruleset, fixture.instance.query(), registry, {});
                await TestBed.inject(AttackResolutionService).rollAttacks(member, panel, {
                    gunnery: 4, pilotingSkill: 5, movementMode: null, allowExtremeRange: false, missingMovementModifier: false,
                    attackModifierBreakdown: [], c3Available: false, c3DegradationSource: 'none',
                });
                const data: AttackResolutionDialogData = dialog.calls.mostRecent().args[1].data;
                const [target] = data.targets;
                expect(target.unitType).toBe('vehicle');
                const [profile] = target.profiles;
                expect(profile.componentId).toBe(gun.id);
                expect(profile.adjacentShelter).toBe(ruleset === 'total-warfare' && distance === 1 ? 'missed-attack' : undefined);
                expect(profile.buildingAbsorption).toBe(ruleset === 'total-warfare' ? 4 : undefined);
            }
        });
    }

    it('reads the defender-selected building hex and level from a local report', () => {
        const level = 'Level 0 0.0,0.0,0.0';
        const member = { entity: { entityType: 'BuildingEntity' }, nonMekRecordSheetSnapshot: () => ({
            locations: [{ code: level, sheetCode: '0101/G', locationId: 'struck' }, { code: 'Level 1 0.0,0.0,0.0', sheetCode: '0101/1', locationId: 'upper' }],
        }) } as unknown as CBTForceMember;
        const group = { location: [4, 4] as const, aux: 1, buildingLocation: level };
        expect(weaponHitLocation(member, 'front', {}, group)).toEqual(jasmine.objectContaining({ locationId: 'struck', label: '0101/G' }));
        expect(weaponHitLocation(member, 'front', {}, { ...group, buildingLocation: 'missing' })).toBeNull();
    });

    it('sends the absorbed four points to the building owner and applies the remaining six to the Mek', async () => {
        const send = jasmine.createSpy('send').and.resolveTo(true);
        TestBed.overrideProvider(GameEventsService, { useValue: { received: EMPTY, send } });
        TestBed.overrideProvider(ForceWorkspaceStateService, { useValue: { loadedForces: () => [] } });
        const applied = jasmine.createSpy('applyWeaponHits').and.resolveTo(true);
        const fixture = createDirectMekRuntimeFixture('total-warfare');
        const member = { kind: 'cbt', id: 'occupant', entity: fixture.entity, force: {
            getUnitSnapshot: () => ({ entity: fixture.entity, index: fixture.index, state: fixture.instance.snapshot(),
                query: fixture.instance.query(), ruleset: 'total-warfare' }), applyWeaponHits: applied,
        } } as unknown as CBTForceMember;
        const shelter = { forceId: 'building-owner', unitId: 'tower', location: 'floor-one' };
        await TestBed.inject(AttackResolutionService)['applyAttack'](member, {
            kind: 'attack', id: 'attack', fromForce: 'sender', fromUnit: 'gunner', attacker: 'Gunner',
            toUnit: member.id, turn: 1, arc: 'front', weapons: [{ name: 'AC/10', types: [], targetNumber: 5,
                toHit: [4, 5], partialCover: true, shelteringBuilding: shelter,
                groups: [{ location: [3, 4], aux: 1, damage: 6, buildingDamage: 4 }] }],
        }, 'pending');
        expect(send).toHaveBeenCalledOnceWith(shelter.forceId, jasmine.objectContaining({
            toUnit: shelter.unitId, weapons: [shelterHitReport('AC/10', 4, shelter.location)] }));
        expect(applied).toHaveBeenCalledOnceWith(member.id, { family: 'mek',
            groups: [jasmine.objectContaining({ location: 'CT', damage: 6 })] }, 'pending');
    });

    it('applies each Battle Armor flamer’s heat and damage together at its struck Mek location', async () => {
        const applied = jasmine.createSpy('applyWeaponHits').and.resolveTo(true);
        const member = { kind: 'cbt', id: 'mek', entity: createDirectMekRuntimeFixture().entity,
            force: { getUnitSnapshot: () => null, applyWeaponHits: applied } } as unknown as CBTForceMember;
        const group = { location: [3, 4] as const, aux: 1, damage: 2 };
        await TestBed.inject(AttackResolutionService)['applyAttack'](member, {
            kind: 'attack', id: 'attack', fromForce: 'sender', fromUnit: 'ba', attacker: 'BA',
            toUnit: member.id, turn: 1, arc: 'front', weapons: [{ name: 'BA flamers', heat: 4, heatPerGroup: 2,
                toHit: [4, 5], types: ['H'], targetNumber: 5, groups: [group, group] }],
        }, 'committed');
        const hit = jasmine.objectContaining({ location: 'CT', damage: 2, outsideHeat: 2 });
        expect(applied).toHaveBeenCalledOnceWith(member.id, { family: 'mek', groups: [hit, hit] }, 'committed');
    });

    it('gives a fighter a lucky-hit check for a rolled 12 but not for automatic swarm damage (TW pp.223, 239)', async () => {
        const applied = jasmine.createSpy('applyWeaponHits').and.resolveTo(true);
        const fighter = {
            kind: 'cbt', id: 'fighter', entity: new TestAeroSpaceFighterEntity(),
            force: { getUnitSnapshot: () => null, applyWeaponHits: applied },
            nonMekRecordSheetSnapshot: () => ({ locations: [{ code: 'Nose', sheetCode: 'Nose', locationId: 'nose' }] }),
        } as unknown as CBTForceMember;
        const roll = { types: [], targetNumber: 5, toHit: [6, 6], groups: [{ location: [3, 4], aux: 1, damage: 1 }] } as const;
        await TestBed.inject(AttackResolutionService)['applyAttack'](fighter, {
            kind: 'attack', id: 'attack', fromForce: 'sender', fromUnit: 'attacker', attacker: 'Infantry',
            toUnit: fighter.id, turn: 1, arc: 'front', weapons: [
                { ...roll, name: 'Swarm damage', physical: 'swarm-damage', critical: true },
                { ...roll, name: 'Laser' },
            ],
        }, 'committed');
        expect(applied).toHaveBeenCalledOnceWith(fighter.id, jasmine.objectContaining({ groups: [
            jasmine.objectContaining({ locationId: 'nose', luckyHit: false, source: { kind: 'physical', infantryCritical: 'swarm-damage' } }),
            jasmine.objectContaining({ locationId: 'nose', luckyHit: true }),
        ] }), 'committed');
    });

    for (const ruleset of ['core-2026', 'total-warfare'] as const) {
        it(`resolves semi-guided indirect fire and aimed shots against water cover under ${ruleset}`, async () => {
            const fixture = createDirectMekRuntimeFixture(ruleset);
            const targetId = asEncounterTargetId('target:water');
            const registry = { revision: 0, targets: [{ id: targetId, letter: 'A', name: 'Target', color: '#abc',
                unitType: 'mek-biped', tnCalculator: { waterDepth: 'underwater-depth-1', tagged: true, immobile: true },
            }] } as const;
            const member = { id: fixture.instance.instanceId, entity: fixture.entity,
                force: { getUnitSnapshot: () => null } } as unknown as CBTForceMember;
            for (const indirectFire of [true, false]) {
                const weapon = fixture.equipmentComponent(indirectFire ? 'Test Artemis Launcher' : 'ISMediumLaser');
                expect(fixture.instance.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                    edit: { kind: 'set-target-facts', targetId,
                        facts: { distance: 3, ...(indirectFire ? { calculator: { indirectFire: true } } : {}) } },
                }, registry, false).changed).toBeTrue();
                expect(fixture.instance.dispatchAttackerTargeting({ type: 'edit-attacker-targeting',
                    edit: { kind: 'set-component-selection', componentId: weapon.id,
                        selection: { kind: 'target', targetId, ...(indirectFire ? {} : { aim: 'CT' }) } },
                }, registry, false).changed).toBeTrue();
                const panel = projectMekEquipmentPanel(fixture.entity, fixture.index, ruleset, fixture.instance.query(), registry, {});
                await TestBed.inject(AttackResolutionService).rollAttacks(member, panel, {
                    gunnery: 4, pilotingSkill: 5, movementMode: null, allowExtremeRange: false,
                    missingMovementModifier: false, attackModifierBreakdown: [], c3Available: true, c3DegradationSource: 'none',
                });
                const data: AttackResolutionDialogData = dialog.calls.mostRecent().args[1].data;
                const profile = data.targets[0].profiles.find(entry => entry.componentId === weapon.id)!;
                expect(profile.partialCover).toBe(indirectFire && ruleset === 'core-2026');
                if (!indirectFire) expect(profile.aim?.rerollLegs).toBeTrue();
            }
        });
    }
});

describe('incoming floating criticals', () => {
    it('asks about one same-hex AMS before revealing saturation to a defender without its own system', async () => {
        const force = Object.assign(Object.create(CBTForce.prototype), {
            instanceId: () => 'force', readOnly: () => false, getCBTMembers: () => [member],
            getUnitSnapshot: () => null, dispatchUnitCommand: jasmine.createSpy('dispatchUnitCommand'),
            runAsOneUndoStep: (apply: () => Promise<boolean>) => apply(),
        });
        const member = new CBTForceMember('target', force, createDirectMekRuntimeFixture().entity);
        const shown = jasmine.createSpy('createDialog').and.callFake((_component, { data }) => {
            if (data.choosingDefenses) return { closed: of({ defenses: [{ weapon: 0, componentId: null }] }) };
            expect(data.defenseDice.get(0)).toEqual([3]);
            expect(data.event.weapons[0].cluster.hits).toBe(18);
            expect(data.event.weapons[0].groups.map((g: { damage: number }) => g.damage)).toEqual([5, 1]);
            return { closed: of(false) };
        });
        TestBed.configureTestingModule({ providers: [
            { provide: OptionsService, useValue: { options: () => ({ CBTOptionalRules: {} }) } },
            { provide: GameEventsService, useValue: { received: EMPTY } }, { provide: DialogsService, useValue: { createDialog: shown } },
            { provide: InventoryControlOpforService, useValue: {} }, { provide: ForceWorkspaceCommandsService, useValue: { selectUnit: () => {} } },
            { provide: ForceWorkspaceStateService, useValue: { loadedForces: () => [{ force }] } }, { provide: UnitNameService, useValue: { name: () => 'Target' } },
            { provide: ToastService, useValue: { showToast: () => {} } },
        ] });
        await TestBed.inject(AttackResolutionService)['receive']('force', { kind: 'attack', id: 'sat', fromForce: 'other',
            fromUnit: 'attacker', attacker: 'Templar', toUnit: 'target', turn: 0, arc: 'front', weapons: [{
                name: 'MRM 30 · Saturation', types: ['M', 'C', 'AE'], targetNumber: 4, toHit: [3, 3],
                cluster: { apolloSaturation: true, projectiles: 30, hits: 24, dice: [4, 5], modifier: 0 },
                groups: [5, 3].map(damage => ({ location: [3, 3], aux: 1, damage })),
                ams: { die: 3, damage: [5, 1], hits: 18, heat: 0 },
            }] }, null);
        expect(shown).toHaveBeenCalledTimes(2);
        expect(force.dispatchUnitCommand).not.toHaveBeenCalled();
    });

    it('spends two bearing AMS on confirmation before revealing AV; ignoring the damage cannot refund them', async () => {
        const gun = new WeaponEquipment({ id: 'ams', name: 'AMS', type: 'weapon', flags: ['F_AMS', 'F_BALLISTIC'],
            weapon: { heat: 1, rackSize: 2, ammoType: 'AMS' } });
        const ammo = new AmmoEquipment({ id: 'bin', name: 'AMS Ammo', type: 'ammo', ammo: { type: 'AMS', rackSize: 2, shots: 12 } });
        const entity = new TestAeroSpaceFighterEntity(createTestEquipmentRegistry({ ams: gun, bin: ammo }));
        const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1');
        entity.uuid.set(uuid);
        entity.structuralIntegrity.set(10);
        const ids = [1, 2].map(() => componentIdForMount(addTestEquipment(entity, gun, { location: 'Nose' })));
        const bin = componentIdForMount(addTestEquipment(entity, ammo, { location: 'Aft', shotsCount: 12 }));
        const unit = createNonMekUnit(entity, { instanceId: 'target', uuid, deployment: { id: 'default' },
            scenario: { id: 'megamek', ruleset: 'total-warfare' }, initialStateProfileId: 'pristine' });
        const force = Object.assign(Object.create(CBTForce.prototype), {
            instanceId: () => 'force', readOnly: () => false, getCBTMembers: () => [member],
            getUnitSnapshot: () => ({ entity, index: unit.getIndex(), state: unit.snapshot(), query: unit.query(), ruleset: 'total-warfare' }),
            dispatchUnitCommand: (_id: string, cmd: CBTUnitCommand) => Promise.resolve(unit.dispatch(cmd)),
            runAsOneUndoStep: (apply: () => Promise<boolean>) => apply(),
        });
        const member = new CBTForceMember('target', force, entity);
        const shown = jasmine.createSpy('createDialog').and.callFake((_component, { data }) => {
            if (data.choosingDefenses) {
                expect(unit.query().remainingAmmo(bin)).toBe(12);
                return { closed: of({ defenses: ids.map(componentId => ({ weapon: 0, componentId })) }) };
            }
            expect(unit.query().remainingAmmo(bin)).toBe(10);
            expect(data.event.weapons[0].groups.map((g: { damage: number }) => g.damage)).toEqual([2]);
            expect(data.defenseDice.get(0)).toEqual([3, 4]);
            return { closed: of(false) };
        });
        TestBed.configureTestingModule({ providers: [
            { provide: OptionsService, useValue: { options: () => ({ CBTOptionalRules: {} }) } },
            { provide: GameEventsService, useValue: { received: EMPTY } }, { provide: DialogsService, useValue: { createDialog: shown } },
            { provide: InventoryControlOpforService, useValue: {} }, { provide: ForceWorkspaceCommandsService, useValue: { selectUnit: () => {} } },
            { provide: ForceWorkspaceStateService, useValue: { loadedForces: () => [{ force }] } }, { provide: UnitNameService, useValue: { name: () => 'Target' } },
            { provide: ToastService, useValue: { showToast: () => {} } },
        ] });
        spyOn(Math, 'random').and.returnValue(0.55);
        await TestBed.inject(AttackResolutionService)['receive']('force', { kind: 'attack', id: 'multi-ams', fromForce: 'other',
            fromUnit: 'attacker', attacker: 'Fighter', toUnit: 'target', turn: 0, arc: 'front', weapons: [{
                name: 'LRM 15', types: ['M'], targetNumber: 4, toHit: [3, 3],
                groups: [5, 4].map(damage => ({ location: [3, 3], aux: 1, damage })),
                ams: { die: 3, damage: [5, 1], hits: 1, heat: 0, aerospace: { av: 9, groupSize: 5, absorption: 0 } },
            }] }, null);
        expect(shown).toHaveBeenCalledTimes(2);
        expect(unit.query().remainingAmmo(bin)).toBe(10);
        expect(unit.snapshot().turn.weaponsHeat).toBe(2);
    });

    for (const floatingCriticals of [true, false]) {
        it(`previews and applies the sender's reroll only when the defender plays floating criticals (${floatingCriticals})`, async () => {
            const received = new Subject<ReceivedGameEvent>();
            const shown = jasmine.createSpy('createDialog').and.returnValue({ closed: of(true) });
            const applied = jasmine.createSpy('applyWeaponHits').and.resolveTo(true);
            const force = Object.assign(Object.create(CBTForce.prototype), {
                instanceId: () => 'force', readOnly: () => false, getCBTMembers: () => [member],
                getUnitSnapshot: () => null, applyWeaponHits: applied,
                runAsOneUndoStep: (apply: () => Promise<boolean>) => apply(),
            });
            const member = new CBTForceMember('target', force, createDirectMekRuntimeFixture().entity);
            TestBed.configureTestingModule({ providers: [
                { provide: OptionsService, useValue: { options: () => ({ CBTOptionalRules: { floatingCriticals } }) } },
                { provide: GameEventsService, useValue: { received } },
                { provide: DialogsService, useValue: { createDialog: shown } },
                { provide: InventoryControlOpforService, useValue: {} },
                { provide: ForceWorkspaceCommandsService, useValue: { selectUnit: () => {} } },
                { provide: ForceWorkspaceStateService, useValue: { loadedForces: () => [{ force }] } },
                { provide: UnitNameService, useValue: { name: () => 'Target' } },
                { provide: ToastService, useValue: { showToast: () => {} } },
            ] });
            const service = TestBed.inject(AttackResolutionService);
            received.next({ toForce: 'force', fromDisplayName: null, event: {
                kind: 'attack', id: 'attack', fromForce: 'sender', fromUnit: 'attacker', attacker: 'Atlas',
                toUnit: 'target', turn: 1, arc: 'rear', weapons: [{ name: 'Laser', types: [], targetNumber: 5,
                    toHit: [4, 4], groups: [{ location: [1, 1], floating: [3, 3], aux: 1, damage: 5 }] }],
            } });
            await (service as unknown as { incoming: Promise<void> }).incoming;
            const { weapons, arc } = shown.calls.mostRecent().args[1].data.event;
            const expected = { location: floatingCriticals ? 'RT' : 'CT', rear: true, throughArmorCritical: true };
            expect(weaponHitLocation(member, arc, weapons[0], weapons[0].groups[0])).toEqual(jasmine.objectContaining(expected));
            expect(applied).toHaveBeenCalledOnceWith('target', { family: 'mek',
                groups: [jasmine.objectContaining({ ...expected, damage: 5, ...(floatingCriticals ? { floatingCritical: true } : {}) })],
            }, 'committed');
        });
    }
});
