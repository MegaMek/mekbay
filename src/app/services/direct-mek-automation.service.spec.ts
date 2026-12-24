// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import { recordSheetCommand } from '../components/page-viewer/mek-record-sheet-interaction.util';

import { resolveAutomaticFallingDamage } from '../components/falling-damage-dialog/falling-damage-dialog.component';
import { projectRuntimeUnitNotifications } from '../components/unit-notification-badges/unit-notification-runtime.util';
import { CBTForce } from '../models/cbt-force.model';
import type { SerializedCBTForce } from '../models/force-serialization';
import { CBTUnitService } from './cbt-unit.service';
import type { DataService } from './data.service';
import { LoggerService } from './logger.service';
import { ToastService } from './toast.service';
import type { CBTForceUnitCommandDispatch } from '../models/cbt-force.types';
import { hasMekRuntime, type CBTUnitSnapshot } from '../models/cbt-unit-snapshot';
import { createMekUnit, restoreMekUnit } from '../models/runtime/cbt-mek-unit';
import { decodeForceFromStorage, encodeForceForStorage } from '../models/runtime/force-storage-codec';
import { forceWithUnit, personnelForUnits } from '../models/runtime/testing/force-with-unit';
import type { AutomationCheck } from '../models/automation-check.model';
import type { AutomationReviewDialogData, AutomationReviewEvent } from '../models/automation-review.model';
import type { SerializedCBTUnitV2 } from '../models/runtime/persistence-v2';
import { CBTForceUnitCommandDispatcher } from '../models/runtime/cbt-force-unit-command-dispatcher';
import { diceForSlotIndex } from '../models/runtime/mek-critical-hit-v2';
import { PPC_CAPACITOR_CHARGING_STATE } from '../models/runtime/component-ppc-capacitor';
import { MEK_TORSO_CRIPPLING_RULE_CHECK_KEY } from '../models/runtime/mek-destruction-state-v2';
import { mekLocationId } from '../models/entity/mek-entity-conventions';
import { parseMtf } from '../models/entity/parsers/mtf-parser';
import { ParseContext } from '../models/entity/parsers/parse-context';
import { buildEquipmentRegistry } from './catalogs/equipment-catalog-builder';
import { asUnitUuid } from './unit-catalog/unit-catalog.types';
import { attackDamageSource, type DamageSource } from '../models/rules/armor-damage-rules';
import { riscOverrideKitMalfunction } from '../models/runtime/mek-automation-rules';

import {
createDirectArmorRuntimeFixture,
createDirectCommandConsoleRuntimeFixture,
createDirectExplosionRuntimeFixture,
createDirectHotLoadedAmmoRuntimeFixture,
createDirectMekRuntimeFixture,
createDirectShieldRuntimeFixture,
createDirectTorsoCockpitRuntimeFixture,
createDirectTripodRuntimeFixture,
type DirectMekRuntimeFixture,
} from '../models/runtime/testing/direct-mek-runtime-fixture';
import { MekCriticalChanceDialogComponent } from '../components/page-viewer/mek-critical-chance-dialog.component';
import { MekCriticalSlotRollDialogComponent, type MekCriticalSlotRollDialogData } from '../components/page-viewer/mek-critical-slot-roll-dialog.component';
import { AutomationReviewDialogComponent } from '../components/automation-review-dialog/automation-review-dialog.component';
import { CBTAutomationCheckService,resolveAutomationChecksAutomatically } from './cbt-automation-check.service';
import { CBTAutomationToastService } from './cbt-automation-toast.service';
import { CBTAutomationService } from './cbt-automation.service';
import {
DirectMekAutomationService,
type PreparedDirectMekAutomationCommand,
} from './direct-mek-automation.service';
import { MekFallingAutomationService } from './mek-falling-automation.service';
import { OptionsService } from './options.service';
import { DialogsService } from './dialogs.service';
import { SwarmService } from './swarm.service';
import type { CBTForceMember } from '../models/force-member.model';
import { attackDamagePreview } from '../models/runtime/attack-hit-location';
import { MountedArmor } from '../models/entity/components/armor';
import { AmmoEquipment, ArmorEquipment } from '../models/equipment.model';

function engineSlots(fixture: Pick<DirectMekRuntimeFixture, 'index'>) {
    const centerTorso = [...fixture.index.locations.values()].find(location => location.code === 'CT')!;
    return [...fixture.index.slots.values()]
        .filter(slot => slot.locationId === centerTorso.id && slot.componentIds.some(componentId => {
            const component = fixture.index.components.get(componentId);
            return component?.kind === 'system' && component.systemType === 'Engine';
        }))
        .sort((left, right) => left.slotIndex - right.slotIndex);
}

