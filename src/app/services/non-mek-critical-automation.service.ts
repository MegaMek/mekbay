// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { inject, Injectable } from '@angular/core';

import type { AutomationReviewEvent } from '../models/automation-review.model';
import { caseKindLabel } from '../models/case-equipment.model';
import type { CBTForce } from '../models/cbt-force.model';
import type { CBTForceUnitCommandDispatch } from '../models/cbt-force.types';
import { hasMekRuntime, hasNonMekRuntime, type CBTNonMekUnitSnapshot } from '../models/cbt-unit-snapshot';
import type { InternalBayLoad } from '../models/runtime/internal-bay-loads';
import type { ComponentId, LocationId } from '../models/entity/entity-identifiers';
import { supportVehicleBarRating } from '../models/entity/entities/support-vehicle';
import type { VehicleMotiveType } from '../models/entity/types/motive';
import { isAeroEntity, isCapitalAeroVessel, isProtoMekEntity, isVehicleEntity } from '../models/entity/utils/entity-type-guards';
import { AmmoEquipment, MiscEquipment, WeaponEquipment } from '../models/equipment.model';
import { escalatingFailureCriticalExplosionDamage } from '../models/escalating-equipment.model';
import { supportEquipmentExplosionDamage } from '../models/support-equipment.model';
import {
    AERO_CRITICAL_LABELS,
    AERO_CRITICAL_TARGET,
    aeroExplosionStructuralIntegrityDamage,
    type AeroCriticalType,
} from '../models/rules/aero-critical-rules';
import {
    protoMekCriticalPilotHits,
    protoMekCriticalReferences,
    protoMekTorsoCriticalResults,
} from '../models/rules/protomek-critical-rules';
import {
    ABLATION_CRITICAL_MODIFIER,
    armorForCriticalCheck,
    armorPiercingCheckModifiers,
    armorPiercingCheckPassesDestroyedLocation,
    ignoresSpecialArmor,
    swarmCriticalModifier,
} from '../models/rules/armor-damage-rules';
import { gameRulesFor } from '../models/rules/game-rules';
import { systemDamageId, type SystemDamageKind } from '../models/rules/system-damage-rules';
import {
    vehicleCriticalColumn,
    vehicleCriticalEffect,
    applicableVehicleCriticalEffect,
    vehicleMotiveModifiers,
    vehicleMotiveStage,
    VEHICLE_CRITICAL_LABELS,
    type VehicleCriticalEffect,
    type VehicleCriticalFacts,
} from '../models/rules/vehicle-critical-rules';
import type { CBTRuntimeLocation, RuntimeStatePerspective } from '../models/runtime/cbt-unit-runtime';
import { rollD6, roll2D6, twoD6Total } from '../models/runtime/mek-automation-rules';
import { nonMekWeaponAttackGroups } from '../models/runtime/non-mek-weapon-attack-groups';
import {
    type ComponentDestructionCommand,
    nonMekHitDestroysComponent,
    vehicleExplosionProtection,
    vehicleHotLoadBlasts,
    vehicleInternalExplosionDamage,
} from '../models/runtime/non-mek-unit-instance';
import {
    ammoBinExplosionDamage,
    mekExplosionProtectionBadge,
    explosiveWeapon,
    resolveMekCriticalChance,
} from '../models/runtime/mek-critical-hit-v2';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import { componentIdForMount } from '../models/runtime/unit-runtime-index';
import { CBTAutomationToastService } from './cbt-automation-toast.service';
import { CBTAutomationService } from './cbt-automation.service';
import { explosionBaseDamage, reviewInternalExplosion } from './internal-explosion-review';
import { remainingInternalBayLoads } from '../models/runtime/internal-bay-loads';
import { systemDamageStageCaption } from '../models/runtime/system-damage-presentation';
import { CBTCrewHitAutomationService } from './cbt-crew-hit-automation.service';
import { directAutomationSubject } from './direct-automation-subject';
import type { NonMekDamageGroup, NonMekDamageGroupOutcome, PreparedDirectNonMekAutomationCommand } from './direct-non-mek-automation.service';
import { OptionsService } from './options.service';

type Target = 'committed' | 'pending';

/** What one result does: the consequences shown for review and the commands it dispatches. */
type CriticalEffect = Omit<PlannedCritical, 'description'>;

/** One roll a damage group owes, planned against the unit as the previous roll left it. */
interface CriticalCheck {
    readonly event: string;
    readonly plan: (snapshot: CBTNonMekUnitSnapshot) => PlannedCritical | null;
}

/** One applied critical: its review text and the commands it dispatches. */
interface PlannedCritical {
    readonly description: string;
    readonly effects: readonly string[];
    readonly apply: (dispatch: CBTForceUnitCommandDispatch) => Promise<boolean>;
}

/**
 * Critical and motive rolls owed by damage to non-Mek units, read on each unit's own tables and applied
 * through the same review as Mek criticals ('criticalHitChanceCheck').
 */
@Injectable({ providedIn: 'root' })
export class NonMekCriticalAutomationService {
    private readonly automation = inject(CBTAutomationService);
    private readonly automationToasts = inject(CBTAutomationToastService);
    private readonly crewHitAutomation = inject(CBTCrewHitAutomationService);
    private readonly options = inject(OptionsService);
    private reviews = 0;

    /** Rolls and applies the checks one applied damage group owes; false only when a command is rejected. */
    async resolveDamageGroup(
        force: CBTForce,
        instanceId: string,
        group: NonMekDamageGroup,
        outcome: NonMekDamageGroupOutcome,
        target: Target,
        dispatch: CBTForceUnitCommandDispatch,
        pilot = { wounded: false },
    ): Promise<boolean> {
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') return true;
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return true;
        // Each check reads the unit as the previous one left it.
        for (const check of this.criticalChecks(force, snapshot, group, outcome, target, pilot)) {
            const current = this.snapshot(force, instanceId);
            if (!current || current.query.destroyed()) return true;
            const plan = check.plan(current);
            if (plan && !await this.review(force, instanceId, check.event, plan, dispatch)) return false;
        }
        return true;
    }

    /**
     * Rolls on the Vehicle Critical Hits Table once for each inferno missile, at the location it struck: -2 for a
     * combat vehicle or an armored-chassis support vehicle with BAR 10, and -2 more while hardened armor remains
     * there (TW p. 142; MegaMek deliverInfernoMissiles).
     */
    async resolveInfernoCriticals(
        force: CBTForce,
        instanceId: string,
        locationIds: readonly LocationId[],
        target: Target,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') return true;
        const perspective = perspectiveOf(target);
        for (const locationId of locationIds) {
            const current = this.snapshot(force, instanceId);
            const location = current?.index.locations.get(locationId);
            if (!current || !location || current.query.destroyed()) return true;
            const entity = current.entity;
            const armoredChassis = [...current.index.components.values()]
                .some(component => component.mount.equipment?.hasFlag('F_ARMORED_CHASSIS') === true);
            const combatVehicle = !entity.isSupportVehicle()
                || (armoredChassis && supportVehicleBarRating(entity, location.code) >= 10);
            const hardened = entity.armorAt(location.code)?.type === 'HARDENED'
                && location.armorFaceIds.some(faceId => current.query.remainingArmor(faceId, perspective) > 0);
            const modifier = (combatVehicle ? -2 : 0) + (hardened ? -2 : 0);
            const plan = this.planVehicleCritical(force, current, locationId, modifier, 'inferno', target, 2);
            if (plan && !await this.review(force, instanceId, 'Critical Hit', plan, dispatch)) return false;
        }
        return true;
    }

