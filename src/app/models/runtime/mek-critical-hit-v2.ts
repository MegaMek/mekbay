// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import { prototypeCaseFails } from '../case-equipment.model';
import type { EquipmentStatus } from '../equipment-status.model';
import { AmmoEquipment, MiscEquipment, WeaponEquipment, resolveWeaponDamage } from '../equipment.model';
import { isBombastLaserEquipment } from '../bombast-laser-mode.model';
import { structureConstructionKind } from '../construction-equipment.model';
import { isPpcCapacitorEquipment, isPpcEquipment } from '../ppc-capacitor.model';
import type {
    ArmorFaceId,
    ComponentId,
    CriticalSlotId,
    LocationId,
} from '../entity/entity-identifiers';
import type { MekEntity } from '../entity/entities/mek/mek-entity';
import { mekCriticalOccupantLabel } from '../../utils/mek-critical-display.util';
import {
    LEG_LOCATIONS,
    MEK_TORSO_LOCATIONS,
    type MekLocation,
} from '../entity/types';
import { gameRulesFor, type MekExplosionProtection } from '../rules/game-rules';
import {
    BOMBAST_LASER_CHARGED_STATE,
    isCoreBombastLaserComponent,
} from './component-bombast-laser';
import {
    PPC_CAPACITOR_CHARGED_STATE,
    ppcCapacitorForWeapon, ppcCapacitorWeaponId,
} from './component-ppc-capacitor';
import { hotLoadedAmmoForWeapon, type AmmoLoadout } from './mek-ammo';
import {
    componentCriticalSlotIds,
    mekCriticalSlotHittable,
    mekCriticalSlotDirectHitThreshold,
    mekCriticalSlotMaximumHits,
} from './mek-critical-slot-rules';
import { criticalHitsDestroyEquipment } from '../rules/equipment-critical-hit-rules';
import {
    componentLocationIds,
    equipmentForComponent,
    type MekRuntimeIndex,
    type MekIndexedCriticalSlot,
} from './mek-runtime-index';
import { componentIdForMount } from './unit-runtime-index';
import type {
    BombastLaserRuntimeState,
    EscalatingFailureRuntimeState,
    PpcCapacitorRuntimeState,
} from './runtime-state';
import { isGaussPoweredDown, type MekGaussPowerState } from './mek-gauss-power';
import { isGaussEquipment } from '../gauss-equipment.model';
import { riscLaserPulseCriticalExplosion } from './component-risc-laser-pulse';
import { escalatingFailureCriticalExplosionDamage } from './component-escalating-failure';
import { jumpJetCriticalExplosionDamage } from '../jump-equipment.model';
import { supportEquipmentExplosionDamage } from '../support-equipment.model';

export type MekCriticalMutationTarget = 'committed' | 'pending';

export const HARDENED_CRITICAL_MODIFIER = Object.freeze({ label: 'Hardened armor in damaged facing', value: -2 });

/** Narrow read-only facts needed by the critical-hit rules. */
export interface MekCriticalRuntimeViewV2 {
    remainingArmor(faceId: ArmorFaceId, perspective: 'committed' | 'preview'): number;
    remainingInternal(locationId: LocationId, perspective: 'committed' | 'preview'): number;
    criticalHits(slotId: CriticalSlotId, perspective: 'committed' | 'preview'): number;
    componentStatus(componentId: ComponentId, perspective?: 'committed' | 'preview'): EquipmentStatus;
    componentMode(componentId: ComponentId): string | undefined;
    componentGaussPower(componentId: ComponentId): MekGaussPowerState;
    componentEscalatingFailure(componentId: ComponentId): EscalatingFailureRuntimeState | undefined;
    componentPpcCapacitor(componentId: ComponentId): PpcCapacitorRuntimeState | undefined;
    componentBombastLaser(componentId: ComponentId): BombastLaserRuntimeState | undefined;
    ammoLoadout(componentId: ComponentId): AmmoLoadout;
    remainingAmmo(componentId: ComponentId): number;
    ammoHotLoaded(componentId: ComponentId): boolean;
    ammoEquipment(componentId: ComponentId): AmmoEquipment | null;
}

/**
 * The CASE an explosion meets. Prototype CASE (CASE-P) needs a 1D6 roll: "On a result of 1 or 2, the CASE system fails
 * to vent the explosion in time and the explosion is resolved as if the unit does not have CASE" (IO:AE p. 65).
 */
export type MekInstalledExplosionProtection = MekExplosionProtection | 'case-p';

export function mekExplosionProtectionBadge(protection: MekInstalledExplosionProtection): string {
    return protection === 'case-ii' ? '[CASE II]' : protection === 'case-p' ? '[CASE-P]' : '[CASE]';
}

export interface HotLoadExplosionRoll {
    readonly dice: readonly number[];
    readonly ammoComponentId?: ComponentId;
}

export interface MekCriticalRollOptions {
    readonly hotLoadExplosion?: HotLoadExplosionRoll;
    readonly prototypeCaseRoll?: number;
    readonly destructionCheck?: boolean;
}

export type MekCriticalChanceResult =
    | Readonly<{ kind: 'none' }>
    | Readonly<{ kind: 'critical-hits'; count: 1 | 2 | 3 | 4 }>
    | Readonly<{ kind: 'blown-off' }>;

export interface MekCriticalChanceModifier {
    readonly label: string;
    readonly value: number;
    readonly optional?: boolean;
    readonly enabled?: boolean;
}

export interface MekCriticalChanceProfileV2 {
    readonly locationId: LocationId;
    readonly locationCode: MekLocation;
    readonly canBlowOff: boolean;
    readonly industrialMek: boolean;
    readonly modifiers: readonly MekCriticalChanceModifier[];
}