describe('DirectMekAutomationService', () => {
    let resolveAutomation: jasmine.Spy;
    let resolveChecksAutomation: jasmine.Spy;
    let resolveFalling: jasmine.Spy;
    let showAutomationToast: jasmine.Spy;
    let shakeOff: jasmine.Spy;
    let removalModifier: jasmine.Spy;
    let choose: jasmine.Spy;
    let createDialog: jasmine.Spy;
    let service: DirectMekAutomationService;
    let automationModes: Record<string, 'yes' | 'no' | 'ask'>;
    let floatingCriticals: boolean;

    beforeEach(() => {
        floatingCriticals = false;
        shakeOff = jasmine.createSpy('shakeOff').and.returnValue(true);
        removalModifier = jasmine.createSpy('removalModifier').and.returnValue(0);
        choose = jasmine.createSpy('choose');
        createDialog = jasmine.createSpy('createDialog');
        automationModes = {
            criticalHitChanceCheck: 'yes',
            heatAndDissipationResolution: 'yes',
            heatEffectsCheck: 'ask',
            pilotHitsAndConsciousnessCheck: 'ask',
        };
        resolveAutomation = jasmine.createSpy('resolve').and.callFake(
            async (_key: string, events: readonly { readonly id: string }[]) =>
                new Set(events.map(event => event.id)),
        );
        resolveChecksAutomation = jasmine.createSpy('resolveChecks').and.callFake(
            async (_key: string, checks: Parameters<typeof resolveAutomationChecksAutomatically>[0], options: {
                readonly initiallyFailedGroups?: ReadonlySet<string>;
            }) => resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups),
        );
        showAutomationToast = jasmine.createSpy('show');
        TestBed.configureTestingModule({
            providers: [
                DirectMekAutomationService,
                { provide: CBTAutomationService, useValue: { resolve: resolveAutomation } },
                { provide: CBTAutomationCheckService, useValue: { resolve: resolveChecksAutomation } },
                MekFallingAutomationService,
                { provide: CBTAutomationToastService, useValue: { show: showAutomationToast } },
                { provide: SwarmService, useValue: { shakeOff, removalModifier } },
                { provide: DialogsService, useValue: { choose, createDialog } },
                {
                    provide: OptionsService,
                    useValue: {
                        options: () => ({ CBTOptionalRules: { floatingCriticals } }),
                        cbtAutomationMode: (key: string) => automationModes[key] ?? 'ask',
                    },
                },
            ],
        });
        resolveFalling = spyOn(TestBed.inject(MekFallingAutomationService), 'resolve')
            .and.callFake(async data => resolveAutomaticFallingDamage(data));
        service = TestBed.inject(DirectMekAutomationService);
    });

    for (const manual of [false, true]) {
    it(`reviews the hot-loaded launcher and secondary explosion for a ${manual ? 'manual' : 'rolled'} critical`, async () => {
        const fixture = createDirectHotLoadedAmmoRuntimeFixture(true, 'total-warfare');
        const harness = createHarnessForFixture(fixture, 'total-warfare', 'hot-load-automation');
        const launcher = fixture.equipmentComponent('Test Artemis Launcher').id;
        const ammoId = fixture.equipmentComponent('Test Artemis Ammo').id;
        fixture.instance.dispatch({ type: 'configure-ammo-source', componentId: ammoId,
            munitionKey: 'Test Artemis Ammo', remaining: 12, hotLoaded: true });
        const slot = [...fixture.index.slots.values()].find(slot => slot.componentIds.includes(launcher))!;
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, manual ? {
            type: 'hit-critical', slotId: slot.id, hits: 1, target: 'committed',
        } : {
            type: 'apply-mek-critical-roll', locationId: slot.locationId, target: 'committed',
            results: slot.slotIndex < 6 ? [1, slot.slotIndex + 1] : [4, slot.slotIndex - 5],
        });

        expect(prepared.command).toEqual(jasmine.objectContaining({
            hotLoadExplosion: { dice: [1, 1], ammoComponentId: ammoId }, applyExplosion: true,
        }));
        const review = resolveAutomation.calls.mostRecent().args[1][0];
        expect(review.description).toContain('130 base damage.');
        expect(review.description).toContain('Hot-load check: 1 + 1.');
        expect((await harness.dispatch(prepared.command)).changed).toBeTrue();
        expect(fixture.instance.query().componentStatus(launcher)).toBe('destroyed');
        expect(fixture.instance.query().componentStatus(ammoId)).toBe('destroyed');
    });
    }

    /** Charges the PPC's capacitor and returns the slot whose critical hit sets it off. */
    const chargePpc = ({ fixture: { instance, index, equipmentComponent } }: ReturnType<typeof createHarness>) => {
        const weaponId = equipmentComponent('Test PPC').id;
        const capacitorId = equipmentComponent('Test PPC Capacitor').id;
        expect(instance.dispatch({ type: 'set-ppc-capacitor-charge', weaponId, capacitorId,
            state: PPC_CAPACITOR_CHARGING_STATE }).changed).toBeTrue();
        instance.dispatch({ type: 'end-turn', policy: 'automatic' });
        return [...index.slots.values()].find(s => s.componentIds.includes(weaponId))!;
    };

    for (const accept of [true, false]) {
        it(`reviews a charged PPC hit once and ${accept ? 'waits for phase end' : 'prevents a skipped blast at phase end'}`, async () => {
            const h = createHarness();
            const { instance, index } = h.fixture;
            const slot = chargePpc(h);
            const internal = () => instance.query().remainingInternal(slot.locationId, 'preview');
            const before = internal();
            if (!accept) resolveAutomation.and.resolveTo(new Set());
            await gameDispatcher(h).dispatch(h.instanceId, { type: 'hit-critical', slotId: slot.id, hits: 1, target: 'pending' });
            expect(resolveAutomation).toHaveBeenCalledTimes(1);
            expect(resolveAutomation.calls.mostRecent().args[1][0].description).toContain('at phase end');
            expect(instance.query().criticalHits(slot.id, 'preview')).toBe(1);
            expect(internal()).toBe(before);
            automationModes['pilotSkillCheck'] = 'no';
            // 3 + 3: the pilot stays awake and the damaged location takes no critical hit.
            spyOn(Math, 'random').and.returnValue(0.4);
            expect((await gameDispatcher(h).dispatch(h.instanceId, { type: 'end-phase' })).accepted).toBeTrue();
            expect(internal() < before).toBe(accept);
            // The blast owes the same consciousness roll and critical check as any other explosion (Core p. 97).
            const pilot = instance.query().crewAssignment().positions[0]!.positionId;
            expect(instance.query().crewState(pilot).wounds).toBe(accept ? 1 : 0);
            expect(resolveChecksAutomation.calls.allArgs().filter(([key, checks]) =>
                key === 'pilotHitsAndConsciousnessCheck' && checks.length > 0).length).toBe(accept ? 1 : 0);
            const damaged = [...index.locations.values()].filter(location =>
                instance.query().remainingInternal(location.id) < location.internalPoints).map(location => location.id);
            const checked = resolveAutomation.calls.allArgs().filter(([key]) => key === 'criticalHitChanceCheck')
                .map(([, events]) => damaged.find(id => events[0].id.endsWith(id)));
            expect(checked.sort()).toEqual(damaged.sort());
            expect(instance.query().turnState().pendingCriticalEvents).toBeUndefined();
        });
    }

    it('rolls the prototype CASE vent check into the reviewed explosion (IO:AE p. 65)', async () => {
        const instanceId = 'unit:automation:case-p';
        const fixture = createDirectExplosionRuntimeFixture('total-warfare', { protection: 'prototype' }, instanceId);
        const harness = createHarnessForFixture(fixture, 'total-warfare', instanceId);
        const slot = [...fixture.index.slots.values()].find(candidate =>
            candidate.componentIds.includes(fixture.equipmentComponent('Test Explosive Weapon').id))!;
        // 1D6 = 1: the CASE fails to vent the explosion.
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'apply-mek-critical-roll', locationId: slot.locationId, target: 'committed',
            results: slot.slotIndex < 6 ? [1, slot.slotIndex + 1] : [4, slot.slotIndex - 5],
        });

        expect(prepared.command).toEqual(jasmine.objectContaining({ prototypeCaseRoll: 1, applyExplosion: true }));
        if (prepared.command.type !== 'apply-mek-critical-roll') throw new Error('Expected a critical roll');
        const plan = fixture.instance.query().mekCriticalRoll(slot.locationId, prepared.command.results, 'committed', prepared.command);
        expect(plan.kind === 'applied' && plan.explosion?.locations[0]?.protection).toBe('none');
        expect(resolveAutomation.calls.mostRecent().args[1][0].description)
            .toContain('CASE-P check: 1, it fails to vent the explosion.');
    });

    for (const [random, roll, outcome, damagedLocations] of [
        [0, 1, 'it fails to vent the explosion', ['LA', 'LT']], [0.4, 3, 'it vents the explosion', ['LA']],
    ] as const) {
        it(`rolls the vent check of a charged PPC in a prototype CASE location at phase end: ${roll} (IO:AE p. 65)`, async () => {
            const h = createHarness();
            const { instance, index, entity } = h.fixture;
            const slot = chargePpc(h);
            spyOn(entity, 'ammoCaseProtection').and.callFake(code => code === 'LA' ? 'prototype' : null);
            await gameDispatcher(h).dispatch(h.instanceId, { type: 'hit-critical', slotId: slot.id, hits: 1, target: 'pending' });
            expect(resolveAutomation.calls.mostRecent().args[1][0].description).toContain('CASE-P is checked then');
            automationModes['pilotSkillCheck'] = 'no';
            showAutomationToast.calls.reset();
            spyOn(Math, 'random').and.returnValue(random);

            expect((await gameDispatcher(h).dispatch(h.instanceId, { type: 'end-phase' })).accepted).toBeTrue();

            expect([...index.locations.values()].filter(location => instance.query().remainingInternal(location.id) < location.internalPoints)
                .map(location => location.code).sort()).toEqual([...damagedLocations]);
            const vents = showAutomationToast.calls.allArgs().map(([, , message]) => message as string).filter(message => message.includes('CASE-P'));
            expect(vents).toEqual([jasmine.stringContaining(`CASE-P check: ${roll}, ${outcome}.`)]);
        });
    }

    const laser = { kind: 'weapon' as const, types: ['DE' as const] };
    /** The outside heat the Heat Phase will apply. */
    const appliedOutsideHeat = (harness: ReturnType<typeof createHarness>) => {
        const result = harness.fixture.instance.query().heatProjection();
        return result.kind === 'supported'
            ? result.projection.committedSources.find(source => source.id === 'outside-heat')?.value ?? 0 : 0;
    };

    for (const ruleset of ['core-2026', 'total-warfare'] as const) {
        it(`reads heat-dissipating armor as each hit strikes, past the attack's transferred damage, under ${ruleset}`, async () => {
            const harness = createHarness(ruleset);
            harness.fixture.entity.setUniformArmor(new MountedArmor({ armor: new ArmorEquipment({
                id: 'Test HD armor', name: 'Heat-Dissipating', type: 'armor', armor: { type: 'HEAT_DISSIPATING' },
            }) }));
            const query = () => harness.fixture.instance.query();
            const location = (code: string) => [...harness.fixture.index.locations.values()].find(row => row.code === code)!;
            const front = (code: string) => location(code).armorFaceIds
                .find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
            const plasma = { kind: 'weapon' as const, types: ['H' as const] };
            const heat = { location: 'LT', rear: false, damage: 0, arc: 'front' as const, throughArmorCritical: false, source: plasma, outsideHeat: 5 };
            // The arm is destroyed and its transferred damage strips the torso's front armor between the two heat hits.
            const transfer = query().remainingArmor(front('LA'), 'preview') + query().remainingInternal(location('LA').id, 'preview')
                + query().remainingArmor(front('LT'), 'preview');
            spyOn(Math, 'random').and.returnValue(0);

            expect(await service.applyWeaponHits(harness.force, harness.instanceId, [
                heat,
                { location: 'LA', rear: false, damage: transfer, arc: 'front', throughArmorCritical: false, source: laser },
                heat,
                { outsideHeat: 4 },
            ], 'pending', harness.dispatch)).toBeTrue();

            expect(query().remainingArmor(front('LT'), 'preview')).toBe(0);
            // The first hit meets the torso's armor (Core p. 201): Core p. 202 negates it, TW (IO:AE p. 81) halves it. The
            // second strikes the stripped torso whole. Heat without a location meets any heat-dissipating armor under
            // Core, and needs every location's under TW.
            expect(appliedOutsideHeat(harness)).toBe(ruleset === 'core-2026' ? 0 + 5 + 0 : 2 + 5 + 4);
        });

        it(`halves a flamer's heat on laser-reflective armor that still stands, under ${ruleset}`, async () => {
            const harness = createHarness(ruleset);
            harness.fixture.entity.setArmorAt('RT', new MountedArmor({ armor: new ArmorEquipment({
                id: 'Test reflective armor', name: 'Laser Reflective', type: 'armor', armor: { type: 'REFLECTIVE' },
            }) }));
            const torso = [...harness.fixture.index.locations.values()].find(row => row.code === 'RT')!;
            const face = torso.armorFaceIds.find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
            const flamer = { kind: 'weapon' as const, types: ['DE' as const, 'H' as const] };
            const inferno = { kind: 'weapon' as const, types: ['M' as const, 'H' as const] };
            const autocannon = { kind: 'weapon' as const, types: ['DB' as const] };
            const heat = (source: DamageSource, outsideHeat: number, damage = 0) => ({ location: 'RT', rear: false,
                damage, arc: 'front' as const, throughArmorCritical: false, source, outsideHeat });
            spyOn(Math, 'random').and.returnValue(0);
            // The flamer's 5 heat halves; an inferno is not a reflected weapon; once the armor is gone the flamer is whole.
            expect(await service.applyWeaponHits(harness.force, harness.instanceId, [heat(flamer, 5), heat(inferno, 2),
                heat(autocannon, 0, harness.fixture.instance.query().remainingArmor(face, 'preview')), heat(flamer, 3)],
            'pending', harness.dispatch)).toBeTrue();
            expect(appliedOutsideHeat(harness)).toBe(ruleset === 'core-2026' ? 5 + 2 + 3 : 2 + 2 + 3);
        });

        it(`reads heat without a location against the armor as it strikes, under ${ruleset}`, async () => {
            // Under Core any heat-dissipating armor negates it, so only the right arm carries it; under TW every location
            // must keep it. The armor counts as it is when the heat strikes (Core p. 201), so a laser stripping the right
            // arm afterwards leaves the heat reduced.
            const result = async (order: 'heat first' | 'laser first' | 'heat only') => {
                const harness = createHarness(ruleset);
                const heatDissipating = new MountedArmor({ armor: new ArmorEquipment({
                    id: 'Test HD armor', name: 'Heat-Dissipating', type: 'armor', armor: { type: 'HEAT_DISSIPATING' },
                }) });
                if (ruleset === 'core-2026') harness.fixture.entity.setArmorAt('RA', heatDissipating);
                else harness.fixture.entity.setUniformArmor(heatDissipating);
                const arm = [...harness.fixture.index.locations.values()].find(row => row.code === 'RA')!;
                const face = arm.armorFaceIds.find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
                const strip = { location: 'RA', rear: false, damage: harness.fixture.instance.query().remainingArmor(face, 'preview'),
                    arc: 'front' as const, throughArmorCritical: false, source: laser };
                const inferno = { outsideHeat: 4 };
                expect(await service.applyWeaponHits(harness.force, harness.instanceId,
                    order === 'heat first' ? [inferno, strip] : order === 'laser first' ? [strip, inferno] : [inferno],
                    'pending', harness.dispatch)).toBeTrue();
                return appliedOutsideHeat(harness);
            };
            spyOn(Math, 'random').and.returnValue(0);
            expect(await result('heat only')).toBe(ruleset === 'core-2026' ? 0 : 2);
            expect(await result('heat first')).toBe(ruleset === 'core-2026' ? 0 : 2);
            expect(await result('laser first')).toBe(4);
        });
    }

    for (const ruleset of ['core-2026', 'total-warfare'] as const) {
        it(`reads heat-dissipating armor where a hit on a missing arm transfers, under ${ruleset}`, async () => {
            // Core: damage to a missing arm transfers to the torso on the same side, against its armor.
            const harness = createHarness(ruleset);
            harness.fixture.entity.setUniformArmor(new MountedArmor({ armor: new ArmorEquipment({
                id: 'Test HD armor', name: 'Heat-Dissipating', type: 'armor', armor: { type: 'HEAT_DISSIPATING' },
            }) }));
            const query = () => harness.fixture.instance.query();
            const location = (code: string) => [...harness.fixture.index.locations.values()].find(row => row.code === code)!;
            const front = location('RA').armorFaceIds.find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
            const durability = query().remainingArmor(front, 'preview') + query().remainingInternal(location('RA').id, 'preview');
            spyOn(Math, 'random').and.returnValue(0);

            expect(await service.applyWeaponHits(harness.force, harness.instanceId, [
                { location: 'RA', rear: false, damage: durability, arc: 'front', throughArmorCritical: false, source: laser },
                { location: 'RA', rear: false, damage: 0, arc: 'front', throughArmorCritical: false, source: laser, outsideHeat: 5 },
            ], 'pending', harness.dispatch)).toBeTrue();

            expect(query().locationStatus(location('RA').id, 'preview')).toBe('destroyed');
            // The heat meets the right torso's front armor it transferred to.
            expect(harness.fixture.instance.snapshot().pendingCombat.outsideHeat).toBe(ruleset === 'core-2026' ? undefined : 2);
            expect(appliedOutsideHeat(harness)).toBe(ruleset === 'core-2026' ? 0 : 2);
        });
    }

    it('applies accepted weapon hits as pending damage, transferring inward and wounding on head hits', async () => {
        const harness = createHarness('total-warfare');
        const query = () => harness.fixture.instance.query();
        const location = (code: string) => [...harness.fixture.index.locations.values()].find(row => row.code === code)!;
        const front = (code: string) => location(code).armorFaceIds
            .find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
        const arm = location('LA');
        const armDurability = query().remainingArmor(front('LA'), 'preview') + query().remainingInternal(arm.id, 'preview');
        const torsoArmor = query().remainingArmor(front('LT'), 'committed');
        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        spyOn(Math, 'random').and.returnValue(0);

        expect(await service.applyWeaponHits(harness.force, harness.instanceId, [
            { location: 'LA', rear: false, damage: armDurability + 2, arc: 'front', throughArmorCritical: false, source: laser },
            { location: 'HD', rear: false, damage: 1, arc: 'front', throughArmorCritical: false, source: laser },
        ], 'pending', harness.dispatch)).toBeTrue();

        expect(query().remainingInternal(arm.id, 'preview')).toBe(0);
        expect(query().remainingArmor(front('LT'), 'preview')).toBe(torsoArmor - 2);
        // Pending damage leaves the committed sheet as it was until the phase ends.
        expect(query().remainingArmor(front('LT'), 'committed')).toBe(torsoArmor);
        expect(query().crewState(pilotId).wounds).toBe(1);
    });

    it("takes 3 off a rifle hit while the struck armor lasts, as the attack's preview shows in order", async () => {
        const rifle = { kind: 'weapon' as const, types: ['DB' as const], rifle: true as const };
        const struck = { kind: 'mek' as const, label: 'Left Torso', location: 'LT', rear: false, throughArmorCritical: false };
        const hit = (damage: number, source: typeof laser | typeof rifle) =>
            ({ location: 'LT', rear: false, damage, arc: 'front' as const, throughArmorCritical: false, source });
        spyOn(Math, 'random').and.returnValue(0);
        const attack = async (ruleset: 'core-2026' | 'total-warfare', stripArmor: boolean) => {
            const harness = createHarness(ruleset);
            const query = () => harness.fixture.instance.query();
            const location = [...harness.fixture.index.locations.values()].find(row => row.code === 'LT')!;
            const face = location.armorFaceIds.find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
            const armor = query().remainingArmor(face, 'preview');
            const internal = query().remainingInternal(location.id, 'preview');
            // A laser strips the torso's armor first; the rifle hit then strikes its bare structure.
            const hits = [...stripArmor ? [hit(armor, laser)] : [], hit(5, rifle)];
            const member = { id: harness.instanceId, force: harness.force, entity: harness.fixture.entity } as unknown as CBTForceMember;
            const deal = attackDamagePreview(member, ruleset);
            const previewed = hits.map(group => deal(struck, group.damage, group.source)).at(-1);
            expect(await service.applyWeaponHits(harness.force, harness.instanceId, hits, 'pending', harness.dispatch))
                .toBeTrue();
            const dealt = stripArmor ? internal - query().remainingInternal(location.id, 'preview')
                : armor - query().remainingArmor(face, 'preview');
            return [previewed, dealt];
        };
        // Against armor the 5-point hit deals 2; Total Warfare never reduces damage to internal structure (TO:AuE
        // p. 150), Core reduces every rifle hit on a 'Mech (p. 190).
        expect(await attack('total-warfare', false)).toEqual([2, 2]);
        expect(await attack('total-warfare', true)).toEqual([5, 5]);
        expect(await attack('core-2026', true)).toEqual([2, 2]);
    });

    describe('through-armor and armor-piercing critical checks', () => {
        const armorPiercing = (rackSize: number) =>
            ({ kind: 'weapon' as const, types: ['DB' as const], ammo: 'armor-piercing' as const, rackSize });
        const hit = (location: string, damage: number, source: DamageSource, throughArmorCritical = false) =>
            ({ location, rear: false, damage, arc: 'front' as const, throughArmorCritical, source });
        const armored = (ruleset: 'core-2026' | 'total-warfare', armor: 'ANTI_PENETRATIVE_ABLATION' | 'HARDENED') => {
            const fixture = createDirectArmorRuntimeFixture(ruleset, armor);
            return createHarnessForFixture(fixture, ruleset, fixture.instance.instanceId);
        };
        /** The breakdown of every critical hit chance the hits roll, in order. */
        const chances = async (harness: ReturnType<typeof createHarnessForFixture>, hits: readonly ReturnType<typeof hit>[]) => {
            resolveAutomation.calls.reset();
            expect(await service.applyWeaponHits(harness.force, harness.instanceId, hits, 'pending', harness.dispatch))
                .toBeTrue();
            return resolveAutomation.calls.allArgs()
                .filter(args => args[0] === 'criticalHitChanceCheck')
                .map(args => (args[1] as readonly { readonly breakdown: readonly { label: string; value: number }[] }[])
                    .flatMap(event => event.breakdown.map(row => `${row.label} ${row.value}`)));
        };

        beforeEach(() => spyOn(Math, 'random').and.returnValue(0));

        it('applies ablation and hardened armor to the through-armor critical by ruleset and armor-piercing ammo', async () => {
            const tac = (source: DamageSource) => [hit('LT', 2, source, true)];
            // Total Warfare: ablation gives the check -2 (IO:AE p.80); hardened keeps its -2 against armor-piercing
            // rounds (TO:AUE p.93). Core: ablation blocks the check, and armor-piercing rounds strip both (Core pp.91,
            // 191). Neither armor lets the rounds make their own armor-piercing check.
            expect(await chances(armored('total-warfare', 'ANTI_PENETRATIVE_ABLATION'), tac(laser)))
                .toEqual([['Ablation armor -2']]);
            expect(await chances(armored('total-warfare', 'HARDENED'), tac(armorPiercing(5))))
                .toEqual([['Hardened armor in damaged facing -2']]);
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), tac(laser))).toEqual([]);
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), tac(armorPiercing(5)))).toEqual([[]]);
            expect(await chances(armored('core-2026', 'HARDENED'), tac(armorPiercing(5)))).toEqual([[]]);
        });

        it('makes an armor-piercing check for a hit that damages only armor, beside a TAC', async () => {
            // The left torso has 5 armor: an AC/5 hit strips it (Core p.191, TW p.140); an AC/10 hit reaches the
            // structure and makes only the standard check.
            expect(await chances(createHarness('total-warfare'), [hit('LT', 5, armorPiercing(5))]))
                .toEqual([['Armor-piercing ammo -3']]);
            expect(await chances(createHarness('core-2026'), [hit('LT', 5, armorPiercing(5))]))
                .toEqual([['Armor-piercing ammo -2']]);
            expect(await chances(createHarness('total-warfare'), [hit('LT', 10, armorPiercing(10))])).toEqual([[]]);
            expect(await chances(createHarness('core-2026'), [hit('LT', 5, armorPiercing(5), true)]))
                .toEqual([[], ['Armor-piercing ammo -2']]);
            // Total Warfare ablation gives it -2 (IO:AE p.80); hardened armor, or Core ablation, negates it.
            expect(await chances(armored('total-warfare', 'ANTI_PENETRATIVE_ABLATION'), [hit('LT', 2, armorPiercing(5))]))
                .toEqual([['Armor-piercing ammo -3', 'Ablation armor -2']]);
            expect(await chances(armored('total-warfare', 'HARDENED'), [hit('LT', 2, armorPiercing(5))])).toEqual([]);
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), [hit('LT', 2, armorPiercing(5))]))
                .toEqual([]);
        });

        it('gives hardened armor its -2 on a TAC only, not the structure check', async () => {
            // Core p.91, errata v0.2; TO:AUE p.93 ("penetrating critical hit checks"). A 12-point hit goes through the
            // left torso's 5 hardened pips.
            for (const ruleset of ['core-2026', 'total-warfare'] as const) {
                expect(await chances(armored(ruleset, 'HARDENED'), [hit('LT', 12, laser)])).withContext(ruleset)
                    .toEqual([[]]);
                expect(await chances(armored(ruleset, 'HARDENED'), [hit('LT', 2, laser, true)])).withContext(ruleset)
                    .toEqual([['Hardened armor in damaged facing -2']]);
            }
        });

        it('moves the whole shot to the rerolled location and treats a second 2 as a single TAC (Core p.95; TO:AR p.75)', async () => {
            floatingCriticals = true;
            for (const ruleset of ['core-2026', 'total-warfare'] as const) {
                const harness = createHarness(ruleset);
                const armor = (code: string) => harness.fixture.instance.query().remainingArmor(
                    [...harness.fixture.index.locations.values()].find(row => row.code === code)!.armorFaceIds[0]!, 'preview');
                const [ct, lt] = [armor('CT'), armor('LT')];
                const dice = [4, 4]; // A front hit initially rolls 2 (CT); the reroll of 8 hits LT.
                (Math.random as jasmine.Spy).and.callFake(() => d6Random(dice.shift() ?? 1));
                expect(await chances(harness, [hit('CT', 2, laser, true)])).toEqual([[]]);
                expect([armor('CT'), armor('LT')]).toEqual([ct, lt - 2]);
                const locationId = [...harness.fixture.index.locations.values()].find(row => row.code === 'LT')!.id;
                expect(resolveAutomation.calls.mostRecent().args[1][0].id.endsWith(':' + locationId)).toBeTrue();
            }
            // Now every die is 1: the shot stays on the center torso and never gets a second TAC. Core tests
            // ablation at impact, TW after the armor damage (Core p.201; IO:AE p.80).
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), [hit('CT', 5, laser, true)]))
                .toEqual([]);
            expect(await chances(armored('total-warfare', 'ANTI_PENETRATIVE_ABLATION'), [hit('CT', 5, laser, true)]))
                .toEqual([[]]);
            floatingCriticals = false;
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), [hit('LT', 2, laser, true)]))
                .toEqual([]);
        });

        it('checks the torso armor reached through a blown-off arm once per tandem-charge warhead', async () => {
            const tandem: DamageSource = { kind: 'weapon', types: ['M'], ammo: 'tandem-charge' };
            for (const ruleset of ['total-warfare', 'core-2026'] as const) {
                const harness = createHarness(ruleset);
                const sections = [...harness.fixture.index.locations.values()];
                const arm = sections.find(section => section.code === 'LA')!;
                const torso = sections.find(section => section.code === 'LT')!;
                const armor = () => harness.fixture.instance.query().remainingArmor(torso.armorFaceIds[0], 'preview');
                expect(harness.fixture.instance.dispatch({ type: 'set-location-condition', locationId: arm.id,
                    condition: 'blown-off', value: 1, target: 'committed' }).accepted).toBeTrue();
                const before = armor();
                // The first missile also rolled a floating TAC in the missing arm. Both checks follow the damage.
                const floated = { ...hit('LA', 2, tandem, true), floatingCritical: true };
                expect(await chances(harness, [floated, hit('LA', 2, tandem)])).withContext(ruleset)
                    .toEqual([[], ['Tandem-charge missile -2'], ['Tandem-charge missile -2']]);
                const checks = resolveAutomation.calls.allArgs().filter(args => args[0] === 'criticalHitChanceCheck');
                expect(checks.every(args => args[1][0].id.endsWith(':' + torso.id))).withContext(ruleset).toBeTrue();
                expect(armor()).withContext(ruleset).toBe(before - 4);
            }
        });

        it('applies the TW ablation modifier to TACs and AP autocannon rounds while armor remains after the hit', async () => {
            const harness = () => armored('total-warfare', 'ANTI_PENETRATIVE_ABLATION');
            expect(await chances(harness(), [hit('LT', 4, armorPiercing(5), true)]))
                .toEqual([['Ablation armor -2'], ['Armor-piercing ammo -3', 'Ablation armor -2']]);
            expect(await chances(harness(), [hit('LT', 5, armorPiercing(5), true)]))
                .toEqual([[], ['Armor-piercing ammo -3']]);
            expect(await chances(armored('core-2026', 'ANTI_PENETRATIVE_ABLATION'), [hit('LT', 5, laser, true)]))
                .toEqual([]);
        });

        it('transfers a floating critical with damage through a destroyed arm (Core p.95)', async () => {
            floatingCriticals = true;
            const harness = createHarness('core-2026');
            const location = (code: string) => [...harness.fixture.index.locations.values()].find(row => row.code === code)!;
            const query = () => harness.fixture.instance.query();
            const arm = location('RA');
            const front = (code: string) => location(code).armorFaceIds[0]!;
            const durability = query().remainingArmor(front('RA'), 'preview') + query().remainingInternal(arm.id, 'preview');
            const torsoArmor = query().remainingArmor(front('RT'), 'preview');
            const dice = [1, 3]; // A front hit rerolls to the right arm.
            (Math.random as jasmine.Spy).and.callFake(() => d6Random(dice.shift() ?? 1));
            expect(await chances(harness, [hit('CT', durability + 1, laser, true)])).toEqual([[]]);
            expect(query().remainingInternal(arm.id, 'preview')).toBe(0);
            expect(query().remainingArmor(front('RT'), 'preview')).toBe(torsoArmor - 1);
            expect(resolveAutomation.calls.mostRecent().args[1][0].id.endsWith(':' + location('RT').id)).toBeTrue();
        });

        it('keeps a floating TAC negated by ablation, but leaves hardened armor behind when damage reaches bare structure', async () => {
            floatingCriticals = true;
            for (const armor of ['ANTI_PENETRATIVE_ABLATION', 'HARDENED'] as const) {
                const harness = armored('core-2026', armor);
                const section = (code: string) => [...harness.fixture.index.locations.values()].find(row => row.code === code)!;
                const query = () => harness.fixture.instance.query();
                const faceArmor = (code: string) => query().remainingArmor(section(code).armorFaceIds[0]!, 'preview');
                await chances(harness, [hit('RT', faceArmor('RT'), laser)]);
                const arm = faceArmor('RA') + query().remainingInternal(section('RA').id, 'preview');
                const dice = [1, 3];
                (Math.random as jasmine.Spy).and.callFake(() => d6Random(dice.shift() ?? 1));
                // Both make the RT's structure check. Only the hardened hit still has a TAC to transfer,
                // and its check is in the bare RT (Core pp.91, 95, 201–202).
                expect(await chances(harness, [hit('CT', arm + 1, laser, true)]))
                    .toEqual(armor === 'HARDENED' ? [[], []] : [[]]);
            }
        });

        it('checks explosive slots in a destroyed floating location before the TAC moves inward (Core p.95)', async () => {
            floatingCriticals = true;
            const fixture = createDirectExplosionRuntimeFixture('core-2026');
            const harness = createHarnessForFixture(fixture, 'core-2026', fixture.instance.instanceId);
            const torso = [...fixture.index.locations.values()].find(row => row.code === 'RT')!;
            const center = [...fixture.index.locations.values()].find(row => row.code === 'CT')!;
            const query = fixture.instance.query();
            const durability = query.remainingArmor(torso.armorFaceIds[0]!, 'preview') + query.remainingInternal(torso.id, 'preview');
            const dice = [3, 3]; // Reroll to RT; the low critical rolls allow both locations to be reviewed.
            (Math.random as jasmine.Spy).and.callFake(() => d6Random(dice.shift() ?? 1));
            expect(await chances(harness, [hit('CT', durability + 1, laser, true)])).toEqual([[], []]);
            const reviews = resolveAutomation.calls.allArgs().filter(args => args[0] === 'criticalHitChanceCheck').map(args => args[1][0]);
            expect(reviews[0].id.endsWith(':' + torso.id)).toBeTrue();
            expect(reviews[0].effects).toContain('Only explosive hits take effect in a destroyed location.');
            expect(reviews[1].id.endsWith(':' + center.id)).toBeTrue();
        });

        it('keeps leg and swarm criticals on the struck location and applies only the TW hardened swarm modifier', async () => {
            floatingCriticals = true;
            const leg = attackDamageSource({ physical: 'leg-attack', critical: true, types: [] });
            const swarm = attackDamageSource({ physical: 'swarm-damage', critical: true, types: [] });
            const platoon = attackDamageSource({ physical: 'swarm-damage', types: [] });
            for (const ruleset of ['core-2026', 'total-warfare'] as const) {
                for (const armor of ['HARDENED', 'ANTI_PENETRATIVE_ABLATION'] as const) {
                    const target = armored(ruleset, armor);
                    const checkIn = (code: string) => {
                        const id = [...target.fixture.index.locations.values()].find(row => row.code === code)!.id;
                        return resolveAutomation.calls.mostRecent().args[1][0].id.endsWith(':' + id);
                    };
                    // TW pp.220, 223: the leg attack and BA swarm each have their own roll. TO:AUE p.93
                    // names swarms; IO:AE p.80 limits ablation to a location 2 and armor-piercing weapons.
                    expect(await chances(target, [hit('RL', 2, leg)])).toEqual([[]]);
                    expect(checkIn('RL')).toBeTrue();
                    expect(await chances(target, [hit('LT', 2, swarm)]))
                        .toEqual(ruleset === 'total-warfare' && armor === 'HARDENED'
                            ? [['Hardened armor in damaged facing -2']] : [[]]);
                    expect(checkIn('LT')).toBeTrue();
                    expect(await chances(target, [hit('LT', 1, platoon)])).toEqual([]);
                }
            }
            // A platoon penetrating the 5 torso armor pips still makes its ordinary structure check.
            expect(await chances(createHarness('total-warfare'), [hit('LT', 6, platoon)])).toEqual([[]]);
        });

        it('checks transferred armor-piercing damage under Core only past a location destroyed before', async () => {
            for (const ruleset of ['total-warfare', 'core-2026'] as const) {
                const harness = createHarness(ruleset);
                const query = () => harness.fixture.instance.query();
                const arm = [...harness.fixture.index.locations.values()].find(row => row.code === 'LA')!;
                const front = arm.armorFaceIds.find(faceId => harness.fixture.index.armorFaces.get(faceId)!.face === 'front')!;
                await chances(harness, [hit('LA', query().remainingArmor(front, 'preview')
                    + query().remainingInternal(arm.id, 'preview'), laser)]);
                // TW p.140: transferred damage triggers no new check; Core errata v0.2: only past a location the same
                // attack destroyed.
                expect(await chances(harness, [hit('LA', 3, armorPiercing(5))])).withContext(ruleset)
                    .toEqual(ruleset === 'core-2026' ? [['Armor-piercing ammo -2']] : []);
            }
        });
    });

    describe('weapon head hits and consciousness', () => {
        const headHit = { location: 'HD', rear: false, damage: 1, arc: 'front' as const, throughArmorCritical: false, source: laser };
        const consciousnessTargets = () => resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck')
            .map(args => (args[1] as readonly { readonly targetNumber: number }[]).map(check => check.targetNumber))
            .filter(targets => targets.length > 0);

        it('rolls Total Warfare consciousness for every head hit at once', async () => {
            const harness = createHarness('total-warfare');
            const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
            spyOn(Math, 'random').and.returnValue(0.99);

            expect(await service.applyWeaponHits(
                harness.force, harness.instanceId, [headHit, headHit], 'pending', harness.dispatch)).toBeTrue();

            expect(harness.fixture.instance.query().crewState(pilotId).wounds).toBe(2);
            expect(consciousnessTargets()).toEqual([[3], [5]]);
            expect(harness.fixture.instance.snapshot().turn.consciousnessRollsDue).toBeUndefined();
        });

        it('holds Core consciousness for one roll at the end of the combat phase', async () => {
            const harness = createHarness('core-2026');
            const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
            spyOn(Math, 'random').and.returnValue(0.99);

            expect(await service.applyWeaponHits(
                harness.force, harness.instanceId, [headHit, headHit], 'pending', harness.dispatch)).toBeTrue();
            // Both hits are dealt now; the roll waits for the end of the phase.
            expect(harness.fixture.instance.query().crewState(pilotId).wounds).toBe(2);
            expect(consciousnessTargets()).toEqual([]);
            expect(harness.fixture.instance.snapshot().turn.consciousnessRollsDue).toEqual([pilotId]);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });
            const settled = await service.settleBeforeCommand(harness.force, harness.instanceId, prepared, harness.dispatch);
            expect(settled).not.toBeNull();
            // Resolving the phase's checks (as the PSR badge does) does not roll yet.
            expect(consciousnessTargets()).toEqual([]);
            const before = harness.snapshot();
            const result = await harness.dispatch(settled!.command);
            expect(await service.afterCommand(
                harness.force, harness.instanceId, before, settled!, result, harness.dispatch)).toBeTrue();

            expect(consciousnessTargets()).toEqual([[5]]);
            expect(harness.fixture.instance.snapshot().turn.consciousnessRollsDue).toBeUndefined();
        });

        it('does not wound a warrior in a torso-mounted cockpit for head hits', async () => {
            const harness = createHarnessForFixture(
                createDirectTorsoCockpitRuntimeFixture('total-warfare'), 'total-warfare', 'unit:direct-torso-cockpit-fixture');
            const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;

            expect(await service.applyWeaponHits(
                harness.force, harness.instanceId, [headHit], 'committed', harness.dispatch)).toBeTrue();

            expect(harness.fixture.instance.query().crewState(pilotId).wounds).toBe(0);
        });
    });

    it('reports automatically resolved heat through the shared automation notifier', async () => {
        const harness = createHarness();
        generateHeat(harness);
        setPendingHeat(harness, 10);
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

    it('selects automatic or manual heat settlement from the configured review result', async () => {
        const harness = createHarness();
        generateHeat(harness);
        const automatic = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(automatic.command).toEqual(jasmine.objectContaining({
            type: 'end-turn',
            policy: 'automatic',
        }));
        expect(resolveAutomation).toHaveBeenCalledWith(
            'heatAndDissipationResolution',
            jasmine.any(Array),
            jasmine.any(Object),
        );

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
        generateHeat(skippedHarness);
        setPendingHeat(skippedHarness, 10);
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
        expect(skippedHarness.fixture.instance.query().heatState().current).toBe(0);
        expect(skippedHarness.fixture.instance.query().heatState().pendingOverride).toBeUndefined();

        automationModes['heatAndDissipationResolution'] = 'no';
        const manualHarness = createHarness();
        generateHeat(manualHarness);
        setPendingHeat(manualHarness, 10);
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
        expect(manualHarness.fixture.instance.query().heatState().current).toBe(0);
        expect(manualHarness.fixture.instance.query().heatState().pendingOverride).toBeUndefined();
    });

    it('completes a heatless end turn when heat settlement is already a no-op', async () => {
        const harness = createHarness();
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });

        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(settled).not.toBeNull();
        const result = harness.fixture.instance.dispatch(settled!.command);

        expect(result.accepted).toBeTrue();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(1);
        const heatReview = resolveAutomation.calls.allArgs()
            .find(args => args[0] === 'heatAndDissipationResolution');
        expect(heatReview?.[1]).toEqual([]);
    });

    it('cancels end turn instead of silently converting a closed heat review to manual', async () => {
        const harness = createHarness();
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

    it('cancels during heat-effect preflight before the turn reducer runs', async () => {
        const harness = createHarness();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        resolveAutomation.and.callFake(async (key: string, events: readonly { readonly id: string }[]) =>
            key === 'heatEffectsCheck' ? null : new Set(events.map(event => event.id)));
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'automatic',
        };
        const revisionBefore = harness.fixture.instance.query().stateRevision;

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared).toEqual(jasmine.objectContaining({ command, cancelled: true }));
        expect(harness.fixture.instance.query().stateRevision).toBe(revisionBefore);
        expect(resolveAutomation).toHaveBeenCalledWith(
            'heatEffectsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ allowCancel: true }),
        );
    });

    it('cancels the dedicated heat checks without mutating the turn', async () => {
        const harness = createHarness();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        resolveChecksAutomation.and.callFake(async (key: string) =>
            key === 'heatEffectsCheck' ? null : []);
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'automatic',
        };
        const revisionBefore = harness.fixture.instance.query().stateRevision;

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared).toEqual(jasmine.objectContaining({ command, cancelled: true }));
        expect(harness.fixture.instance.query().stateRevision).toBe(revisionBefore);
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'heatEffectsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ title: 'Resolve Pending Checks' }),
        );
    });

    it('keeps badge-driven end-turn heat checks interactive through the inner rolls', async () => {
        const harness = createHarness();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',
            heat: 40,
        }).accepted).toBeTrue();

        const prepared = await service.prepareEndTurnCommands(
            harness.force,
            [{
                instanceId: harness.instanceId,
                command: { type: 'end-turn', policy: 'automatic' },
            }],
            { interactive: true },
        );

        expect(prepared).not.toBeNull();
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'heatEffectsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ interactive: true }),
        );
    });

    it('does not turn a manual shutdown toggle into a Piloting Skill Roll', async () => {
        const harness = createHarness('total-warfare');
        const command: CBTUnitCommand = {
            type: 'set-mek-shutdown-state',

            shutdown: true,
        };
        const before = harness.snapshot();

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        expect(result.accepted).toBeTrue();
        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
        expect(resolveAutomation).not.toHaveBeenCalled();
    });

    it('does not invent a shutdown PSR at the next phase after a manual shutdown', async () => {
        const harness = createHarness('total-warfare');
        const shutdown: CBTUnitCommand = {
            type: 'set-mek-shutdown-state',

            shutdown: true,
        };
        expect(harness.fixture.instance.dispatch(shutdown).accepted).toBeTrue();

        await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });

        const pilotSkillEvents = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotSkillCheck')
            .flatMap(args => args[1] as readonly { readonly event: string }[]);
        expect(pilotSkillEvents).toEqual([]);
    });

    it('cancels a failed manual PSR before changing the check or applying a fall', async () => {
        const harness = createHarness('total-warfare');
        const foot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: foot.id,
            hits: 1,
            target: 'committed',
        }).accepted).toBeTrue();
        const check = harness.fixture.instance.query().mekPilotChecks()[0]!;
        const command: CBTUnitCommand = {
            type: 'resolve-mek-pilot-check',

            checkId: check.checkId,
            evidence: { dice: [1, 1], claimedOutcome: 'failed' },
        };
        const revisionBefore = harness.fixture.instance.query().stateRevision;
        resolveFalling.and.resolveTo(null);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);

        expect(prepared.cancelled).toBeTrue();
        expect(harness.fixture.instance.query().stateRevision).toBe(revisionBefore);
        expect(harness.fixture.instance.query().mekPilotChecks()[0]?.status).toBe('pending');
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeFalse();
    });

    it('applies fall consequences after a failed manual PSR is accepted', async () => {
        const harness = createHarness('total-warfare');
        const foot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: foot.id,
            hits: 1,
            target: 'committed',
        }).accepted).toBeTrue();
        const check = harness.fixture.instance.query().mekPilotChecks()[0]!;
        const durability = () => [...harness.fixture.index.locations.values()]
            .reduce((total, location) => total
                + harness.fixture.instance.query().remainingInternal(location.id)
                + location.armorFaceIds.reduce((armor, faceId) =>
                    armor + harness.fixture.instance.query().remainingArmor(faceId), 0), 0);
        const beforeDamage = durability();
        const command: CBTUnitCommand = {
            type: 'resolve-mek-pilot-check',

            checkId: check.checkId,
            evidence: { dice: [1, 1], claimedOutcome: 'failed' },
        };
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(await service.afterCommand(
            harness.force,
            harness.instanceId,
            harness.snapshot(),
            prepared,
            result,
            harness.dispatch,
        )).toBeTrue();

        expect(result.accepted).toBeTrue();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()[0]?.status).toBe('failed');
        expect(durability()).toBeLessThan(beforeDamage);
    });

    it('deals falling damage to a prone Mek whose thrash roll fails, as for a failed attempt to stand', async () => {
        const harness = createHarness('total-warfare');
        expect(harness.fixture.instance.dispatch({ type: 'set-condition', condition: 'prone', active: true }).accepted)
            .toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'record-mek-physical-attack-checks', attackId: 'attack:thrash', checks: ['made-thrash'],
        }).accepted).toBeTrue();
        const check = harness.fixture.instance.query().mekPilotChecks()[0]!;
        const durability = () => [...harness.fixture.index.locations.values()]
            .reduce((total, location) => total
                + harness.fixture.instance.query().remainingInternal(location.id)
                + location.armorFaceIds.reduce((armor, faceId) =>
                    armor + harness.fixture.instance.query().remainingArmor(faceId), 0), 0);
        const beforeDamage = durability();
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'resolve-mek-pilot-check',
            checkId: check.checkId,
            evidence: { dice: [1, 1], claimedOutcome: 'failed' },
        });
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(await service.afterCommand(
            harness.force, harness.instanceId, harness.snapshot(), prepared, result, harness.dispatch,
        )).toBeTrue();

        expect(prepared.pilotCheckFall).toBeDefined();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(durability()).toBeLessThan(beforeDamage);
    });

    it('does run the Total Warfare shutdown PSR for an automatic heat shutdown', async () => {
        const harness = createHarness('total-warfare');
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });

        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeTrue();
        const pilotSkillChecks = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotSkillCheck')
            .flatMap(args => args[1] as readonly { readonly label: string; readonly description: string }[]);
        expect(pilotSkillChecks).toContain(jasmine.objectContaining({
            label: 'Piloting Skill Check',
            description: 'Involuntary shutdown.',
        }));
    });

    it('keeps a shutdown PSR interactive when end-turn work was opened from its badge', async () => {
        const harness = createHarness('total-warfare');
        automationModes['heatEffectsCheck'] = 'yes';
        automationModes['pilotSkillCheck'] = 'yes';
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',
            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        const rows = await service.prepareEndTurnCommands(
            harness.force,
            [{
                instanceId: harness.instanceId,
                command: { type: 'end-turn', policy: 'automatic' },
            }],
            { interactive: true },
        );

        expect(rows).not.toBeNull();
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            rows![0]!.prepared,
            harness.dispatch,
        )).not.toBeNull();

        const shutdownPsr = resolveChecksAutomation.calls.allArgs().find(args =>
            args[0] === 'pilotSkillCheck'
            && (args[1] as readonly { readonly description: string }[])
                .some(check => check.description === 'Involuntary shutdown.'));
        expect(shutdownPsr?.[2]).toEqual(jasmine.objectContaining({
            interactive: true,
        }));
    });

    it('leaves automatic shutdown unapplied when its Total Warfare PSR chain is cancelled', async () => {
        const harness = createHarness('total-warfare');
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        resolveChecksAutomation.and.callFake(async (
            key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => key === 'pilotSkillCheck'
            ? null
            : resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups));
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });
        const turn = harness.fixture.instance.query().turnState().turnCounter;

        const cancelled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(cancelled).toBeNull();
        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeFalse();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(turn);

        resolveChecksAutomation.and.callFake(async (
            _key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups));
        const resumed = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(resumed).not.toBeNull();
        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeTrue();
    });

    it('uses the heat check as the only explosion gate and resumes a closed crew check', async () => {
        const instanceId = 'unit:automation:heat-ammo-cancel';
        const harness = createHarnessForFixture(
            createDirectExplosionRuntimeFixture('core-2026', {}, instanceId),
            'core-2026',
            instanceId,
        );
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);
        resolveAutomation.and.callFake(async (key: string, events: readonly { readonly id: string }[]) => {
            if (key === 'heatAndDissipationResolution') return new Set<string>();
            return new Set(events.map(event => event.id));
        });
        let consciousnessReviews = 0;
        resolveChecksAutomation.and.callFake(async (
            _key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => {
            if (checks.some(check => check.label === 'Consciousness check')
                && ++consciousnessReviews === 1) return null;
            return resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups);
        });
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });
        const turn = harness.fixture.instance.query().turnState().turnCounter;
        const ammoComponentId = prepared.heatEffects?.staged.ammo?.componentId;
        expect(ammoComponentId).toBeDefined();

        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).toBeNull();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(turn);
        expect(harness.fixture.instance.query().componentStatus(
            ammoComponentId!,
            'committed',
        )).toBe('available');

        const resumed = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(resumed).not.toBeNull();
        expect(consciousnessReviews).toBe(2);
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('internalExplosionsCheck');
        const result = harness.fixture.instance.dispatch(resumed!.command);
        expect(result.accepted).toBeTrue();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(turn + 1);
    });

    describe('RISC Heat Sink Override Kit', () => {
        const mekSnapshot = (harness: ReturnType<typeof createHarness>) => {
            const snapshot = harness.snapshot();
            if (!hasMekRuntime(snapshot)) throw new Error('Expected a Mek snapshot');
            return snapshot;
        };

        it('malfunctions on an unmodified shutdown roll of 2 even when the kit avoids the shutdown', async () => {
            automationModes['heatEffectsCheck'] = 'yes';
            const harness = createHarness();
            harness.fixture.entity.hasRiscHeatSinkOverrideKit.set(true);
            expect(harness.fixture.instance.dispatch({ type: 'set-heat', heat: 24 }).accepted).toBeTrue();
            spyOn(Math, 'random').and.returnValue(0);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
                type: 'end-turn',
                policy: 'automatic',
            });
            expect(prepared.heatEffects?.staged.checks.map(row => row.check))
                .toEqual([{ kind: 'shutdown', target: 2, overrideKit: true }]);
            expect(await service.settleBeforeCommand(
                harness.force,
                harness.instanceId,
                prepared,
                harness.dispatch,
            )).not.toBeNull();

            const slots = engineSlots(harness.fixture);
            const query = harness.fixture.instance.query();
            expect(query.hasCondition('shutdown')).toBeFalse();
            expect(slots.map(slot => query.criticalHits(slot.id, 'committed'))).toEqual([1, 0, 0, 0, 0, 0]);
            expect(resolveAutomation).toHaveBeenCalledWith(
                'criticalHitChanceCheck',
                [jasmine.objectContaining({
                    event: 'RISC Override Kit Malfunction',
                    description: 'Center torso critical check rolled 1 + 1 = 2: 1 engine critical hit.',
                })],
                jasmine.anything(),
            );
            expect(showAutomationToast).toHaveBeenCalledWith(
                harness.instanceId,
                jasmine.any(String),
                'Shutdown: PASSED (2 vs 2+) — shutdown avoided; RISC override kit malfunction: 1 engine critical hit',
                'error',
            );
        });

        it('does not apply the malfunction again when a later heat effect is cancelled and resumed', async () => {
            const instanceId = 'unit:automation:override-kit-resume';
            const harness = createHarnessForFixture(
                createDirectExplosionRuntimeFixture('core-2026', {}, instanceId),
                'core-2026',
                instanceId,
            );
            harness.fixture.entity.hasRiscHeatSinkOverrideKit.set(true);
            expect(harness.fixture.instance.dispatch({ type: 'set-heat', heat: 30 }).accepted).toBeTrue();
            spyOn(Math, 'random').and.returnValue(0);
            let consciousnessReviews = 0;
            resolveChecksAutomation.and.callFake(async (
                _key: string,
                checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
                options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
            ) => checks.some(check => check.label === 'Consciousness check') && ++consciousnessReviews === 1
                ? null
                : resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups));
            const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
                type: 'end-turn',
                policy: 'automatic',
            });
            expect(prepared.heatEffects?.staged.checks.map(row => row.check.kind))
                .toEqual(['shutdown', 'ammo-explosion']);
            expect(prepared.heatEffects?.staged.checks[0]!.check.overrideKit).toBeTrue();
            const engineHits = () => engineSlots(harness.fixture)
                .map(slot => harness.fixture.instance.query().criticalHits(slot.id, 'committed'));

            expect(await service.settleBeforeCommand(
                harness.force, harness.instanceId, prepared, harness.dispatch,
            )).toBeNull();
            expect(engineHits()).toEqual([1, 0, 0, 0, 0, 0]);
            expect(await service.settleBeforeCommand(
                harness.force, harness.instanceId, prepared, harness.dispatch,
            )).not.toBeNull();
            expect(consciousnessReviews).toBe(2);
            expect(engineHits()).toEqual([1, 0, 0, 0, 0, 0]);
            expect(resolveAutomation.calls.allArgs()
                .filter(args => args[0] === 'criticalHitChanceCheck'
                    && (args[1] as readonly { readonly event: string }[])
                        .some(event => event.event === 'RISC Override Kit Malfunction'))).toHaveSize(1);
        });

        it('hits the top-most undamaged center-torso engine slots, one more than the critical check', () => {
            const harness = createHarness();
            const slots = engineSlots(harness.fixture);
            expect(slots.map(slot => slot.slotIndex)).toEqual([0, 1, 2, 7, 8, 9]);
            expect(riscOverrideKitMalfunction(mekSnapshot(harness), [3, 4]).slotIds).toEqual([slots[0]!.id]);
            const twelve = riscOverrideKitMalfunction(mekSnapshot(harness), [6, 6]);
            expect(twelve.hits).toBe(4);
            expect(twelve.slotIds).toEqual(slots.slice(0, 4).map(slot => slot.id));

            // This turn's uncommitted hit has already damaged its slot.
            expect(harness.fixture.instance.dispatch({
                type: 'hit-critical', slotId: slots[0]!.id, hits: 1, target: 'pending',
            }).changed).toBeTrue();
            expect(riscOverrideKitMalfunction(mekSnapshot(harness), [3, 4]).slotIds).toEqual([slots[1]!.id]);
            for (const slot of slots.slice(1, 3)) {
                expect(harness.fixture.instance.dispatch({
                    type: 'hit-critical', slotId: slot.id, hits: 1, target: 'committed',
                }).accepted).toBeTrue();
            }
            // Hits past the last center-torso engine slot are not applied elsewhere.
            const excess = riscOverrideKitMalfunction(mekSnapshot(harness), [6, 6]);
            expect(excess.hits).toBe(4);
            expect(excess.slotIds).toEqual(slots.slice(3).map(slot => slot.id));
        });
    });

    it('uses one force-wide review when heat, effects, and pilot hits all ask', async () => {
        automationModes['heatAndDissipationResolution'] = 'ask';
        const harness = createHarness();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        expect(prepared.cancelled).toBeUndefined();
        expect(resolveAutomation).toHaveBeenCalledTimes(1);
        expect(resolveAutomation.calls.argsFor(0)[0]).toBe('heatAndDissipationResolution');
        const event = resolveAutomation.calls.argsFor(0)[1][0] as {
            readonly event: string;
            readonly effects: readonly string[];
            readonly breakdown: readonly { readonly label: string }[];
        };
        expect(event).toEqual(jasmine.objectContaining({
            event: 'Heat, dissipation, effects, and pilot hits',
            effects: jasmine.arrayContaining([jasmine.stringMatching(/^(Automatic shutdown!|Shutdown check \d+\+)$/)]),
        }));
        expect(event.breakdown.map(row => row.label)).toContain('Sink');
        expect(event.breakdown.map(row => row.label)).not.toContain('Dissipation');
    });

    it('reviews calculated heat even with an unconfirmed scale edit', async () => {
        automationModes['heatAndDissipationResolution'] = 'ask';
        const harness = createHarness();
        generateHeat(harness);
        setPendingHeat(harness, 8);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-turn', policy: 'manual' });
        const reviewed = resolveAutomation.calls.allArgs().flatMap(args => args[1] as readonly { readonly breakdown?: unknown }[]);
        expect(reviewed.some(event => event.breakdown !== undefined)).toBeTrue();
        expect(await service.settleBeforeCommand(harness.force, harness.instanceId, prepared, harness.dispatch)).not.toBeNull();
        expect(harness.fixture.instance.query().heatState().current).toBe(5);
        expect(harness.fixture.instance.query().heatState().pendingOverride).toBeUndefined();
    });

    it('reviews every Mek in one end-turn heat batch before committing any turn', async () => {
        const leftId = 'unit:automation:batch:left';
        const rightId = 'unit:automation:batch:right';
        const left = createHarnessForFixture(
            createDirectMekRuntimeFixture('core-2026', leftId),
            'core-2026',
            leftId,
        );
        const right = createHarnessForFixture(
            createDirectMekRuntimeFixture('core-2026', rightId),
            'core-2026',
            rightId,
        );
        generateHeat(left);
        generateHeat(right);
        const force = {
            getUnitSnapshot: (instanceId: typeof leftId) => instanceId === leftId
                ? left.snapshot()
                : instanceId === rightId ? right.snapshot() : null,
        } as unknown as CBTForce;
        const requests = [left, right].map(harness => ({
            instanceId: harness.instanceId,
            command: {
                type: 'end-turn' as const,
                policy: 'manual' as const,
            },
        }));

        const prepared = await service.prepareEndTurnCommands(force, requests);

        expect(prepared).not.toBeNull();
        expect(prepared).toHaveSize(2);
        const calls = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatAndDissipationResolution');
        expect(calls).toHaveSize(1);
        expect(calls[0][1]).toHaveSize(2);
        expect(calls[0][2]).toEqual(jasmine.objectContaining({ allowCancel: true }));
    });

    it('groups End Phase consciousness recoveries for every Mek in one review', async () => {
        const leftId = 'unit:automation:phase:left';
        const rightId = 'unit:automation:phase:right';
        const psrId = 'unit:automation:phase:psr';
        const left = createHarnessForFixture(
            createDirectMekRuntimeFixture('core-2026', leftId),
            'core-2026',
            leftId,
        );
        const right = createHarnessForFixture(
            createDirectMekRuntimeFixture('core-2026', rightId),
            'core-2026',
            rightId,
        );
        const psr = createHarnessForFixture(
            createDirectMekRuntimeFixture('total-warfare', psrId),
            'total-warfare',
            psrId,
        );
        const actuator = [...psr.fixture.index.slots.values()].find(candidate =>
            psr.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = psr.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(psr.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: actuator.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        for (const harness of [left, right]) {
            const positionId = [...harness.fixture.index.crewPositions.keys()][0]!;
            expect(harness.fixture.instance.dispatch({
                type: 'set-crew-state',

                positionId,
                wounds: 1,
                unconscious: true,
                ejected: false,
            }).accepted).toBeTrue();
        }
        const force = {
            getUnitSnapshot: (instanceId: typeof leftId) => instanceId === leftId
                ? left.snapshot()
                : instanceId === rightId ? right.snapshot()
                    : instanceId === psrId ? psr.snapshot() : null,
        } as unknown as CBTForce;
        const requests = [left, right, psr].map(harness => ({
            instanceId: harness.instanceId,
            command: {
                type: 'end-phase' as const,
            },
        }));

        const prepared = await service.prepareEndPhaseCommands(force, requests);

        expect(prepared).toHaveSize(3);
        const recoveryCalls = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck');
        expect(recoveryCalls).toHaveSize(1);
        expect(recoveryCalls[0][1]).toHaveSize(2);
        const reviewedStages = resolveChecksAutomation.calls.allArgs()
            .filter(([, checks]) => checks.length > 0)
            .map(([key]) => key);
        expect(reviewedStages.indexOf('pilotHitsAndConsciousnessCheck'))
            .toBeLessThan(reviewedStages.indexOf('pilotSkillCheck'));
    });

    it('applies a successful consciousness recovery before resolving phase PSRs', async () => {
        const harness = createHarness('total-warfare');
        const positionId = [...harness.fixture.index.crewPositions.keys()][0]!;
        const actuator = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'set-crew-state',

            positionId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: actuator.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        const commands: string[] = [];
        const dispatch: CBTForceUnitCommandDispatch = async command => {
            commands.push(command.type);
            return harness.dispatch(command);
        };

        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            dispatch,
        )).not.toBeNull();

        expect(commands.indexOf('set-crew-state'))
            .toBeLessThan(commands.indexOf('resolve-mek-pilot-check'));
        expect(harness.fixture.instance.query().crewState(positionId).unconscious).toBeFalse();
    });

    it('does not offer a manually-created Mek recovery until the following turn', async () => {
        const harness = createHarness();
        const positionId = [...harness.fixture.index.crewPositions.keys()][0]!;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'set-crew-state',
            positionId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        });
        expect(harness.fixture.instance.dispatch(prepared.command).accepted).toBeTrue();

        const sameTurn = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            sameTurn,
            harness.dispatch,
        )).not.toBeNull();
        expect(harness.fixture.instance.query().crewState(positionId).unconscious).toBeTrue();
        expect(resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck')
            .flatMap(args => args[1] as readonly unknown[])).toEqual([]);

        expect(harness.fixture.instance.dispatch({
            type: 'end-turn',

            policy: 'manual',
        }).accepted).toBeTrue();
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
        expect(harness.fixture.instance.query().crewState(positionId).unconscious).toBeFalse();
    });

    it('defers a failed Mek consciousness recovery until the following turn', async () => {
        const harness = createHarness();
        const positionId = [...harness.fixture.index.crewPositions.keys()][0]!;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'set-crew-state',
            positionId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        });
        expect(harness.fixture.instance.dispatch(prepared.command).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'end-turn',

            policy: 'manual',
        }).accepted).toBeTrue();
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
        expect(harness.fixture.instance.query().crewState(positionId).unconscious).toBeTrue();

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

        expect(harness.fixture.instance.dispatch({
            type: 'end-turn',

            policy: 'manual',
        }).accepted).toBeTrue();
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
        expect(harness.fixture.instance.query().crewState(positionId).unconscious).toBeFalse();
    });

    it('uses a healthy alternate Mek crew member for heat shutdown checks', async () => {
        const instanceId = 'unit:automation:alternate-pilot';
        const harness = createHarnessForFixture(
            createDirectTripodRuntimeFixture('total-warfare', instanceId),
            'total-warfare',
            instanceId,
        );
        const [primary] = [...harness.fixture.index.crewPositions.values()]
            .sort((left, right) => left.occurrence - right.occurrence);
        expect(harness.fixture.instance.dispatch({
            type: 'set-crew-state',

            positionId: primary.id,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',
            heat: 24,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeFalse();
        const shutdown = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly label: string; readonly automaticOutcome?: string }[])
            .find(check => check.label === 'Shutdown');
        expect(shutdown).toBeDefined();
        expect(shutdown?.automaticOutcome).toBeUndefined();
    });

    it('does not count a vacant primary station as the pilot for heat shutdown checks', async () => {
        const instanceId = 'unit:automation:vacant-primary';
        const fixture = createDirectCommandConsoleRuntimeFixture('core-2026', instanceId);
        const occupied = fixture.initialized.deployment.crewAssignment.positions[1]!;
        const instance = await createMekUnit({ uuid: fixture.identity, instanceId },
            fixture.entity, fixture.identity, {
                profileId: 'pristine',
                deployment: { id: 'vacant-primary', crewAssignment: { positions: [occupied] } },
                scenario: { id: 'megamek', ruleset: 'core-2026' },
            });
        const harness = createHarnessForFixture(
            { ...fixture, index: instance.getIndex(), instance },
            'core-2026',
            instanceId,
        );
        expect(instance.dispatch({
            type: 'set-crew-state',
            positionId: occupied.positionId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',
            heat: 24,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',
            policy: 'automatic',
        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        expect(instance.query().hasCondition('shutdown')).toBeTrue();
        const shutdown = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly label: string; readonly automaticOutcome?: string }[])
            .find(check => check.label === 'Shutdown');
        expect(shutdown).toEqual(jasmine.objectContaining({ automaticOutcome: 'failed' }));
    });

    it('applies accepted explosion pilot hits even when consciousness automation is disabled', async () => {
        const harness = createHarness('total-warfare');
        automationModes['pilotHitsAndConsciousnessCheck'] = 'no';
        resolveChecksAutomation.and.callFake(async (
            key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => key === 'pilotHitsAndConsciousnessCheck'
            ? []
            : resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups));
        const critical = explosiveCriticalCommand(harness.fixture);
        const before = harness.snapshot();
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, critical);

        expect(prepared.command).toEqual(jasmine.objectContaining({
            type: 'apply-mek-critical-roll',
            applyExplosion: true,
            applyPilotHits: false,
        }));

        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);
        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        expect(harness.fixture.instance.query().crewState(pilotId).wounds)
            .toBe(2);
        expect(resolveAutomation.calls.allArgs().map(args => args[0])).toContain('internalExplosionsCheck');
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('pilotHitsAndConsciousnessCheck');
        expect(resolveChecksAutomation.calls.allArgs().map(args => args[0]))
            .toContain('pilotHitsAndConsciousnessCheck');
    });

    it('cancels an ammunition explosion review before applying the critical roll', async () => {
        const harness = createHarness('total-warfare');
        const critical = explosiveCriticalCommand(harness.fixture);
        const revisionBefore = harness.fixture.instance.query().stateRevision;
        resolveAutomation.and.callFake(async (key: string, events: readonly { readonly id: string }[]) =>
            key === 'internalExplosionsCheck' ? null : new Set(events.map(event => event.id)));

        const prepared = await service.prepareCommand(
            harness.force,
            harness.instanceId,
            critical,
        );

        expect(prepared.cancelled).toBeTrue();
        expect(harness.fixture.instance.query().stateRevision).toBe(revisionBefore);
        expect(resolveAutomation).toHaveBeenCalledWith(
            'internalExplosionsCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ allowCancel: true }),
        );
    });

    it('groups a unit\'s end-turn heat checks into one review entry', async () => {
        const harness = createHarness('total-warfare');
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);
        const command: CBTUnitCommand = {
            type: 'end-turn',

            policy: 'manual',
        };
        const before = harness.snapshot();
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(settled).not.toBeNull();
        const result = harness.fixture.instance.dispatch(settled!.command);
        expect(result.accepted).toBeTrue();

        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            settled!,
            result,
            harness.dispatch,
        );

        const heatEffectCalls = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck');
        expect(heatEffectCalls).toHaveSize(1);
        const events = heatEffectCalls[0][1] as readonly {
            readonly event: string;
            readonly effects?: readonly string[];
        }[];
        expect(events).toHaveSize(1);
        expect(events[0].event).toBe('Heat effects and pilot hits');
        expect(events[0].effects).toContain(
            jasmine.stringMatching(/^(Automatic shutdown!|Shutdown check \d+\+)$/),
        );
    });

    it('keeps heat and submerged Life Support damage as separate silent damage groups', async () => {
        const harness = createHarness();
        const lifeSupport = [...harness.fixture.index.slots.values()].find(slot =>
            slot.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Life Support';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: lifeSupport.id,
            hits: 1,
            target: 'committed',
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'replace-turn-state',

            turn: {
                ...harness.fixture.instance.query().turnState(),
                cover: 'underwater-depth-2',
            },
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'automatic',
        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        )).not.toBeNull();

        const reviewedEffects = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly effects?: readonly string[] }[])
            .flatMap(event => event.effects ?? []);
        expect(reviewedEffects).toContain('Damaged life support (2 pilot hits)');
        expect(reviewedEffects).toContain('Damaged life support (1 pilot hit)');
        const pendingRows = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'heatEffectsCheck')
            .flatMap(args => args[1] as readonly { readonly label: string }[]);
        expect(pendingRows.some(row => row.label.includes('Life Support'))).toBeFalse();
        const consciousnessCalls = resolveChecksAutomation.calls.allArgs()
            .filter(args => args[0] === 'pilotHitsAndConsciousnessCheck');
        expect(consciousnessCalls).toHaveSize(2);
        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        expect(harness.fixture.instance.query().crewState(pilotId).wounds).toBe(3);
    });

    it('does not roll or flood when breach automation is disabled', async () => {
        const harness = createHarness();
        automationModes['breachAndFloodCheck'] = 'no';
        expect(harness.fixture.instance.dispatch({
            type: 'replace-turn-state',
            turn: {
                ...harness.fixture.instance.query().turnState(),
                cover: 'underwater-depth-1',
            },
        }).accepted).toBeTrue();
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => candidate.code === 'LL')!;
        const face = [...harness.fixture.index.armorFaces.values()]
            .find(candidate => candidate.locationId === location.id
                && candidate.maximumPoints > 1)!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-armor',
            faceId: face.id,
            amount: 1,
            target: 'committed',
        };
        const random = spyOn(Math, 'random');
        const result = harness.fixture.instance.dispatch(command);
        expect(result.accepted).toBeTrue();

        expect(await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            { command },
            result,
            harness.dispatch,
        )).toBeTrue();

        expect(random).not.toHaveBeenCalled();
        expect(harness.fixture.instance.query().locationCondition(
            location.id,
            'flooded',
            'committed',
        )).toBe(0);
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('breachAndFloodCheck');
    });

    it('settles reviewed heat consequences before resetting the turn', async () => {
        const harness = createHarness();
        expect(harness.fixture.instance.dispatch({
            type: 'set-heat',

            heat: 40,
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);
        const turn = harness.fixture.instance.query().turnState().turnCounter;
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-turn',

            policy: 'manual',
        });

        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(harness.fixture.instance.query().hasCondition('shutdown')).toBeTrue();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(turn);
        const result = harness.fixture.instance.dispatch(settled!.command);
        expect(result.accepted).toBeTrue();
        expect(harness.fixture.instance.query().turnState().turnCounter).toBe(turn + 1);
    });

    it('carries Total Warfare CASE II into each secondary explosion critical check', async () => {
        const instanceId = 'unit:automation:case-ii';
        const fixture = createDirectExplosionRuntimeFixture(
            'total-warfare',
            { protection: 'case-ii' },
            instanceId,
        );
        const harness = createHarnessForFixture(fixture, 'total-warfare', instanceId);
        const critical = explosiveCriticalCommand(fixture, 'case-ii');
        const before = harness.snapshot();
        const prepared = await service.prepareCommand(harness.force, instanceId, critical);
        const result = fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0.99);

        await service.afterCommand(
            harness.force,
            instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        const chanceEvents = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'criticalHitChanceCheck')
            .flatMap(args => args[1] as readonly { readonly effects?: readonly string[] }[]);
        expect(chanceEvents.length).toBeGreaterThan(0);
        expect(chanceEvents.some(event => event.effects?.some(effect =>
            effect.includes('CASE II check') && effect.includes('critical discarded')))).toBeTrue();
    });

    it('dismisses disabled phase PSRs and completes the boundary', async () => {
        const harness = createHarness('total-warfare');
        automationModes['pilotSkillCheck'] = 'no';
        resolveChecksAutomation.and.resolveTo([]);
        const slot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: slot.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        const phaseCommand: CBTUnitCommand = {
            type: 'end-phase',

        };
        const prepared = await service.prepareCommand(
            harness.force,
            harness.instanceId,
            phaseCommand,
        );
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );
        expect(settled).not.toBeNull();
        const phaseResult = harness.fixture.instance.dispatch(settled!.command);

        expect(phaseResult.accepted).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
        expect(resolveChecksAutomation.calls.allArgs().map(args => args[0])).toContain('pilotSkillCheck');
    });

    it('resolves disabled phase PSRs and their consequences when their badge is opened', async () => {
        const harness = createHarness('total-warfare');
        automationModes['pilotSkillCheck'] = 'no';
        spyOn(Math, 'random').and.returnValue(0);
        resolveFalling.and.resolveTo({ action: 'skip' });
        const slot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',
            slotId: slot.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        const revisionBefore = harness.fixture.instance.query().stateRevision;
        const previewBefore = harness.fixture.instance.query().previewEndPhase();
        expect(previewBefore.accepted).toBeTrue();
        if (!previewBefore.accepted) return;
        expect(previewBefore.state.movementPsr.checks.some(check =>
            check.status === 'pending')).toBeTrue();

        const rows = await service.prepareEndPhaseCommands(
            harness.force,
            [{ instanceId: harness.instanceId, command: { type: 'end-phase' } }],
            { interactive: true, phaseWork: 'pilot-checks' },
        );
        const settled = rows?.[0] && await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            rows[0].prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(harness.fixture.instance.query().stateRevision).toBeGreaterThan(revisionBefore);
        expect(harness.fixture.instance.query().hasPendingCombat()).toBeFalse();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([
            jasmine.objectContaining({ status: 'failed' }),
        ]);
        expect(resolveFalling).toHaveBeenCalled();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(harness.fixture.instance.query().turnState().endTurnCheckpoint).toBeUndefined();
        const review = resolveChecksAutomation.calls.allArgs()
            .find(args => args[0] === 'pilotSkillCheck');
        expect(review?.[1]).toHaveSize(1);
        expect(review?.[2]).toEqual(jasmine.objectContaining({
            interactive: true,
            manualResolution: true,
        }));
    });

    describe('an immediate Movement check at the phase boundary', () => {
        /** Under the full phase system, a run on a damaged gyro raises an immediate check (TW p.59; Core p.113). */
        function runOnDamagedGyro() {
            const harness = createHarness('total-warfare');
            const { instance, index } = harness.fixture;
            const gyro = [...index.slots.values()].find(slot => slot.componentIds.some(componentId => {
                const component = index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Gyro';
            }))!;
            expect(instance.dispatch({ type: 'hit-critical', slotId: gyro.id, hits: 1, target: 'committed' }).accepted)
                .toBeTrue();
            expect(instance.dispatch({ type: 'resolve-mek-pilot-check', checkId: instance.query().mekPilotChecks()[0]!.checkId,
                evidence: { dice: [6, 6] } }).accepted).toBeTrue();
            expect(instance.dispatch({ type: 'declare-mek-movement', realPhases: true,
                declaration: { mode: 'run', distance: 2, boosterComponentIds: [] } }).changed).toBeTrue();
            return harness;
        }

        it('asks for the roll even with PSR automation off, then ends the phase', async () => {
            const harness = runOnDamagedGyro();
            automationModes['pilotSkillCheck'] = 'no';
            spyOn(Math, 'random').and.returnValue(0.99);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });
            const settled = await service.settleBeforeCommand(harness.force, harness.instanceId, prepared, harness.dispatch);

            const review = resolveChecksAutomation.calls.allArgs().find(args => args[0] === 'pilotSkillCheck');
            expect(review?.[1]).toEqual([jasmine.objectContaining({ description: 'Running with damaged gyro' })]);
            expect(review?.[2]).toEqual(jasmine.objectContaining({ manualResolution: true }));
            expect(harness.fixture.instance.query().mekPilotChecks().map(check => check.status))
                .toEqual(['success', 'success']);
            expect(harness.fixture.instance.dispatch(settled!.command).changed).toBeTrue();
            expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
        });

        it('keeps the phase open while the roll is not made', async () => {
            const harness = runOnDamagedGyro();
            automationModes['pilotSkillCheck'] = 'no';
            resolveChecksAutomation.and.resolveTo(null);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });

            expect(prepared.cancelled).toBeTrue();
            expect(harness.fixture.instance.dispatch({ type: 'end-phase' }).changed).toBeFalse();
            expect(harness.fixture.instance.query().mekPilotChecks()[1]).toEqual(jasmine.objectContaining({
                status: 'pending', immediate: true,
            }));
        });
    });

    it('keeps the Mek prone when falling automation skips damage after a failed PSR', async () => {
        const harness = createHarness('total-warfare');
        automationModes['pilotSkillCheck'] = 'yes';
        automationModes['fallingCheck'] = 'no';
        resolveFalling.and.resolveTo({ action: 'skip' });
        const foot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',
            slotId: foot.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',
        });
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(resolveFalling).toHaveBeenCalled();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([
            jasmine.objectContaining({ status: 'failed' }),
        ]);
        expect(harness.fixture.instance.query().turnState().pendingFallConsequences)
            .toBeUndefined();
        expect(harness.fixture.instance.dispatch(settled!.command).accepted).toBeTrue();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
    });

    it('bypasses the PSR roll dialog when every pending check fails automatically', async () => {
        const harness = createHarness('total-warfare');
        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        expect(harness.fixture.instance.dispatch({
            type: 'set-crew-state',
            positionId: pilotId,
            wounds: 0,
            unconscious: false,
            ejected: true,
        }).accepted).toBeTrue();
        const foot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',
            slotId: foot.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();

        const rows = await service.prepareEndPhaseCommands(
            harness.force,
            [{ instanceId: harness.instanceId, command: { type: 'end-phase' } }],
            { interactive: true, phaseWork: 'pilot-checks' },
        );
        const settled = rows?.[0] && await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            rows[0].prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        const psrReview = resolveChecksAutomation.calls.allArgs()
            .find(args => args[0] === 'pilotSkillCheck');
        expect(psrReview?.[1]).toEqual([]);
        expect(resolveFalling).toHaveBeenCalled();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
    });

    it('discards an automatic fall without applying it when PSR automation is disabled', async () => {
        const harness = createHarness('total-warfare');
        automationModes['pilotSkillCheck'] = 'no';
        resolveChecksAutomation.and.resolveTo([]);
        const leg = [...harness.fixture.index.locations.values()]
            .find(location => location.code === 'LL')!;
        expect(harness.fixture.instance.dispatch({
            type: 'damage-internal',
            locationId: leg.id,
            amount: leg.internalPoints,
            target: 'committed',
        }).accepted).toBeTrue();
        expect(harness.fixture.instance.query().mekMovementPsrState().automaticFalls.length)
            .toBeGreaterThan(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',
        });
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(resolveFalling).not.toHaveBeenCalled();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeFalse();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
        expect(harness.fixture.instance.query().mekMovementPsrState().automaticFalls).toEqual([]);
        expect(harness.fixture.instance.dispatch(settled!.command).accepted).toBeTrue();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeFalse();
    });

    it('resolves a missed death from above as a 2-level fall onto the rear', async () => {
        const harness = createHarness('total-warfare');
        automationModes['criticalHitChanceCheck'] = 'no';
        // Orientation 1 lands an ordinary Total Warfare fall on its front; both groups then roll 6: right torso.
        const rolls = [1, 3, 3, 3, 3].map(d6Random);
        resolveFalling.and.callFake(async data => resolveAutomaticFallingDamage(data, () => rolls.shift()!));
        const location = (code: string) => [...harness.fixture.index.locations.values()]
            .find(candidate => candidate.code === code)!;
        const rightTorsoFront = location('RT').armorFaceIds
            .map(faceId => harness.fixture.index.armorFaces.get(faceId)!)
            .find(face => face.face === 'front')!;
        const query = () => harness.fixture.instance.query();
        expect(harness.fixture.instance.dispatch({
            type: 'record-mek-physical-attack-checks',
            attackId: 'attack:dfa',
            checks: [],
            missedDeathFromAbove: true,
        }).changed).toBeTrue();

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(resolveFalling).toHaveBeenCalledOnceWith(
            jasmine.objectContaining({ levelsFallen: 2, alwaysRear: true }),
            jasmine.anything(),
        );
        // 20 tons falling 2 levels deals 2 × 3 = 6: five through the empty rear armor into the
        // right torso, and the last point transfers to the center torso's rear.
        expect(query().remainingArmor(rightTorsoFront.id, 'committed')).toBe(rightTorsoFront.maximumPoints);
        expect(query().remainingInternal(location('RT').id, 'committed')).toBe(0);
        expect(query().remainingInternal(location('CT').id, 'committed'))
            .toBe(location('CT').internalPoints - 1);
        expect(query().hasCondition('prone')).toBeTrue();
        expect(query().mekMovementPsrState().automaticFalls).toEqual([]);
        expect(harness.fixture.instance.dispatch(settled!.command).accepted).toBeTrue();
    });

    it('deals falling damage when an attempt to stand fails', async () => {
        const harness = createHarness('core-2026');
        expect(harness.fixture.instance.dispatch({ type: 'set-condition', condition: 'prone', active: true }).accepted)
            .toBeTrue();
        expect(harness.fixture.instance.dispatch({ type: 'prepare-mek-stand' }).accepted).toBeTrue();
        const failed = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'resolve-mek-stand-attempt', carefulStand: false, evidence: { dice: [1, 1], claimedOutcome: 'failed' },
        });
        expect(failed.pilotCheckFall).toBeDefined();
        expect(resolveFalling).toHaveBeenCalledOnceWith(jasmine.objectContaining({ levelsFallen: 0 }), jasmine.anything());

        const stood = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'resolve-mek-stand-attempt', carefulStand: false, evidence: { dice: [6, 6], claimedOutcome: 'success' },
        });
        expect(stood.pilotCheckFall).toBeUndefined();

        const durability = () => [...harness.fixture.index.locations.values()]
            .reduce((total, location) => total
                + harness.fixture.instance.query().remainingInternal(location.id)
                + location.armorFaceIds.reduce((armor, faceId) =>
                    armor + harness.fixture.instance.query().remainingArmor(faceId), 0), 0);
        const before = durability();
        const result = harness.fixture.instance.dispatch(failed.command);
        expect(await service.afterCommand(
            harness.force, harness.instanceId, harness.snapshot(), failed, result, harness.dispatch,
        )).toBeTrue();
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        // 20 tons falling 0 levels deal 2 points, once.
        expect(before - durability()).toBe(2);
    });

    it('drops a Mek whose jump-into-water roll fails to the bottom, falling the water\'s depth', async () => {
        const fixture = createDirectShieldRuntimeFixture('total-warfare', 'small', 'unit:automation:jump-water');
        const harness = createHarnessForFixture(fixture, 'total-warfare', 'unit:automation:jump-water');
        expect(fixture.instance.dispatch({
            type: 'declare-mek-movement', declaration: { mode: 'jump', distance: 1, boosterComponentIds: [] },
        }).accepted).toBeTrue();
        expect(fixture.instance.dispatch({
            type: 'replace-turn-state', turn: { ...fixture.instance.query().turnState(), cover: 'underwater-depth-1' },
        }).accepted).toBeTrue();
        const check = fixture.instance.query().mekPilotChecks()[0]!;
        expect(check.source.triggerKind).toBe('jump-into-water');

        await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'resolve-mek-pilot-check',
            checkId: check.checkId,
            evidence: { dice: [1, 1], claimedOutcome: 'failed' },
        });
        expect(resolveFalling).toHaveBeenCalledOnceWith(
            jasmine.objectContaining({ levelsFallen: 1, waterDepth: 1 }),
            jasmine.anything(),
        );
    });

    describe('swarming infantry', () => {
        const jump = Object.freeze({
            type: 'declare-mek-movement', declaration: { mode: 'jump', distance: 1, boosterComponentIds: [] },
        } as const satisfies CBTUnitCommand);
        const swarmedHarness = (instanceId: string) => {
            const harness = createHarnessForFixture(
                createDirectShieldRuntimeFixture('total-warfare', 'small', instanceId), 'total-warfare', instanceId);
            expect(harness.fixture.instance.dispatch({ type: 'set-condition', condition: 'swarmed', active: true })
                .changed).toBeTrue();
            return harness;
        };
        const settle = async (harness: ReturnType<typeof swarmedHarness>, prepared: PreparedDirectMekAutomationCommand) => {
            const before = harness.snapshot();
            const result = harness.fixture.instance.dispatch(prepared.command);
            return service.afterCommand(harness.force, harness.instanceId, before, prepared, result, harness.dispatch);
        };
        const conditions = (harness: ReturnType<typeof swarmedHarness>) =>
            (['prone', 'swarmed'] as const).filter(condition => harness.fixture.instance.query().hasCondition(condition));
        const resolve = (checkId: string, passed: boolean) => Object.freeze({
            type: 'resolve-mek-pilot-check', checkId,
            evidence: passed ? { dice: [6, 6], claimedOutcome: 'success' } : { dice: [1, 1], claimedOutcome: 'failed' },
        } as const satisfies CBTUnitCommand);
        const pilotingTarget = (harness: ReturnType<typeof swarmedHarness>) => {
            const movement = harness.fixture.instance.query().mekMovementPsr();
            if (movement.kind !== 'supported') throw new Error('The fixture Mek has no PSR projection');
            return movement.pilotingTargetNumber;
        };

        it("throws the infantry off a 'Mech whose jump shakes it off; a failed roll leaves both standing", async () => {
            const harness = swarmedHarness('unit:automation:shake-off-jump');
            expect(harness.fixture.instance.dispatch(jump).accepted).toBeTrue();
            const check = harness.fixture.instance.query().mekPilotChecks()[0]!;

            const failed = await service.prepareCommand(harness.force, harness.instanceId, resolve(check.checkId, false));
            expect(failed.pilotCheckFall).toBeUndefined();
            expect(failed.shookOffSwarm).toBeUndefined();
            expect(resolveFalling).not.toHaveBeenCalled();

            const passed = await service.prepareCommand(harness.force, harness.instanceId, resolve(check.checkId, true));
            expect(await settle(harness, passed)).toBeTrue();
            expect(shakeOff).toHaveBeenCalledOnceWith(harness.member, { kind: 'jump', jumpMp: 1, waterDepth: 0 });
            expect(conditions(harness)).toEqual([]);
        });

        for (const passed of [true, false]) {
        it(`${passed ? 'throws the infantry off' : 'keeps the infantry on'} with the jump roll rolled at the end of the phase`,
            async () => {
            const harness = swarmedHarness(`unit:automation:shake-off-phase-${passed}`);
            expect(harness.fixture.instance.dispatch(jump).accepted).toBeTrue();
            spyOn(Math, 'random').and.returnValue(passed ? 0.99 : 0);
            const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });
            // Failing it is no fall, so it takes no other fall roll down with it.
            const [row] = resolveChecksAutomation.calls.mostRecent().args[1];
            expect(row).toEqual(jasmine.objectContaining({ failureOutcome: 'Infantry holds on' }));
            expect(row.failureGroup).toBeUndefined();
            expect(prepared.phaseBoundary?.fall).toBeNull();

            expect(await service.settleBeforeCommand(harness.force, harness.instanceId, prepared, harness.dispatch))
                .not.toBeNull();
            expect(shakeOff.calls.allArgs()).toEqual(passed
                ? [[harness.member, { kind: 'jump', jumpMp: 1, waterDepth: 0 }]] : []);
            expect(conditions(harness)).toEqual(passed ? [] : ['swarmed']);
        });
        }

        it("tells the 'Mech's jump of the swarming infantry's magnetic claws", async () => {
            const harness = swarmedHarness('unit:automation:shake-off-claws');
            removalModifier.and.returnValue(1);
            expect((await service.prepareCommand(harness.force, harness.instanceId, jump)).command)
                .toEqual({ ...jump, swarmerMagneticClaws: true });
            removalModifier.and.returnValue(0);
            expect((await service.prepareCommand(harness.force, harness.instanceId, jump)).command).toEqual(jump);
        });

        it("throws the infantry off a swarmed 'Mech that falls, into the water it fell in", async () => {
            const harness = swarmedHarness('unit:automation:swarm-fall');
            expect(harness.fixture.instance.dispatch(jump).accepted).toBeTrue();
            expect(harness.fixture.instance.dispatch({
                type: 'replace-turn-state',
                turn: { ...harness.fixture.instance.query().turnState(), cover: 'underwater-depth-1' },
            }).accepted).toBeTrue();
            const check = harness.fixture.instance.query().mekPilotChecks()
                .find(candidate => candidate.source.triggerKind === 'jump-into-water')!;

            const fell = await service.prepareCommand(harness.force, harness.instanceId, resolve(check.checkId, false));
            expect(fell.pilotCheckFall).toBeDefined();
            expect(await settle(harness, fell)).toBeTrue();
            expect(shakeOff).toHaveBeenCalledOnceWith(harness.member, { kind: 'fall', waterDepth: 1 });
            expect(conditions(harness)).toEqual(['prone']);
        });

        it("drops a swarmed 'Mech prone hard: a passed roll, magnetic claws +1, falls and throws the infantry off",
            async () => {
            const harness = swarmedHarness('unit:automation:drop-prone');
            const target = pilotingTarget(harness) + 1;
            choose.and.resolveTo('hard');
            removalModifier.and.returnValue(1);
            spyOn(Math, 'random').and.returnValue(0.99);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
                type: 'set-condition', condition: 'prone', active: true,
            });
            expect(removalModifier).toHaveBeenCalledOnceWith(harness.member);
            expect(resolveChecksAutomation.calls.mostRecent().args[1])
                .toEqual([jasmine.objectContaining({ targetNumber: target, failureOutcome: 'Infantry holds on' })]);
            expect(prepared.pilotCheckFall).toBeDefined();
            expect(await settle(harness, prepared)).toBeTrue();
            expect(shakeOff).toHaveBeenCalledOnceWith(harness.member, { kind: 'fall', waterDepth: 0 });
            expect(conditions(harness)).toEqual(['prone']);
        });

        for (const choice of ['prone', 'failed'] as const) {
        it(`goes prone with the infantry still on when the ${choice === 'prone' ? 'player just goes prone' : 'roll fails'}`,
            async () => {
            const harness = swarmedHarness(`unit:automation:drop-prone-${choice}`);
            choose.and.resolveTo(choice === 'prone' ? 'prone' : 'hard');
            spyOn(Math, 'random').and.returnValue(0);

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
                type: 'set-condition', condition: 'prone', active: true,
            });
            expect(resolveChecksAutomation).toHaveBeenCalledTimes(choice === 'prone' ? 0 : 1);
            expect(prepared.pilotCheckFall).toBeUndefined();
            expect(await settle(harness, prepared)).toBeTrue();
            expect(shakeOff).not.toHaveBeenCalled();
            expect(conditions(harness)).toEqual(['prone', 'swarmed']);
        });
        }

        it("drowns the infantry when a swarmed 'Mech wades into Depth 2 water, unless it holds on with UMU MP",
            async () => {
            const harness = swarmedHarness('unit:automation:swarm-deep-water');
            const wade = (depth: 1 | 2 | 3): PreparedDirectMekAutomationCommand => Object.freeze({
                command: {
                    type: 'replace-turn-state' as const,
                    turn: { ...harness.fixture.instance.query().turnState(), cover: `underwater-depth-${depth}` as const },
                },
            });
            expect(await settle(harness, wade(1))).toBeTrue();
            expect(shakeOff).not.toHaveBeenCalled();
            shakeOff.and.returnValue(false);
            expect(await settle(harness, wade(2))).toBeTrue();
            expect(shakeOff).toHaveBeenCalledOnceWith(harness.member, { kind: 'deep-water', waterDepth: 2 });
            expect(conditions(harness)).toEqual(['swarmed']);
            // Going deeper is not entering deep water again.
            expect(await settle(harness, wade(3))).toBeTrue();
            expect(shakeOff).toHaveBeenCalledTimes(1);
            shakeOff.and.returnValue(true);
            expect(await settle(harness, wade(1))).toBeTrue();
            expect(await settle(harness, wade(3))).toBeTrue();
            expect(shakeOff.calls.mostRecent().args).toEqual([harness.member, { kind: 'deep-water', waterDepth: 3 }]);
            expect(conditions(harness)).toEqual([]);
        });
    });

    it('keeps pending combat uncommitted when the phase PSR review is cancelled', async () => {
        const harness = createHarness('total-warfare');
        const slot = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: slot.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        const phaseCommand: CBTUnitCommand = {
            type: 'end-phase',

        };
        const revisionBefore = harness.fixture.instance.query().stateRevision;
        const pendingBefore = harness.fixture.instance.query().hasPendingCombat();
        expect(pendingBefore).toBeTrue();
        resolveChecksAutomation.and.callFake(async (
            key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => key === 'pilotSkillCheck'
            ? null
            : resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups));

        const prepared = await service.prepareCommand(
            harness.force,
            harness.instanceId,
            phaseCommand,
        );

        expect(prepared.cancelled).toBeTrue();
        expect(harness.fixture.instance.query().stateRevision).toBe(revisionBefore);
        expect(harness.fixture.instance.query().hasPendingCombat()).toBeTrue();
        expect(harness.fixture.instance.query().mekPilotChecks()).toEqual([]);
        expect(resolveChecksAutomation).toHaveBeenCalledWith(
            'pilotSkillCheck',
            jasmine.any(Array),
            jasmine.objectContaining({ title: 'Piloting Skill Rolls' }),
        );
    });

    it('resolves a post-fall seatbelt check from the damaged runtime before ending the phase', async () => {
        const harness = createHarness('total-warfare');
        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        const actuator = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: actuator.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);

        const prepared = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            prepared,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(resolveChecksAutomation.calls.allArgs()
            .flatMap(args => args[1] as readonly { readonly label: string }[]))
            .toContain(jasmine.objectContaining({
                label: 'Seatbelt check · Falling',
                description: 'Reason: Falling. Avoid pilot damage.',
                failedLabel: 'PILOT HIT',
            }));
        expect(harness.fixture.instance.query().crewState(pilotId).wounds).toBe(1);
        expect(harness.fixture.instance.query().hasCondition('prone')).toBeTrue();
        expect(harness.fixture.instance.dispatch(settled!.command).accepted).toBeTrue();
    });

    it('resumes a closed post-fall check without applying the fall damage twice', async () => {
        const harness = createHarness('total-warfare');
        const actuator = [...harness.fixture.index.slots.values()].find(candidate =>
            harness.fixture.index.locations.get(candidate.locationId)?.code === 'LL'
            && candidate.componentIds.some(componentId => {
                const component = harness.fixture.index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === 'Foot Actuator';
            }))!;
        expect(harness.fixture.instance.dispatch({
            type: 'hit-critical',

            slotId: actuator.id,
            hits: 1,
            target: 'pending',
        }).accepted).toBeTrue();
        const durability = () => [...harness.fixture.index.locations.values()]
            .reduce((total, location) => total
                + harness.fixture.instance.query().remainingInternal(location.id)
                + location.armorFaceIds.reduce((armor, faceId) =>
                    armor + harness.fixture.instance.query().remainingArmor(faceId), 0), 0);
        const beforeFall = durability();
        let seatbeltAttempts = 0;
        resolveChecksAutomation.and.callFake(async (
            key: string,
            checks: Parameters<typeof resolveAutomationChecksAutomatically>[0],
            options: { readonly initiallyFailedGroups?: ReadonlySet<string> },
        ) => {
            if (key === 'pilotHitsAndConsciousnessCheck'
                && checks.some(check => check.label === 'Seatbelt check · Falling')
                && seatbeltAttempts++ === 0) return null;
            return resolveAutomationChecksAutomatically(checks, options.initiallyFailedGroups);
        });
        spyOn(Math, 'random').and.returnValue(0);

        const first = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        expect(await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            first,
            harness.dispatch,
        )).toBeNull();
        const afterClosedCheck = durability();
        expect(afterClosedCheck).toBeLessThan(beforeFall);
        expect(harness.fixture.instance.query().turnState().pendingFallConsequences)
            .toEqual(jasmine.objectContaining({
                stage: 'seatbelts',
                totalDamage: jasmine.any(Number),
            }));

        const retry = await service.prepareCommand(harness.force, harness.instanceId, {
            type: 'end-phase',

        });
        const settled = await service.settleBeforeCommand(
            harness.force,
            harness.instanceId,
            retry,
            harness.dispatch,
        );

        expect(settled).not.toBeNull();
        expect(seatbeltAttempts).toBe(2);
        expect(durability()).toBe(afterClosedCheck);
        expect(harness.fixture.instance.query().turnState().pendingFallConsequences)
            .toBeUndefined();
        expect(harness.fixture.instance.dispatch(settled!.command).accepted).toBeTrue();
    });

    it('adds pilot damage without rerolling consciousness for an already-unconscious crew member', async () => {
        const harness = createHarness('total-warfare');
        const pilotId = [...harness.fixture.index.crewPositions.keys()][0]!;
        expect(harness.fixture.instance.dispatch({
            type: 'set-crew-state',

            positionId: pilotId,
            wounds: 1,
            unconscious: true,
            ejected: false,
        }).accepted).toBeTrue();
        const command = explosiveCriticalCommand(harness.fixture);
        const before = harness.snapshot();
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);

        expect(await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        )).toBeTrue();
        expect(harness.fixture.instance.query().crewState(pilotId)).toEqual(jasmine.objectContaining({
            wounds: 3,
            unconscious: true,
        }));
    });

    for (const { mode, target, status } of [
        { mode: 'no', target: 'pending', status: 'pending' },
        { mode: 'yes', target: 'pending', status: 'success' },
        { mode: 'ask', target: 'committed', status: 'failed' },
    ] as const) {
        it(`closes the phase after right torso and arm loss with Core piloting checks set to ${mode}`, async () => {
            const harness = createHarness('core-2026');
            const { instance } = harness.fixture;
            const torso = mekLocationId('RT')!;
            automationModes['pilotSkillCheck'] = mode;
            if (mode === 'no') resolveChecksAutomation.and.resolveTo([]);
            else spyOn(Math, 'random').and.returnValue(d6Random(status === 'success' ? 6 : 1));
            expect(instance.dispatch({
                type: 'damage-internal', locationId: torso, amount: instance.query().remainingInternal(torso), target,
            }).changed).toBeTrue();
            expect(instance.query().hasPendingPhaseChanges()).toBeTrue();

            const prepared = await service.prepareCommand(harness.force, harness.instanceId, { type: 'end-phase' });
            const settled = await service.settleBeforeCommand(harness.force, harness.instanceId, prepared, harness.dispatch);
            expect(settled).not.toBeNull();
            expect(instance.dispatch(settled!.command).accepted).toBeTrue();

            const query = instance.query();
            expect(query.locationStatus(torso)).toBe('destroyed');
            expect(query.locationStatus(mekLocationId('RA')!)).toBe('destroyed');
            expect(query.hasPendingCombat()).toBeFalse();
            expect(query.hasPendingPhaseChanges()).toBeFalse();
            expect(query.mekRuleCheck(MEK_TORSO_CRIPPLING_RULE_CHECK_KEY)?.status).toBe(status);
            expect(query.hasCondition('crippled')).toBe(status === 'failed');
            const events = resolveChecksAutomation.calls.allArgs()
                .filter(args => args[0] === 'pilotSkillCheck')
                .flatMap(args => args[1] as readonly { readonly label: string }[]);
            expect(events).toContain(jasmine.objectContaining({ label: 'Crippling Destruction Check' }));
        });
    }

    it('skips a destroyed-location critical chance when no explosive slot remains', async () => {
        const harness = createHarness();
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => candidate.code === 'LL')!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-internal',

            locationId: location.id,
            amount: harness.fixture.instance.query().remainingInternal(location.id, 'committed'),
            target: 'committed',
        };
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();

        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('criticalHitChanceCheck');
    });

    it('does not queue rules-generated critical chances when automation is disabled', async () => {
        const harness = createHarness();
        automationModes['criticalHitChanceCheck'] = 'no';
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => harness.fixture.instance.query().mekCriticalRollProfile(
                candidate.id,
                'committed',
            ).validRolls.length > 0)!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-internal',
            locationId: location.id,
            amount: 1,
            target: 'committed',
        };
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();

        expect(await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        )).toBeTrue();

        expect(harness.fixture.instance.query().turnState().pendingCriticalEvents)
            .toBeUndefined();
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('criticalHitChanceCheck');
    });

    it('lets the player roll the critical chance when automation asks', async () => {
        const harness = createHarness();
        automationModes['criticalHitChanceCheck'] = 'ask';
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => harness.fixture.instance.query().mekCriticalRollProfile(
                candidate.id,
                'committed',
            ).validRolls.length > 0)!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-internal',
            locationId: location.id,
            amount: 1,
            target: 'committed',
        };
        const random = spyOn(Math, 'random').and.returnValue(0);
        // The player closes the dialog without rolling.
        createDialog.and.returnValue({ closed: of(undefined) });
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);

        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        expect(random).not.toHaveBeenCalled();
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('criticalHitChanceCheck');
        const pending = harness.fixture.instance.query().turnState().pendingCriticalEvents?.[0];
        expect(pending).toEqual(jasmine.objectContaining({ type: 'critical-chance', locationId: location.id }));
        expect(pending?.type === 'critical-chance' && pending.roll).toBeUndefined();
        expect(projectRuntimeUnitNotifications(harness.snapshot(), {
            pilotSkillCheck: 'ask',
            pilotHitsAndConsciousnessCheck: 'ask',
            heatAndDissipationResolution: 'yes',
            heatEffectsCheck: 'ask',
        })?.pendingEvents).toContain(jasmine.objectContaining({
            kind: 'critical-chance',
            tooltip: [jasmine.objectContaining({ value: 'Roll pending' })],
        }));

        // Reopened from the badge, the player's own result becomes the owed critical hits,
        // whose slots the player rolls as well: the first is applied, the second dialog closed.
        const slotRolls: Pick<MekCriticalSlotRollDialogData, 'remainingHits'>[] = [];
        createDialog.and.callFake((component: unknown, config: { readonly data: unknown }) => {
            if (component === MekCriticalChanceDialogComponent) {
                return { closed: of({ kind: 'critical-hits', count: 2 }) };
            }
            const data = config.data as MekCriticalSlotRollDialogData;
            slotRolls.push({ remainingHits: data.remainingHits });
            const dice = data.roll();
            expect(data.describe(dice)).toEqual(jasmine.objectContaining({ applies: true }));
            expect(data.slots[data.describe(dice)!.slotNumber - 1]?.option).toBeDefined();
            return { closed: of(slotRolls.length === 1 ? dice : undefined) };
        });
        expect(await service.resumePendingAutomation(
            harness.force,
            harness.instanceId,
            harness.dispatch,
            true,
        )).toBeFalse();

        expect(slotRolls).toEqual([{ remainingHits: 2 }, { remainingHits: 1 }]);
        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .not.toContain('criticalHitChanceCheck');
        const hit = harness.fixture.instance.query().turnState().pendingCriticalEvents?.[0];
        expect(hit).toEqual(jasmine.objectContaining({
            type: 'critical-hit',
            locationId: location.id,
            remainingHits: 1,
            caseIIDiscards: [false],
        }));
        expect(hit?.type === 'critical-hit' && hit.roll).toBeUndefined();
    });

    it('numbers the open critical check only while several are queued', async () => {
        const harness = createHarness();
        automationModes['criticalHitChanceCheck'] = 'ask';
        const locations = [...harness.fixture.index.locations.values()]
            .filter(candidate => harness.fixture.instance.query().mekCriticalRollProfile(
                candidate.id,
                'committed',
            ).validRolls.length > 0)
            .slice(0, 2);
        // Each dialog is closed, so the second hit's chance queues behind the first.
        createDialog.and.returnValue({ closed: of(undefined) });
        for (const location of locations) {
            const before = harness.snapshot();
            const command: CBTUnitCommand = {
                type: 'damage-internal',
                locationId: location.id,
                amount: 1,
                target: 'committed',
            };
            const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
            const result = harness.fixture.instance.dispatch(prepared.command);
            await service.afterCommand(
                harness.force,
                harness.instanceId,
                before,
                prepared,
                result,
                harness.dispatch,
            );
        }

        expect(createDialog.calls.allArgs().map(args => args[1].data.queuePosition)).toEqual([undefined, '1/2']);

        // Resumed, the first check resolves and the second counts on from it.
        createDialog.calls.reset();
        createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
        expect(await service.resumePendingAutomation(
            harness.force,
            harness.instanceId,
            harness.dispatch,
            true,
        )).toBeTrue();
        expect(createDialog.calls.allArgs().map(args => args[1].data.queuePosition)).toEqual(['1/2', '2/2']);
    });

    it('retains and resumes the exact critical chance when its review is closed', async () => {
        const harness = createHarness();
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => harness.fixture.instance.query().mekCriticalRollProfile(
                candidate.id,
                'committed',
            ).validRolls.length > 0)!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-internal',
            locationId: location.id,
            amount: 1,
            target: 'committed',
        };
        spyOn(Math, 'random').and.returnValue(0);
        resolveAutomation.and.callFake(async (
            key: string,
            events: readonly { readonly id: string }[],
        ) => key === 'criticalHitChanceCheck'
            ? null
            : new Set(events.map(event => event.id)));
        const prepared = await service.prepareCommand(harness.force, harness.instanceId, command);
        const result = harness.fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();

        await service.afterCommand(
            harness.force,
            harness.instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        const pending = harness.fixture.instance.query().turnState().pendingCriticalEvents?.[0];
        expect(pending).toEqual(jasmine.objectContaining({
            type: 'critical-chance',
            locationId: location.id,
            roll: [1, 1],
            result: 'none',
        }));
        const notification = projectRuntimeUnitNotifications(harness.snapshot(), {
            pilotSkillCheck: 'ask',
            pilotHitsAndConsciousnessCheck: 'ask',
            heatAndDissipationResolution: 'yes',
            heatEffectsCheck: 'ask',
        });
        expect(notification?.pendingEvents).toContain(jasmine.objectContaining({
            kind: 'critical-chance',
            count: 1,
        }));
        const firstReview = resolveAutomation.calls.allArgs()
            .find(args => args[0] === 'criticalHitChanceCheck');
        expect(firstReview?.[1][0].description).toBe('Rolled 1 + 1 = 2.');
        expect(firstReview?.[2]).toEqual(jasmine.objectContaining({
            manualResolution: false,
        }));

        // Turning automation off later must not discard work that was already
        // serialized while automation was active.
        automationModes['criticalHitChanceCheck'] = 'no';
        resolveAutomation.and.callFake(async (
            _key: string,
            events: readonly { readonly id: string }[],
        ) => new Set(events.map(event => event.id)));
        expect(await service.resumePendingAutomation(
            harness.force,
            harness.instanceId,
            harness.dispatch,
            true,
        )).toBeTrue();

        expect(harness.fixture.instance.query().turnState().pendingCriticalEvents).toBeUndefined();
        const reviews = resolveAutomation.calls.allArgs()
            .filter(args => args[0] === 'criticalHitChanceCheck');
        expect(reviews).toHaveSize(2);
        expect(reviews[1]?.[1]).toEqual(firstReview?.[1]);
        expect(reviews[1]?.[2]).toEqual(jasmine.objectContaining({
            interactive: true,
            manualResolution: true,
        }));
    });

    it('retains the exact critical slot roll when manual review is closed', async () => {
        const harness = createHarness();
        automationModes['criticalHitChanceCheck'] = 'no';
        const location = [...harness.fixture.index.locations.values()]
            .find(candidate => harness.fixture.instance.query().mekCriticalRollProfile(
                candidate.id,
                'committed',
            ).validRolls.length > 0)!;
        const turn = harness.fixture.instance.query().turnState();
        expect(harness.fixture.instance.dispatch({
            type: 'replace-turn-state',
            turn: {
                ...turn,
                pendingCriticalEvents: [{
                    type: 'critical-hit',
                    eventId: 'critical:manual-slot-review',
                    locationId: location.id,
                    target: 'committed',
                    remainingHits: 1,
                    caseIIDiscards: [false],
                }],
            },
        }).accepted).toBeTrue();
        spyOn(Math, 'random').and.returnValue(0);
        resolveAutomation.and.resolveTo(null);
        const criticalHits = () => [...harness.fixture.index.slots.values()].reduce(
            (total, slot) => total
                + harness.fixture.instance.query().criticalHits(slot.id, 'committed'),
            0,
        );
        const hitsBefore = criticalHits();

        expect(await service.resumePendingAutomation(
            harness.force,
            harness.instanceId,
            harness.dispatch,
            false,
        )).toBeFalse();

        const pending = harness.fixture.instance.query().turnState().pendingCriticalEvents?.[0];
        expect(pending).toEqual(jasmine.objectContaining({
            type: 'critical-hit',
            eventId: 'critical:manual-slot-review',
            remainingHits: 1,
            roll: jasmine.any(Array),
        }));
        const firstReview = resolveAutomation.calls.allArgs()
            .find(args => (args[1] as readonly { readonly event: string }[])[0]?.event
                === 'Critical Hit');
        expect(firstReview?.[2]).toEqual(jasmine.objectContaining({
            manualResolution: true,
        }));

        resolveAutomation.and.callFake(async (
            _key: string,
            events: readonly { readonly id: string }[],
        ) => new Set(events.map(event => event.id)));
        expect(await service.resumePendingAutomation(
            harness.force,
            harness.instanceId,
            harness.dispatch,
            true,
        )).toBeTrue();

        expect(harness.fixture.instance.query().turnState().pendingCriticalEvents).toBeUndefined();
        expect(criticalHits()).toBeGreaterThan(hitsBefore);
        const reviews = resolveAutomation.calls.allArgs()
            .filter(args => (args[1] as readonly { readonly event: string }[])[0]?.event
                === 'Critical Hit');
        expect(reviews).toHaveSize(2);
        expect(reviews[1]?.[1]).toEqual(reviews[0]?.[1]);
    });

    it('keeps child criticals interactive without overriding nested explosion modes', async () => {
        const instanceId = 'unit:automation:interactive-critical-chain';
        const fixture = createDirectExplosionRuntimeFixture('core-2026', {}, instanceId);
        const harness = createHarnessForFixture(fixture, 'core-2026', instanceId);
        automationModes['criticalHitChanceCheck'] = 'yes';
        const critical = explosiveCriticalCommand(fixture);
        if (critical.type !== 'apply-mek-critical-roll') {
            throw new Error('Expected an explosive critical-roll command');
        }
        const plan = fixture.instance.query().mekCriticalRoll(critical.locationId, critical.results, critical.target);
        if (plan.kind !== 'applied') throw new Error('Expected an applicable critical slot');
        expect(fixture.instance.dispatch({
            type: 'replace-turn-state',
            turn: {
                ...fixture.instance.query().turnState(),
                pendingCriticalEvents: [{
                    type: 'critical-hit',
                    eventId: 'critical:interactive-chain',
                    locationId: critical.locationId,
                    target: critical.target,
                    remainingHits: 1,
                    caseIIDiscards: [false],
                    roll: critical.results, rolledSlotId: plan.slotId,
                }],
            },
        }).accepted).toBeTrue();
        resolveAutomation.and.callFake(async (
            _key: string,
            events: readonly { readonly id: string; readonly event: string }[],
        ) => events[0]?.event === 'Critical Hit Chance'
            ? null
            : new Set(events.map(event => event.id)));
        let dispatch: CBTForceUnitCommandDispatch;
        dispatch = async (command, automate = true) => {
            const before = harness.snapshot();
            const prepared: PreparedDirectMekAutomationCommand = automate
                ? await service.prepareCommand(harness.force, instanceId, command)
                : { command };
            if (prepared.cancelled) throw new Error('Unexpected nested automation cancellation');
            const result = fixture.instance.dispatch(prepared.command);
            if (automate) {
                await service.afterCommand(
                    harness.force,
                    instanceId,
                    before,
                    prepared,
                    result,
                    dispatch,
                );
            }
            return result;
        };

        expect(await service.resumePendingAutomation(
            harness.force,
            instanceId,
            dispatch,
            true,
        )).toBeFalse();

        expect(fixture.instance.query().turnState().pendingCriticalEvents?.[0])
            .toEqual(jasmine.objectContaining({ type: 'critical-chance' }));
        const childChance = resolveAutomation.calls.allArgs().find(args =>
            (args[1] as readonly { readonly event: string }[])[0]?.event
                === 'Critical Hit Chance');
        expect(childChance?.[2]).toEqual(jasmine.objectContaining({
            interactive: true,
        }));
        const internalExplosion = resolveAutomation.calls.allArgs().find(args =>
            args[0] === 'internalExplosionsCheck');
        expect((internalExplosion?.[2] as { readonly interactive?: boolean } | undefined)
            ?.interactive).toBeUndefined();
        const consciousness = resolveChecksAutomation.calls.allArgs().find(args =>
            args[0] === 'pilotHitsAndConsciousnessCheck');
        expect(consciousness?.[2]).toEqual(jasmine.objectContaining({
            interactive: false,
        }));
    });

    describe('Rakshasa MDG-2A ammunition explosions', () => {
        const uuid = asUnitUuid('019f583e-c8a5-7f90-9ca3-db816664511f');
        let entity: ReturnType<typeof parseMtf>;
        let armoredEntity: ReturnType<typeof parseMtf>;
        let armoredShoulder: ReturnType<typeof parseMtf>;
        let kitRakshasa: ReturnType<typeof parseMtf>;

        beforeAll(async () => {
            const [mtf, equipment] = await Promise.all([
                fetch(`/online-assets/generated/units/${uuid}.mtf`).then(response => response.text()),
                fetch('/online-assets/static/equipment.json').then(response => response.json()),
            ]);
            const registry = buildEquipmentRegistry(equipment);
            entity = parseMtf(mtf, new ParseContext('Rakshasa MDG-2A.mtf', registry));
            kitRakshasa = parseMtf(mtf, new ParseContext('Rakshasa with RISC kit.mtf', registry));
            kitRakshasa.hasRiscHeatSinkOverrideKit.set(true);
            // Replace the six-slot rotary cannon and the following Endo Steel slot with an armored Gauss rifle.
            const gauss = mtf.replaceAll('\r', '').replace('Rotary AC/5, Left Arm', 'Gauss Rifle, Left Arm')
                .replace(/(?:ISRotaryAC5\n){6}IS Endo Steel\n/, 'ISGaussRifle (ARMORED)\n'.repeat(7));
            armoredShoulder = parseMtf(mtf.replaceAll('\r', '').replace('Left Arm:\nShoulder', 'Left Arm:\nShoulder (ARMORED)'),
                new ParseContext('Armored shoulder.mtf', registry));
            armoredEntity = parseMtf(gauss, new ParseContext('Armored Gauss.mtf', registry));
        });

        async function rakshasaHarness(ruleset: 'core-2026' | 'total-warfare', design = entity, saved?: SerializedCBTUnitV2) {
            const instanceId = 'rakshasa';
            const options = { profileId: 'pristine', deployment: { id: 'default' }, scenario: { id: 'megamek', ruleset, options: { hotLoadedAmmo: true } } } as const;
            const identity = asUnitUuid(design.uuid()!);
            const instance = saved ? await restoreMekUnit(saved, design, identity, options)
                : await createMekUnit({ uuid: identity, instanceId }, design, identity, options);
            return createHarnessForFixture({ entity: design, index: instance.getIndex(), instance, identity }, ruleset, instanceId);
        }

        type Rakshasa = Awaited<ReturnType<typeof rakshasaHarness>>;
        const ltId = mekLocationId('LT')!;

        function storeForce(h: Rakshasa): string {
            return JSON.stringify(encodeForceForStorage(forceWithUnit(h.fixture.instance.serialize(), 'saved-game', 'Rakshasa')));
        }

        function reloadForce(h: Rakshasa, file: string) {
            const unit = decodeForceFromStorage(JSON.parse(file)).cbt!.units[0]!.unit as SerializedCBTUnitV2;
            return rakshasaHarness(h.snapshot().ruleset, h.fixture.entity, unit);
        }

        async function emptyKit(ruleset: 'core-2026' | 'total-warfare', heat: number,
            design = createDirectExplosionRuntimeFixture(ruleset).entity) {
            design.hasRiscHeatSinkOverrideKit.set(true);
            const h = await rakshasaHarness(ruleset, design);
            const unit = h.fixture.instance;
            const bins = [...h.fixture.index.components.values()].filter(c => c.mount?.equipment instanceof AmmoEquipment);
            expect(bins.length).toBeGreaterThan(0);
            for (const { id } of bins) {
                unit.dispatch({ type: 'configure-ammo-source', componentId: id,
                    munitionKey: unit.query().ammoLoadout(id).munitionKey, remaining: 0 });
                expect(unit.query().remainingAmmo(id)).toBe(0);
            }
            unit.dispatch({ type: 'set-heat', heat });
            automationModes['heatAndDissipationResolution'] = 'no';
            return h;
        }

        function kitForce(h: Rakshasa, file?: string) {
            const first = h.fixture.instance.serialize();
            const second = { ...first, instanceId: 'wingman' };
            const units = [first, second];
            const base = forceWithUnit(first, 'kit-force', 'Two RISC kits');
            const initial = { ...base, personnel: personnelForUnits(units), cbt: { ...base.cbt!,
                units: units.map(unit => ({ instanceId: unit.instanceId, stateRevision: unit.stateRevision, unit })),
                roster: { groups: [{ ...base.cbt!.roster.groups[0]!, members: units.map((unit, order) => ({ instanceId: unit.instanceId, order })) }] },
            } };
            const data = { getFactionById: () => null, getEraById: () => null,
                getUnitByUuid: () => ({ uuid: h.fixture.identity, name: 'Kit test', chassis: 'Kit test', model: '', entityType: 'Mek' }),
            } as unknown as DataService;
            const services = new Map<unknown, unknown>([
                [CBTUnitService, { restore: async (unit: SerializedCBTUnitV2) => ({
                    unit: await restoreMekUnit(unit, h.fixture.entity, h.fixture.identity, { profileId: 'pristine', deployment: { id: 'default' },
                        scenario: { id: 'megamek', ruleset: h.snapshot().ruleset } }), warnings: [] }) }],
                [DirectMekAutomationService, service], [OptionsService, TestBed.inject(OptionsService)],
                [LoggerService, { error: jasmine.createSpy(), warn: jasmine.createSpy() }],
                [ToastService, { showToast: jasmine.createSpy() }],
            ]);
            return CBTForce.deserialize(file ? decodeForceFromStorage(JSON.parse(file)) as SerializedCBTForce : initial,
                data, { get: (token: unknown) => services.get(token) ?? null } as Injector);
        }

        function setOneShot(h: Rakshasa) {
            const slots = [...h.fixture.index.slots.values()].filter(slot => slot.locationId === ltId);
            const bin = slots.find(slot => slot.slotIndex === 3)!;
            const engine = slots.find(slot => slot.slotIndex === 0)!;
            const ammo = bin.componentIds[0]!;
            const unit = h.fixture.instance;
            expect(unit.dispatch({ type: 'configure-ammo-source', componentId: ammo,
                munitionKey: unit.query().ammoLoadout(ammo).munitionKey, remaining: 1 }).changed).toBeTrue();
            return { bin, engine };
        }


        it('restores the TW automatic fall from its facing notice with the same facing and damage groups', async () => {
            const h = await emptyKit('total-warfare', 26, kitRakshasa);
            automationModes['fallingCheck'] = 'yes';
            automationModes['pilotHitsAndConsciousnessCheck'] = 'no';
            automationModes['criticalHitChanceCheck'] = 'no';
            const random = spyOn(Math, 'random').and.returnValue(d6Random(3));
            resolveFalling.and.callThrough();
            let current = h, atNotice = '', afterNotice = '', shutdownPsrs = 0;
            resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => checks.map(check => {
                const shutdownPsr = check.description === 'Involuntary shutdown.';
                if (shutdownPsr) shutdownPsrs++;
                const failed = check.label === 'Shutdown' || shutdownPsr;
                return { id: check.id, outcome: failed ? 'failed' : 'success', dice: failed ? [1, 1] : [6, 6] };
            }));
            const facings: number[] = [];
            createDialog.and.callFake((_component: unknown, options: { data: { orientation: { roll: number } } }) => {
                facings.push(options.data.orientation.roll);
                const turn = current.fixture.instance.query().turnState();
                expect(turn.pendingFallConsequences?.noticeRoll).toBe(3);
                expect(turn.weaponAttack?.hits.flatMap(hit => 'damage' in hit ? [hit.damage] : [])).toEqual([5, 3]);
                if (!atNotice) atNotice = storeForce(current);
                return { closed: of(undefined) };
            });
            const armor = () => [...current.fixture.index.armorFaces.keys()]
                .map(face => current.fixture.instance.query().remainingArmor(face, 'committed'));
            const before = armor();
            const end = { type: 'end-turn', policy: 'automatic' } as const;
            await gameDispatcher(h, command => {
                if (command.type === 'set-pending-fall-consequences' && command.pending?.stage === 'damage'
                    && command.pending.noticeRoll === undefined) afterNotice = storeForce(h);
            }).dispatch(h.instanceId, end);
            const expected = armor();
            expect(before.reduce((sum, points, i) => sum + points - expected[i]!, 0)).toBe(8);
            random.and.returnValue(d6Random(6));
            for (const file of [atNotice, afterNotice]) {
                expect(file).toBeTruthy();
                current = await reloadForce(h, file);
                expect((await gameDispatcher(current).dispatch(current.instanceId, end)).accepted).toBeTrue();
                expect(armor()).toEqual(expected);
                expect(current.fixture.instance.query().turnState().turnCounter).toBe(1);
            }
            expect(facings).toEqual([3, 3]);
            expect(resolveFalling).toHaveBeenCalledTimes(1);
            expect(shutdownPsrs).toBe(1);
        });

        // Resuming also resolves the 20+ damage piloting roll. Keep fall damage out of the saved-hit assertions.
        function passPilotChecks() {
            resolveChecksAutomation.withArgs('pilotSkillCheck', jasmine.any(Array), jasmine.anything())
                .and.callFake(async (_key: string, checks: readonly AutomationCheck[]) =>
                    checks.map(check => ({ id: check.id, outcome: 'success', dice: [6, 6], automatic: false })));
        }

        async function resumeSaved(h: Rakshasa, file: string) {
            expect(file).withContext('the tested checkpoint was reached').toBeTruthy();
            const restored = await reloadForce(h, file);
            const dispatcher = gameDispatcher(restored);
            expect(await dispatcher.resolvePendingAutomation(restored.instanceId)).toBeTrue();
            expect(await dispatcher.resolvePendingAutomation(restored.instanceId)).toBeTrue();
            return restored;
        }

        for (const ruleset of ['core-2026', 'total-warfare'] as const) {

            it(`keeps a cancelled head injury review across reload and applies the hit only once in ${ruleset}`, async () => {
                const h = await rakshasaHarness(ruleset);
                const pilot = h.snapshot().crewAssignment.positions[0]!.positionId;
                const head = h.fixture.index.locations.get(mekLocationId('HD')!)!;
                const faceId = head.armorFaceIds[0]!;
                const before = h.fixture.instance.query().remainingArmor(faceId, 'preview');
                resolveAutomation.and.returnValue(null);
                await gameDispatcher(h).dispatch(h.instanceId, { type: 'damage-armor', faceId, amount: 2, target: 'pending' });
                expect(h.fixture.instance.query().crewState(pilot).wounds).toBe(0);
                expect(h.fixture.instance.snapshot().turn.weaponAttack?.headHits).toBe(1);
                resolveAutomation.and.callFake(async (_key: string, events: readonly { id: string }[]) =>
                    new Set(events.map(event => event.id)));
                spyOn(Math, 'random').and.returnValue(d6Random(6));
                const restored = await resumeSaved(h, storeForce(h));
                const query = restored.fixture.instance.query();
                expect(query.remainingArmor(faceId, 'preview')).toBe(before - 2);
                expect(query.crewState(pilot).wounds).toBe(1);
                expect(query.turnState().weaponAttack).toBeUndefined();
                const saved = await reloadForce(restored, storeForce(restored));
                expect(saved.fixture.instance.snapshot().turn.consciousnessRollsDue ?? [])
                    .toEqual(ruleset === 'core-2026' ? [pilot] : []);
            });

            it(`finishes a committed volley when the armor already has pending damage in ${ruleset}`, async () => {
                passPilotChecks();
                const h = await rakshasaHarness(ruleset);
                const ra = mekLocationId('RA')!, rl = mekLocationId('RL')!;
                const face = (location: typeof ra) => [...h.fixture.index.armorFaces.values()].find(f => f.locationId === location && f.face === 'front')!.id;
                const q = () => h.fixture.instance.query();
                h.fixture.instance.dispatch({ type: 'damage-armor', faceId: face(ra), target: 'pending', amount: 20 });
                const before = q().remainingArmor(face(rl), 'committed');
                automationModes['criticalHitChanceCheck'] = 'no';
                const groups = ['RA', 'RL'].map(location => ({ location, rear: false, arc: 'front' as const,
                    damage: 5, throughArmorCritical: false, source: { kind: 'weapon' as const, types: ['DE' as const] } }));
                let file = '';
                await gameDispatcher(h, cmd => { if (!file && cmd.type === 'damage-armor') file = storeForce(h); })
                    .applyWeaponHits(h.instanceId, { family: 'mek', groups }, 'committed');
                const restored = await resumeSaved(h, file);
                for (const run of [h, restored]) {
                    const query = run.fixture.instance.query();
                    expect(query.remainingArmor(face(ra), 'preview')).toBe(0);
                    expect(query.remainingInternal(ra, 'committed')).toBe(8);
                    expect(query.remainingArmor(face(rl), 'committed')).toBe(before - 5);
                    expect(query.turnState().weaponAttack).toBeUndefined();
                }
            });

            it(`saves the direct damage, chance and underwater breach together in ${ruleset}`, async () => {
                passPilotChecks();
                const h = await rakshasaHarness(ruleset);
                const unit = h.fixture.instance;
                const front = [...h.fixture.index.armorFaces.values()].find(f => f.locationId === ltId && f.face === 'front')!;
                unit.dispatch({ type: 'damage-armor', faceId: front.id, amount: unit.query().remainingArmor(front.id), target: 'committed' });
                unit.dispatch({ type: 'replace-turn-state', turn: { ...unit.query().turnState(), cover: 'underwater-depth-2' } });
                automationModes['criticalHitChanceCheck'] = 'ask';
                automationModes['breachAndFloodCheck'] = 'yes';
                createDialog.and.returnValue({ closed: of(undefined) });
                let file = '';
                const game = gameDispatcher(h, cmd => { if (cmd.type === 'damage-internal') file = storeForce(h); });
                await game.dispatch(h.instanceId, { type: 'damage-internal', locationId: ltId, target: 'pending', amount: 17 });
                expect(file).toBe('');
                expect(unit.query().turnState().pendingCriticalEvents).toBeUndefined();
                await game.dispatch(h.instanceId, { type: 'damage-internal', locationId: ltId, target: 'pending', amount: 1 });
                expect(unit.query().turnState().pendingCriticalEvents?.map(e => e.type)).toEqual(['critical-chance', 'breach']);
                createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
                const restored = await resumeSaved(h, file);
                const q = restored.fixture.instance.query();
                expect(q.remainingInternal(ltId, 'preview')).toBe(15);
                expect(q.locationCondition(ltId, 'flooded', 'preview')).toBe(1);
            });

            for (const mode of ['ask', 'yes'] as const) {
                it(`retains the chance at the initial damage edit and the next attack group in ${ruleset} (${mode})`, async () => {
                    const h = await rakshasaHarness(ruleset);
                    const { bin } = setOneShot(h);
                    const armor = [...h.fixture.index.armorFaces.values()];
                    const lt = armor.find(row => row.locationId === ltId && row.face === 'front')!;
                    const ra = armor.find(row => row.locationId === mekLocationId('RA') && row.face === 'front')!;
                    h.fixture.instance.dispatch({ type: 'damage-armor', faceId: lt.id,
                        amount: h.fixture.instance.query().remainingArmor(lt.id), target: 'committed' });
                    automationModes['criticalHitChanceCheck'] = mode;
                    resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) =>
                        checks.map(check => ({ id: check.id, outcome: 'success', dice: [6, 6] })));
                    let playing = h;
                    const marked = () => playing.fixture.instance.query().criticalHits(bin.id, 'preview');
                    spyOn(Math, 'random').and.callFake(() => {
                        const pending = playing.fixture.instance.query().turnState().pendingCriticalEvents?.[0];
                        if (pending?.type === 'critical-hit') {
                            const rolls = playing.fixture.instance.query().mekCriticalRollProfile(ltId, 'pending').validRolls;
                            return (rolls.findIndex(dice => dice[1] === 4) + 0.5) / rolls.length;
                        }
                        return marked() ? 0 : d6Random(4);
                    });
                    createDialog.and.callFake((component: unknown) => ({ closed: of(component === MekCriticalChanceDialogComponent
                        ? marked() ? { kind: 'none' } : { kind: 'critical-hits', count: 1 } : [1, 4]) }));
                    let initial = '', blast = '';
                    const dispatcher = gameDispatcher(h, cmd => {
                        if (!initial && cmd.type === 'damage-internal') initial = storeForce(h);
                        if (!blast && cmd.type === 'apply-mek-critical-roll' && cmd.applyExplosion) blast = storeForce(h);
                    });
                    const group = (location: string, damage: number) => ({ location, damage, rear: false, arc: 'front' as const,
                        throughArmorCritical: false, source: { kind: 'weapon' as const, types: ['DE' as const] } });
                    expect(await dispatcher.applyWeaponHits(h.instanceId, { family: 'mek', groups: [group('LT', 1), group('RA', 5)] }, 'pending')).toBeTrue();
                    const outcome = (unit: Rakshasa) => { const q = unit.fixture.instance.query(); return [
                        q.criticalHits(bin.id, 'preview'), q.remainingArmor(ra.id, 'preview'), q.remainingInternal(ltId, 'preview'),
                        q.crewState([...unit.fixture.index.crewPositions.keys()][0]!).wounds,
                    ]; };
                    expect(outcome(h)).toEqual([1, 16, 10, ruleset === 'core-2026' ? 1 : 2]);
                    for (const file of [initial, blast]) {
                        expect(file).toBeTruthy();
                        playing = await reloadForce(h, file);
                        const resumed = gameDispatcher(playing);
                        expect(await resumed.resolvePendingAutomation(playing.instanceId)).toBeTrue();
                        expect(await resumed.resolvePendingAutomation(playing.instanceId)).toBeTrue();
                        expect(outcome(playing)).toEqual(outcome(h));
                        expect(playing.fixture.instance.query().turnState().weaponAttack).toBeUndefined();
                    }
                    const cancelled = await reloadForce(h, initial);
                    const cancelGame = gameDispatcher(cancelled);
                    await cancelGame.dispatch(cancelled.instanceId, { type: 'cancel-pending' });
                    expect(await cancelGame.resolvePendingAutomation(cancelled.instanceId)).toBeTrue();
                    expect(outcome(cancelled)).toEqual([0, 21, 16, 0]);
                    expect(cancelled.fixture.instance.query().turnState().weaponAttack).toBeUndefined();
                });

                it(`consumes an armored blow-off in the same edit in ${ruleset} (${mode})`, async () => {
                    const h = await rakshasaHarness(ruleset, armoredShoulder);
                    const arm = mekLocationId('LA')!;
                    const shoulder = [...h.fixture.index.slots.values()].find(slot => slot.locationId === arm && slot.slotIndex === 0)!;
                    expect(shoulder.armored).toBeTrue();
                    automationModes['criticalHitChanceCheck'] = mode;
                    spyOn(Math, 'random').and.returnValue(d6Random(6));
                    createDialog.and.returnValue({ closed: of({ kind: 'blown-off' }) });
                    let file = '';
                    await gameDispatcher(h, cmd => { if (cmd.type === 'apply-mek-blow-off') file = storeForce(h); })
                        .dispatch(h.instanceId, { type: 'damage-internal', locationId: arm, amount: 1, target: 'pending' });
                    const restored = await resumeSaved(h, file);
                    for (const run of [h, restored]) {
                        const q = run.fixture.instance.query();
                        expect(q.criticalHits(shoulder.id, 'preview')).toBe(1);
                        expect(q.locationCondition(arm, 'blown-off', 'preview')).toBe(0);
                    }
                });

                for (const special of ['hot-load', 'prototype CASE'] as const) {
                    it(`preserves the reviewed ${special} dice in ${ruleset} (${mode})`, async () => {
                        const hot = special === 'hot-load';
                        const fixture = hot ? createDirectHotLoadedAmmoRuntimeFixture(true, ruleset)
                            : createDirectExplosionRuntimeFixture(ruleset, { protection: 'prototype' });
                        const h = await rakshasaHarness(ruleset, fixture.entity);
                        const weapon = fixture.equipmentComponent(hot ? 'Test Artemis Launcher' : 'Test Explosive Weapon').id;
                        const slot = [...h.fixture.index.slots.values()].find(row => row.componentIds.includes(weapon))!;
                        const loc = h.fixture.index.locations.get(slot.locationId)!;
                        const roll = diceForSlotIndex(loc.code, slot.slotIndex);
                        if (hot) {
                            const ammo = fixture.equipmentComponent('Test Artemis Ammo').id;
                            expect(h.fixture.instance.dispatch({ type: 'configure-ammo-source', componentId: ammo,
                                munitionKey: 'Test Artemis Ammo', remaining: 12, hotLoaded: true }).changed).toBeTrue();
                        }
                        automationModes['criticalHitChanceCheck'] = mode;
                        h.fixture.instance.dispatch({ type: 'replace-turn-state', turn: { ...h.fixture.instance.query().turnState(),
                            pendingCriticalEvents: [{ type: 'critical-hit', eventId: 'selected-slot', locationId: loc.id, target: 'pending',
                                remainingHits: 1, caseIIDiscards: [false], ...(mode === 'ask' && { manual: true }),
                                rolledSlotId: slot.id, roll }] } });
                        const random = spyOn(Math, 'random').and.returnValue(0);
                        const reviews: string[] = [];
                        let file = '';
                        resolveAutomation.and.callFake(async (key: string, events: AutomationReviewEvent[]) => {
                            if (key === 'internalExplosionsCheck') { reviews.push(events[0]!.description!); if (!file) file = storeForce(h); return null; }
                            return new Set(events.map(e => e.id));
                        });
                        await gameDispatcher(h).resolvePendingAutomation(h.instanceId);
                        random.and.returnValue(0.99);
                        const restored = await reloadForce(h, file);
                        await gameDispatcher(restored).resolvePendingAutomation(restored.instanceId);
                        expect(reviews.length).toBe(2);
                        expect(reviews[0]).toContain(hot ? '1 + 1' : 'CASE-P check: 1');
                        expect(reviews[1]).toBe(reviews[0]);
                    });
                }

                it(`retains the accepted heat explosion before and after the blast in ${ruleset} (${mode})`, async () => {
                    const h = await rakshasaHarness(ruleset);
                    const bins = [...h.fixture.index.slots.values()].filter(slot => slot.locationId === ltId && [3, 4, 5].includes(slot.slotIndex));
                    for (const bin of bins) {
                        const id = bin.componentIds[0]!;
                        h.fixture.instance.dispatch({ type: 'configure-ammo-source', componentId: id,
                            munitionKey: h.fixture.instance.query().ammoLoadout(id).munitionKey, remaining: 1 });
                    }
                    h.fixture.instance.dispatch({ type: 'set-heat', heat: 26 });
                    automationModes['criticalHitChanceCheck'] = mode;
                    automationModes['heatEffectsCheck'] = mode;
                    createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
                    spyOn(Math, 'random').and.returnValue(0);
                    resolveAutomation.and.callFake(async (key: string, es: AutomationReviewEvent[]) =>
                        new Set(key === 'heatAndDissipationResolution' ? [] : es.map(e => e.id)));
                    let appliedHeat = '', crew = '', blast = '', heatRolls = 0;
                    resolveChecksAutomation.and.callFake(async (key: string, checks: AutomationCheck[]) => {
                        if (checks.some(c => c.label === 'Consciousness check') && !crew) crew = storeForce(h);
                        return checks.map(check => {
                            const bin = check.failureChoices?.[0];
                            if (key === 'heatEffectsCheck' && bin) heatRolls++;
                            return { id: check.id, outcome: key === 'heatEffectsCheck' ? 'failed' : 'success', dice: [6, 6], ...(bin && { selectionId: bin.id }) };
                        });
                    });
                    const end = { type: 'end-turn', policy: 'automatic' } as const;
                    await gameDispatcher(h, cmd => {
                        if (cmd.type === 'set-heat' || cmd.type === 'apply-heat') appliedHeat = storeForce(h);
                        if (cmd.type === 'apply-mek-critical-roll' && cmd.applyExplosion) blast = storeForce(h);
                    }).dispatch(h.instanceId, end);
                    expect(heatRolls).toBe(1);
                    const outcome = (run: Rakshasa) => { const q = run.fixture.instance.query(); return [
                        ...bins.map(b => q.criticalHits(b.id, 'committed')), q.crewState([...run.fixture.index.crewPositions.keys()][0]!).wounds,
                        q.turnState().turnCounter, q.hasCondition('shutdown'), run.fixture.instance.snapshot().heat.current, q.turnState().endTurnCheckpoint,
                    ]; };
                    expect(outcome(h)).toEqual([1, 0, 0, ruleset === 'core-2026' ? 1 : 2, 1, true, 26, undefined]);
                    for (const file of [appliedHeat, crew, blast]) {
                        expect(file).toBeTruthy();
                        const restored = await reloadForce(h, file);
                        await gameDispatcher(restored).dispatch(restored.instanceId, end);
                        expect(outcome(restored)).toEqual(outcome(h));
                        expect(heatRolls).toBe(1);
                    }
                });
            }

            it(`keeps the second Mek’s accepted shutdown roll while the first review is open in ${ruleset}`, async () => {
                const h = await emptyKit(ruleset, 16);
                let force = await kitForce(h);
                const ids = [h.instanceId, 'wingman'];
                const turns = () => ids.map(id => force.getUnitSnapshot(id)!.state.turn.turnCounter);
                const marks = () => ids.map(id => {
                    const snapshot = force.getUnitSnapshot(id)!;
                    if (!hasMekRuntime(snapshot)) throw new Error('Expected Mek');
                    return engineSlots(h.fixture).map(slot => snapshot.query.criticalHits(slot.id, 'committed'));
                });
                automationModes['criticalHitChanceCheck'] = 'ask';
                let shutdownChecks = 0;
                resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => checks.map(check => {
                    expect(check.label).toBe('Shutdown');
                    return { id: check.id, dice: ++shutdownChecks <= 2 ? [1, 1] : [6, 6], outcome: 'success' };
                }));
                const random = spyOn(Math, 'random').and.returnValue(d6Random(5));
                let firstReview = '';
                const reviews: string[] = [];
                resolveAutomation.and.callFake(async (key: string, events: AutomationReviewEvent[]) => {
                    if (events[0]?.event === 'RISC Override Kit Malfunction') {
                        reviews.push(events[0].description!);
                        if (!firstReview) {
                            firstReview = JSON.stringify(encodeForceForStorage(await force.serializeForPersistence()));
                            return null;
                        }
                    }
                    return new Set(key === 'heatAndDissipationResolution' ? [] : events.map(e => e.id));
                });
                expect((await force.endTurnForAllUnits()).accepted).toBeFalse();
                expect(shutdownChecks).toBe(2);
                expect(JSON.parse(firstReview).units.map((u: { state: { t: { ha: unknown } } }) => u.state.t.ha))
                    .toEqual([{ malfunction: [5, 5] }, { malfunction: true }]);
                force = await kitForce(h, firstReview);
                random.and.returnValue(d6Random(1));
                expect((await force.endTurnForAllUnits()).accepted).toBeTrue();
                expect(shutdownChecks).toBe(2);
                expect(reviews.map(text => text.match(/rolled (\d \+ \d)/)?.[1])).toEqual(['5 + 5', '5 + 5', '1 + 1']);
                const final = JSON.stringify(encodeForceForStorage(await force.serializeForPersistence()));
                force = await kitForce(h, final);
                expect(turns()).toEqual([1, 1]);
                expect(marks()).toEqual([[1, 1, 1, 0, 0, 0], [1, 0, 0, 0, 0, 0]]);
            });

            it(`saves only the complete force reset when resuming staged turns in ${ruleset}`, async () => {
                const h = await emptyKit(ruleset, 16);
                const unit = h.fixture.instance;
                const id = engineSlots(h.fixture)[0]!.id;
                unit.dispatch({ type: 'hit-critical', slotId: id, hits: 1, target: 'committed' });
                unit.dispatch({ type: 'replace-turn-state', turn: { ...unit.query().turnState(), endTurnCheckpoint: 'heat-staged' } });
                const force = await kitForce(h);
                const ids = [h.instanceId, 'wingman'];
                const saved = JSON.stringify(encodeForceForStorage(await force.serializeForPersistence()));
                const restored = await kitForce(h, saved);
                const publications: number[][] = [];
                const subscription = restored.changed.subscribe(() => {
                    publications.push(ids.map(id => restored.getUnitSnapshot(id)!.state.turn.turnCounter));
                });
                try {
                    expect((await restored.endTurnForAllUnits()).accepted).toBeTrue();
                } finally { subscription.unsubscribe(); }
                expect(publications).toEqual([[1, 1]]);
                const finished = await kitForce(h, JSON.stringify(encodeForceForStorage(await restored.serializeForPersistence())));
                for (const unitId of ids) {
                    const snapshot = finished.getUnitSnapshot(unitId)!;
                    expect(snapshot.state.turn.turnCounter).toBe(1);
                    if (!hasMekRuntime(snapshot)) throw new Error('Expected Mek');
                    expect(snapshot.query.criticalHits(id, 'committed')).toBe(1);
                    expect(snapshot.state.turn.heatAmmo).toBeUndefined();
                }
            });

            it(`delivers the manual engine-hit reminder once after a shutdown reload in ${ruleset}`, async () => {
                const h = await emptyKit(ruleset, 26);
                automationModes['criticalHitChanceCheck'] = 'no';
                let heat = '', psr = '', cleared = '';
                resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => {
                    if (checks.some(check => check.description === 'Involuntary shutdown.')) psr = storeForce(h);
                    return checks.map(check => ({ id: check.id, dice: check.label === 'Shutdown' ? [1, 1] : [6, 6],
                        outcome: check.label === 'Shutdown' ? 'failed' : 'success' }));
                });
                const end = { type: 'end-turn', policy: 'automatic' } as const;
                await gameDispatcher(h, cmd => { if (cmd.type === 'set-heat') heat = storeForce(h); }).dispatch(h.instanceId, end);
                showAutomationToast.calls.reset();
                const restored = await reloadForce(h, ruleset === 'total-warfare' ? psr : heat);
                await gameDispatcher(restored, cmd => {
                    if (cmd.type === 'replace-turn-state' && cmd.turn.heatAmmo && !cmd.turn.heatAmmo.malfunction) cleared = storeForce(restored);
                }).dispatch(h.instanceId, end);
                const reminders = () => showAutomationToast.calls.allArgs().filter(([, , message]) => message.includes('resolve its engine critical hits manually'));
                expect(reminders()).toHaveSize(1);
                const settled = await reloadForce(h, cleared);
                await gameDispatcher(settled).dispatch(h.instanceId, end);
                expect(reminders()).toHaveSize(1);
                expect(engineSlots(h.fixture).map(slot => settled.fixture.instance.query().criticalHits(slot.id, 'committed')))
                    .toEqual([0, 0, 0, 0, 0, 0]);
            });

            const fallCases = ['manual criticals', 'automatic criticals'];
            if (ruleset === 'total-warfare') fallCases.push('head and torso');
            for (const scenario of fallCases) {
                it(`resumes shutdown fall damage once in ${ruleset} (${scenario})`, async () => {
                    const headHit = scenario === 'head and torso';
                    const automatic = scenario === 'automatic criticals';
                    const h = await emptyKit(ruleset, 26, kitRakshasa);
                    const end = { type: 'end-turn', policy: 'automatic' } as const;
                    const ct = mekLocationId('CT')!;
                    const front = [...h.fixture.index.armorFaces.values()].find(f => f.locationId === ct && f.face === 'front')!;
                    h.fixture.instance.dispatch({ type: 'damage-armor', faceId: front.id,
                        amount: h.fixture.instance.query().remainingArmor(front.id), target: 'committed' });
                    automationModes['pilotHitsAndConsciousnessCheck'] = headHit ? 'ask' : 'no';
                    automationModes['criticalHitChanceCheck'] = automatic ? 'yes' : 'ask';
                    spyOn(Math, 'random').and.returnValue(0.7);

                    let current = h, shutdownPsrs = 0, falls = 0, firstReview = '', atFirstHit = '', afterProne = '', afterEngine = '';
                    const crewSaves: string[] = [];
                    resolveAutomation.and.callFake(async (_key: string, events: AutomationReviewEvent[]) => {
                        if (events[0]?.event === 'Critical Hit Chance' && !atFirstHit) atFirstHit = storeForce(current);
                        return new Set(events.map(event => event.id));
                    });
                    resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => checks.map(check => {
                        const shutdownPsr = check.description === 'Involuntary shutdown.';
                        if (shutdownPsr) shutdownPsrs++;
                        const fails = check.label === 'Shutdown' || shutdownPsr || check.label.startsWith('Seatbelt');
                        return { id: check.id, outcome: fails ? 'failed' : 'success', dice: fails ? [1, 1] : [6, 6] };
                    }));
                    resolveFalling.and.callFake(async data => {
                        falls++;
                        if (!firstReview) firstReview = storeForce(current);
                        const dice = headHit ? [1, 6, 6, 3, 4] : [1, 3, 4, 3, 4];
                        return resolveAutomaticFallingDamage(data, () => d6Random(dice.shift()!));
                    });
                    createDialog.and.callFake((component: unknown) => {
                        if (component === MekCriticalChanceDialogComponent) {
                            if (!atFirstHit) atFirstHit = storeForce(current);
                            return { closed: of({ kind: 'critical-hits', count: 1 }) };
                        }
                        const next = engineSlots(h.fixture).find(slot => !current.fixture.instance.query().criticalHits(slot.id, 'committed'))!;
                        return { closed: of(diceForSlotIndex('CT', next.slotIndex)) };
                    });
                    const outcome = () => {
                        const query = current.fixture.instance.query();
                        return [query.turnState().turnCounter, query.remainingInternal(ct, 'committed'),
                            query.crewState([...h.fixture.index.crewPositions.keys()][0]!).wounds,
                            ...engineSlots(h.fixture).map(slot => query.criticalHits(slot.id, 'committed'))];
                    };
                    await gameDispatcher(h, command => {
                        if (command.type === 'set-condition' && command.condition === 'prone') afterProne = storeForce(h);
                        if (headHit && command.type === 'settle-mek-crew-hits') crewSaves.push(storeForce(h));
                        if (command.type === 'resolve-mek-heat-malfunction') afterEngine = storeForce(h);
                    }).dispatch(h.instanceId, end);
                    const tw = ruleset === 'total-warfare';
                    const expected = headHit ? [1, 20, 2, 1, 1, 1, 1, 0, 0]
                        : tw ? [1, 15, 0, 1, 1, 1, 1, automatic ? 0 : 1, 0] : [1, 23, 0, 1, 1, 1, 0, 0, 0];
                    const committedSlots = () => [...current.fixture.index.slots.keys()]
                        .map(id => current.fixture.instance.query().criticalHits(id, 'committed'));
                    const slotsBeforeReload = committedSlots();
                    expect(crewSaves.length).toBe(headHit ? 2 : 0);
                    expect(outcome()).toEqual(expected);
                    expect(shutdownPsrs).toBe(tw ? 1 : 0);
                    for (const file of tw ? [firstReview, afterProne, atFirstHit, ...crewSaves, afterEngine] : [afterEngine]) {
                        expect(file).toBeTruthy();
                        current = await reloadForce(h, file);
                        await gameDispatcher(current).dispatch(current.instanceId, end);
                        expect(outcome()).toEqual(expected);
                        expect(committedSlots()).toEqual(slotsBeforeReload);
                        expect(shutdownPsrs).toBe(tw ? 1 : 0);
                    }
                    // The unresolved fall review reopens. No accepted fall is rolled again.
                    expect(falls).toBe(tw ? 2 : 0);
                });
            }

            it(`keeps the RISC malfunction dice and applies its engine hits once before heat ammunition explodes in ${ruleset}`, async () => {
                const design = createDirectExplosionRuntimeFixture(ruleset).entity;
                design.hasRiscHeatSinkOverrideKit.set(true);
                const h = await rakshasaHarness(ruleset, design);
                h.fixture.instance.dispatch({ type: 'set-heat', heat: 25 });
                automationModes['criticalHitChanceCheck'] = 'ask';
                automationModes['heatEffectsCheck'] = 'ask';
                createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
                const random = spyOn(Math, 'random').and.returnValue(d6Random(5));
                let atReview = '', afterHits = '';
                const descriptions: string[] = [];
                resolveAutomation.and.callFake(async (key: string, events: AutomationReviewEvent[]) => {
                    if (events[0]?.event === 'RISC Override Kit Malfunction') {
                        descriptions.push(events[0].description!);
                        if (!atReview) atReview = storeForce(h);
                    }
                    return new Set(key === 'heatAndDissipationResolution' ? [] : events.map(e => e.id));
                });
                resolveChecksAutomation.and.callFake(async (key: string, checks: AutomationCheck[]) => checks.map(c => ({
                    id: c.id, dice: key === 'heatEffectsCheck' ? [1, 1] : [6, 6], outcome: key === 'heatEffectsCheck' ? 'failed' : 'success',
                    ...(c.failureChoices?.length && { selectionId: c.failureChoices[0]!.id }),
                })));
                const end = { type: 'end-turn', policy: 'automatic' } as const;
                await gameDispatcher(h, cmd => {
                    if (cmd.type === 'resolve-mek-heat-malfunction') {
                        expect(cmd.slots.length).toBeGreaterThan(1);
                        afterHits = storeForce(h);
                    }
                }).dispatch(h.instanceId, end);
                const expected = descriptions[0];
                expect(expected).toContain('5 + 5');
                const outcome = (run: Rakshasa) => [...run.fixture.index.slots.values()].map(s => run.fixture.instance.query().criticalHits(s.id, 'committed'));
                random.and.returnValue(0);
                for (const file of [atReview, afterHits]) {
                    descriptions.length = 0;
                    expect(file).toBeTruthy();
                    const restored = await reloadForce(h, file);
                    await gameDispatcher(restored).dispatch(restored.instanceId, end);
                    expect(descriptions).toEqual(file === atReview ? [expected!] : []);
                    expect(outcome(restored)).toEqual(outcome(h));
                    expect(restored.fixture.instance.query().turnState().heatAmmo).toBeUndefined();
                }
            });

            it(`resumes a standalone RISC malfunction exactly once with empty ammo bins in ${ruleset}`, async () => {
                const h = await emptyKit(ruleset, 16);
                automationModes['criticalHitChanceCheck'] = 'ask';
                const random = spyOn(Math, 'random').and.returnValue(d6Random(5));
                const end = { type: 'end-turn', policy: 'automatic' } as const;
                const reviews: string[] = [];
                let heatChecks = 0;
                resolveChecksAutomation.and.callFake(async (key: string, checks: AutomationCheck[]) => {
                    if (key === 'heatEffectsCheck' && checks.length) {
                        heatChecks++;
                        expect(checks.map(check => check.label)).toEqual(['Shutdown']);
                    }
                    return checks.map(check => ({ id: check.id, outcome: 'success', dice: [1, 1] }));
                });
                resolveAutomation.and.callFake(async (_key: string, events: AutomationReviewEvent[]) => {
                    if (events[0]?.event === 'RISC Override Kit Malfunction') {
                        reviews.push(events[0].description!);
                        if (reviews.length === 1) return null;
                    }
                    return new Set(events.map(e => e.id));
                });
                const hits = (run: Rakshasa) => engineSlots(run.fixture)
                    .map(slot => run.fixture.instance.query().criticalHits(slot.id, 'committed'));
                await gameDispatcher(h).dispatch(h.instanceId, end);
                expect(hits(h)).toEqual([0, 0, 0, 0, 0, 0]);
                const firstSave = storeForce(h);
                const savedHeat = (file: string) => JSON.parse(file).units[0].state.t?.ha;
                expect(savedHeat(firstSave)).toEqual({ malfunction: [5, 5] });

                random.and.returnValue(d6Random(1));
                const resumed = await reloadForce(h, firstSave);
                let afterHits = '';
                await gameDispatcher(resumed, command => {
                    if (command.type === 'resolve-mek-heat-malfunction') afterHits = storeForce(resumed);
                }).dispatch(resumed.instanceId, end);
                const original = 'Center torso critical check rolled 5 + 5 = 10: 3 engine critical hits.';
                expect(reviews).toEqual([original, original]);
                expect(hits(resumed)).toEqual([1, 1, 1, 0, 0, 0]);
                expect(afterHits).toBeTruthy();
                expect(savedHeat(afterHits)).toEqual({});

                const settled = await reloadForce(resumed, afterHits);
                await gameDispatcher(settled).dispatch(settled.instanceId, end);
                expect(hits(settled)).toEqual([1, 1, 1, 0, 0, 0]);
                expect(heatChecks).toBe(1);
                expect(reviews.length).toBe(2);
                expect(settled.fixture.instance.query().turnState().turnCounter).toBe(1);
                expect(savedHeat(storeForce(settled))).toBeUndefined();
            });

            it(`preserves life-support injury if the selected heat bin was emptied after reload in ${ruleset}`, async () => {
                const h = await rakshasaHarness(ruleset);
                const { bin } = setOneShot(h);
                const id = bin.componentIds[0]!;
                h.fixture.instance.dispatch({ type: 'replace-turn-state', turn: { ...h.fixture.instance.query().turnState(),
                    endTurnCheckpoint: 'phase-ended', heatAmmo: { bin: id, heatLifeHits: 1 } } });
                const restored = await reloadForce(h, storeForce(h));
                const game = gameDispatcher(restored);
                await game.dispatch(restored.instanceId, { type: 'configure-ammo-source', componentId: id,
                    munitionKey: restored.fixture.instance.query().ammoLoadout(id).munitionKey, remaining: 0 });
                await game.dispatch(restored.instanceId, { type: 'end-turn', policy: 'automatic' });
                const q = restored.fixture.instance.query();
                expect(q.criticalHits(bin.id, 'committed')).toBe(0);
                expect(q.crewState([...restored.fixture.index.crewPositions.keys()][0]!).wounds).toBe(1);
                expect(q.turnState().heatAmmo).toBeUndefined();
            });

            for (const standalone of [false, true]) {
                it(`keeps the confirmed ${standalone ? 'standalone sheet' : 'Ask mode'} slot at explosion review in ${ruleset}`, async () => {
                    const h = await rakshasaHarness(ruleset);
                    const { bin } = setOneShot(h);
                    automationModes['criticalHitChanceCheck'] = 'ask';
                    createDialog.and.callFake((component: unknown) => ({ closed: of(component === MekCriticalChanceDialogComponent
                        ? { kind: 'none' } : [1, 4]) }));
                    let file = '';
                    resolveAutomation.and.callFake(async (key: string, es: AutomationReviewEvent[]) => {
                        if (key === 'internalExplosionsCheck') { file = storeForce(h); return null; }
                        return new Set(es.map(e => e.id));
                    });
                    const dispatcher = gameDispatcher(h);
                    if (standalone) {
                        await dispatcher.dispatch(h.instanceId, {
                            type: 'queue-mek-critical-hits', eventId: 'standalone', count: 1, locationId: ltId, target: 'pending',
                            selection: { roll: [1, 4], rolledSlotId: bin.id },
                        });
                    } else {
                        h.fixture.instance.dispatch({ type: 'replace-turn-state', turn: { ...h.fixture.instance.query().turnState(),
                            pendingCriticalEvents: [{ type: 'critical-hit', eventId: 'owed', locationId: ltId, target: 'pending',
                                remainingHits: 1, caseIIDiscards: [false] }] } });
                        await dispatcher.resolvePendingAutomation(h.instanceId);
                    }
                    resolveAutomation.calls.reset();
                    resolveAutomation.and.callFake(async (key: string, es: AutomationReviewEvent[]) =>
                        new Set(key === 'criticalHitChanceCheck' ? [] : es.map(e => e.id)));
                    const restored = await resumeSaved(h, file);
                    expect(resolveAutomation.calls.allArgs().map(args => args[0])).not.toContain('criticalHitChanceCheck');
                    expect(restored.fixture.instance.query().criticalHits(bin.id, 'preview')).toBe(1);
                    expect(restored.fixture.instance.query().remainingInternal(ltId, 'preview')).toBe(11);
                });
            }
        }

        // Remaining LT structure, CT structure, and CT rear armor after each bin explodes.
        const cases = [
            { name: 'stops at two full bins with one hit per check', firstBinShots: 20, destructionHits: 1,
                chances: ['Left Torso', 'Left Torso', 'Center Torso'], afterBlasts: [[0, 18, 0], [0, 0, 0]] },
            { name: 'can hit both remaining bins on the LT destruction check', firstBinShots: 20, destructionHits: 2,
                chances: ['Left Torso', 'Left Torso', 'Center Torso'], afterBlasts: [[0, 18, 0], [0, 0, 0], [0, 0, 0]] },
            { name: 'can chain three single hits when the first bin holds one shot', firstBinShots: 1, destructionHits: 1,
                chances: ['Left Torso', 'Left Torso', 'Left Torso', 'Center Torso'], afterBlasts: [[10, 23, 9], [0, 13, 0], [0, 0, 0]] },
        ];
        for (const scenario of cases) {
            it(scenario.name, async () => {
                const harness = await rakshasaHarness('core-2026');
                const { instanceId, fixture: { instance, index } } = harness;
                const lt = mekLocationId('LT')!;
                const ct = mekLocationId('CT')!;
                const rear = [...index.armorFaces.values()].find(face => face.locationId === ct && face.face === 'rear')!;
                const bins = [...index.slots.values()].filter(slot => slot.locationId === lt && [3, 4, 5].includes(slot.slotIndex));
                const firstBin = bins[0]!.componentIds[0]!;
                expect(bins.map(bin => instance.query().remainingAmmo(bin.componentIds[0]!))).toEqual([20, 20, 20]);
                if (scenario.firstBinShots < 20) {
                    expect(instance.dispatch({ type: 'configure-ammo-source', componentId: firstBin,
                        munitionKey: instance.query().ammoLoadout(firstBin).munitionKey, remaining: scenario.firstBinShots }).accepted).toBeTrue();
                }
                const afterBlasts: number[][] = [];
                const dispatcher = new CBTForceUnitCommandDispatcher(harness.force, TestBed.inject(Injector), {
                    readOnly: () => false, instanceIds: () => [instanceId], snapshot: harness.snapshot,
                    heatPolicy: () => 'automatic',
                    dispatchCore: async (_id, command) => {
                        const pending = instance.query().turnState().pendingCriticalEvents?.[0];
                        const result = instance.dispatch(command);
                        if (command.type === 'apply-mek-critical-roll' && command.locationId === lt && command.applyExplosion) {
                            const query = instance.query();
                            afterBlasts.push([query.remainingInternal(lt, 'preview'), query.remainingInternal(ct, 'preview'),
                                query.remainingArmor(rear.id, 'preview')]);
                            // A save at this point must not owe the hit that just detonated the bin.
                            if (pending?.type !== 'critical-hit') throw new Error('Expected a queued critical hit');
                            const owed = query.turnState().pendingCriticalEvents?.find(e => e.eventId === pending.eventId);
                            expect(owed?.type === 'critical-hit' ? owed.remainingHits : 0).toBe(pending.remainingHits - 1);
                        }
                        return result;
                    },
                    commitTurnBatch: jasmine.createSpy('commitTurnBatch'),
                    endTurnForAllCore: jasmine.createSpy('endTurnForAllCore'),
                });
                const chances: string[] = [];
                let nextBin = 4; // LT slots 4, 5 and 6 hold the three RAC/5 bins.
                automationModes['criticalHitChanceCheck'] = 'ask';
                createDialog.and.callFake((component: unknown, config: { data: MekCriticalSlotRollDialogData }) => {
                    const data = config.data;
                    if (component === MekCriticalChanceDialogComponent) {
                        chances.push(data.locationLabel);
                        const destroyedLt = data.locationLabel === 'Left Torso' && instance.query().remainingInternal(lt, 'preview') === 0;
                        const count = destroyedLt ? scenario.destructionHits : 1;
                        return { closed: of({ kind: 'critical-hits', count }) };
                    }
                    const slot = data.locationLabel === 'Left Torso' ? nextBin++ : 1;
                    const dice = data.slots[slot - 1]?.option?.dice;
                    if (!dice) throw new Error(`No critical hit available at ${data.locationLabel} slot ${slot}`);
                    return { closed: of(dice) };
                });

                const result = await dispatcher.dispatch(instanceId, {
                    type: 'damage-internal', locationId: lt, amount: 1, target: 'pending',
                });

                expect(result.accepted).toBeTrue();
                expect(chances).toEqual(scenario.chances);
                expect(afterBlasts).toEqual(scenario.afterBlasts);
                const detonations = scenario.afterBlasts.length;
                expect(bins.map(slot => instance.query().criticalHits(slot.id, 'preview'))).toEqual([1, 1, detonations - 2]);
                expect(instance.query().crewState([...index.crewPositions.keys()][0]!).wounds).toBe(detonations);
                expect(instance.query().turnState().pendingCriticalEvents).toBeUndefined();
            });
        }

        it('restores TW at the second wound check after confirming the first', async () => {
            const h = await rakshasaHarness('total-warfare');
            setOneShot(h);
            automationModes['criticalHitChanceCheck'] = 'no';
            let file = '';
            const targets: number[] = [];
            resolveChecksAutomation.and.callFake(async (_key: string, [check]: AutomationCheck[]) => {
                if (!check || check.label !== 'Consciousness check') return [];
                targets.push(check.targetNumber!);
                if (targets.length === 2) { file = storeForce(h); return null; }
                return [{ id: check.id, outcome: 'success', dice: [6, 6], automatic: false }];
            });
            await gameDispatcher(h).dispatch(h.instanceId, { type: 'apply-mek-critical-roll', target: 'pending', locationId: ltId, results: [1, 4] });
            expect(targets).toEqual([3, 5]);
            const restored = await reloadForce(h, file);
            targets.length = 0;
            resolveChecksAutomation.and.callFake(async (_key: string, [check]: AutomationCheck[]) => {
                if (!check || check.label !== 'Consciousness check') return [];
                targets.push(check.targetNumber!);
                return [{ id: check.id, outcome: 'failed', dice: [1, 1], automatic: false }];
            });
            const resumed = gameDispatcher(restored);
            expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
            expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
            expect(targets).toEqual([5]);
            const pilot = [...restored.fixture.index.crewPositions.keys()][0]!;
            expect(restored.fixture.instance.query().crewState(pilot)).toEqual(jasmine.objectContaining({ wounds: 2, unconscious: true }));
        });

        it('keeps a failed first TW wound check when the other crew station resumes its second check', async () => {
            const design = createDirectCommandConsoleRuntimeFixture('total-warfare').entity;
            const h = await rakshasaHarness('total-warfare', design);
            const unit = h.fixture.instance;
            const [pilot, commander] = [...h.fixture.index.crewPositions.keys()];
            unit.dispatch({ type: 'replace-turn-state', turn: { ...unit.query().turnState(), pendingCriticalEvents: [{
                type: 'explosion', eventId: 'two-stations', locationId: ltId, target: 'pending', pilotHits: 2, locations: [],
            }] } });
            resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => {
                if (!checks.length) return [];
                if (checks[0]!.targetNumber === 5) return null;
                return checks.map(check => ({ id: check.id, outcome: check.failureGroup?.endsWith(`:${pilot}`) ? 'failed' : 'success' }));
            });
            expect(await gameDispatcher(h).resolvePendingAutomation(h.instanceId)).toBeFalse();
            const restored = await reloadForce(h, storeForce(h));
            const checksAfterReload: AutomationCheck[] = [];
            resolveChecksAutomation.and.callFake(async (_key: string, checks: AutomationCheck[]) => {
                checksAfterReload.push(...checks.filter(check => check.label === 'Consciousness check'));
                return checks.map(check => ({ id: check.id, outcome: 'success' }));
            });
            expect(await gameDispatcher(restored).resolvePendingAutomation(restored.instanceId)).toBeTrue();
            expect(checksAfterReload.map(check => [check.targetNumber, check.failureGroup]))
                .toEqual([[5, `two-stations:consciousness:${commander}`]]);
            const query = restored.fixture.instance.query();
            expect(query.crewState(pilot!)).toEqual(jasmine.objectContaining({ wounds: 2, unconscious: true }));
            expect(query.crewState(commander!)).toEqual(jasmine.objectContaining({ wounds: 2, unconscious: false }));
        });

        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            for (const target of ['pending', 'committed'] as const) for (const manual of [false, true]) {
                it(`resumes hit two after saving during the first ${manual ? 'record-sheet' : 'automatic'} ${target} detonation in ${ruleset}`, async () => {
                    const h = await rakshasaHarness(ruleset);
                    const { bin, engine } = setOneShot(h);
                    const perspective = target === 'pending' ? 'preview' : 'committed';
                    const damage = { type: 'damage-internal', locationId: ltId, amount: 1, target } as const;
                    let file = '';
                    const random = spyOn(Math, 'random').and.returnValue(d6Random(5)); // Automatic chance 5 + 5 grants two hits.
                    resolveAutomation.and.callFake(async (_key: string, events: readonly AutomationReviewEvent[]) => {
                        if (file) return null;
                        if (events[0]!.event === 'Critical Hit Chance') {
                            const slots = h.fixture.instance.query().mekCriticalRollProfile(ltId, target).validRolls;
                            random.and.returnValue((slots.findIndex(dice => dice[1] === 4) + 0.5) / slots.length);
                        }
                        return new Set(events.map(event => event.id));
                    });
                    resolveChecksAutomation.and.resolveTo(null);
                    createDialog.and.callFake(() => ({ closed: of(file ? undefined : [1, 4]) }));
                    const dispatcher = gameDispatcher(h, command => {
                        if (command.type === 'apply-mek-critical-roll' && command.applyExplosion && !file) {
                            file = storeForce(h);
                        }
                    });
                    if (manual) {
                        h.fixture.instance.dispatch(damage);
                        await dispatcher.dispatch(h.instanceId, { type: 'queue-mek-critical-hits', eventId: 'sheet',
                            locationId: ltId, target, count: 2 });
                    } else {
                        await dispatcher.dispatch(h.instanceId, damage);
                    }
                    expect(file).toBeTruthy();
                    const restored = await reloadForce(h, file);
                    const unit = restored.fixture.instance;
                    expect(unit.query().turnState().pendingCriticalEvents).toEqual([
                        jasmine.objectContaining({ type: 'explosion' }),
                        jasmine.objectContaining({ type: 'critical-hit', remainingHits: 1 }),
                    ]);
                    expect(unit.query().criticalHits(bin.id, perspective)).toBe(1);
                    expect(unit.query().criticalHits(engine.id, perspective)).toBe(0);
                    const pilot = [...restored.fixture.index.crewPositions.keys()][0]!;
                    expect(unit.query().crewState(pilot).wounds).toBe(0);
                    random.and.returnValue(0); // Automatic slot LT1. The separate explosion chance rolls 2.
                    createDialog.calls.reset();
                    createDialog.and.returnValue({ closed: of([1, 1]) });
                    resolveChecksAutomation.and.resolveTo([]);
                    let childChances = 0;
                    resolveAutomation.and.callFake(async (_key: string, events: readonly AutomationReviewEvent[]) => {
                        if (events[0]!.event === 'Critical Hit Chance') {
                            childChances++;
                            expect(unit.query().criticalHits(engine.id, perspective)).toBe(1);
                        }
                        return new Set(events.map(event => event.id));
                    });
                    const resumed = gameDispatcher(restored);
                    expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                    expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                    expect(createDialog.calls.count()).toBe(manual ? 1 : 0);
                    expect(childChances).toBe(1);
                    expect(unit.query().criticalHits(bin.id, perspective)).toBe(1);
                    expect(unit.query().criticalHits(engine.id, perspective)).toBe(1);
                    expect(unit.query().remainingInternal(ltId, perspective)).toBe(10);
                    expect(unit.query().crewState(pilot).wounds).toBe(ruleset === 'core-2026' ? 1 : 2);
                    expect(unit.query().turnState().pendingCriticalEvents).toBeUndefined();
                    expect(unit.query().turnState().consciousnessRollsDue ?? []).toEqual(
                        ruleset === 'core-2026' && target === 'pending' ? [pilot] : []);
                });
            }

            for (const bareArmor of [false, true]) {
                it(`restores an open ${bareArmor ? 'automatic flood' : 'rolled hull breach'} review in ${ruleset}`, async () => {
                    const h = await rakshasaHarness(ruleset);
                    setOneShot(h);
                    const unit = h.fixture.instance;
                    unit.dispatch({ type: 'replace-turn-state', turn: { ...unit.query().turnState(), cover: 'underwater-depth-2' } });
                    if (bareArmor) {
                        const rear = [...h.fixture.index.armorFaces.values()].find(f => f.locationId === ltId && f.face === 'rear')!;
                        unit.dispatch({ type: 'damage-armor', faceId: rear.id, amount: unit.query().remainingArmor(rear.id), target: 'committed' });
                    }
                    const face = ruleset === 'core-2026' ? 1 : 6;
                    const random = spyOn(Math, 'random').and.returnValue(d6Random(face));
                    let file = '';
                    let original: AutomationReviewEvent | undefined;
                    resolveChecksAutomation.and.resolveTo([]);
                    automationModes['criticalHitChanceCheck'] = 'no';
                    resolveAutomation.and.callFake(async (key: string, events: readonly AutomationReviewEvent[]) => {
                        if (key === 'breachAndFloodCheck') { original = events[0]; file = storeForce(h); return null; }
                        return new Set(events.map(event => event.id));
                    });
                    await gameDispatcher(h).dispatch(h.instanceId, { type: 'apply-mek-critical-roll',
                        locationId: ltId, target: 'pending', results: [1, 4] });
                    const restored = await reloadForce(h, file);
                    random.and.returnValue(d6Random(7 - face)); // A fresh roll would keep the hull intact.
                    const query = () => restored.fixture.instance.query();
                    const check = query().turnState().pendingCriticalEvents?.[0];
                    expect(check?.type === 'breach' && check.roll).toEqual(bareArmor ? undefined : [face, face]);
                    expect(query().locationCondition(ltId, 'flooded', 'preview')).toBe(0);
                    resolveAutomation.calls.reset();
                    resolveAutomation.and.callFake(async (_key: string, events: readonly AutomationReviewEvent[]) => new Set(events.map(e => e.id)));
                    const resumed = gameDispatcher(restored);
                    expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                    expect(await resumed.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                    const reviews = resolveAutomation.calls.allArgs().filter(([key]) => key === 'breachAndFloodCheck');
                    expect(reviews.map(([, events]) => events[0])).toEqual([original]);
                    expect(query().locationCondition(ltId, 'flooded', 'preview')).toBe(1);
                    expect(query().turnState().pendingCriticalEvents).toBeUndefined();
                });
            }

            it(`retains explosion wounds and the LT check through cancellation and reload in ${ruleset}`, async () => {
                const harness = await rakshasaHarness(ruleset);
                const { fixture: { instance, index }, force, instanceId, dispatch } = harness;
                const lt = mekLocationId('LT')!;
                const bin = [...index.slots.values()].find(slot => slot.locationId === lt && slot.slotIndex === 3)!;
                const ammo = bin.componentIds[0]!;
                instance.dispatch({ type: 'configure-ammo-source', componentId: ammo,
                    munitionKey: instance.query().ammoLoadout(ammo).munitionKey, remaining: 1 });
                // Core combat wounds roll at phase end. A committed hit calls for the immediate review.
                const target = ruleset === 'core-2026' ? 'committed' : 'pending';
                const pilot = [...index.crewPositions.keys()][0]!;
                instance.dispatch({ type: 'replace-turn-state', turn: { ...instance.query().turnState(),
                    pendingCriticalEvents: [{ type: 'critical-hit', locationId: lt, eventId: 'bin', target,
                        roll: [1, 4], rolledSlotId: bin.id, remainingHits: 1, caseIIDiscards: [false] }] } });
                const before = harness.snapshot();
                const prepared = await service.prepareCommand(force, instanceId, { type: 'apply-mek-critical-roll',
                    locationId: lt, target, results: [1, 4], pendingHit: { eventId: 'bin', remainingHits: 1 } });
                const result = instance.dispatch(prepared.command);
                expect(instance.query().remainingInternal(lt, 'preview')).toBe(11);
                expect(instance.query().turnState().pendingCriticalEvents).toEqual([jasmine.objectContaining({
                    type: 'explosion', locations: [{ locationId: lt, critical: 'damaged' }],
                })]);
                automationModes['criticalHitChanceCheck'] = 'ask';
                resolveChecksAutomation.and.resolveTo(null);
                expect(await service.afterCommand(force, instanceId, before, prepared, result, dispatch)).toBeFalse();
                expect(instance.query().crewState(pilot).wounds).toBe(0);
                const loaded = await rakshasaHarness(ruleset, entity, JSON.parse(JSON.stringify(instance.serialize())));
                // Turning automation off after the blast still leaves its already-owed check on the badge.
                automationModes['criticalHitChanceCheck'] = 'no';
                resolveChecksAutomation.and.resolveTo([]);
                createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
                expect(await service.resumePendingAutomation(loaded.force, instanceId, loaded.dispatch)).toBeTrue();
                expect(await service.resumePendingAutomation(loaded.force, instanceId, loaded.dispatch)).toBeTrue();
                expect(createDialog.calls.allArgs().map(args => args[1].data.locationLabel)).toEqual(['Left Torso']);
                const query = loaded.fixture.instance.query();
                expect(query.remainingInternal(lt, 'preview')).toBe(11);
                expect(query.criticalHits(bin.id, 'preview')).toBe(1);
                expect(query.crewState(pilot).wounds).toBe(ruleset === 'core-2026' ? 1 : 2);
                expect(query.turnState().pendingCriticalEvents).toBeUndefined();
            });

            it(`applies a saved second hit on an armored Gauss slot exactly once in ${ruleset}`, async () => {
                const h = await rakshasaHarness(ruleset, armoredEntity);
                const arm = mekLocationId('LA')!;
                const { instance, index } = h.fixture;
                const gauss = [...index.slots.values()].find(slot => slot.locationId === arm && slot.slotIndex === 2)!;
                instance.dispatch({ type: 'apply-mek-critical-roll', locationId: arm, results: [1, 3], target: 'pending' });
                instance.dispatch({ type: 'replace-turn-state', turn: { ...instance.query().turnState(),
                    pendingCriticalEvents: [{ type: 'critical-hit', eventId: 'gauss', locationId: arm, target: 'pending',
                        remainingHits: 1, caseIIDiscards: [false], roll: [1, 3], rolledSlotId: gauss.id }] } });
                const restored = await reloadForce(h, storeForce(h));
                const dispatcher = gameDispatcher(restored);
                spyOn(Math, 'random').and.returnValue(0);
                expect(await dispatcher.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                expect(await dispatcher.resolvePendingAutomation(restored.instanceId)).toBeTrue();
                expect(restored.fixture.instance.query().criticalHits(gauss.id, 'preview')).toBe(2);
            });

            for (const manual of [false, true]) {
                it(`resolves the same destroyed-arm slots ${manual ? 'from the sheet' : 'automatically'} in ${ruleset}`, async () => {
                    const h = await rakshasaHarness(ruleset, armoredEntity);
                    const { force, instanceId, fixture: { instance, index }, dispatch, snapshot } = h;
                    const arm = mekLocationId('LA')!;
                    const target = 'pending';
                    const damage = { type: 'damage-internal', target, locationId: arm,
                        amount: instance.query().remainingInternal(arm, 'preview') } as const;
                    const before = snapshot();
                    automationModes['criticalHitChanceCheck'] = 'ask';
                    const prepared = await service.prepareCommand(force, instanceId, damage);
                    const damaged = instance.dispatch(prepared.command);
                    createDialog.and.returnValue({ closed: of({ kind: 'none' }) });
                    await service.afterCommand(force, instanceId, before, prepared, damaged, dispatch);
                    expect(createDialog.calls.allArgs().map(args => args[1].data.locationLabel)).toEqual(['Left Arm']);
                    automationModes['criticalHitChanceCheck'] = 'yes';
                    const profile = instance.query().mekCriticalRollProfile(arm, target, true);
                    expect(profile.targetLocationId).toBe(arm);
                    expect(profile.validRolls).toContain([1, 3]); // Armored Gauss, the only explosive component here.
                    const slot = (i: number) => [...index.slots.values()].find(s => s.locationId === arm && s.slotIndex === i)!.id;
                    const shoulder = slot(0), gauss = slot(2);
                    const rolls = [[2, 1], [3, 3], [1, 3]]; // Discard, armor absorbs, then detonate the same slot.
                    const expected = [[0, 0, 0], [0, 1, 0], [0, 2, ruleset === 'core-2026' ? 1 : 2]];
                    const pilot = [...index.crewPositions.keys()][0]!;
                    const game = gameDispatcher(h);
                    force.dispatchUnitCommand = (id, command, context) => game.dispatch(id, command, context);
                    if (manual) automationModes['criticalHitChanceCheck'] = 'no';
                    const random = spyOn(Math, 'random').and.callThrough();
                    for (const [i, roll] of rolls.entries()) {
                        if (manual) {
                            createDialog.and.returnValue({ closed: of(roll) });
                            await game.dispatch(instanceId, {
                                type: 'queue-mek-critical-hits', eventId: 'arm-' + i, count: 1, locationId: arm,
                                target, destructionCheck: true,
                            });
                        } else {
                            const choices = instance.query().mekCriticalRollProfile(arm, target, true).validRolls;
                            const choice = choices.findIndex(dice => dice[0] === 1 && dice[1] === roll[1]);
                            expect(choice).toBeGreaterThanOrEqual(0);
                            random.and.returnValue((choice + 0.5) / choices.length);
                            instance.dispatch({ type: 'replace-turn-state', turn: { ...instance.query().turnState(),
                                pendingCriticalEvents: [{ type: 'critical-hit', eventId: 'arm-' + i, locationId: arm, target,
                                    locationDestroyed: true, remainingHits: 1, caseIIDiscards: [false] }] } });
                            expect(await service.resumePendingAutomation(force, instanceId, dispatch)).toBeTrue();
                        }
                        const query = instance.query();
                        expect([query.criticalHits(shoulder, 'preview'), query.criticalHits(gauss, 'preview'),
                            query.crewState(pilot).wounds]).toEqual(expected[i]!);
                    }
                });
            }

            it(`rerolls the destroyed LT's inapplicable slots and preserves its two-in-five bin chance in ${ruleset}`, async () => {
                const { force, instanceId, dispatch, fixture: { instance } } = await rakshasaHarness(ruleset);
                const lt = mekLocationId('LT')!;
                expect(instance.dispatch({ type: 'apply-mek-critical-roll', locationId: lt, results: [1, 4],
                    target: 'pending', applyExplosion: true }).changed).toBeTrue();
                expect(instance.query().remainingInternal(lt, 'preview')).toBe(0);

                instance.dispatch({ type: 'replace-turn-state', turn: { ...instance.query().turnState(), pendingCriticalEvents: [{
                    type: 'critical-hit', eventId: 'destroyed-lt', locationId: lt, target: 'pending', locationDestroyed: true,
                    remainingHits: 1, caseIIDiscards: [false],
                }] } });
                automationModes['criticalHitChanceCheck'] = 'ask';
                const random = spyOn(Math, 'random');
                createDialog.and.callFake((_component: unknown, { data }: { data: MekCriticalSlotRollDialogData }) => {
                    const rows = [1, 2, 3, 5, 6]; // Three engine slots, the two remaining ammo bins.
                    for (const [i, row] of rows.entries()) {
                        random.and.returnValues((i + 0.5) / rows.length, 0.9);
                        const roll = data.roll();
                        expect(roll).toEqual([3, row]);
                        expect(data.describe(roll)?.applies).toBe(row >= 5);
                    }
                    expect(data.describe([1, 4])).toBeNull(); // Already exploded bin.
                    expect(data.describe([5, 1])).toBeNull(); // Endo Steel.
                    return { closed: of([3, 5]) };
                });
                expect(await service.resumePendingAutomation(force, instanceId, dispatch)).toBeTrue();
                expect(createDialog).toHaveBeenCalledTimes(1);
                expect(instance.query().mekCriticalRoll(lt, [1, 5], 'pending')).toEqual(
                    jasmine.objectContaining({ kind: 'not-applied', reason: 'already-damaged' }));
                expect(instance.query().turnState().pendingCriticalEvents).toBeUndefined();
            });
        }

        it('keeps a destroyed leg’s final check from reaching ammunition in the torso', async () => {
            const { force, instanceId, dispatch, snapshot, fixture: { instance } } = await rakshasaHarness('core-2026');
            const leg = mekLocationId('LL')!;
            const rolls = instance.query().mekCriticalRollProfile(leg, 'committed').validRolls;
            for (const results of rolls) {
                instance.dispatch({ type: 'apply-mek-critical-roll', locationId: leg, results, target: 'committed' });
            }
            expect(instance.query().mekCriticalRollProfile(leg, 'pending').targetLocationId).toBe(mekLocationId('LT')!);
            const before = snapshot();
            const command = { type: 'damage-internal', locationId: leg, target: 'pending',
                amount: instance.query().remainingInternal(leg, 'preview') } as const;
            automationModes['criticalHitChanceCheck'] = 'ask';
            const prepared = await service.prepareCommand(force, instanceId, command);
            const result = instance.dispatch(prepared.command);
            expect(result.changed).toBeTrue();
            await service.afterCommand(force, instanceId, before, prepared, result, dispatch);
            expect(createDialog).not.toHaveBeenCalled();
            expect(instance.query().turnState().pendingCriticalEvents).toBeUndefined();
        });
    });

    it('consumes a destroyed-location critical that rolls a non-explosive slot', async () => {
        const instanceId = 'unit:automation:destroyed-explosive-location';
        const fixture = createDirectExplosionRuntimeFixture('core-2026', {}, instanceId);
        const harness = createHarnessForFixture(fixture, 'core-2026', instanceId);
        const location = [...fixture.index.locations.values()]
            .find(candidate => candidate.code === 'RT')!;
        const before = harness.snapshot();
        const command: CBTUnitCommand = {
            type: 'damage-internal',

            locationId: location.id,
            amount: fixture.instance.query().remainingInternal(location.id, 'committed'),
            target: 'committed',
        };

        const rolls = fixture.instance.query().mekCriticalRollProfile(location.id, 'committed').validRolls;
        const inertIndex = rolls.findIndex(dice => {
            const plan = fixture.instance.query().mekCriticalRoll(location.id, dice, 'committed');
            return plan.kind === 'applied' && !plan.explosion && !plan.pendingExplosion;
        });
        expect(inertIndex).toBeGreaterThanOrEqual(0);
        const criticalHitsBefore = [...fixture.index.slots.values()].map(slot =>
            fixture.instance.query().criticalHits(slot.id, 'committed'));
        const random = [d6Random(4), d6Random(4), (inertIndex + 0.5) / rolls.length, 0];
        let randomIndex = 0;
        spyOn(Math, 'random').and.callFake(() => random[randomIndex++] ?? 0);

        const prepared = await service.prepareCommand(harness.force, instanceId, command);
        const result = fixture.instance.dispatch(prepared.command);
        expect(result.accepted).toBeTrue();
        await service.afterCommand(
            harness.force,
            instanceId,
            before,
            prepared,
            result,
            harness.dispatch,
        );

        expect(resolveAutomation.calls.allArgs().map(args => args[0]))
            .toContain('criticalHitChanceCheck');
        expect([...fixture.index.slots.values()].map(slot =>
            fixture.instance.query().criticalHits(slot.id, 'committed')))
            .toEqual(criticalHitsBefore);
    });
});