    /**
     * A ProtoMek location inferno missiles destroyed crosses off its critical boxes and wounds the pilot as any
     * destroyed location does (TW p. 142).
     */
    async resolveDestroyedProtoMekLocations(
        force: CBTForce,
        instanceId: string,
        locationIds: readonly LocationId[],
        target: Target,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') return true;
        const pilot = { wounded: false };
        for (const locationId of new Set(locationIds)) {
            const current = this.snapshot(force, instanceId);
            if (!current || current.query.destroyed()) return true;
            const plan = this.planProtoMekCritical(force, current, locationId, target, 0, pilot);
            if (plan && !await this.review(force, instanceId, 'Critical Hit', plan, dispatch)) return false;
        }
        return true;
    }

    /** The rolls one group owes on the struck unit's own tables, in rules order. */
    private criticalChecks(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        group: NonMekDamageGroup,
        outcome: NonMekDamageGroupOutcome,
        target: Target,
        pilot: { wounded: boolean },
    ): readonly CriticalCheck[] {
        const entity = snapshot.entity;
        if (isVehicleEntity(entity)) {
            return [
                ...vehicleCriticalChecks(snapshot, group, outcome).map(check => ({
                    event: 'Critical Hit',
                    plan: (current: CBTNonMekUnitSnapshot) =>
                        this.planVehicleCritical(force, current, check.locationId, check.modifier, check.reason, target, group.projectileDamage ?? group.damage),
                })),
                ...(group.effects.includes('motive') ? [{
                    event: 'Motive System Damage',
                    plan: (current: CBTNonMekUnitSnapshot) => this.planVehicleMotive(current, group, target),
                }] : []),
            ];
        }
        const aeroCritical = group.aeroCritical;
        if (isAeroEntity(entity) && aeroCritical) {
            const applied = outcome.capitalDamage === undefined ? group : { ...group, damage: outcome.capitalDamage };
            return aeroCriticalChances(snapshot, group, outcome).map(check => ({
                event: 'Critical Hit',
                plan: (current: CBTNonMekUnitSnapshot) =>
                    this.planAeroCritical(force, current, applied, aeroCritical, check.reason, check.modifier, target),
            }));
        }
        if (isProtoMekEntity(entity)) {
            // TW p.185: each damaged internal location rolls. An armor-only AP check goes to the face hit.
            const armorPiercing = armorPiercingCheck(snapshot, group, outcome);
            return [
                ...[...new Set(outcome.structureDamaged)].map(locationId => ({ locationId, modifier: 0 })),
                ...(armorPiercing ? [armorPiercing] : []),
            ].map(({ locationId, modifier }) => ({
                event: 'Critical Hit',
                plan: (current: CBTNonMekUnitSnapshot) =>
                    this.planProtoMekCritical(force, current, locationId, target, modifier, pilot),
            }));
        }
        return [];
    }

    private planVehicleCritical(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        locationId: LocationId,
        modifier: number,
        reason: string,
        target: Target,
        damage: number,
    ): PlannedCritical | null {
        const location = snapshot.index.locations.get(locationId);
        if (!location) return null;
        const perspective = perspectiveOf(target);
        const loads = remainingInternalBayLoads(snapshot.state.internalBayLoads, target === 'pending' ? snapshot.state.pendingCombat.lostCargo : []).filter(load => {
            if ('cargo' in load) return true;
            const unit = force.getUnitSnapshot(load.unitId);
            return unit && !unit.query.destroyed();
        });
        const facts = { ...vehicleCriticalFacts(snapshot, location, perspective), hasInternalLoad: loads.length > 0 };
        const dice = roll2D6();
        const total = twoD6Total(dice) + modifier;
        const effect = vehicleCriticalEffect(total, vehicleCriticalColumn(location.code), facts);
        const description = `${location.code} (${reason}) · roll ${modifiedRoll(dice, modifier)}: ${effect ? VEHICLE_CRITICAL_LABELS[effect] : 'no critical hit'}`;
        if (!effect) return Object.freeze({ description, effects: Object.freeze([]), apply: async () => true });
        if (effect === 'cargo-hit') {
            const load = loads[Math.floor(Math.random() * loads.length)]!;
            if ('cargo' in load) return { description, effects: [load.cargo + ' is destroyed'], apply: async dispatch =>
                (await dispatch({ type: 'destroy-bay-cargo', bay: load.bay, cargo: load.cargo, target }, false)).accepted };
            const passenger = force.getUnitSnapshot(load.unitId);
            const label = passenger?.entity.displayName() ?? load.unitId;
            return { description, effects: [label + ' takes ' + damage + ' damage'], apply: async () => {
                const current = force.getUnitSnapshot(load.unitId);
                if (!current || !hasNonMekRuntime(current)) return false;
                const living = [...current.index.locations.values()].filter(loc => (loc.code === 'Infantry' || loc.code.startsWith('Trooper '))
                    && current.query.remainingInternal(loc.id, perspective) > 0);
                const struck = living[Math.floor(Math.random() * living.length)];
                if (!struck) return true;
                const face = struck.armorFaceIds[0];
                const absorbed = face ? Math.min(damage, current.query.remainingArmor(face, perspective)) : 0;
                if (face && absorbed && !(await force.dispatchUnitCommand(load.unitId, { type: 'damage-armor', faceId: face,
                    amount: absorbed, target })).accepted) return false;
                const internal = Math.min(damage - absorbed, current.query.remainingInternal(struck.id, perspective));
                return !internal || (await force.dispatchUnitCommand(load.unitId, { type: 'damage-internal',
                    locationId: struck.id, amount: internal, target })).accepted;
            } };
        }
        const vehicle = this.vehicleEffect(force, snapshot, location, effect, facts, target);
        return Object.freeze({ description, effects: vehicle.effects, apply: vehicle.apply });
    }