export type MekBlowOffPlanV2 =
    | Readonly<{
        kind: 'absorbed';
        equipment: 'Shoulder' | 'Hip';
        slotId: CriticalSlotId;
    }>
    | Readonly<{
        kind: 'blown-off';
        locationId: LocationId;
    }>;

export interface MekExplosionLocationDamageV2 {
    readonly locationId: LocationId;
    readonly locationCode: MekLocation;
    readonly internalDamage: number;
    readonly armorFaceId?: ArmorFaceId;
    readonly armorDamage: number;
    readonly armorRear: boolean;
    /** The protection the damage met, prototype CASE resolved by its roll. */
    readonly protection: MekExplosionProtection;
}

export interface MekAutomaticCriticalV2 {
    readonly equipment: string;
    readonly locationId: LocationId;
    readonly locationCode: MekLocation;
    readonly slotId: CriticalSlotId;
    readonly slotNumber: number;
    readonly hits: number;
    readonly armoredAbsorption: false;
}

export interface MekEquipmentExplosionPlanV2 {
    readonly equipment: string;
    readonly rawDamage: number;
    /** Remaining rounds for a single ammunition bin. */
    readonly shots?: number;
    readonly pilotHits: number;
    readonly locations: readonly MekExplosionLocationDamageV2[];
    readonly destroyComponentIds: readonly ComponentId[];
    readonly automaticCritical?: MekAutomaticCriticalV2;
    /** The explosion met prototype CASE: its 1D6 vent roll, or null until rolled, which resolves as CASE. */
    readonly prototypeCaseRoll?: number | null;
}

export type MekCriticalRollPlanV2 =
    | Readonly<{
        kind: 'invalid';
        reason: 'invalid-dice' | 'unknown-location';
    }>
    | Readonly<{
        kind: 'not-applied';
        targetLocationId: LocationId;
        targetLocationCode: string;
        slotNumber: number;
        equipment: string | null;
        reason: 'empty' | 'unhittable' | 'already-damaged';
    }>
    | Readonly<{
        kind: 'applied';
        targetLocationId: LocationId;
        targetLocationCode: string;
        slotId: CriticalSlotId;
        slotNumber: number;
        equipment: string;
        armoredAbsorption: boolean;
        explosiveSlot: boolean;
        explosion?: MekEquipmentExplosionPlanV2;
        hotLoadAmmoIds?: readonly ComponentId[];
        /** Preview only. A charged weapon can still discharge before phase end. */
        pendingExplosion?: MekEquipmentExplosionPlanV2;
    }>;

export interface MekCriticalRollProfileV2 {
    readonly sourceLocationId: LocationId;
    readonly targetLocationId: LocationId;
    readonly sourceLocationCode: string;
    readonly targetLocationCode: string;
    readonly diceCount: 1 | 2;
    /** One choice per applicable slot. For split blocks the first face is the block minimum (1 or 4). */
    readonly validRolls: readonly (readonly number[])[];
    readonly explosionProtection: MekInstalledExplosionProtection;
    readonly explosionProtectionNote: string | null;
}

/** Destruction checks discard eligible non-explosive hits (Core p. 91, TW p. 123). */
export function mekCriticalHitApplies(plan: Extract<MekCriticalRollPlanV2, { kind: 'applied' }>, destructionCheck = false): boolean {
    return !destructionCheck || plan.explosiveSlot;
}

export interface MekPendingCriticalExplosionV2 {
    readonly key: string;
    readonly explosion: MekEquipmentExplosionPlanV2;
}

interface ExplosionSource {
    readonly equipment: string;
    readonly rawDamage: number;
    readonly shots?: number;
    readonly pilotHits: number;
    readonly destroyComponentIds?: readonly ComponentId[];
    readonly automaticCriticalComponentId?: ComponentId;
    readonly hotLoaded?: true;
}

interface DelayedExplosionCandidate {
    readonly key: string;
    readonly source: ExplosionSource;
}

/** A critical-hit check's modified result, capped at the table's top row (TW: an IndustrialMech's 13 counts as 12). */
export function mekCriticalChanceTotal(roll: number, modifier: number, industrialMek = false): number {
    return Math.min(industrialMek ? 14 : 12, roll + modifier);
}

export function resolveMekCriticalChance(
    total: number,
    canBlowOff: boolean,
    industrialMek = false,
): MekCriticalChanceResult {
    if (total <= 7) return Object.freeze({ kind: 'none' });
    if (total <= 9) return Object.freeze({ kind: 'critical-hits', count: 1 });
    if (total <= 11) return Object.freeze({ kind: 'critical-hits', count: 2 });
    if (!industrialMek || total <= 13) {
        return canBlowOff
            ? Object.freeze({ kind: 'blown-off' })
            : Object.freeze({ kind: 'critical-hits', count: 3 });
    }
    return canBlowOff
        ? Object.freeze({ kind: 'blown-off' })
        : Object.freeze({ kind: 'critical-hits', count: 4 });
}

