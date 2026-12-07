// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import {
    AmmoEquipment,
    WeaponEquipment,
    ammoMatchesWeapon,
    findIntrinsicAmmoForWeapon,
    formatEquipmentName,
} from '../equipment.model';
import type { BaseEntity } from '../entity/base-entity';
import type { MekEntity } from '../entity/entities/mek/mek-entity';
import type { ComponentId } from '../entity/entity-identifiers';
import type { EntityMountedEquipment } from '../entity/types';
import type { EquipmentTechBase } from '../entity/types/tech';
import {
    resolveChangedAmmoCapacity,
    type AmmoCapacityFacts,
} from '../rules/ammo-capacity-rules';
import { AmmoValidityUtil, type AmmoSelectionCompatibilityFacts } from '../../utils/ammo-validity.util';
import { linkedArtemisKind } from '../artemis-equipment.model';
import type { MekRuntimeIndex } from './mek-runtime-index';
import type { CBTUnitQueryPort, CBTUnitRuntimeIndex } from './cbt-unit-runtime';
import {
    createAmmoCompatibilityMatch,
    matchesAmmoCompatibility,
} from '../ammo-compatibility-matcher.model';

export interface AmmoLoadout {
    readonly munitionKey: string;
    readonly capacity: number;
    readonly equipment: AmmoEquipment;
}

/** TO: Advanced Rules, Missiles. Compatibility ignores the current firing mode. */
export function hotLoadedAmmoForWeapon(
    index: CBTUnitRuntimeIndex,
    query: Pick<CBTUnitQueryPort, 'ammoHotLoaded' | 'ammoEquipment' | 'remainingAmmo' | 'componentStatus'>,
    weaponId: ComponentId,
    perspective: 'committed' | 'preview' = 'committed',
): readonly AmmoEquipment[] {
    const weapon = index.components.get(weaponId)?.mount?.equipment;
    if (!(weapon instanceof WeaponEquipment)) return [];
    const result: AmmoEquipment[] = [];
    for (const [sourceId, source] of index.components) {
        if (!ammoSourceFeedsWeapon(sourceId, source.mount, weaponId, weapon)) continue;
        if (!query.ammoHotLoaded(sourceId) || query.remainingAmmo(sourceId) <= 0
            || query.componentStatus(sourceId, perspective) === 'destroyed') continue;
        const ammo = query.ammoEquipment(sourceId);
        if (ammo && ammoMatchesWeapon(weapon, ammo)) result.push(ammo);
    }
    return result;
}

/**
 * An ammunition bin feeds any matching weapon but a one-shot launcher, which fires only its own shots: "One-shot
 * weapons can only be fired once in a scenario" (TW p. 114), and a Fusillade owns its two (IO:AE p. 59).
 */
export function ammoSourceFeedsWeapon(
    sourceId: ComponentId,
    source: EntityMountedEquipment | undefined,
    weaponId: ComponentId,
    weapon: WeaponEquipment,
): boolean {
    return weapon.oneShotCount === undefined ? source?.equipment instanceof AmmoEquipment : sourceId === weaponId;
}

/**
 * The bin a weapon draws from: its preferred bin while that holds the shots, else the fullest other bin loaded with
 * the same munition. `bins` are the usable bins of that munition, in a stable order, with what the volley leaves.
 */
export function firingAmmoSource(
    preferredSourceId: ComponentId | undefined,
    bins: readonly Readonly<{ sourceId: ComponentId; remaining: number }>[],
    shots: number,
): ComponentId | undefined {
    const loaded = bins.filter(bin => bin.remaining >= shots);
    const fullest = loaded.reduce<typeof loaded[number] | undefined>(
        (best, bin) => best !== undefined && best.remaining >= bin.remaining ? best : bin, undefined);
    return (loaded.find(bin => bin.sourceId === preferredSourceId) ?? fullest)?.sourceId;
}

/** Shared label and changed-loadout marker for runtime ammo displays. */
export function ammoLoadoutDisplay(originalMunitionKey: string, equipment: AmmoEquipment, shots?: number) {
    return {
        name: formatEquipmentName(equipment, shots),
        custom: equipment.internalName !== originalMunitionKey,
    };
}

export interface MekIntrinsicMagazine {
    readonly ownerComponentId: ComponentId;
    readonly capacity: number;
    readonly defaultMunitionKey: string;
    readonly loadouts: readonly AmmoLoadout[];
}