    /** The commands and consequences of one Vehicle Critical Hits Table result. */
    private vehicleEffect(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        location: CBTRuntimeLocation,
        effect: VehicleCriticalEffect,
        facts: VehicleCriticalFacts,
        target: Target,
    ): CriticalEffect {
        const perspective = perspectiveOf(target);
        const track = (system: SystemDamageKind, stage?: number, scope?: string): CBTUnitCommand => ({
            type: 'damage-track', damageTrackId: systemDamageId(system, stage, scope), amount: 1, target, timestamp: Date.now(),
        });
        const commands = (effects: readonly string[], ...list: CBTUnitCommand[]) => Object.freeze({
            effects: Object.freeze(effects),
            apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, list),
        });
        const crew = (state: 'stunned' | 'killed') => this.crewCommands(snapshot, state, target);
        const destroyLocation = (): CBTUnitCommand => ({
            type: 'damage-internal', locationId: location.id, amount: snapshot.query.remainingInternal(location.id, perspective), target,
        });
        const weapons = locationWeapons(snapshot, location.code, perspective);
        const airborne = snapshot.state.turn.airborne === true;
        switch (effect) {
            case 'driver-hit':
                return commands(['+2 to Driving Skill Rolls for the rest of the game'], track('driver'));
            case 'pilot-hit':
                return commands(['+2 to Driving Skill Rolls for the rest of the game',
                    ...(airborne ? ['Make a Driving Skill Roll or drop one elevation'] : [])], track('pilot'));
            case 'co-pilot-hit':
                return commands(['+1 to all to-hit rolls for the rest of the game'], track('copilot'));
            case 'commander-hit':
                return commands(['+1 to to-hit and Driving Skill Rolls for the rest of the game', 'The crew is stunned'],
                    track('commander'), ...crew('stunned'));
            case 'crew-stunned':
                return commands(['Next turn: Cruising speed at most, no other actions'], ...crew('stunned'));
            case 'crew-killed':
                return commands(airborne ? ['The crew is killed', 'The airborne vehicle crashes and is destroyed'] : ['The crew is killed'],
                    ...crew('killed'), ...(airborne ? [{ type: 'set-destroyed', destroyed: true } as const] : []));
            case 'weapon-malfunction': {
                const working = weapons.filter(weapon => weapon.status === 'available');
                const weapon = working[Math.floor(Math.random() * working.length)]!;
                return commands([`${weapon.name} malfunctions until the crew spends a Weapon Attack Phase clearing it`], {
                    type: 'set-component-status', componentId: weapon.componentId, status: 'disabled', target,
                });
            }
            case 'weapon-destroyed': {
                const { choice, weapon } = chooseDestroyedWeapon(weapons.filter(weapon => weapon.status !== 'destroyed'))!;
                const hit = weaponCriticalHit(snapshot, weapon, target);
                return {
                    effects: [`1D6 ${choice}: the ${choice <= 3 ? 'defender' : 'attacker'} chooses — ${hit.effect}`],
                    apply: dispatch => this.applyComponentHit(force, snapshot, hit.command, location.code, dispatch),
                };
            }
            case 'stabilizer':
                return commands([`Attacker movement modifier doubled for weapons in the ${location.code}`],
                    track('stabilizer', undefined, location.code));
            case 'sensors':
                return commands([facts.sensorHits + 1 >= 4 ? 'The vehicle can no longer fire weapons' : `+${facts.sensorHits + 1} to all to-hit rolls`], {
                    type: 'set-system-damage-level', system: 'sensors', level: facts.sensorHits + 1, target, timestamp: Date.now(),
                });
            case 'engine-hit':
                return commands(['The vehicle cannot move or change facing for the rest of the game',
                    ...(airborne ? [facts.vtol ? 'Make a Driving Skill Roll (+4) to land on suitable terrain' : 'Make a Driving Skill Roll to land on suitable terrain, or crash'] : [])],
                track('engine', 1), ...[...snapshot.index.damageTracks.values()]
                    .filter(turret => turret.system === 'turret-lock' && trackHits(snapshot, turret.id, perspective) === 0)
                    .map(turret => track('turret-lock', undefined, turret.scope)));
            case 'fuel-tank':
                return commands(['The fuel tank explodes and destroys the vehicle'], track('fuel-tank', 1));
            case 'ammunition': {
                const componentIds = ammunition(snapshot, perspective);
                return {
                    effects: ['All ammunition bins with shots remaining are lost'],
                    apply: dispatch => this.applyComponentHit(force, snapshot, {
                        type: 'set-component-statuses', componentIds, status: 'destroyed', target,
                    }, location.code, dispatch),
                };
            }
            case 'turret-jam':
                return commands(['The turret is stuck in its current facing until the crew spends a Weapon Attack Phase, '
                    + 'without firing, clearing the jam', 'A second Turret Jam locks the turret'], track('turret-jam', undefined, location.code));
            case 'turret-locks':
                return commands(['The turret is locked in its current facing'], track('turret-lock', undefined, location.code));
            case 'turret-blown-off':
                return commands(['The turret is blown off, destroying the vehicle'], destroyLocation());
            case 'rotor-damage':
                return commands(['−1 Cruising MP'], track('rotor'));
            case 'flight-stabilizer':
                return commands(['+3 to Driving Skill Rolls'], track('flight-stabilizer'));
            case 'rotors-destroyed':
                return commands(['The rotors are destroyed'], destroyLocation());
            case 'cargo-hit':
                return commands([]);
        }
    }

    /** A sheet hit uses the equipment's location. Table results supply the struck location or weapon arc. */
    async prepareComponentHit(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        command: ComponentDestructionCommand,
        struck?: string,
    ): Promise<PreparedDirectNonMekAutomationCommand> {
        if (command.applyExplosion !== undefined || (!isVehicleEntity(snapshot.entity) && !isAeroEntity(snapshot.entity))) {
            return { command };
        }
        const target = command.target;
        const perspective = perspectiveOf(target);
        const ids = command.type === 'set-component-status' ? [command.componentId] : command.componentIds;
        const hotLoads = vehicleHotLoadBlasts(snapshot, snapshot.state, () => snapshot.query, command);
        const sources = ids.flatMap(id => {
            const mount = snapshot.index.components.get(id)?.mount;
            if (!mount || snapshot.query.componentStatus(id, perspective) === 'destroyed'
                || (command.type === 'hit-components'
                    && !nonMekHitDestroysComponent(snapshot.index, snapshot.state, snapshot.ruleset, id, perspective))) return [];
            const equipment = mount.equipment;
            // Only the vehicle table's Ammunition result supplies bins and a struck location (TW p. 194).
            // Editing a bin is never a critical hit. Aerospace heat explosions have their own trigger.
            const ammo = struck !== undefined && isVehicleEntity(snapshot.entity) && equipment instanceof AmmoEquipment
                ? snapshot.query.ammoEquipment(id) : null;
            const shots = ammo ? snapshot.query.remainingAmmo(id) : 0;
            let damage = 0;
            if (ammo) {
                damage = ammoBinExplosionDamage(ammo, shots, snapshot.ruleset);
            } else if (equipment instanceof WeaponEquipment && explosiveWeapon(equipment)) {
                damage = gameRulesFor(snapshot.ruleset).getExplosiveWeaponDamage(equipment,
                    typeof equipment.critSlots === 'number' ? equipment.critSlots : 0);
            } else if (equipment instanceof MiscEquipment && equipment.isExplosive()) {
                damage = supportEquipmentExplosionDamage(equipment) ?? escalatingFailureCriticalExplosionDamage(
                    equipment, snapshot.state.components.get(id)?.escalatingFailure?.active === true) ?? 0;
            }
            return damage > 0 ? [{ name: ammo?.name ?? mount.displayName(), code: mount.location, damage, shots }] : [];
        });
        const source = sources[0];
        if (!source && !hotLoads.length) return { command };
        const mode = this.options.cbtAutomationMode('internalExplosionsCheck');
        if (mode === 'no') {
            return { command: { ...command, applyExplosion: false } };
        }

        // Closing cancels a sheet edit. A received attack keeps no owed hit, so closing would drop the rest of it.
        const manual = struck === undefined;
        const subject = directAutomationSubject(snapshot, this.options.options().displayUnitNameFormat);
        const id = `explosion:${snapshot.instanceId}:${++this.reviews}`;
        if (hotLoads.length) {
            // The runtime applies these with the launcher hit, including the CASE-P roll.
            const applyExplosion = await reviewInternalExplosion(this.automation, {
                id, subject, event: 'Hot-loaded launcher explosion',
                description: 'Each launcher explodes in its own location. Vehicles do not roll for a secondary ammo explosion.',
                effects: hotLoads.map(blast => `${blast.name} · ${blast.location.code} · ${blast.damage} base damage`),
            }, manual, manual);
            return applyExplosion === null ? { command, cancelled: true } : { command: { ...command, applyExplosion } };
        }
        if (!source) return { command };
        let explosion: CriticalEffect;
        const arc = struck ?? source.code;
        const damage = sources.reduce((sum, row) => sum + row.damage, 0);
        if (isVehicleEntity(snapshot.entity)) {
            const location = [...snapshot.index.locations.values()].find(row => row.code === arc && row.internalPoints > 0);
            if (!location) return { command };
            explosion = this.vehicleExplosion(snapshot, location, damage, target);
        } else {
            explosion = this.aeroExplosion(force, snapshot, arc, sources.map(row => row.damage), target);
        }
        const equipment = [...new Set(sources.map(row => row.name))].join(' + ');
        const apply = await reviewInternalExplosion(this.automation, {
            id, subject, event: `${equipment} · ${arc}`,
            description: explosionBaseDamage(damage, sources.length === 1 ? source.shots : undefined),
            effects: explosion.effects,
        }, manual, manual);
        if (apply === null) return { command, cancelled: true };
        if (!apply) return { command };
        if (manual || mode !== 'yes') return { command, explosion: explosion.apply };
        return { command, explosion: async dispatch => {
            if (!await explosion.apply(dispatch)) return false;
            this.automationToasts.show(snapshot.instanceId, subject,
                `${equipment} explosion · ${damage} base damage · ${explosion.effects.join(' · ')}`, 'error');
            return true;
        } };
    }

    private async applyComponentHit(
        force: CBTForce, snapshot: CBTNonMekUnitSnapshot, command: ComponentDestructionCommand,
        struck: string, dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const prepared = await this.prepareComponentHit(force, snapshot, command, struck);
        if (prepared.cancelled) return false;
        const result = await dispatch(prepared.command, false);
        return result.accepted && (!result.changed || !prepared.explosion || prepared.explosion(dispatch));
    }

    /** Explosive weapons cost SI. Only aerospace fighters and small craft suffer feedback (TW pp. 41, 161, 240). */
    private aeroExplosion(
        force: CBTForce, snapshot: CBTNonMekUnitSnapshot, arc: string, damages: readonly number[], target: Target,
    ): CriticalEffect {
        const perspective = perspectiveOf(target);
        const si = [...snapshot.index.locations.values()].find(candidate => candidate.code === 'SI');
        if (!si) return { effects: [], apply: async () => true };
        const protection = snapshot.entity.ammoCaseProtection(arc, mount =>
            snapshot.query.componentStatus(componentIdForMount(mount), perspective) === 'available');
        const damage = Math.min(damages.reduce((sum, raw) => sum + aeroExplosionStructuralIntegrityDamage(raw, protection), 0),
            snapshot.query.remainingInternal(si.id, perspective));
        const pilotHit = snapshot.entity.entityType === 'Aero' || snapshot.entity.entityType === 'SmallCraft';
        return {
            effects: [
                `${damage} structural integrity damage` + (protection
                    ? ` [${caseKindLabel(protection)}]` : ''),
                ...(pilotHit ? ['1 pilot hit'] : []),
            ],
            apply: async dispatch => (!damage || (await dispatch({ type: 'damage-internal', locationId: si.id,
                amount: damage, target }, false)).accepted) && (!pilotHit || this.applyPilotHits(force, snapshot.instanceId, 1, dispatch)),
        };
    }

    /**
     * Core resolves ammunition and component explosions in the struck location (pp. 96–97, 207).
     * Under TW vehicle CASE vents the blast into rear armor and stuns the crew (p. 194).
     */
    private vehicleExplosion(
        snapshot: CBTNonMekUnitSnapshot,
        location: CBTRuntimeLocation,
        damage: number,
        target: Target,
    ): CriticalEffect {
        const perspective = perspectiveOf(target);
        const { protection, roll } = vehicleExplosionProtection(snapshot.entity, snapshot.query, location, perspective, rollD6);
        const ventResult = roll === undefined ? [] : [`CASE-P rolled ${roll}: ${protection === 'none' ? 'failed to vent' : 'vented'}`];
        const ventsRear = snapshot.ruleset === 'total-warfare' && protection !== 'none';
        const rearFace = ventsRear ? [...snapshot.index.locations.values()].find(candidate => candidate.code === 'Rear')?.armorFaceIds[0]
            : undefined;
        if (rearFace !== undefined) {
            const stun = applicableVehicleCriticalEffect('crew-stunned', vehicleCriticalFacts(snapshot, location, perspective));
            const armor = Math.min(damage, snapshot.query.remainingArmor(rearFace, perspective));
            return Object.freeze({
                effects: Object.freeze([...ventResult, `CASE vents the blast · ${armor} rear armor damage`,
                    ...(stun ? [`The crew is ${stun === 'crew-killed' ? 'killed' : 'stunned'}`] : [])]),
                apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, [
                    ...(armor > 0 ? [{ type: 'damage-armor', faceId: rearFace, amount: armor, target } as const] : []),
                    ...(stun ? this.crewCommands(snapshot, stun === 'crew-killed' ? 'killed' : 'stunned', target) : []),
                ]),
            });
        }
        const blast = vehicleInternalExplosionDamage(snapshot.ruleset, snapshot.query, location, perspective, damage, protection);
        return Object.freeze({
            effects: Object.freeze([...ventResult, ...(protection === 'none' ? [] : [mekExplosionProtectionBadge(protection)]),
                `${blast.internalDamage} damage to the ${location.code} internal structure`,
                ...(blast.armorDamage > 0 ? [`${blast.armorDamage} damage to the ${location.code} armor`] : [])]),
            apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, [
                ...(blast.internalDamage > 0 ? [
                    { type: 'damage-internal', locationId: location.id, amount: blast.internalDamage, target } as const,
                ] : []),
                ...(blast.armorDamage > 0 ? [
                    { type: 'damage-armor', faceId: location.armorFaceIds[0]!, amount: blast.armorDamage, target } as const,
                ] : []),
            ]),
        });
    }

    /** A motive roll (TW p.193); a VTOL's rotor hit instead costs one Cruising MP. */
    private planVehicleMotive(snapshot: CBTNonMekUnitSnapshot, group: NonMekDamageGroup, target: Target): PlannedCritical | null {
        const timestamp = Date.now();
        const perspective = perspectiveOf(target);
        if (snapshot.entity.unitType() === 'VTOL') {
            return Object.freeze({
                description: 'Rotor hit: −1 Cruising MP',
                effects: Object.freeze([]),
                apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, [{
                    type: 'damage-track', damageTrackId: systemDamageId('rotor'), amount: 1, target, timestamp,
                }]),
            });
        }
        const armoredMotive = [...snapshot.index.components.values()].some(component =>
            component.mount.equipment?.hasFlag('F_ARMORED_MOTIVE_SYSTEM') === true
            && snapshot.query.componentStatus(component.id, perspective) === 'available');
        const modifiers = vehicleMotiveModifiers(group.arc, snapshot.entity.motiveType() as VehicleMotiveType, armoredMotive);
        const dice = roll2D6();
        const total = twoD6Total(dice) + modifiers.reduce((sum, row) => sum + row.value, 0);
        const stage = vehicleMotiveStage(total);
        const trackId = systemDamageId('motive', stage);
        const definition = stage > 0 ? snapshot.index.damageTracks.get(trackId) : undefined;
        const applies = definition !== undefined && trackHits(snapshot, trackId, perspective) < definition.maximumHits;
        const label = ['no effect', 'minor damage (+1 Driving Skill Rolls)', 'moderate damage (−1 Cruising MP, +2 Driving Skill Rolls)',
            'heavy damage (half Cruising MP, +3 Driving Skill Rolls)', 'major damage: immobile'][stage]!;
        return Object.freeze({
            description: `Rolled ${twoD6Total(dice)}${modifiers.length ? ` → ${total}` : ''}: ${label}`,
            effects: Object.freeze([
                ...modifiers.map(row => `${row.label} ${row.value > 0 ? '+' : '−'}${Math.abs(row.value)}`),
                ...(stage > 0 && !applies ? ['Already suffered; no further effect'] : []),
            ]),
            apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, applies
                ? [{ type: 'damage-track', damageTrackId: trackId, amount: 1, target, timestamp }]
                : []),
        });
    }

    /**
     * A ProtoMech location's critical roll, or, once the location is destroyed, every box crossed off. Filled
     * shaded boxes wound the pilot; the last arm, leg and head boxes destroy the location (TW pp.185-186).
     */
    private planProtoMekCritical(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        locationId: LocationId,
        target: Target,
        modifier = 0,
        pilot = { wounded: false },
    ): PlannedCritical | null {
        const entity = snapshot.entity;
        const location = snapshot.index.locations.get(locationId);
        if (!isProtoMekEntity(entity) || !location) return null;
        const perspective = perspectiveOf(target);
        const reference = protoMekCriticalReferences(entity).find(row => row.location === location.code);
        const boxes = reference?.effects.length ?? 0;
        if (!reference || boxes === 0) return null;
        const system = reference.system;
        let filled = 0;
        while (filled < boxes && trackHits(snapshot, systemDamageId(system, filled + 1), perspective) > 0) filled++;
        const locationDestroyed = snapshot.query.remainingInternal(location.id, perspective) === 0;
        // The main gun cannot suffer a critical hit; its box only goes with the location.
        if (filled >= boxes || (!locationDestroyed && system === 'main-gun')) return null;
        let to = boxes;
        let description = `${location.code} destroyed: every critical box is crossed off`;
        if (!locationDestroyed) {
            const dice = roll2D6();
            const chance = resolveMekCriticalChance(twoD6Total(dice) + modifier, false);
            const count = chance.kind === 'critical-hits' ? chance.count : 0;
            to = Math.min(boxes, filled + count);
            description = `${location.code} · roll ${modifiedRoll(dice, modifier)}: `
                + (count === 0 ? 'no critical hit' : `${count} critical hit${count === 1 ? '' : 's'}`);
            if (count === 0) return Object.freeze({ description, effects: Object.freeze([]), apply: async () => true });
        }
        // An autocannon struck twice by this one critical takes its first hit, then is destroyed
        const struckThisCritical = new Set<ComponentId>();
        const torsoWeapons = system === 'torso' && !locationDestroyed
            ? Array.from({ length: Math.max(0, Math.min(to, 2) - filled) }, () => {
                const roll = rollD6();
                const mount = protoMekTorsoCriticalResults(entity)
                    .find(result => roll >= result.firstRoll && roll <= result.lastRoll)?.mount;
                const componentId = mount ? componentIdForMount(mount) : null;
                if (componentId === null || snapshot.query.componentStatus(componentId, perspective) === 'destroyed') {
                    return Object.freeze({ roll, hit: null });
                }
                const hit = weaponCriticalHit(snapshot, { componentId, name: mount!.displayName() }, target,
                    struckThisCritical.has(componentId));
                struckThisCritical.add(componentId);
                return Object.freeze({ roll, hit });
            })
            : [];
        const destroysLocation = !locationDestroyed && to === boxes && system !== 'torso' && system !== 'main-gun';
        const pilotHits = pilot.wounded ? 0 : protoMekCriticalPilotHits(system, filled, to);
        const timestamp = Date.now();
        return Object.freeze({
            description,
            effects: Object.freeze([
                ...reference.effects.slice(filled, to)
                    .map(effect => effect.detail ? `${effect.text} ${effect.detail}` : effect.text),
                ...torsoWeapons.map(weapon => `Torso weapon roll ${weapon.roll}: `
                    + (weapon.hit ? weapon.hit.effect : 'no weapon destroyed')),
                ...(pilotHits > 0 ? [`The pilot takes ${pilotHits} hit${pilotHits === 1 ? '' : 's'}`] : []),
            ]),
            apply: async (dispatch: CBTForceUnitCommandDispatch) => {
                const applied = await dispatchAll(dispatch, [
                    { type: 'set-system-damage-level', system, level: to, target, timestamp },
                    ...torsoWeapons.flatMap(weapon => weapon.hit ? [weapon.hit.command] : []),
                    ...(destroysLocation ? [{
                        type: 'damage-internal', locationId: location.id,
                        amount: snapshot.query.remainingInternal(location.id, perspective), target,
                    } as const] : []),
                ]);
                if (!applied || !pilotHits) return applied;
                pilot.wounded = await this.applyPilotHits(force, snapshot.instanceId, pilotHits, dispatch);
                return pilot.wounded;
            },
        });
    }

    /**
     * One possible aerospace critical: on 8+ the damage the hit-location roll threatens takes effect on the
     * system tracks (TW pp.238-240, SO:AA pp.82-83). Effects with no tracked state are reported for the players to apply.
     */
    private planAeroCritical(
        force: CBTForce,
        snapshot: CBTNonMekUnitSnapshot,
        group: NonMekDamageGroup,
        type: AeroCriticalType,
        reason: string,
        modifier: number,
        target: Target,
    ): PlannedCritical | null {
        const location = snapshot.index.locations.get(group.locationId);
        if (!location) return null;
        const perspective = perspectiveOf(target);
        const dice = roll2D6();
        const hit = twoD6Total(dice) + modifier >= AERO_CRITICAL_TARGET;
        const description = `${location.code} (${reason}) · roll ${modifiedRoll(dice, modifier)}: `
            + (hit ? AERO_CRITICAL_LABELS[type] : 'no critical hit');
        const none = (effects: readonly string[] = []): PlannedCritical =>
            Object.freeze({ description, effects: Object.freeze(effects), apply: async () => true });
        if (!hit) return none();
        const timestamp = Date.now();
        const advance = (system: SystemDamageKind, effects: readonly string[]): PlannedCritical => {
            const stages = [...snapshot.index.damageTracks.values()].filter(track => track.system === system).length;
            let filled = 0;
            while (filled < stages && trackHits(snapshot, systemDamageId(system, filled + 1), perspective) > 0) filled++;
            if (filled >= stages) return none(['Already destroyed: no further effect']);
            return Object.freeze({
                description,
                effects: Object.freeze(effects),
                apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, [
                    { type: 'set-system-damage-level', system, level: filled + 1, target, timestamp },
                ]),
            });
        };
        switch (type) {
            case 'avionics': return advance('avionics', ['+1 to Control Rolls (third hit: +5)', 'Make a Control Roll']);
            case 'fcs':
            case 'cic': return advance(type === 'cic' ? 'combat-information' : 'fire-control',
                ['+2 to-hit (third hit: no weapon attacks)']);
            case 'sensors': return advance('sensors', ['+1 to-hit (third hit: +5)']);
            case 'engine': return advance('engine', ['Safe Thrust reduced']);
            case 'life-support': return advance('life-support', ['+2 to Control Rolls']);
            case 'gear': return advance('landing-gear', ['+5 to landing Control Rolls']);
            case 'docking-collar':
            case 'kf-drive': {
                if (type === 'docking-collar' && !isCapitalAeroVessel(snapshot.entity)) {
                    return advance('docking-collar', ['The craft cannot dock']);
                }
                // Capital ships count individual collars and K-F integrity on the armor diagram.
                const code = type === 'kf-drive' ? 'KF' : 'DC';
                const track = [...snapshot.index.locations.values()].find(row => row.code === code);
                const remaining = track && snapshot.query.remainingInternal(track.id, perspective);
                if (!track || !remaining) return none([`No operational ${AERO_CRITICAL_LABELS[type]} remains`]);
                const effect = type === 'kf-drive'
                    ? remaining === 1 ? 'K-F drive disabled. The ship cannot jump' : `K-F drive integrity reduced to ${remaining - 1}`
                    : `One docking collar disabled. ${remaining - 1} remain`;
                return { description, effects: [effect], apply: dispatch => dispatchAll(dispatch, [
                    { type: 'damage-internal', locationId: track.id, amount: 1, target },
                ]) };
            }
            case 'kf-boom': return advance('kf-boom', ['The craft cannot be carried through hyperspace']);
            case 'thruster':
                return advance(['Left Side', 'FLS', 'ALS'].includes(location.code) ? 'left-thruster' : 'right-thruster',
                    ['Turning away from this side costs 1 more thrust']);
            case 'fuel': {
                const explosion = roll2D6();
                const explodes = twoD6Total(explosion) >= 10;
                const tank = advance('fuel-tank', []);
                return Object.freeze({
                    description,
                    effects: Object.freeze([`Explosion roll ${twoD6Total(explosion)}: `
                        + (explodes ? 'the fuel tank explodes and destroys the unit' : 'the tank holds')]),
                    apply: async (dispatch: CBTForceUnitCommandDispatch) => await tank.apply(dispatch)
                        && (!explodes || await dispatchAll(dispatch, [{ type: 'set-destroyed', destroyed: true }])),
                });
            }
            case 'crew':
                return Object.freeze({
                    description,
                    effects: Object.freeze(['The crew takes 1 hit']),
                    apply: (dispatch: CBTForceUnitCommandDispatch) => this.applyPilotHits(force, snapshot.instanceId, 1, dispatch),
                });
            case 'front-side-weapon':
            case 'broadside-weapon':
            case 'aft-side-weapon':
            case 'weapon': {
                const arc = type === 'broadside-weapon'
                    ? group.arc === 'left' ? 'Left Broadside' : 'Right Broadside'
                    : location.code;
                const hit = chooseAeroWeaponHit(snapshot, arc, target);
                if (!hit) return none([`No weapon in ${arc}: no effect`]);
                return {
                    description,
                    effects: [`1D6 ${hit.choice}: the ${hit.choice <= 3 ? 'defender' : 'attacker'} chooses — ${hit.effect}`],
                    apply: dispatch => this.applyComponentHit(force, snapshot, hit.command, arc, dispatch),
                };
            }
            case 'bomb': {
                const bomb = (snapshot.state.bombs ?? []).find(load => load.spent < load.count);
                if (!bomb) return none(['No bombs carried: no effect']);
                return Object.freeze({
                    description,
                    effects: Object.freeze(['One bomb is rendered useless']),
                    apply: (dispatch: CBTForceUnitCommandDispatch) => dispatchAll(dispatch, [{
                        type: 'set-bombs-spent', section: bomb.section, bombId: bomb.bombId, spent: bomb.spent + 1,
                    }]),
                });
            }
            case 'control': return none(['Make a Control Roll; on a failure the unit goes out of control']);
            case 'heat-sink': {
                const id = systemDamageId('heat-sink');
                const remaining = (snapshot.index.damageTracks.get(id)?.maximumHits ?? 0) - trackHits(snapshot, id, perspective);
                const lost = Math.min(remaining, group.source.kind === 'weapon' && group.source.capitalScale ? 10 : 1);
                if (lost <= 0) return none(['No operational heat sink remains']);
                return { description, effects: [`${lost} heat sink${lost === 1 ? '' : 's'} destroyed`],
                    apply: dispatch => dispatchAll(dispatch, [{ type: 'damage-track', damageTrackId: id, amount: lost, target, timestamp }]) };
            }
            case 'grav-deck':
            case 'door': {
                const system = type === 'door' ? 'bay-door' : 'grav-deck';
                const working = [...snapshot.index.damageTracks.values()].filter(track => track.system === system)
                    .flatMap(track => Array<typeof track>(Math.max(0, track.maximumHits - trackHits(snapshot, track.id, perspective))).fill(track));
                if (working.length === 0) return none([type === 'door' ? 'No operational bay door remains' : 'No operational grav deck remains']);
                const track = working[Math.floor(Math.random() * working.length)]!;
                const effect = type === 'door' ? `${systemDamageStageCaption(snapshot.entity, track)} lost one door`
                    : `Grav deck #${track.scope} is inoperative`;
                return { description, effects: [effect], apply: dispatch => dispatchAll(dispatch, [
                    { type: 'damage-track', damageTrackId: track.id, amount: 1, target, timestamp },
                ]) };
            }
            case 'cargo': {
                const si = [...snapshot.index.locations.values()].find(row => row.code === 'SI');
                if (!si) return none();
                const loadout = remainingInternalBayLoads(snapshot.state.internalBayLoads,
                    target === 'pending' ? snapshot.state.pendingCombat.lostCargo : []);
                const loss = aeroCargoLoss(loadout, group.damage, snapshot.query.remainingInternal(si.id, perspective), rollD6());
                if (!loss.tons && !loss.unitIds.length) return none(['No cargo of the rolled type was lost']);
                return { description, effects: [loss.tons ? `${loss.tons} tons of cargo destroyed`
                    : `Units destroyed: ${loss.unitIds.join(', ')}`],
                    apply: async dispatch => {
                        for (const id of loss.unitIds) {
                            const unit = force.getUnitSnapshot(id);
                            if (!unit || unit.query.destroyed()) continue;
                            let command: CBTUnitCommand = { type: 'set-destroyed', destroyed: true, target };
                            if (hasMekRuntime(unit)) {
                                const ct = [...unit.index.locations.values()].find(row => row.code === 'CT');
                                if (!ct) return false;
                                command = { type: 'damage-internal', locationId: ct.id,
                                    amount: unit.query.remainingInternal(ct.id, perspective), target };
                            }
                            if (!(await force.dispatchUnitCommand(id, command)).accepted) return false;
                        }
                        return dispatchAll(dispatch, [{ type: 'destroy-bay-cargo', losses: loss.losses, target }]);
                    } };
            }
        }
    }

    /** Pilot hits through the shared crew automation, with its consciousness rolls. */
    private async applyPilotHits(
        force: CBTForce,
        instanceId: string,
        hits: number,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot || hits <= 0) return snapshot !== null;
        const resolved = await this.crewHitAutomation.resolveUnitHits(
            snapshot, hits, `critical-pilot-hits:${instanceId}:${snapshot.query.stateRevision}`);
        if (!resolved) return true;
        if (!await this.crewHitAutomation.applyResolvedHits(snapshot, resolved, dispatch)) return false;
        this.crewHitAutomation.showConsciousnessToasts(snapshot, resolved);
        return true;
    }

    /** Stuns or kills every living crew member aboard. */
    private crewCommands(snapshot: CBTNonMekUnitSnapshot, state: 'stunned' | 'killed', target: Target): CBTUnitCommand[] {
        if (state === 'stunned') return [{ type: 'stun-vehicle-crew', target }];
        return snapshot.crewAssignment.positions.flatMap(({ positionId }) => {
            const member = snapshot.query.crewState(positionId);
            if (member.isDeathCommitted()) return [];
            const command = Object.freeze({
                type: 'set-crew-state' as const,
                positionId,
                wounds: member.wounds,
                unconscious: member.unconscious,
                ejected: member.ejected,
                ...(state === 'killed' ? { dead: true } : {}),
            });
            return [command];
        });
    }

    /** Shows one rolled result for review and applies it when accepted; true unless a command is rejected. */
    private async review(
        force: CBTForce,
        instanceId: string,
        event: string,
        plan: PlannedCritical,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        const subject = directAutomationSubject(snapshot, this.options.options().displayUnitNameFormat);
        const review: AutomationReviewEvent = Object.freeze({
            id: `non-mek-critical:${instanceId}:${++this.reviews}`,
            subject,
            event,
            description: plan.description,
            effects: plan.effects,
        });
        const accepted = await this.automation.resolve('criticalHitChanceCheck', [review], { title: `Review ${event}` });
        if (!accepted?.has(review.id)) return true;
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'yes') {
            this.automationToasts.show(instanceId, subject, `${event}: ${plan.description}`, 'error');
        }
        return plan.apply(dispatch);
    }

    private snapshot(force: CBTForce, instanceId: string): CBTNonMekUnitSnapshot | null {
        const snapshot = force.getUnitSnapshot(instanceId);
        return snapshot && hasNonMekRuntime(snapshot) ? snapshot : null;
    }
}