export function projectMekCriticalChanceV2(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    locationId: LocationId,
    target: MekCriticalMutationTarget,
): MekCriticalChanceProfileV2 {
    const location = requireLocation(index, locationId);
    const modifiers: MekCriticalChanceModifier[] = [];
    if (location.structure.structure.name.toLowerCase().includes('reinforced')) {
        modifiers.push(Object.freeze({ label: 'Reinforced structure', value: -1 }));
    }
    const industrialMek = ruleset === 'total-warfare' && entity.isIndustrial();
    if (industrialMek) {
        modifiers.push(Object.freeze({ label: 'IndustrialMech', value: 2 }));
    }
    if (ruleset === 'total-warfare' && entity.mountedCockpit().isPrimitive) {
        modifiers.push(Object.freeze({ label: 'Primitive Mek', value: 2 }));
    }
    if (location.armor.armor.name.toLowerCase().includes('hardened')) {
        const enabled = location.armorFaceIds.some(faceId =>
            runtime.remainingArmor(faceId, criticalPerspective(target)) > 0);
        modifiers.push(Object.freeze({
            ...HARDENED_CRITICAL_MODIFIER,
            optional: true,
            enabled,
        }));
    }
    return Object.freeze({
        locationId,
        locationCode: location.code,
        canBlowOff: location.code === 'HD' || !MEK_TORSO_LOCATIONS.has(location.code),
        industrialMek,
        modifiers: Object.freeze(modifiers),
    });
}

export function projectMekBlowOffV2(
    index: MekRuntimeIndex,
    runtime: MekCriticalRuntimeViewV2,
    locationId: LocationId,
    target: MekCriticalMutationTarget,
): MekBlowOffPlanV2 {
    const location = requireLocation(index, locationId);
    const equipment = location.code === 'LA' || location.code === 'RA'
        ? 'Shoulder'
        : LEG_LOCATIONS.has(location.code) ? 'Hip' : null;
    if (equipment !== null) {
        const slot = slotsAt(index, locationId).find(candidate =>
            candidate.armored
            && candidate.componentIds.some(componentId => {
                const component = index.components.get(componentId);
                return component?.kind === 'system' && component.systemType === equipment;
            })
            && runtime.criticalHits(candidate.id, criticalPerspective(target)) === 0);
        if (slot) return Object.freeze({ kind: 'absorbed', equipment, slotId: slot.id });
    }
    return Object.freeze({ kind: 'blown-off', locationId });
}

export function projectMekCriticalRollProfileV2(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    sourceLocationId: LocationId,
    target: MekCriticalMutationTarget,
    destructionCheck = false,
): MekCriticalRollProfileV2 {
    const source = requireLocation(index, sourceLocationId);
    const targetLocationId = criticalRollLocation(index, ruleset, runtime, sourceLocationId, destructionCheck);
    const targetLocation = requireLocation(index, targetLocationId);
    const diceCount = criticalRollDiceCount(targetLocation.code);
    const slots = rollableSlotIndexes(index, ruleset, runtime, targetLocationId, target);
    const requiresRoll = !destructionCheck || slots.some(slotIndex =>
        criticalExplosionSource(entity, index, ruleset, runtime, slotAt(index, targetLocationId, slotIndex)!, target) !== null);
    const validRolls = requiresRoll ? slots.map(slotIndex => Object.freeze(diceForSlotIndex(targetLocation.code, slotIndex))) : [];
    const protection = mekExplosionProtection(entity, index, ruleset, runtime, targetLocationId, target);
    const caseNote = gameRulesFor(ruleset).getMekExplosionProtectionNote(protection === 'case-p' ? 'case' : protection);
    return Object.freeze({
        sourceLocationId,
        targetLocationId,
        sourceLocationCode: source.code,
        targetLocationCode: targetLocation.code,
        diceCount,
        validRolls: Object.freeze(validRolls),
        explosionProtection: protection,
        explosionProtectionNote: protection === 'case-p'
            ? `Roll 1D6: on 1 or 2 it fails to vent and the explosion resolves as without CASE; otherwise as CASE. ${caseNote}`
            : caseNote,
    });
}

