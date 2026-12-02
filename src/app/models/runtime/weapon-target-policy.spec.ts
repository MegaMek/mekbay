// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { AmmoEquipment, WeaponEquipment, type AmmoType } from '../equipment.model';
import type { AmmoMunitionFlag } from '../ammo-munition-flags.type';
import type { EquipmentFlag } from '../equipment-flags.type';
import {
    TARGET_BOMBAST_SECONDARY_REASON,
    TARGET_NARC_BUILDING_REASON,
    TARGET_NARC_INFANTRY_REASON,
    TARGET_TAG_INFANTRY_REASON,
    TARGET_THUNDER_TERRAIN_REASON,
    TARGET_TORPEDO_LAUNCHER_REASON,
    TARGET_TORPEDO_TARGET_REASON,
    TARGET_UNDERWATER_WEAPON_REASON,
    TARGET_WATER_LAYER_REASON,
    weaponTargetDisabledReason,
    type WeaponTargetSubject,
} from './weapon-target-policy';

function weapon(
    flags: EquipmentFlag[],
    ammoType: AmmoType = 'NA',
    selectedAmmo: AmmoEquipment | null = null,
    underwater = false,
    wRanges: number[] = [],
    attackerInWater = underwater,
): WeaponTargetSubject {
    return {
        weapon: new WeaponEquipment({
            id: flags.join('-') || 'weapon',
            name: 'Weapon',
            type: 'weapon',
            flags,
            weapon: { ammoType, rackSize: ammoType === 'NA' ? 0 : 10, ranges: [7, 14, 21, 28], wRanges },
        }),
        selectedAmmo,
        underwater,
        attackerInWater,
    };
}

function ammo(munitionType: AmmoMunitionFlag[] = [], type: AmmoType = 'LRM'): AmmoEquipment {
    return new AmmoEquipment({
        id: `ammo-${type}-${munitionType.join('-')}`,
        name: 'Ammo',
        type: 'ammo',
        ammo: { type, rackSize: 10, shots: 12, munitionType },
    });
}