/**
 * Each way one group can cause aerospace critical damage: exceeding the facing's Damage Threshold, damaging
 * the SI, a lucky natural 12 (TW p.239), battle armor swarming a grounded unit (TW p.223), or an armor-only AP
 * autocannon hit under Core (p.191).
 */
function aeroCriticalChances(
    snapshot: CBTNonMekUnitSnapshot,
    group: NonMekDamageGroup,
    outcome: NonMekDamageGroupOutcome,
): readonly Readonly<{ reason: string; modifier: number }>[] {
    const location = snapshot.index.locations.get(group.locationId);
    const entity = snapshot.entity;
    if (!location || !isAeroEntity(entity)) return [];
    const ap = snapshot.ruleset === 'core-2026' && group.source.kind === 'weapon' && group.source.ammo === 'armor-piercing'
        ? armorPiercingCheck(snapshot, group, outcome) : null;
    const swarmArmor = outcome.struckArmor > 0 ? entity.armorAt(location.code).type : null;
    const swarm = swarmCriticalModifier(snapshot.ruleset, swarmArmor, group.source);
    // TW p.239 (Texas example): 234 capital armor has a threshold of 24 capital or 234 standard points.
    // Rounding several attacks together for armor loss must not create a critical check for any of them.
    const threshold = outcome.capitalDamage === undefined
        ? entity.armorDamageThreshold(location.code) : entity.getArmorValue(location.code);
    return [
        ...(group.damage > threshold ? [{ reason: 'damage threshold', modifier: 0 }] : []),
        ...(outcome.structuralIntegrityDamage > 0 ? [{ reason: 'SI damage', modifier: 0 }] : []),
        ...(group.luckyHit ? [{ reason: 'lucky hit', modifier: 0 }] : []),
        ...(swarm === null ? [] : [{ reason: 'swarm attack', modifier: swarm }]),
        ...(ap ? [{ reason: 'armor-piercing', modifier: ap.modifier }] : []),
    ];
}