export function projectMekCriticalRollV2(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    sourceLocationId: LocationId,
    results: readonly number[],
    target: MekCriticalMutationTarget,
    { hotLoadExplosion, prototypeCaseRoll, destructionCheck = false }: MekCriticalRollOptions = {},
): MekCriticalRollPlanV2 {
    const source = index.locations.get(sourceLocationId);
    if (!source) return Object.freeze({ kind: 'invalid', reason: 'unknown-location' });
    if (prototypeCaseRoll !== undefined && !isD6(prototypeCaseRoll)) {
        return Object.freeze({ kind: 'invalid', reason: 'invalid-dice' });
    }
    const targetLocationId = criticalRollLocation(index, ruleset, runtime, sourceLocationId, destructionCheck);
    const targetLocation = requireLocation(index, targetLocationId);
    const slotIndex = criticalSlotIndexForRoll(targetLocation.code, results);
    if (slotIndex === null) return Object.freeze({ kind: 'invalid', reason: 'invalid-dice' });
    const slot = slotAt(index, targetLocationId, slotIndex);
    const rollability = criticalSlotRollability(index, ruleset, runtime, slot, target);
    if (!slot || rollability !== 'rollable') {
        return Object.freeze({
            kind: 'not-applied',
            targetLocationId,
            targetLocationCode: targetLocation.code,
            slotNumber: slotIndex + 1,
            equipment: slot ? criticalSlotLabel(entity, index, slot) : null,
            reason: rollability === 'rollable' ? 'empty' : rollability,
        });
    }

    const currentHits = runtime.criticalHits(slot.id, criticalPerspective(target));
    const directHitApplied = currentHits + 1 >= mekCriticalSlotDirectHitThreshold(slot);
    const slotExplosion = criticalExplosionSource(entity, index, ruleset, runtime, slot, target);
    const sourceExplosion = directHitApplied ? slotExplosion : null;
    const delayed = sourceExplosion !== null && target === 'pending' && isDelayedCriticalExplosion(sourceExplosion);
    let explosion = sourceExplosion !== null
        ? resolveExplosionPlan(
            entity,
            index,
            ruleset,
            runtime,
            targetLocationId,
            target,
            sourceExplosion,
            slot,
            prototypeCaseRoll,
        )
        : undefined;
    const hotLoadAmmoIds = sourceExplosion?.hotLoaded
        ? Object.freeze([...index.components].flatMap(([id, component]) =>
            component.mount?.equipment instanceof AmmoEquipment
                && componentLocationIds(index, id).includes(targetLocationId)
                && runtime.remainingAmmo(id) > 0
                && runtime.componentStatus(id, criticalPerspective(target)) !== 'destroyed' ? [id] : []))
        : undefined;
    if (hotLoadExplosion !== undefined) {
        const dice = hotLoadExplosion.dice;
        if (!hotLoadAmmoIds || !explosion || dice.length !== 2
            || dice.some(die => !Number.isInteger(die) || die < 1 || die > 6)) {
            return Object.freeze({ kind: 'invalid', reason: 'invalid-dice' });
        }
        if (dice[0] + dice[1] <= 5 && hotLoadAmmoIds.length > 0) {
            const ammoId = hotLoadExplosion.ammoComponentId;
            if (ammoId === undefined || !hotLoadAmmoIds.includes(ammoId)) {
                return Object.freeze({ kind: 'invalid', reason: 'invalid-dice' });
            }
            const ammo = runtime.ammoLoadout(ammoId).equipment;
            const damage = ammoBinExplosionDamage(ammo, runtime.remainingAmmo(ammoId), ruleset);
            const first = explosion;
            const secondary = resolveExplosionPlan(entity, index, ruleset, {
                ...runtime,
                remainingInternal: (id, perspective) => runtime.remainingInternal(id, perspective)
                    - (first.locations.find(location => location.locationId === id)?.internalDamage ?? 0),
                remainingArmor: (id, perspective) => runtime.remainingArmor(id, perspective)
                    - (first.locations.find(location => location.armorFaceId === id)?.armorDamage ?? 0),
            }, targetLocationId, target, {
                ...explosionSource(ammo.name, damage, damage > 0 ? gameRulesFor(ruleset).getMekInternalExplosionPilotHits() : 0),
                destroyComponentIds: [ammoId],
            }, undefined, prototypeCaseRoll);
            const locations = new Map(first.locations.map(location => [location.locationId, location]));
            for (const location of secondary.locations) {
                const previous = locations.get(location.locationId);
                locations.set(location.locationId, Object.freeze({ ...location,
                    internalDamage: location.internalDamage + (previous?.internalDamage ?? 0),
                    armorDamage: location.armorDamage + (previous?.armorDamage ?? 0),
                }));
            }
            explosion = Object.freeze({ ...first,
                equipment: `${first.equipment} + ${ammo.name}`,
                rawDamage: first.rawDamage + secondary.rawDamage,
                pilotHits: first.pilotHits + secondary.pilotHits,
                locations: Object.freeze([...locations.values()]),
                destroyComponentIds: Object.freeze([...first.destroyComponentIds, ammoId]),
            });
        }
    }
    return Object.freeze({
        kind: 'applied',
        targetLocationId,
        targetLocationCode: targetLocation.code,
        slotId: slot.id,
        slotNumber: slotIndex + 1,
        equipment: criticalSlotLabel(entity, index, slot) ?? 'System',
        armoredAbsorption: !directHitApplied,
        explosiveSlot: slotExplosion !== null,
        ...(explosion === undefined ? {} : delayed ? { pendingExplosion: explosion } : { explosion }),
        ...(hotLoadAmmoIds === undefined ? {} : { hotLoadAmmoIds }),
    });
}

/** Resolves one still-charged component whose pending critical becomes direct at consolidation. */
export function projectPendingMekCriticalExplosionV2(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    excludedKeys: ReadonlySet<string>,
    prototypeCaseRoll?: number,
): MekPendingCriticalExplosionV2 | null {
    const slots = [...index.slots.values()].sort((left, right) =>
        left.locationId.localeCompare(right.locationId) || left.slotIndex - right.slotIndex);
    for (const slot of slots) {
        const threshold = mekCriticalSlotDirectHitThreshold(slot);
        if (runtime.criticalHits(slot.id, 'committed') >= threshold
            || runtime.criticalHits(slot.id, 'preview') < threshold) continue;
        const candidate = delayedExplosionCandidate(entity, index, ruleset, runtime, slot, 'committed');
        if (!candidate || excludedKeys.has(candidate.key)) continue;
        return Object.freeze({
            key: candidate.key,
            explosion: resolveExplosionPlan(
                entity,
                index,
                ruleset,
                runtime,
                slot.locationId,
                'pending',
                candidate.source,
                slot,
                prototypeCaseRoll,
            ),
        });
    }
    return null;
}

export function criticalRollDiceCount(locationCode: MekLocation): 1 | 2 {
    return locationCode === 'HD' || LEG_LOCATIONS.has(locationCode) ? 1 : 2;
}

export function criticalSlotIndexForRoll(
    locationCode: MekLocation,
    results: readonly number[],
): number | null {
    if (criticalRollDiceCount(locationCode) === 1) {
        return isD6(results[0]) && results.length === 1 ? results[0] - 1 : null;
    }
    if (results.length !== 2 || !isD6(results[0]) || !isD6(results[1])) return null;
    return (results[0] <= 3 ? 0 : 6) + results[1] - 1;
}

/**
 * The location's CASE from the entity's own resolution, so play, sheet and print agree. Installed CASE stops
 * protecting once the game destroys it, including by the critical hit that set off the explosion; the CASE a Clan
 * internal structure incorporates automatically (TM errata p.210) has no component to destroy.
 */
