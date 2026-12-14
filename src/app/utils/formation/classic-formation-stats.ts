// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { resolveAmmoWeaponProfile } from '../../models/ammo-weapon-profile.model';
import { isBapEquipment } from '../../models/bap-equipment.model';
import { isEcmEquipment } from '../../models/ecm-mode.model';
import type { BaseEntity } from '../../models/entity/base-entity';
import {
    AmmoEquipment, ammoMatchesWeapon, findIntrinsicAmmoForWeapon, resolveWeaponDamage,
} from '../../models/equipment.model';
import { TW_GAME_RULES } from '../../models/rules/game-rules';
import { emptyClassicFormationStats } from '../../models/unit-summary.model';

/** The catalog and roster rate a design under the same standard ranges (TW p. 109). */
export function classicFormationStats(entity: BaseEntity) {
    const stats = emptyClassicFormationStats();
    const bins: AmmoEquipment[] = [];
    for (const { equipment } of entity.equipment()) {
        if (equipment instanceof AmmoEquipment) bins.push(equipment);
        if (isEcmEquipment(equipment) || isBapEquipment(equipment)) stats.electronicWarfare = true;
    }

    for (const mount of entity.rangedWeapons()) {
        const weapon = mount.equipment;
        stats.autocannon ||= weapon.hasFlag('F_AC');
        // Anti-Air names just standard and LB-X. Rifle explicitly includes other families (CO pp. 63–64).
        stats.antiAirAutocannon ||= weapon.ammoType === 'AC' || weapon.ammoType === 'AC_LBX';
        stats.artillery ||= weapon.hasFlag('F_ARTILLERY');
        stats.lrmOrSrm ||= weapon.hasAnyFlag(['F_LRM', 'F_SRM']);
        stats.electronicWarfare ||= weapon.hasFlag('F_TAG');

        // A launcher can choose one carried round at each distance (TW p. 138).
        // Never combine the short-range round's damage with the long-range round's reach.
        const modes = weapon.ammoType === 'NA' ? [] : weapon.oneShotCount
            ? [findIntrinsicAmmoForWeapon(weapon, entity.getEquipmentRegistry())]
            : bins.filter(ammo => ammoMatchesWeapon(weapon, ammo));
        let at6 = 0, at7 = 0, at9 = 0, at15 = 0, at18 = 0;
        for (const ammo of modes.length ? modes : [null]) {
            stats.indirectFire ||= TW_GAME_RULES.canFireIndirectly(weapon, ammo, {
                weaponUnderwater: false, targetHasUnderwaterLayer: false,
            });
            const ranges = resolveAmmoWeaponProfile(ammo)?.ranges ?? weapon.ratedRanges;
            const damage = ammo ? resolveWeaponDamage(weapon, entity.getEquipmentRegistry(), { ammo })
                : entity.resolveMountedWeaponDamage(mount);
            const at = (distance: number) => {
                if (distance > ranges[2]) return 0;
                if (damage.values.length === 1) return damage.maximum;
                return damage.values[distance <= ranges[0] ? 0 : distance <= ranges[1] ? 1 : 2] ?? 0;
            };
            at6 = Math.max(at6, at(6));
            at7 = Math.max(at7, at(7));
            at9 = Math.max(at9, at(9));
            at15 = Math.max(at15, at(15));
            at18 = Math.max(at18, at(18));
        }
        stats.damageAt6 += at6;
        stats.damageAt7 += at7;
        stats.damageAt9 += at9;
        stats.damageAt18 += at18;
        stats.singleWeaponAt15 = Math.max(stats.singleWeaponAt15, at15);
        stats.singleWeaponAt18 = Math.max(stats.singleWeaponAt18, at18);
    }
    return stats;
}