/** TW: on 1-3 the defender picks the weapon, on 4-6 the attacker; each picks the least or most valuable (MegaMek). */
function chooseDestroyedWeapon<T extends { readonly bv: number }>(intact: T[]) {
    if (!intact.length) return null;
    intact.sort((left, right) => left.bv - right.bv);
    const choice = rollD6();
    return Object.freeze({ choice, weapon: (choice <= 3 ? intact[0] : intact[intact.length - 1])! });
}

/** The vehicle critical rolls one damage group owes, in rules order. */
function vehicleCriticalChecks(
    snapshot: CBTNonMekUnitSnapshot,
    group: NonMekDamageGroup,
    outcome: NonMekDamageGroupOutcome,
): readonly Readonly<{ locationId: LocationId; modifier: number; reason: string }>[] {
    const checks: { locationId: LocationId; modifier: number; reason: string }[] = [];
    // TW Support Vehicles: a hit exceeding the BAR may penetrate even with armor left; it is rolled first.
    const struck = snapshot.index.locations.get(group.locationId);
    const entity = snapshot.entity;
    if (struck && entity.isSupportVehicle()) {
        const bar = supportVehicleBarRating(entity, struck.code);
        const armoredChassis = [...snapshot.index.components.values()]
            .some(component => component.mount.equipment?.hasFlag('F_ARMORED_CHASSIS') === true);
        if (bar >= 0 && group.damage > bar && !(armoredChassis && bar >= 10)) {
            checks.push({ locationId: struck.id, modifier: armoredChassis ? -1 : 0, reason: 'penetrating' });
        }
    }
    // Hardened armor modifies penetrating hit-location checks under TW (TO:AUE p.93) and the TAC from a 2
    // under Core (p.91, errata v0.2). Ablation negates that TAC under Core (pp.91, 201) and modifies it by -2
    // while armor remains under TW (IO:AE p.80). Core AP rounds strip both protections (p.191).
    const core = snapshot.ruleset === 'core-2026';
    const throughArmor = group.effects.includes('through-armor');
    const armorDamage = outcome.armorHit?.locationId === group.locationId ? outcome.armorHit.damage : 0;
    const struckArmorType = armorForCriticalCheck(snapshot.ruleset, struck ? entity.armorAt(struck.code).type : null,
        outcome.struckArmor, armorDamage);
    const specialArmorProtects = !ignoresSpecialArmor(snapshot.ruleset, struckArmorType, group.source);
    const hardened = specialArmorProtects && struckArmorType === 'HARDENED' ? -2 : 0;
    const ablation = specialArmorProtects && throughArmor && struckArmorType === 'ANTI_PENETRATIVE_ABLATION';
    // A ferro-lamellor hit reduced to zero cannot cause a TAC (Core p.202), or a penetrating location critical
    // under Total Warfare (TO:AUE p.92). A separate motive-system result still applies.
    const locationCheckNegated = (core && ablation) || (struckArmorType === 'FERRO_LAMELLOR'
        && armorDamage === 0 && (!core || throughArmor));
    if (group.effects.includes('critical') && !locationCheckNegated) {
        checks.push({
            locationId: group.locationId,
            modifier: (core && !throughArmor ? 0 : hardened) + (ablation ? ABLATION_CRITICAL_MODIFIER.value : 0),
            reason: 'hit location',
        });
    }
    const swarm = swarmCriticalModifier(snapshot.ruleset, struckArmorType, group.source);
    if (swarm !== null) {
        checks.push({ locationId: group.locationId, modifier: swarm, reason: 'swarm attack' });
    }
    // An armor-piercing hit rolls on the struck location's column, +2 on a support vehicle with BAR under 10 (TW p.140,
    // p.206); under Core with Core's armor-piercing modifiers (Core p.191).
    const armorPiercing = armorPiercingCheck(snapshot, group, outcome);
    if (struck && armorPiercing) {
        const bar = entity.isSupportVehicle() ? supportVehicleBarRating(entity, struck.code) : -1;
        checks.push({ locationId: struck.id, modifier: armorPiercing.modifier + (bar >= 0 && bar < 10 ? 2 : 0),
            reason: 'armor-piercing' });
    }
    for (const locationId of outcome.structureDamaged) {
        checks.push({ locationId, modifier: 0, reason: 'internal structure' });
    }
    return checks;
}