export function mekExplosionProtection(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    locationId: LocationId,
    target: MekCriticalMutationTarget,
    directHitSlot?: MekIndexedCriticalSlot,
): MekInstalledExplosionProtection {
    const kind = entity.ammoCaseProtection(requireLocation(index, locationId).code, mount => {
        const componentId = componentIdForMount(mount);
        if (runtime.componentStatus(componentId, criticalPerspective(target)) !== 'available') return false;
        return !mount.equipment || !directHitSlot?.componentIds.includes(componentId)
            || !criticalHitsDestroyEquipment(ruleset, 'mek', mount.equipment,
                componentCriticalHits(index, runtime, componentId, target) + 1);
    });
    return kind === null ? 'none' : kind === 'case-ii' ? 'case-ii' : kind === 'prototype' ? 'case-p' : 'case';
}

function criticalRollLocation(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    sourceLocationId: LocationId,
    destructionCheck: boolean,
): LocationId {
    if (destructionCheck) return sourceLocationId;
    const visited = new Set<LocationId>();
    let current = sourceLocationId;
    while (!visited.has(current)) {
        const location = requireLocation(index, current);
        if (location.code === 'HD' || location.code === 'CT'
            || locationHadApplicableSlotAtPhaseStart(index, ruleset, runtime, current)) break;
        visited.add(current);
        const next = index.damageTransferLocationIdByLocation.get(current) ?? null;
        if (next === null) break;
        current = next;
    }
    return current;
}

function locationHadApplicableSlotAtPhaseStart(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    locationId: LocationId,
): boolean {
    return slotIndexesForLocation(index, locationId).some(slotIndex => {
        const slot = slotAt(index, locationId, slotIndex);
        return slot !== undefined
            && criticalSlotRollability(index, ruleset, runtime, slot, 'committed') === 'rollable';
    });
}

function rollableSlotIndexes(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    locationId: LocationId,
    target: MekCriticalMutationTarget,
): number[] {
    return slotIndexesForLocation(index, locationId).filter(slotIndex =>
        criticalSlotRollability(index, ruleset, runtime, slotAt(index, locationId, slotIndex), target)
            === 'rollable');
}

function criticalSlotRollability(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    slot: MekIndexedCriticalSlot | undefined,
    target: MekCriticalMutationTarget,
): 'rollable' | 'empty' | 'unhittable' | 'already-damaged' {
    if (!slot) return 'empty';
    if (!mekCriticalSlotHittable(index, slot)) return 'unhittable';
    const hits = runtime.criticalHits(slot.id, criticalPerspective(target));
    // The first mark on armored equipment is on its armor circle. The slot can still receive a hit.
    if (target === 'pending' && hits >= mekCriticalSlotDirectHitThreshold(slot)
        && hits !== runtime.criticalHits(slot.id, 'committed')) {
        return 'already-damaged';
    }
    return hits < mekCriticalSlotMaximumHits(index, ruleset, slot)
        ? 'rollable'
        : 'already-damaged';
}

function criticalExplosionSource(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    slot: MekIndexedCriticalSlot,
    target: MekCriticalMutationTarget,
): ExplosionSource | null {
    const rules = gameRulesFor(ruleset);
    const delayed = delayedExplosionSource(entity, index, ruleset, runtime, slot, target);
    if (delayed) return delayed;
    const ammo = slotAmmoExplosionSource(index, ruleset, runtime, slot);
    if (ammo) return ammo;

    for (const componentId of slot.componentIds) {
        const component = index.components.get(componentId);
        if (component?.kind !== 'equipment' || !component.mount.equipment) continue;
        const equipment = component.mount.equipment;
        const previousHits = componentCriticalHits(index, runtime, componentId, target);
        if (equipment instanceof AmmoEquipment || previousHits > 0) continue;
        if (equipment instanceof WeaponEquipment) {
            const hotLoadedAmmo = hotLoadedAmmoForWeapon(index, runtime, componentId, criticalPerspective(target));
            if (hotLoadedAmmo.length > 0) {
                return {
                    ...explosionSource(equipment.name,
                        equipment.rackSize * Math.max(...hotLoadedAmmo.map(ammoExplosionDamagePerShot)),
                        rules.getMekInternalExplosionPilotHits()),
                    hotLoaded: true,
                    destroyComponentIds: [componentId],
                };
            }
            if (!weaponExplodes(runtime, componentId, equipment)
                || (equipment.hasFlag('F_HVAC')
                    && !hasUsableAmmo(index, runtime, equipment))) {
                continue;
            }
            const rawDamage = rules.getExplosiveWeaponDamage(
                equipment,
                componentCriticalSlotIds(index, componentId).length,
            );
            if (rawDamage > 0) return explosionSource(equipment.name, rawDamage, rules.getMekInternalExplosionPilotHits());
            continue;
        }
        if (!(equipment instanceof MiscEquipment) || !mekMiscEquipmentExplodes(equipment)) continue;
        const escalatingDamage = escalatingFailureCriticalExplosionDamage(
            equipment,
            runtime.componentEscalatingFailure(componentId)?.active === true,
        );
        if (escalatingDamage !== undefined) {
            if (escalatingDamage > 0) {
                return explosionSource(equipment.name, escalatingDamage, rules.getMekInternalExplosionPilotHits());
            }
            continue;
        }
        const riscExplosion = riscLaserPulseCriticalExplosion(
            equipment,
            index,
            componentId,
            candidateId => runtime.componentStatus(candidateId, criticalPerspective(target)) === 'available',
        );
        if (riscExplosion.kind !== 'unrelated') {
            if (riscExplosion.kind === 'explode') {
                return {
                    ...explosionSource(
                        equipment.name,
                        riscExplosion.damage,
                        rules.getMekInternalExplosionPilotHits(),
                    ),
                    automaticCriticalComponentId: riscExplosion.automaticCriticalComponentId,
                };
            }
            continue;
        }
        const rawDamage = jumpJetCriticalExplosionDamage(equipment)
            ?? supportEquipmentExplosionDamage(equipment)
            ?? componentCriticalSlotIds(index, componentId).length * 2;
        if (rawDamage > 0) return explosionSource(equipment.name, rawDamage, rules.getMekInternalExplosionPilotHits());
    }
    return null;
}