describe('King Crab KGC-000 internal explosions through the force dispatcher', () => {
    const uuid = asUnitUuid('019f583e-c59c-7b4a-a4ac-9c196644ccb4');
    const rt = mekLocationId('RT')!;
    let entity: ReturnType<typeof parseMtf>;
    let explosions: 'ask' | 'yes' | 'no';
    let chances: 'ask' | 'yes' | 'no';
    let decision: 'accept' | 'skip' | 'cancel';
    let reviews: AutomationReviewDialogData[];
    let picks: MekCriticalSlotRollDialogData[];

    beforeAll(async () => {
        const [mtf, equipment] = await Promise.all([
            fetch(`/online-assets/generated/units/${uuid}.mtf`).then(response => response.text()),
            fetch('/online-assets/static/equipment.json').then(response => response.json()),
        ]);
        entity = parseMtf(mtf, new ParseContext('King Crab KGC-000.mtf', buildEquipmentRegistry(equipment)));
    });

    beforeEach(() => {
        explosions = 'yes';
        chances = 'no';
        decision = 'accept';
        reviews = [];
        picks = [];
        const createDialog = (component: unknown, { data }: { data: unknown }) => {
            if (component === MekCriticalChanceDialogComponent) {
                return { closed: of(picks.length ? { kind: 'none' } : { kind: 'critical-hits', count: 1 }) };
            }
            if (component === MekCriticalSlotRollDialogComponent) {
                const picker = data as MekCriticalSlotRollDialogData;
                picks.push(picker);
                return { closed: of(picker.slots[4]!.option!.dice) };
            }
            expect(component).toBe(AutomationReviewDialogComponent);
            const review = data as AutomationReviewDialogData;
            reviews.push(review);
            return { closed: of(decision === 'cancel' ? undefined
                : { acceptedEventIds: decision === 'accept' ? [review.events[0]!.id] : [] }) };
        };
        TestBed.configureTestingModule({ providers: [
            { provide: OptionsService, useValue: {
                options: () => ({ trackPhaseAndTurn: true, CBTOptionalRules: {} }),
                cbtAutomationMode: (key: string) => key === 'internalExplosionsCheck' ? explosions
                    : key === 'criticalHitChanceCheck' ? chances : 'no',
            } },
            { provide: DialogsService, useValue: { createDialog } },
            { provide: CBTAutomationToastService, useValue: { show: jasmine.createSpy() } },
        ] });
    });

    async function kingCrab() {
        const instanceId = 'king-crab';
        const unit = await createMekUnit({ uuid, instanceId }, entity, uuid, {
            profileId: 'pristine', deployment: { id: 'default' }, scenario: { id: 'megamek', ruleset: 'core-2026' },
        });
        const index = unit.getIndex();
        const game = gameDispatcher(createHarnessForFixture({ entity, index, instance: unit, identity: uuid }, 'core-2026', instanceId));
        const bin = [...index.slots.values()].find(slot => slot.locationId === rt && slot.slotIndex === 4)!;
        const rear = [...index.armorFaces.values()].find(face => face.locationId === rt && face.face === 'rear')!;
        const pilot = unit.query().crewAssignment().positions[0]!.positionId;
        const state = () => [unit.query().criticalHits(bin.id, 'preview'), unit.query().remainingInternal(rt, 'preview'),
            unit.query().remainingArmor(rear.id, 'preview'), unit.query().crewState(pilot).wounds];
        const mark = (target: 'pending' | 'committed' = 'pending') => game.dispatch(instanceId,
            { type: 'hit-critical', slotId: bin.id, hits: 1, target });
        return { unit, game, bin, mark, state, instanceId };
    }

    for (const mode of ['ask', 'yes'] as const) {
        it(`asks before a manual hit in ${mode}, showing the base damage, CASE vent and pilot injury`, async () => {
            explosions = mode;
            const h = await kingCrab();
            await h.mark(mode === 'ask' ? 'committed' : 'pending');
            expect(reviews.length).toBe(1);
            expect(reviews[0]!.message).toContain('Skip marks only the hit');
            const event = reviews[0]!.events[0]!;
            expect(event.event).toContain('AC/20 Ammo · Right Torso');
            expect(event.description).toContain('5 shots × 20 damage = 100 base damage');
            expect(event.description).toContain('Caps internal damage at 10');
            expect(event.effects).toEqual(['Right Torso · [CASE] · 10 internal · 10 rear armor', 'MechWarrior feedback · 1 hit']);
            expect(h.state()).toEqual([1, 11, 2, 1]);
        });

        it(`resolves a received weapon hit once with Internal Explosions on ${mode}`, async () => {
            explosions = mode;
            chances = 'ask';
            const h = await kingCrab();
            expect(await h.game.applyWeaponHits(h.instanceId, { family: 'mek', groups: [{
                location: 'RT', rear: false, damage: 1, arc: 'front',
                throughArmorCritical: true, source: { kind: 'weapon', types: [] },
            }] }, 'pending')).toBeTrue();
            expect(picks.length).toBe(1);
            expect(reviews.length).toBe(mode === 'ask' ? 1 : 0);
            expect(h.state()).toEqual([1, 11, 2, 1]);
            expect(h.unit.query().turnState().pendingCriticalEvents).toBeUndefined();
            expect(h.unit.query().turnState().weaponAttack).toBeUndefined();
        });
    }

    it('can roll, select and detonate the bin during fully automatic combat', async () => {
        const h = await kingCrab();
        chances = 'yes';
        // An 8 owes one hit. The last of the five eligible slots is the ammo. No secondary critical.
        spyOn(Math, 'random').and.returnValues(d6Random(4), d6Random(4), 0.99, 0, 0, 0);
        expect(await h.game.applyWeaponHits(h.instanceId, { family: 'mek', groups: [{
            location: 'RT', rear: false, damage: 1, arc: 'front',
            throughArmorCritical: true, source: { kind: 'weapon', types: [] },
        }] }, 'pending')).toBeTrue();
        expect(picks).toEqual([]);
        expect(reviews).toEqual([]);
        expect(h.state()).toEqual([1, 11, 2, 1]);
        expect(TestBed.inject(CBTAutomationToastService).show).toHaveBeenCalledWith(h.instanceId, jasmine.any(String),
            jasmine.stringMatching(/AC\/20 Ammo explosion · 100 base damage.*10 internal · 10 rear armor/), 'error');
    });

    it('keeps only the hit on Skip or No, leaves Cancel unchanged and ignores an empty bin', async () => {
        const h = await kingCrab();
        decision = 'cancel';
        await h.mark();
        expect(h.state()).toEqual([0, 21, 12, 0]);
        decision = 'skip';
        await h.mark();
        expect(h.state()).toEqual([1, 21, 12, 0]);
        const repair = () => h.game.dispatch(h.instanceId, { type: 'repair-critical', slotId: h.bin.id, hits: 1, target: 'pending' });
        await repair();
        decision = 'accept';
        explosions = 'no';
        await h.mark();
        expect(h.state()).toEqual([1, 21, 12, 0]);
        await repair();
        explosions = 'yes';
        await h.game.dispatch(h.instanceId, { type: 'spend-ammo', componentId: h.bin.componentIds[0]!, amount: 5 });
        await h.mark();
        expect(h.state()).toEqual([1, 21, 12, 0]);
        expect(reviews.length).toBe(2);
    });

    it('asks under Auto for a manually selected Critical Roll or Critical Chance hit', async () => {
        for (const standalone of [true, false]) {
            const h = await kingCrab();
            await h.game.dispatch(h.instanceId, {
                type: 'queue-mek-critical-hits', eventId: 'sheet', locationId: rt, target: 'pending', count: 1,
                ...(standalone && { selection: { roll: [1, 5], rolledSlotId: h.bin.id } }),
            });
            expect(h.state()).toEqual([1, 11, 2, 1]);
        }
        expect(reviews.length).toBe(2);
        expect(picks.length).toBe(1);
        expect(picks[0]!.slots[4]!.option?.explosive).toBeTrue();
    });
});