/**
 * Armor-only ammunition critical check. An already missing ProtoMek limb passes a tandem-charge hit
 * through to the torso (TO:AUE p.184), as it does AP autocannon ammo under Core (p.191, errata).
 */
function armorPiercingCheck(
    snapshot: CBTNonMekUnitSnapshot,
    group: NonMekDamageGroup,
    outcome: NonMekDamageGroupOutcome,
): Readonly<{ locationId: LocationId; modifier: number }> | null {
    const hit = outcome.armorHit;
    if (!hit || outcome.structureDamaged.length > 0 || outcome.structuralIntegrityDamage > 0) return null;
    if ((group.transferred || hit.locationId !== group.locationId)
        && !armorPiercingCheckPassesDestroyedLocation(snapshot.ruleset, group.source)) {
        return null;
    }
    const location = snapshot.index.locations.get(hit.locationId)!;
    const armor = armorForCriticalCheck(snapshot.ruleset, snapshot.entity.armorAt(location.code).type, hit.atHit, hit.damage);
    const modifiers = armorPiercingCheckModifiers(snapshot.ruleset, armor, group.source);
    return modifiers && { locationId: hit.locationId, modifier: modifiers.reduce((total, row) => total + row.value, 0) };
}

/** A 2D6 roll with its modifier, as the critical reviews show it. */
function modifiedRoll(dice: ReturnType<typeof roll2D6>, modifier: number): string {
    return `${twoD6Total(dice)}${modifier === 0 ? '' : ` ${modifier > 0 ? '+' : '−'} ${Math.abs(modifier)}`}`
        + (modifier === 0 ? '' : ` = ${twoD6Total(dice) + modifier}`);
}