/**
 * One explosion for all ammunition in the slot. A superheavy slot can hold two bins
 * (IO:AE p. 155), and a critical hit there detonates both together.
 */
function slotAmmoExplosionSource(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    slot: MekIndexedCriticalSlot,
): ExplosionSource | null {
    const bins = slot.componentIds.flatMap(componentId => {
        const equipment = index.components.get(componentId)?.mount?.equipment;
        if (!(equipment instanceof AmmoEquipment)) return [];
        const ammo = runtime.ammoLoadout(componentId)?.equipment ?? equipment;
        const remaining = runtime.remainingAmmo(componentId);
        const rawDamage = ammoBinExplosionDamage(ammo, remaining, ruleset);
        return rawDamage > 0 ? [{ name: ammo.name, rawDamage, shots: remaining }] : [];
    });
    if (bins.length === 0) return null;
    return {
        equipment: [...new Set(bins.map(bin => bin.name))].join(' + '),
        rawDamage: bins.reduce((total, bin) => total + bin.rawDamage, 0),
        pilotHits: gameRulesFor(ruleset).getMekInternalExplosionPilotHits(),
        ...(bins.length === 1 ? { shots: bins[0]!.shots } : {}),
    };
}

function delayedExplosionSource(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    slot: MekIndexedCriticalSlot,
    target: MekCriticalMutationTarget,
): ExplosionSource | null {
    return delayedExplosionCandidate(entity, index, ruleset, runtime, slot, target)?.source ?? null;
}

function delayedExplosionCandidate(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    slot: MekIndexedCriticalSlot,
    target: MekCriticalMutationTarget,
): DelayedExplosionCandidate | null {
    for (const componentId of slot.componentIds) {
        const pair = ppcPairForComponent(entity, index, componentId);
        if (pair) {
            const lifecycle = runtime.componentPpcCapacitor(pair.capacitorId);
            if (lifecycle?.chargeState === PPC_CAPACITOR_CHARGED_STATE
                && lifecycle.weaponId === pair.weaponId
                && runtime.componentStatus(pair.weaponId, criticalPerspective(target)) === 'available'
                && runtime.componentStatus(pair.capacitorId, criticalPerspective(target)) === 'available'
                && componentCriticalHits(index, runtime, pair.weaponId, target) === 0
                && componentCriticalHits(index, runtime, pair.capacitorId, target) === 0) {
                const weapon = equipmentForComponent(index, pair.weaponId);
                const capacitor = equipmentForComponent(index, pair.capacitorId);
                if (weapon instanceof WeaponEquipment && capacitor) {
                    const rawDamage = ruleset === 'core-2026'
                        ? (componentCriticalSlotIds(index, pair.weaponId).length
                            + componentCriticalSlotIds(index, pair.capacitorId).length) * 2
                        : resolveWeaponDamage(weapon, entity.getEquipmentRegistry()).maximum;
                    return Object.freeze({
                        key: `ppc:${pair.capacitorId}:${pair.weaponId}`,
                        source: Object.freeze({
                            ...explosionSource(
                                `${weapon.name} + ${capacitor.name}`,
                                rawDamage,
                                gameRulesFor(ruleset).getMekInternalExplosionPilotHits(),
                            ),
                            destroyComponentIds: Object.freeze([pair.weaponId, pair.capacitorId]),
                        }),
                    });
                }
            }
        }
        if (isCoreBombastLaserComponent(index, componentId, ruleset)
            && runtime.componentBombastLaser(componentId)?.chargeState === BOMBAST_LASER_CHARGED_STATE
            && runtime.componentStatus(componentId, criticalPerspective(target)) === 'available'
            && componentCriticalHits(index, runtime, componentId, target) === 0) {
            const equipment = equipmentForComponent(index, componentId);
            if (equipment instanceof WeaponEquipment) {
                return Object.freeze({
                    key: `bombast:${componentId}`,
                    source: Object.freeze({
                        ...explosionSource(
                            equipment.name,
                            gameRulesFor(ruleset).getExplosiveWeaponDamage(
                                equipment,
                                componentCriticalSlotIds(index, componentId).length,
                            ),
                            gameRulesFor(ruleset).getMekInternalExplosionPilotHits(),
                        ),
                        destroyComponentIds: Object.freeze([componentId]),
                    }),
                });
            }
        }
    }
    return null;
}

function isDelayedCriticalExplosion(source: ExplosionSource): boolean {
    return !source.hotLoaded && (source.destroyComponentIds?.length ?? 0) > 0;
}

