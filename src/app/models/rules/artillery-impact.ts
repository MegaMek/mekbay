// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { AmmoEquipment, WeaponEquipment } from '../equipment.model';
import type { ComponentId } from '../entity/entity-identifiers';
import type { ArtilleryShotRange } from './artillery-range';
import type { WeaponAttackProfile } from './weapon-attack-resolution';

export type ArtilleryGroundMode = Exclude<ArtilleryShotRange['mode'], 'air-defense' | 'flak'>;
export const HOMING_ARTILLERY_TN = 4;

export interface ArtilleryImpactProfile {
    readonly mode: ArtilleryGroundMode;
    /** Damage to each occupant, starting in the impact hex and proceeding one hex outward per entry. */
    readonly damageRings: readonly number[];
    readonly effect?: string;
    /** Direct damage if this round acquires a designated target on arrival. */
    readonly homing?: number;
    /** Present only when a TW homing round can be declared as an unguided hex attack. */
    readonly unguidedTargetNumber?: number;
}

// TO:AR pp. 150, 152 and Core pp. 190–191. The physical map determines who occupies each affected hex.
function artilleryImpact(weapon: WeaponEquipment, ammo: AmmoEquipment | null, mode: ArtilleryGroundMode, firingSuits: number): ArtilleryImpactProfile {
    if (ammo?.hasMunitionType('M_HOMING')) {
        const copperhead = ['LONG_TOM', 'SNIPER', 'THUMPER'].includes(weapon.ammoType);
        return { mode, damageRings: [5], homing: copperhead ? weapon.rackSize - 10 : 20 };
    }
    if (ammo?.hasMunitionType('M_CLUSTER')) {
        const center = weapon.ammoType === 'ARROW_IV' || weapon.ammoType === 'ARROWIV_PROTO'
            ? weapon.rackSize : weapon.rackSize - 5;
        return { mode, damageRings: [center, Math.max(1, center - 10)],
            effect: 'Buildings protect their occupants. Treat exposed infantry as being in open terrain.' };
    }
    if (ammo && ammo.munitionType.size > 0 && !ammo.hasMunitionType('M_STANDARD') && !ammo.hasMunitionType('M_HIGH_EXPLOSIVE')) {
        const core = mode === 'close' || mode === 'distant';
        let effect = `Apply ${ammo.name} at the impact hex using its ammunition rules.`;
        if (ammo.hasMunitionType('M_SMOKE')) {
            effect = core ? 'Place two levels of heavy smoke in the impact hex and adjacent hexes, effective next phase (Core p. 190).'
                : 'Place two levels of heavy smoke in the impact hex and adjacent hexes. Remove it in the End Phase three turns later.';
        } else if (core && ammo.hasMunitionType('M_INFERNO_IV')) {
            effect = 'Set the impact hex and adjacent hexes on fire. Units there gain 10 heat in the Heat Phase (Core p. 190).';
        } else if (core && ammo.hasMunitionType('M_FASCAM')) {
            effect = 'Place a heavy-density minefield in the impact hex (Core p. 191).';
        }
        return { mode, damageRings: [], effect };
    }
    if (weapon.ammoType === 'BA_TUBE') return { mode, damageRings: [3 * firingSuits, firingSuits] }; // TO:AUE p. 96
    const damageRings: number[] = [];
    const decrement = weapon.ammoType === 'CRUISE_MISSILE' ? 25 : 10;
    for (let damage = weapon.rackSize; damage > 0; damage -= decrement) damageRings.push(damage);
    return { mode, damageRings };
}

export function artilleryHexAttackProfile(
    weapon: WeaponEquipment, ammo: AmmoEquipment | null, mode: ArtilleryGroundMode,
    targetNumber: number, componentId: ComponentId | null, name = weapon.name, firingSuits = 1,
): WeaponAttackProfile & { readonly artilleryImpact: ArtilleryImpactProfile } {
    return {
        name, componentId, targetNumber, artilleryImpact: artilleryImpact(weapon, ammo, mode, firingSuits),
        // A map hex has no armor locations. Individual occupants receive damage after the impact hex is known.
        damagePerHit: 0, projectiles: 1, allHit: false, groupSize: 5,
        types: ['AE'], partialCover: false, jamRoll: null, table: 'standard',
    };
}

/** Core p. 191 restricts the burst to the airborne unit. TO:AR p. 153 applies flak to hexes and elevations. */
export function artilleryFlakProfile(
    weapon: WeaponEquipment, ammo: AmmoEquipment | null, mode: 'close' | 'distant' | 'flak',
    targetNumber: number, componentId: ComponentId, name = weapon.name, firingSuits = 1,
): WeaponAttackProfile {
    const { artilleryImpact: impact, ...base } = artilleryHexAttackProfile(
        weapon, ammo, mode === 'flak' ? 'direct' : mode, targetNumber, componentId, name, firingSuits);
    if (mode === 'flak') {
        return { ...base, artilleryImpact: { ...impact,
            effect: [impact.effect, 'On the ground map, apply the blast at the target elevation. In the impact hex it also extends vertically (TO:AR p. 153).']
                .filter(Boolean).join(' ') } };
    }
    return { ...base, damagePerHit: impact.damageRings[0], allHit: true, types: ['AE', 'F'] };
}

/** Core p. 182 and TO:AR pp. 150, 153 (direct-fire correction in v7.0 errata). */
export function artilleryScatterDistance(mode: ArtilleryGroundMode, marginOfFailure: number): number {
    if (marginOfFailure <= 0) return 0;
    return mode === 'close' || mode === 'direct' ? Math.ceil(marginOfFailure / 2) : marginOfFailure;
}