describe('Pilot hits through the force dispatcher', () => {
    let mode: 'ask' | 'yes' | 'no';
    let trackPhaseAndTurn: boolean;
    let realPhases: boolean;
    let createDialog: jasmine.Spy;
    let show: jasmine.Spy;

    beforeEach(() => {
        mode = 'ask';
        trackPhaseAndTurn = true;
        realPhases = false;
        show = jasmine.createSpy('show');
        createDialog = jasmine.createSpy('createDialog').and.callFake(
            (_component: unknown, { data }: { data: { checks: AutomationCheck[] } }) => ({
                closed: of(data.checks.map(check => ({ id: check.id, outcome: 'success', dice: [6, 6] }))),
            }));
        TestBed.configureTestingModule({ providers: [
            { provide: OptionsService, useValue: {
                options: () => ({ trackPhaseAndTurn, realPhases, CBTOptionalRules: {} }),
                cbtAutomationMode: (key: string) => key === 'pilotHitsAndConsciousnessCheck' ? mode : 'no',
            } },
            { provide: DialogsService, useValue: { createDialog } },
            { provide: CBTAutomationToastService, useValue: { show } },
        ] });
    });

    function pilot(ruleset: 'core-2026' | 'total-warfare') {
        const h = createHarness(ruleset);
        const game = gameDispatcher(h);
        const unit = h.fixture.instance;
        const positionId = h.snapshot().crewAssignment.positions[0]!.positionId;
        const head = [...h.fixture.index.locations.values()].find(loc => loc.code === 'HD')!;
        const dispatch = (command: CBTUnitCommand) => game.dispatch(h.instanceId, command);
        const mark = (wounds: number) => dispatch(recordSheetCommand(
            { kind: 'crew-wounds', positionId, wounds, context: h.snapshot().editContext },
            { query: unit.query(), heatSinkCount: 10 }, trackPhaseAndTurn));
        return { h, game, unit, positionId, head, dispatch, mark, state: () => unit.query().crewState(positionId) };
    }

    const targets = () => createDialog.calls.allArgs().map(([, config]) => config.data.checks[0].targetNumber);

    it('asks immediately at each new TW wound level and ignores corrections and profile changes', async () => {
        const p = pilot('total-warfare');
        await p.mark(2);
        await p.mark(1);
        await p.dispatch({ type: 'set-crew-state', positionId: p.positionId, wounds: 3, unconscious: false, ejected: false });
        expect(targets()).toEqual([3, 5]);
        expect(p.state().wounds).toBe(3);
        expect(show).not.toHaveBeenCalled();
    });

    it('does not apply a cancelled wound, and leaves manual tracking available with automation off', async () => {
        const p = pilot('total-warfare');
        createDialog.and.returnValue({ closed: of(undefined) });
        expect((await p.mark(1)).changed).toBeFalse();
        expect(p.state().wounds).toBe(0);
        mode = 'no';
        await p.mark(1);
        expect(p.state().wounds).toBe(1);
        expect(createDialog).toHaveBeenCalledTimes(1);
        expect(show).not.toHaveBeenCalled();
    });

    it('skips consciousness checks for an ejected pilot or a fatal wound', async () => {
        const p = pilot('total-warfare');
        await p.dispatch({ type: 'set-crew-state', positionId: p.positionId, wounds: 0, unconscious: false, ejected: true });
        await p.mark(1);
        await p.dispatch({ type: 'set-crew-state', positionId: p.positionId, wounds: 5, unconscious: false, ejected: false });
        await p.mark(6);
        expect(p.state().wounds).toBe(6);
        expect(createDialog).not.toHaveBeenCalled();
    });

    it('auto-rolls, reports a knockout, schedules recovery and stops rolling for the unconscious pilot', async () => {
        mode = 'yes';
        const p = pilot('total-warfare');
        spyOn(Math, 'random').and.returnValue(0);
        await p.mark(2);
        await p.mark(3);
        expect(p.state().wounds).toBe(3);
        expect(p.state().unconscious).toBeTrue();
        expect(p.state().recoveryReadyTurn).toBe(p.unit.snapshot().turn.turnCounter + 1);
        expect(createDialog).not.toHaveBeenCalled();
        expect(show).toHaveBeenCalledTimes(1);
        expect(show.calls.first().args[2]).toContain('FAILED (2 vs 3+)');
    });

    it('combines a Core wound mark and head damage into one check at phase end and clears corrected wounds', async () => {
        const p = pilot('core-2026');
        await p.mark(1);
        expect(p.unit.snapshot().turn.consciousnessRollsDue).toEqual([p.positionId]);
        await p.mark(0);
        expect(p.unit.snapshot().turn.consciousnessRollsDue).toBeUndefined();
        await p.mark(1);
        mode = 'yes';
        await p.dispatch({ type: 'damage-armor', faceId: p.head.armorFaceIds[0]!, amount: 2, target: 'pending' });
        expect(p.state().wounds).toBe(2);
        expect(p.unit.snapshot().turn.consciousnessRollsDue).toEqual([p.positionId]);
        expect(createDialog).not.toHaveBeenCalled();
        expect(show).not.toHaveBeenCalled();
        mode = 'ask';
        await p.dispatch({ type: 'end-phase' });
        expect(targets()).toEqual([5]);
        expect(p.unit.snapshot().turn.consciousnessRollsDue).toBeUndefined();
    });

    it('checks Core hits immediately in Movement and when phases are off, but waits during combat', async () => {
        const p = pilot('core-2026');
        realPhases = true;
        await p.mark(1);
        expect(targets()).toEqual([3]);
        await p.dispatch({ type: 'replace-turn-state', turn: { ...p.unit.snapshot().turn, turnStep: 3 } });
        await p.mark(2);
        expect(targets()).toEqual([3]);
        await p.dispatch({ type: 'end-phase' });
        expect(targets()).toEqual([3, 5]);
        trackPhaseAndTurn = false;
        await p.mark(3);
        expect(targets()).toEqual([3, 5, 7]);
    });

    it('counts armor overflow once, a separate internal hit once, and honors Auto for incoming head hits', async () => {
        mode = 'yes';
        const p = pilot('total-warfare');
        spyOn(Math, 'random').and.returnValue(0.99);
        const group = { location: 'HD', rear: false, damage: 1, arc: 'front' as const,
            throughArmorCritical: false, source: { kind: 'weapon' as const, types: [] } };
        await p.game.applyWeaponHits(p.h.instanceId, { family: 'mek', groups: [group] }, 'committed');
        const faceId = p.head.armorFaceIds[0]!;
        await p.dispatch({ type: 'damage-armor', faceId, amount: p.unit.query().remainingArmor(faceId), target: 'committed' });
        const internal = { type: 'damage-internal', locationId: p.head.id, amount: 1, target: 'committed' } as const;
        await p.dispatch({ ...internal, armorDamagedBySameHit: true });
        expect(p.state().wounds).toBe(2);
        await p.dispatch(internal);
        expect(p.state().wounds).toBe(3);
        expect(createDialog).not.toHaveBeenCalled();
        expect(show).toHaveBeenCalledTimes(3);
    });
});