/** Effective tech bases of installed weapons that consume this ammo family. */
export function entityWeaponTechBasesForAmmo(
    entity: BaseEntity,
    ammo: AmmoEquipment,
): readonly EquipmentTechBase[] {
    return Object.freeze([...new Set(entity.equipment().flatMap(mount => {
        const weapon = mount.equipment;
        if (!(weapon instanceof WeaponEquipment) || !ammoMatchesWeapon(weapon, ammo)) return [];
        if (weapon.techBase !== 'All' || entity.mixedTech()) return [weapon.techBase];
        return [entity.techBase()];
    }))]);
}

/** Guided-ammo support comes from an installed enhancement linked to a matching weapon. */
export function entityAmmoSelectionCompatibilityFacts(
    entity: BaseEntity,
    ammoOptions: readonly AmmoEquipment[],
): AmmoSelectionCompatibilityFacts {
    const guidedWeapons = entity.equipment().flatMap(mount => {
        const weapon = mount.equipment;
        if (!(weapon instanceof WeaponEquipment)) return [];
        const kind = linkedArtemisKind(entity, mount);
        return kind === null ? [] : [{ weapon, kind }];
    });
    return Object.freeze({
        artemisIV: Object.freeze(ammoOptions.filter(ammo => guidedWeapons.some(({ weapon, kind }) =>
            (kind === 'iv' || kind === 'prototype') && ammoMatchesWeapon(weapon, ammo)
        )).map(ammo => ammo.internalName)),
        artemisV: Object.freeze(ammoOptions.filter(ammo => guidedWeapons.some(({ weapon, kind }) =>
            kind === 'v' && ammoMatchesWeapon(weapon, ammo)
        )).map(ammo => ammo.internalName)),
    });
}

/** Compatible loadouts for one Entity ammunition source: a bin, or a one-shot launcher's own shots. */
export function entityAmmoLoadouts(
    entity: BaseEntity,
    mount: EntityMountedEquipment,
    ruleset: CBTRuleset,
): readonly AmmoLoadout[] {
    const source = ammoLoadoutSource(entity, mount);
    return source === null ? Object.freeze([]) : compatibleLoadouts(entity, source, ruleset);
}

export function entityAmmoLoadout(
    entity: BaseEntity,
    mount: EntityMountedEquipment,
    ruleset: CBTRuleset,
    munitionOverride?: string,
): AmmoLoadout | null {
    const source = ammoLoadoutSource(entity, mount);
    return source === null ? null : selectAmmoLoadout(entity, source, ruleset, munitionOverride);
}

/** The munition an ammunition source holds as built. */
export function entityAmmoDefaultMunitionKey(entity: BaseEntity, mount: EntityMountedEquipment): string | null {
    return ammoLoadoutSource(entity, mount)?.equipment.internalName ?? null;
}

export function weaponAcceptsAmmo(
    weapon: WeaponEquipment,
    ammo: AmmoEquipment,
    selectedMode: string | undefined,
): boolean {
    return matchesAmmoCompatibility(createAmmoCompatibilityMatch({
        weapon,
        ammo,
        selectedMode,
    })) ?? ammoMatchesWeapon(weapon, ammo);
}

export function mekAmmoLoadouts(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
    ruleset: CBTRuleset,
): readonly AmmoLoadout[] {
    const component = index.components.get(componentId);
    const source = component?.kind === 'equipment' ? ammoLoadoutSource(entity, component.mount) : null;
    return source === null ? [] : compatibleLoadouts(entity, source, ruleset);
}

interface AmmoLoadoutSource {
    readonly equipment: AmmoEquipment;
    readonly capacity: number;
    readonly intrinsic: boolean;
}

function ammoLoadoutSource(
    entity: BaseEntity,
    mount: EntityMountedEquipment,
): AmmoLoadoutSource | null {
    const equipment = mount.equipment;
    if (equipment instanceof AmmoEquipment) {
        return { equipment, capacity: mount.getAmmoShots() ?? equipment.shots, intrinsic: false };
    }
    if (!(equipment instanceof WeaponEquipment) || equipment.oneShotCount === undefined) return null;
    const ammo = findIntrinsicAmmoForWeapon(equipment, entity.getEquipmentRegistry());
    return ammo === null ? null : { equipment: ammo, capacity: equipment.oneShotCount, intrinsic: true };
}