function vehicleCriticalFacts(
    snapshot: CBTNonMekUnitSnapshot,
    location: CBTRuntimeLocation,
    perspective: RuntimeStatePerspective,
): VehicleCriticalFacts {
    const vtol = snapshot.entity.unitType() === 'VTOL';
    const engine = snapshot.entity.mountedEngine();
    const hit = (system: SystemDamageKind, stage?: number, scope?: string) =>
        trackHits(snapshot, systemDamageId(system, stage, scope), perspective) > 0;
    let sensorHits = 0;
    while (sensorHits < 4 && hit('sensors', sensorHits + 1)) sensorHits++;
    return Object.freeze({
        vtol,
        crewAlive: snapshot.crewAssignment.positions.some(({ positionId }) =>
            !snapshot.query.crewState(positionId).isDeathCommitted()),
        driverHit: hit(vtol ? 'pilot' : 'driver'),
        commanderHit: hit(vtol ? 'copilot' : 'commander'),
        weaponStatuses: Object.freeze(locationWeapons(snapshot, location.code, perspective).map(weapon => weapon.status)),
        stabilizerHit: hit('stabilizer', undefined, location.code),
        sensorHits,
        engineHit: hit('engine', 1),
        powerSource: engine.installed ? engine.powerSource : 'none',
        hasAmmo: ammunition(snapshot, perspective).length > 0,
        turretLocked: hit('engine', 1) || hit('turret-lock', undefined, location.code),
        turretJammedBefore: hit('turret-jam', undefined, location.code),
        flightStabilizerHit: hit('flight-stabilizer'),
    });
}