describe('weapon target policy', () => {
    it('declares ordinary artillery against a terrain hex or a valid airborne unit', () => {
        const base = weapon(['F_ARTILLERY', 'F_INDIRECT_FIRE'], 'ARROW_IV', ammo(['M_STANDARD'], 'ARROW_IV'));
        const subject = { ...base, artilleryRange: base.weapon.artilleryRangeFor(base.selectedAmmo) };
        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            const local = { distance: 10 };
            expect(weaponTargetDisabledReason(subject, ruleset, { unitType: 'terrain', local })).toBeNull();
            expect(weaponTargetDisabledReason(subject, ruleset, { unitType: 'mek-biped', local })).toContain('terrain');
            expect(weaponTargetDisabledReason(subject, ruleset, { unitType: 'vtol-wige', local })).toContain('terrain');
            expect(weaponTargetDisabledReason(subject, ruleset, { unitType: 'vtol-wige', local, calculator: { isAirborne: true } })).toBeNull();
        }
    });

    it('restricts nonpenetrating attacks to conventional infantry and requires AA for a flying aerospace target', () => {
        const base = weapon([]);
        expect(weaponTargetDisabledReason({ ...base, infantryOnly: true }, 'total-warfare', { unitType: 'infantry' })).toBeNull();
        for (const unitType of ['battle-armor', 'mek-biped', 'vehicle'] as const) {
            expect(weaponTargetDisabledReason({ ...base, infantryOnly: true }, 'total-warfare', { unitType })).not.toBeNull();
        }
        const airborne = { unitType: 'aero' as const, calculator: { isAirborne: true } };
        expect(weaponTargetDisabledReason({ ...base, groundToAirBlocked: true }, 'total-warfare', airborne)).not.toBeNull();
        expect(weaponTargetDisabledReason(base, 'total-warfare', airborne)).toBeNull();
        expect(weaponTargetDisabledReason({ ...base, groundToAirBlocked: true }, 'total-warfare', { unitType: 'aero' })).toBeNull();
    });

    it('requires a building target from outside and allows direct fire from within the same building', () => {
        for (const unitType of ['infantry', 'battle-armor'] as const) {
            const target = { unitType, calculator: { buildingCover: 'building-2' as const } };
            expect(weaponTargetDisabledReason(weapon([]), 'total-warfare', target)).toContain('Target the building');
            const local = { calculator: { insideTargetBuilding: true as const, infantryBuildingType: 'heavy' as const } };
            expect(weaponTargetDisabledReason(weapon([]), 'total-warfare', { ...target, local })).toBeNull();
            expect(weaponTargetDisabledReason(weapon([]), 'total-warfare', { ...target,
                local: { distance: 1, calculator: { ...local.calculator, targetLevelDifference: 3 } } })).toContain('line of sight');
            expect(weaponTargetDisabledReason(weapon([]), 'core-2026', target)).toBeNull();
        }
    });

    it('checks interior lines of sight between noninfantry units in a multihex building', () => {
        const target = { unitType: 'mek-biped' as const, calculator: { buildingCover: 'building-2' as const },
            local: { distance: 2, calculator: { insideTargetBuilding: true as const, targetLevelDifference: 2 } } };
        expect(weaponTargetDisabledReason(weapon([]), 'total-warfare', target)).toContain('line of sight');
        expect(weaponTargetDisabledReason(weapon([]), 'total-warfare', { ...target, local: { ...target.local, distance: 1 } })).toBeNull();
    });

    it('restricts Thunder ammunition to terrain regardless of a manual TN override', () => {
        const launcher = weapon(['F_INDIRECT_FIRE'], 'LRM', ammo(['M_THUNDER']));
        expect(weaponTargetDisabledReason(launcher, 'core-2026', {
            unitType: 'mek-biped',
            local: { manualTnOverride: { kind: 'user-manual', modifier: 2 } },
        })).toBe(TARGET_THUNDER_TERRAIN_REASON);
        expect(weaponTargetDisabledReason(launcher, 'core-2026', { unitType: 'terrain' })).toBeNull();
    });

    it('applies Total Warfare TAG, NARC, and Bombast restrictions only where its rules require them', () => {
        expect(weaponTargetDisabledReason(
            weapon(['F_TAG']), 'total-warfare', { unitType: 'infantry' },
        )).toBe(TARGET_TAG_INFANTRY_REASON);
        expect(weaponTargetDisabledReason(
            weapon(['F_NARC']), 'total-warfare', { unitType: 'battle-armor' },
        )).toBe(TARGET_NARC_INFANTRY_REASON);
        expect(weaponTargetDisabledReason(
            weapon(['F_NARC']), 'total-warfare',
            { unitType: 'mek-biped', calculator: { buildingCover: 'building-1' } },
        )).toBe(TARGET_NARC_BUILDING_REASON);
        expect(weaponTargetDisabledReason(
            weapon(['F_BOMBAST_LASER']), 'total-warfare',
            { unitType: 'mek-biped', local: { calculator: { secondaryTarget: true } } },
        )).toBe(TARGET_BOMBAST_SECONDARY_REASON);
        expect(weaponTargetDisabledReason(
            weapon(['F_TAG']), 'core-2026', { unitType: 'infantry' },
        )).toBeNull();
    });

    it('keeps weapons and targets in the same water layer', () => {
        expect(weaponTargetDisabledReason(
            weapon(['F_DIRECT_FIRE']), 'core-2026',
            { unitType: 'mek-biped', calculator: { waterDepth: 'underwater-depth-2' } },
        )).toBe(TARGET_WATER_LAYER_REASON);
        expect(weaponTargetDisabledReason(
            weapon(['F_DIRECT_FIRE', 'F_ENERGY'], 'NA', null, true), 'core-2026',
            { unitType: 'mek-biped', local: { calculator: { partialCover: true } } },
        )).toBe(TARGET_WATER_LAYER_REASON);
    });

    it('fires only energy weapons (Core p. 127) or Underwater Range Table weapons (TW p. 107) from underwater', () => {
        const submerged = { unitType: 'mek-biped' as const, calculator: { waterDepth: 'underwater-depth-2' as const } };
        const autocannon = weapon(['F_DIRECT_FIRE'], 'AC', null, true);
        const flamer = weapon(['F_DIRECT_FIRE', 'F_ENERGY'], 'NA', null, true);
        const laser = weapon(['F_DIRECT_FIRE', 'F_ENERGY'], 'NA', null, true, [3, 6, 9, 12]);
        expect(weaponTargetDisabledReason(autocannon, 'core-2026', submerged)).toBe(TARGET_UNDERWATER_WEAPON_REASON);
        expect(weaponTargetDisabledReason(flamer, 'core-2026', submerged)).toBeNull();
        expect(weaponTargetDisabledReason(flamer, 'total-warfare', submerged)).toBe(TARGET_UNDERWATER_WEAPON_REASON);
        expect(weaponTargetDisabledReason(laser, 'total-warfare', submerged)).toBeNull();
        // The limit follows the attacker below the surface, whatever the target facts
        expect(weaponTargetDisabledReason(autocannon, 'core-2026', { unitType: 'mek-biped' })).toBe(TARGET_UNDERWATER_WEAPON_REASON);
    });

    it('fires torpedoes from water into water: a submerged launcher (Core p. 187) or any in a water hex (TW p. 138)', () => {
        const lrt = (underwater: boolean, attackerInWater: boolean) =>
            weapon([], 'LRM_TORPEDO', null, underwater, [7, 14, 21, 28], attackerInWater);
        const submerged = { unitType: 'mek-biped' as const, calculator: { waterDepth: 'underwater-depth-2' as const } };
        const wading = { unitType: 'mek-biped' as const, calculator: { waterDepth: 'underwater-depth-1' as const } };
        const dry = { unitType: 'mek-biped' as const, calculator: { targetHexCover: 'none' as const } };
        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            expect(weaponTargetDisabledReason(lrt(true, true), ruleset, submerged)).toBeNull();
            expect(weaponTargetDisabledReason(lrt(true, true), ruleset, wading)).toBeNull();
            expect(weaponTargetDisabledReason(lrt(true, true), ruleset, dry)).toBe(TARGET_TORPEDO_TARGET_REASON);
            expect(weaponTargetDisabledReason(lrt(false, false), ruleset, submerged)).toBe(TARGET_TORPEDO_LAUNCHER_REASON);
        }
        // An arm launcher on a 'Mech standing in Depth 1 water is above the surface but in a water hex
        expect(weaponTargetDisabledReason(lrt(false, true), 'core-2026', submerged)).toBe(TARGET_TORPEDO_LAUNCHER_REASON);
        expect(weaponTargetDisabledReason(lrt(false, true), 'total-warfare', submerged)).toBeNull();
        expect(weaponTargetDisabledReason(lrt(false, true), 'total-warfare', dry)).toBe(TARGET_TORPEDO_TARGET_REASON);
    });

    it('lets SCUBA platoon weapons fire underwater (TO:AUE p. 153)', () => {
        const submerged = { unitType: 'mek-biped' as const, calculator: { waterDepth: 'underwater-depth-2' as const } };
        const rifle = weapon(['F_INFANTRY'], 'NA', null, true);
        for (const ruleset of ['core-2026', 'total-warfare'] as const) {
            expect(weaponTargetDisabledReason(rifle, ruleset, submerged)).toBe(TARGET_UNDERWATER_WEAPON_REASON);
            expect(weaponTargetDisabledReason({ ...rifle, firesUnderwater: true }, ruleset, submerged)).toBeNull();
        }
    });

    it('reaches a naval vessel on the surface from underwater and with torpedoes (TW pp. 109, 138)', () => {
        const ship = { unitType: 'vehicle' as const, calculator: { surfaceVessel: true } };
        const dryVehicle = { unitType: 'vehicle' as const, calculator: { targetHexCover: 'none' as const } };
        const laser = weapon(['F_DIRECT_FIRE', 'F_ENERGY'], 'NA', null, true, [3, 6, 9, 12]);
        const lrt = weapon([], 'LRM_TORPEDO', null, true, [7, 14, 21, 28]);
        expect(weaponTargetDisabledReason(laser, 'total-warfare', ship)).toBeNull();
        expect(weaponTargetDisabledReason(laser, 'total-warfare', dryVehicle)).toBe(TARGET_WATER_LAYER_REASON);
        expect(weaponTargetDisabledReason(lrt, 'total-warfare', ship)).toBeNull();
        expect(weaponTargetDisabledReason(lrt, 'total-warfare', dryVehicle)).toBe(TARGET_TORPEDO_TARGET_REASON);
    });

    it('treats torpedo munitions in a standard launcher as torpedoes (Core p. 187, TW p. 230)', () => {
        const submerged = { unitType: 'mek-biped' as const, calculator: { waterDepth: 'underwater-depth-2' as const } };
        const lrm = (selected: AmmoEquipment) => weapon(['F_INDIRECT_FIRE'], 'LRM', selected, true);
        expect(weaponTargetDisabledReason(lrm(ammo(['M_TORPEDO'])), 'core-2026', submerged)).toBeNull();
        expect(weaponTargetDisabledReason(lrm(ammo()), 'core-2026', submerged)).toBe(TARGET_UNDERWATER_WEAPON_REASON);
        expect(weaponTargetDisabledReason(lrm(ammo([], 'LRM_TORPEDO')), 'total-warfare', submerged)).toBeNull();
    });
});