function gameDispatcher(h: ReturnType<typeof createHarnessForFixture>, onChange?: (command: CBTUnitCommand) => void) {
    return new CBTForceUnitCommandDispatcher(h.force, TestBed.inject(Injector), {
        readOnly: () => false, instanceIds: () => [h.instanceId], snapshot: h.snapshot,
        heatPolicy: () => 'automatic', dispatchCore: async (_id, command) => {
            const result = h.fixture.instance.dispatch(command);
            if (result.changed) onChange?.(command);
            return result;
        },
        commitTurnBatch: jasmine.createSpy('commitTurnBatch'),
        endTurnForAllCore: jasmine.createSpy('endTurnForAllCore'),
    });
}

function createHarness(ruleset: 'core-2026' | 'total-warfare' = 'core-2026') {
    const instanceId = `unit:automation:${ruleset}`;
    const fixture = createDirectMekRuntimeFixture(ruleset, instanceId);
    return createHarnessForFixture(fixture, ruleset, instanceId);
}

function createHarnessForFixture<T extends Pick<DirectMekRuntimeFixture, 'entity' | 'index' | 'instance' | 'identity'>>(
    fixture: T,
    ruleset: 'core-2026' | 'total-warfare',
    instanceId: string,
) {
    const snapshot = (): CBTUnitSnapshot => Object.freeze({
        instanceId,
        entity: fixture.entity,
        index: fixture.index,
        uuid: fixture.identity,
        ruleset,
        crewAssignment: fixture.instance.query().crewAssignment(),
        editContext: { owner: fixture.instance, state: fixture.instance.snapshot() },
        state: fixture.instance.snapshot(),
        query: fixture.instance.query(),
    });
    const member = { id: instanceId } as CBTForceMember;
    const force = { getUnitSnapshot: () => snapshot(), getCBTMembers: () => [member] } as unknown as CBTForce;
    const dispatch = async (command: CBTUnitCommand) => fixture.instance.dispatch(command);
    return { fixture, force, instanceId, snapshot, dispatch, member };
}