/**
 * A critical hit that destroys a weapon. Under Core an autocannon's first one only "must be noted on the record
 * sheet" and the gun keeps working (Core pp.92, 183); `alreadyStruck` counts a hit earlier in the same critical.
 */
function weaponCriticalHit(
    snapshot: CBTNonMekUnitSnapshot,
    weapon: Readonly<{ componentId: ComponentId; name: string | undefined }>,
    target: Target,
    alreadyStruck = false,
) {
    const destroyed = nonMekHitDestroysComponent(snapshot.index, snapshot.state, snapshot.ruleset,
        weapon.componentId, perspectiveOf(target), alreadyStruck ? 2 : 1);
    return Object.freeze({
        effect: destroyed ? `${weapon.name} is destroyed` : `${weapon.name} takes its first autocannon hit and keeps working`,
        command: { type: 'hit-components' as const, componentIds: [weapon.componentId], target },
    });
}

/** TW p.240: a capital vessel loses a bay in the indicated arc, including every intact member of that bay. */
function chooseAeroWeaponHit(snapshot: CBTNonMekUnitSnapshot, arc: string, target: Target) {
    const intact = locationWeapons(snapshot, arc, perspectiveOf(target)).filter(weapon => weapon.status !== 'destroyed');
    if (!isCapitalAeroVessel(snapshot.entity)) {
        const chosen = chooseDestroyedWeapon(intact);
        if (!chosen) return null;
        const hit = weaponCriticalHit(snapshot, chosen.weapon, target);
        return { ...hit, choice: chosen.choice };
    }
    const byId = new Map(intact.map(weapon => [weapon.componentId, weapon]));
    const chosen = chooseDestroyedWeapon(nonMekWeaponAttackGroups(snapshot.entity, snapshot.index, snapshot.state).flatMap(bay => {
        const members = bay.memberIds.flatMap(id => byId.get(id) ?? []);
        return members.length ? [{ members, name: bay.label, bv: members.reduce((sum, member) => sum + member.bv, 0) }] : [];
    }));
    if (!chosen) return null;
    const { members, name } = chosen.weapon;
    return {
        choice: chosen.choice,
        effect: `${arc} ${name} is destroyed`,
        command: { type: 'set-component-statuses', componentIds: members.map(member => member.componentId), status: 'destroyed', target } as const,
    };
}

function locationWeapons(snapshot: CBTNonMekUnitSnapshot, code: string, perspective: RuntimeStatePerspective) {
    return [...snapshot.index.components.values()].flatMap(component => {
        const equipment = component.mount.equipment;
        if (!(equipment instanceof WeaponEquipment) || !component.mount.getOccupiedLocations().includes(code)) return [];
        return [Object.freeze({
            componentId: component.id as ComponentId,
            name: equipment.name,
            status: snapshot.query.componentStatus(component.id, perspective),
            bv: typeof equipment.bv === 'number' ? equipment.bv : 0,
        })];
    });
}

/** TW p.194: all loaded bins are lost together. One-shot rounds belong to the weapon, never a bin. */
function ammunition(snapshot: CBTNonMekUnitSnapshot, perspective: RuntimeStatePerspective) {
    return [...snapshot.index.components.values()].flatMap(({ id, mount }) =>
        mount.equipment instanceof AmmoEquipment && snapshot.query.componentStatus(id, perspective) === 'available'
            && snapshot.query.remainingAmmo(id) > 0 ? [id] : []);
}

/** TW pp. 239–240 rounds up both the percentage and the loss from the cargo actually carried. */
export function aeroCargoLoss(loadout: readonly InternalBayLoad[], damage: number, si: number, roll: number) {
    const percent = Math.min(100, Math.ceil(100 * damage / (2 * Math.max(1, si))));
    const cargo = roll <= 3;
    const eligible = loadout.filter(load => cargo ? 'cargo' in load : 'unitId' in load);
    const total = eligible.reduce((sum, load) => sum + (cargo ? load.tons : 1), 0);
    let owed = Math.min(total, Math.ceil(total * percent / 100));
    const tons = cargo ? owed : 0;
    const losses: InternalBayLoad[] = [];
    const unitIds: string[] = [];
    while (owed > 0 && eligible.length) {
        const load = eligible.splice(Math.floor(Math.random() * eligible.length), 1)[0]!;
        const lost = Math.min(owed, cargo ? load.tons : 1);
        if ('unitId' in load) unitIds.push(load.unitId);
        losses.push('unitId' in load ? load : { ...load, tons: lost });
        owed -= lost;
    }
    return { losses, tons, unitIds };
}

function trackHits(snapshot: CBTNonMekUnitSnapshot, trackId: ReturnType<typeof systemDamageId>, perspective: RuntimeStatePerspective): number {
    const committed = snapshot.state.damageTracks.get(trackId)?.hits ?? 0;
    return perspective === 'preview'
        ? committed + (snapshot.state.pendingCombat.damageTrackHits.get(trackId)?.hitDelta ?? 0)
        : committed;
}

function perspectiveOf(target: Target): RuntimeStatePerspective {
    return target === 'pending' ? 'preview' : 'committed';
}

async function dispatchAll(dispatch: CBTForceUnitCommandDispatch, commands: readonly CBTUnitCommand[]): Promise<boolean> {
    for (const command of commands) {
        if (!(await dispatch(command, false)).accepted) return false;
    }
    return true;
}