function resolveExplosionPlan(
    entity: MekEntity,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    sourceLocationId: LocationId,
    target: MekCriticalMutationTarget,
    source: ExplosionSource,
    directHitSlot?: MekIndexedCriticalSlot,
    prototypeCaseRoll?: number,
): MekEquipmentExplosionPlanV2 {
    const rules = gameRulesFor(ruleset);
    // One roll serves every location the explosion reaches with prototype CASE.
    let metPrototypeCase = false;
    const internalDamage = new Map<LocationId, number>();
    const armorDamage = new Map<ArmorFaceId, number>();
    const locations: MekExplosionLocationDamageV2[] = [];
    const visited = new Set<LocationId>();
    let locationId: LocationId | null = sourceLocationId;
    let damage = Math.max(0, source.rawDamage);
    let armorBlowoutPending = false;
    while (locationId !== null && damage > 0 && !visited.has(locationId)) {
        visited.add(locationId);
        const location = requireLocation(index, locationId);
        const installed = mekExplosionProtection(entity, index, ruleset, runtime, locationId, target, directHitSlot);
        metPrototypeCase ||= installed === 'case-p';
        const protection: MekExplosionProtection = installed !== 'case-p' ? installed
            : prototypeCaseFails(prototypeCaseRoll) ? 'none' : 'case';
        if (ruleset === 'core-2026' && protection === 'none' && damage > 20) armorBlowoutPending = true;
        const composite = structureConstructionKind(location.structure.structure) === 'composite';
        const multiplier = composite ? 2 : 1;
        const remainingInternalPips = Math.max(
            0,
            runtime.remainingInternal(locationId, criticalPerspective(target))
                - (internalDamage.get(locationId) ?? 0),
        );
        const torso = MEK_TORSO_LOCATIONS.has(location.code);
        const armorFace = location.armorFaceIds
            .map(faceId => index.armorFaces.get(faceId))
            .find(face => face?.face === (torso ? 'rear' : 'front'))
            ?? index.armorFaces.get(location.armorFaceIds[0]!);
        const remainingArmor = armorFace === undefined ? 0 : Math.max(
            0,
            runtime.remainingArmor(armorFace.id, criticalPerspective(target))
                - (armorDamage.get(armorFace.id) ?? 0),
        );
        const resolution = rules.resolveMekExplosionDamage({
            damage,
            protection,
            remainingInternal: remainingInternalPips / multiplier,
            remainingArmor,
            originalArmor: armorFace?.maximumPoints ?? 0,
            torso,
            armorBlowoutPending,
        });
        const appliedArmor = Math.min(remainingArmor, resolution.armorDamage);
        const appliedInternal = Math.min(remainingInternalPips, resolution.internalDamage * multiplier);
        if (armorFace && appliedArmor > 0) {
            armorDamage.set(armorFace.id, (armorDamage.get(armorFace.id) ?? 0) + appliedArmor);
        }
        if (appliedInternal > 0) {
            internalDamage.set(locationId, (internalDamage.get(locationId) ?? 0) + appliedInternal);
        }
        locations.push(Object.freeze({
            locationId,
            locationCode: location.code,
            internalDamage: appliedInternal,
            ...(armorFace === undefined ? {} : { armorFaceId: armorFace.id }),
            armorDamage: appliedArmor,
            armorRear: resolution.armorRear,
            protection,
        }));
        const overflow = Math.max(0, resolution.internalDamage - appliedInternal / multiplier);
        if (overflow === 0 || resolution.stopsTransfer) break;
        locationId = index.damageTransferLocationIdByLocation.get(locationId) ?? null;
        damage = overflow;
        directHitSlot = undefined;
    }
    const automaticCritical = source.automaticCriticalComponentId === undefined
        ? undefined
        : automaticCriticalPlan(
            index,
            ruleset,
            runtime,
            source.automaticCriticalComponentId,
            target,
        );
    return Object.freeze({
        equipment: source.equipment,
        rawDamage: source.rawDamage,
        ...(source.shots ? { shots: source.shots } : {}),
        pilotHits: source.pilotHits,
        locations: Object.freeze(locations),
        destroyComponentIds: Object.freeze([...(source.destroyComponentIds ?? [])]),
        ...(automaticCritical === undefined ? {} : { automaticCritical }),
        ...(metPrototypeCase ? { prototypeCaseRoll: prototypeCaseRoll ?? null } : {}),
    });
}

function automaticCriticalPlan(
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    runtime: MekCriticalRuntimeViewV2,
    componentId: ComponentId,
    target: MekCriticalMutationTarget,
): MekAutomaticCriticalV2 | undefined {
    const slot = componentCriticalSlotIds(index, componentId)
        .map(slotId => index.slots.get(slotId))
        .filter((candidate): candidate is MekIndexedCriticalSlot => candidate !== undefined)
        .sort((left, right) => left.slotIndex - right.slotIndex)
        .find(candidate => criticalSlotRollability(index, ruleset, runtime, candidate, target) === 'rollable');
    if (!slot) return undefined;
    const location = requireLocation(index, slot.locationId);
    const hits = Math.max(
        1,
        mekCriticalSlotDirectHitThreshold(slot)
            - runtime.criticalHits(slot.id, criticalPerspective(target)),
    );
    return Object.freeze({
        equipment: equipmentForComponent(index, componentId)?.name ?? 'Equipment',
        locationId: slot.locationId,
        locationCode: location.code,
        slotId: slot.id,
        slotNumber: slot.slotIndex + 1,
        hits,
        armoredAbsorption: false,
    });
}

function ppcPairForComponent(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
): Readonly<{ capacitorId: ComponentId; weaponId: ComponentId }> | null {
    const directWeapon = ppcCapacitorWeaponId(entity, index, componentId);
    if (directWeapon !== undefined) return Object.freeze({ capacitorId: componentId, weaponId: directWeapon });
    const source = ppcCapacitorForWeapon(index, componentId);
    if (source === undefined || ppcCapacitorWeaponId(entity, index, source) !== componentId) return null;
    return Object.freeze({ capacitorId: source, weaponId: componentId });
}

function componentCriticalHits(
    index: MekRuntimeIndex,
    runtime: MekCriticalRuntimeViewV2,
    componentId: ComponentId,
    target: MekCriticalMutationTarget,
): number {
    return componentCriticalSlotIds(index, componentId).reduce((total, slotId) => {
        const slot = index.slots.get(slotId)!;
        return total + Math.max(
            0,
            runtime.criticalHits(slotId, criticalPerspective(target)) - (slot.armored ? 1 : 0),
        );
    }, 0);
}