export function mekAmmoLoadout(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
    ruleset: CBTRuleset,
    munitionOverride?: string,
): AmmoLoadout | null {
    const component = index.components.get(componentId);
    const source = component?.kind === 'equipment' ? ammoLoadoutSource(entity, component.mount) : null;
    if (source === null) return null;
    return selectAmmoLoadout(entity, source, ruleset, munitionOverride);
}

function selectAmmoLoadout(
    entity: BaseEntity,
    source: AmmoLoadoutSource,
    ruleset: CBTRuleset,
    munitionOverride?: string,
): AmmoLoadout | null {
    // Runtime queries need one loadout, not the menu of every compatible munition.
    const equipment = munitionOverride === undefined || munitionOverride === source.equipment.internalName
        ? source.equipment
        : entity.getEquipmentRegistry().getAmmoForAmmo(source.equipment)
            .find(candidate => candidate.internalName === munitionOverride);
    return equipment === undefined ? null : compatibleLoadout(entity, source, equipment, ruleset);
}

export function mekAmmoCapacity(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
    ruleset: CBTRuleset,
    munitionOverride?: string,
): number | null {
    return mekAmmoLoadout(entity, index, componentId, ruleset, munitionOverride)?.capacity ?? null;
}

export function mekAmmoDefaultMunitionKey(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
): string | null {
    const component = index.components.get(componentId);
    return component?.kind === 'equipment' ? entityAmmoDefaultMunitionKey(entity, component.mount) : null;
}

export function mekIntrinsicMagazine(
    entity: MekEntity,
    index: MekRuntimeIndex,
    componentId: ComponentId,
    ruleset: CBTRuleset,
): MekIntrinsicMagazine | null {
    const component = index.components.get(componentId);
    const weapon = component?.kind === 'equipment' ? component.mount.equipment : undefined;
    if (!(weapon instanceof WeaponEquipment) || weapon.oneShotCount === undefined) return null;
    const defaultMunitionKey = mekAmmoDefaultMunitionKey(entity, index, componentId);
    if (defaultMunitionKey === null) return null;
    return Object.freeze({
        ownerComponentId: componentId,
        capacity: weapon.oneShotCount,
        defaultMunitionKey,
        loadouts: mekAmmoLoadouts(entity, index, componentId, ruleset),
    });
}

function compatibleLoadouts(
    entity: BaseEntity,
    source: AmmoLoadoutSource,
    ruleset: CBTRuleset,
): readonly AmmoLoadout[] {
    const candidates = [source.equipment, ...entity.getEquipmentRegistry().getAmmoForAmmo(source.equipment)]
        .filter((candidate, position, all) => all.indexOf(candidate) === position)
        .sort((left, right) => left.internalName.localeCompare(right.internalName));
    return Object.freeze(candidates.flatMap(equipment => {
        const loadout = compatibleLoadout(entity, source, equipment, ruleset);
        return loadout === null ? [] : [loadout];
    }));
}

function compatibleLoadout(
    entity: BaseEntity,
    source: AmmoLoadoutSource,
    equipment: AmmoEquipment,
    ruleset: CBTRuleset,
): AmmoLoadout | null {
    const unit = {
        type: entity.unitType(),
        mixed: entity.mixedTech(),
        techBase: entity.techBase() === 'Clan' ? 'Clan' as const : 'Inner Sphere' as const,
    };
    // The authored munition is a unit fact; validity rules only govern replacement munitions.
    if (equipment !== source.equipment && !AmmoValidityUtil.isAmmoCompatible(source.equipment, equipment, unit)) {
        return null;
    }
    return Object.freeze({
        munitionKey: equipment.internalName,
        capacity: source.intrinsic || equipment === source.equipment
            ? source.capacity
            : resolveChangedAmmoCapacity(
                ruleset,
                ammoCapacityFacts(source.equipment, entity),
                source.capacity,
                ammoCapacityFacts(equipment, entity),
            ),
        equipment,
    });
}

function ammoCapacityFacts(ammo: AmmoEquipment, entity: BaseEntity): AmmoCapacityFacts {
    const baseAmmoShots = entity.getEquipmentRegistry().getBaseAmmo(ammo)?.shots;
    return {
        ammoType: ammo.ammoType,
        techBase: ammo.techBase,
        rackSize: ammo.rackSize,
        shots: ammo.shots,
        kgPerShot: ammo.kgPerShot,
        hasCustomKgPerShot: ammo.hasCustomKgPerShot,
        munitionTypes: ammo.munitionType,
        ...(baseAmmoShots === undefined ? {} : { baseAmmoShots }),
    };
}