/** 15 outside heat against the fixture's 10 heat sinks: heat for End Turn to calculate. */
function generateHeat(harness: ReturnType<typeof createHarnessForFixture>): void {
    const result = harness.fixture.instance.dispatch({ type: 'add-outside-heat', amount: 15, target: 'committed' });
    if (!result.accepted || !result.changed) throw new Error('Outside heat setup was rejected');
}

function setPendingHeat(
    harness: ReturnType<typeof createHarnessForFixture>,
    heat: number,
): void {
    const result = harness.fixture.instance.dispatch({
        type: 'set-pending-heat',

        heat,
    });
    if (!result.accepted) throw new Error('Failed to seed pending Mek heat');
}

function explosiveCriticalCommand(
    fixture: DirectMekRuntimeFixture,
    protection?: 'case' | 'case-ii',
): CBTUnitCommand {
    for (const location of fixture.index.locations.values()) {
        const profile = fixture.instance.query().mekCriticalRollProfile(location.id, 'committed');
        for (const results of profile.validRolls) {
            const plan = fixture.instance.query().mekCriticalRoll(location.id, results, 'committed');
            if (plan.kind === 'applied'
                && (plan.explosion || plan.pendingExplosion)
                && (protection === undefined
                    || plan.explosion?.locations.some(locationDamage =>
                        locationDamage.protection === protection))) {
                return {
                    type: 'apply-mek-critical-roll',

                    locationId: location.id,
                    results,
                    target: 'committed',
                };
            }
        }
    }
    throw new Error('The direct Mek fixture has no explosive critical slot');
}

function d6Random(result: number): number {
    return (result - 0.5) / 6;
}