function weaponExplodes(
    runtime: MekCriticalRuntimeViewV2,
    componentId: ComponentId,
    equipment: WeaponEquipment,
): boolean {
    if (isGaussEquipment(equipment) && isGaussPoweredDown(runtime.componentGaussPower(componentId))) return false;
    return explosiveWeapon(equipment);
}

/** A weapon whose critical hit is a component explosion: an explosive (X) type (Core pp.96, 183), not a PPC or Bombast. */
export function explosiveWeapon(equipment: WeaponEquipment): boolean {
    return !isPpcEquipment(equipment) && !isBombastLaserEquipment(equipment) && equipment.getWeaponTypes().includes('X');
}

function mekMiscEquipmentExplodes(equipment: MiscEquipment): boolean {
    return equipment.isExplosive() && !isPpcCapacitorEquipment(equipment);
}

function hasUsableAmmo(
    index: MekRuntimeIndex,
    runtime: MekCriticalRuntimeViewV2,
    weapon: WeaponEquipment,
): boolean {
    return [...index.components.entries()].some(([componentId, component]) => {
        if (component.kind !== 'equipment' || !(component.mount.equipment instanceof AmmoEquipment)) return false;
        const loadout = runtime.ammoLoadout(componentId);
        return loadout?.equipment.ammoType === weapon.ammoType && runtime.remainingAmmo(componentId) > 0;
    });
}

function explosionSource(equipment: string, rawDamage: number, pilotHits: number): ExplosionSource {
    return Object.freeze({ equipment, rawDamage: Math.max(0, rawDamage), pilotHits });
}

export function ammoRackSize(ammo: AmmoEquipment): number {
    if (ammo.hasFlag('F_CAP_MISSILE') || ammo.ammoType === 'SCREEN_LAUNCHER') return 1;
    return Math.max(0, ammo.rackSize);
}

export function ammoBinExplosionDamage(ammo: AmmoEquipment, shots: number, ruleset: CBTRuleset): number {
    if (shots <= 0) return 0;
    if (ammo.ammoType === 'COOLANT_POD') return ruleset === 'core-2026' ? 2 : 10;
    return ammo.isExplosive() ? shots * ammoRackSize(ammo) * ammoExplosionDamagePerShot(ammo) : 0;
}

export function ammoExplosionDamagePerShot(ammo: AmmoEquipment): number {
    if (ammo.ammoType === 'SCREEN_LAUNCHER') return 15;
    if (ammo.ammoType === 'TASER') return 6;
    if (ammo.ammoType === 'MEK_MORTAR') {
        return ammo.hasMunitionType('M_AIRBURST')
            || ammo.hasMunitionType('M_FLARE')
            || ammo.hasMunitionType('M_SMOKE_WARHEAD') ? 1 : 2;
    }
    return ammo.damagePerShot + (
        ammo.hasMunitionType('M_DEAD_FIRE') || ammo.hasMunitionType('M_TANDEM_CHARGE') ? 1 : 0
    );
}

function slotsAt(index: MekRuntimeIndex, locationId: LocationId): MekIndexedCriticalSlot[] {
    return [...index.slots.values()]
        .filter(slot => slot.locationId === locationId)
        .sort((left, right) => left.slotIndex - right.slotIndex);
}

function slotAt(
    index: MekRuntimeIndex,
    locationId: LocationId,
    slotIndex: number,
): MekIndexedCriticalSlot | undefined {
    return [...index.slots.values()].find(slot =>
        slot.locationId === locationId && slot.slotIndex === slotIndex);
}

function slotIndexesForLocation(index: MekRuntimeIndex, locationId: LocationId): number[] {
    const code = requireLocation(index, locationId).code;
    const count = criticalRollDiceCount(code) === 1 ? 6 : 12;
    return Array.from({ length: count }, (_, slotIndex) => slotIndex);
}

/** The slot's occupants as the record sheet's critical table names them. */
function criticalSlotLabel(entity: MekEntity, index: MekRuntimeIndex, slot: MekIndexedCriticalSlot): string | null {
    const location = requireLocation(index, slot.locationId).code;
    const labels = slot.componentIds.flatMap(componentId => {
        const component = index.components.get(componentId);
        const label = component && mekCriticalOccupantLabel(entity, component, location, slot.slotIndex).trim();
        return label ? [label] : [];
    });
    return labels.length === 0 ? null : labels.join(' / ');
}

export function diceForSlotIndex(locationCode: MekLocation, slotIndex: number): number[] {
    if (criticalRollDiceCount(locationCode) === 1) return [slotIndex + 1];
    return [slotIndex < 6 ? 1 : 4, slotIndex % 6 + 1];
}

/**
 * Pick from a nonempty list of applicable slots. Rerolling both dice gives each slot equal odds
 * and each slot in a split block has three equally likely first-die faces (Core p. 92, TW p. 124).
 */
export function rollMekCriticalSlot(validRolls: MekCriticalRollProfileV2['validRolls']): readonly number[] {
    const slot = validRolls[Math.floor(Math.random() * validRolls.length)]!;
    if (slot.length === 1) return slot;
    return [slot[0]! + Math.floor(Math.random() * 3), slot[1]!];
}

function isD6(value: number | undefined): value is number {
    return Number.isInteger(value) && value! >= 1 && value! <= 6;
}

function criticalPerspective(target: MekCriticalMutationTarget): 'committed' | 'preview' {
    return target === 'pending' ? 'preview' : 'committed';
}

function requireLocation(index: MekRuntimeIndex, locationId: LocationId) {
    const location = index.locations.get(locationId);
    if (!location) throw new Error(`Unknown Mek location ${locationId}`);
    return location;
}
