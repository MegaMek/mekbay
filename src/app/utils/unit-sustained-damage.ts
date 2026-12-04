// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { AmmoEquipment } from '../models/equipment.model';
import { resolveAmmoWeaponProfile } from '../models/ammo-weapon-profile.model';
import { artemisClusterBonus, linkedArtemisKind } from '../models/artemis-equipment.model';
import { HAG_SHORT_RANGE_CLUSTER_BONUS, isHagEquipment } from '../models/hag-mode.model';
import type { BaseEntity } from '../models/entity/base-entity';
import { AeroEntity } from '../models/entity/entities/aero/aero-entity';
import { BattleArmorEntity } from '../models/entity/entities/infantry/battle-armor-entity';
import { InfantryEntity } from '../models/entity/entities/infantry/infantry-entity';
import type { EntityMountedWeapon } from '../models/entity/types';
import { isFusilladeLauncher } from '../models/entity/utils/weapon-damage-kernel';
import { flattenComponents, type UnitComponent } from '../models/unit-summary.model';
import { expectedClusterHits } from './cluster-hit-table';
import { AEROSPACE_RANGE_BRACKETS, aerospaceAttackValues, effectiveAerospaceMaximumBracket } from './aerospace-range.util';
import {
  calculateSustainedDamageFromFacts,
  maximumGroundSustainedWeaponDamage,
  sustainedDamageAmmoKey,
  type SustainedDamageWeaponFact,
} from './unit-sustained-damage-kernel';

/** Ten-turn sustained damage estimate using the unit's heat, ammunition and expected cluster hits. */
export function calculateUnitSustainedDamage(
  entity: BaseEntity,
  components: readonly UnitComponent[],
): number {
  if (entity instanceof InfantryEntity && !(entity instanceof BattleArmorEntity)) {
    return calculateConventionalInfantryDamage(components);
  }

  const weapons = entity.rangedWeapons();
  const fireFraction = calculateFireFraction(entity, weapons);
  const availableShots = new Map<string, number>();
  const munitions = new Map<string, AmmoEquipment[]>();
  for (const mount of entity.equipment()) {
    const ammo = mount.equipment;
    if (!(ammo instanceof AmmoEquipment)) continue;
    const key = sustainedDamageAmmoKey(ammo.ammoType, ammo.rackSize);
    availableShots.set(key, (availableShots.get(key) ?? 0) + (mount.getAmmoShots() ?? 0));
    const bins = munitions.get(key);
    if (bins) bins.push(ammo);
    else munitions.set(key, [ammo]);
  }
  const facts = weapons.map(mount => {
    const weapon = mount.equipment;
    const bins = munitions.get(sustainedDamageAmmoKey(weapon.ammoType, weapon.rackSize)) ?? [];
    const battleArmorSquadMount = entity instanceof BattleArmorEntity
      && mount.location === 'Squad' && !mount.isSSWM;
    return {
      ...sustainedWeaponDamage(entity, mount, bins),
      ammoType: weapon.ammoType,
      rackSize: weapon.rackSize,
      rapidFireCount: weapon.getRapidFireCount(),
      oneShotCount: weapon.oneShotCount ?? 0,
      ...(battleArmorSquadMount ? {
        ammoDemandMultiplier: entity.squadSize(),
        damageMultiplier: expectedClusterHits(entity.squadSize()),
      } : {}),
    } as const;
  });
  return calculateSustainedDamageFromFacts({ fireFraction, weapons: facts, availableShots });
}

function sustainedWeaponDamage(
  entity: BaseEntity,
  mount: EntityMountedWeapon,
  bins: readonly AmmoEquipment[],
): Pick<SustainedDamageWeaponFact, 'damage' | 'cluster'> {
  const weapon = mount.equipment;
  // DPT follows WeaponType.getDamage(), not the display-oriented domain
  // getter (which intentionally hides AMS/NARC damage from inventory rows).
  const damage = weapon.weapon.damage;
  if (damage === '') return { damage: 0 };

  // The design rating assumes direct fire with matching missiles loaded for a linked Artemis system.
  const artemis = linkedArtemisKind(entity, mount);
  if (entity instanceof AeroEntity) {
    // TW p. 236: aerospace Attack Values already include the cluster yield and rapid-fire rate.
    const attackValue = (ammo: AmmoEquipment | null) => {
      const profile = resolveAmmoWeaponProfile(ammo);
      const maximum = AEROSPACE_RANGE_BRACKETS.indexOf(effectiveAerospaceMaximumBracket(weapon, profile));
      return Math.max(0, ...aerospaceAttackValues(weapon, profile, artemis).slice(0, maximum + 1));
    };
    return { damage: bins.length ? Math.max(...bins.map(attackValue)) : attackValue(null) };
  }

  const rapidFire = weapon.getRapidFireCount();
  if (rapidFire > 0 && typeof damage === 'number') {
    // Ground RACs rate damage at five shots and consume ammunition at their full firing rate.
    return { damage, cluster: { size: weapon.ammoType === 'AC_ROTARY' ? 5 : rapidFire } };
  }
  const maximum = weapon.isInfantryWeapon() ? weapon.infantry.damage : maximumGroundSustainedWeaponDamage({
    id: weapon.id,
    damage,
    rackSize: weapon.rackSize,
    ammoType: weapon.ammoType,
    flags: weapon.flags,
    ammoDamagePerShot: bins.length ? Math.max(...bins.map(ammo => ammo.damagePerShot)) : undefined,
  });
  if (weapon.rackSize > 0 && (damage === 'cluster' || isFusilladeLauncher(weapon))) {
    const bonus = isHagEquipment(weapon) ? HAG_SHORT_RANGE_CLUSTER_BONUS : artemisClusterBonus(weapon, artemis);
    return { damage: maximum / weapon.rackSize, cluster: { size: weapon.rackSize, bonus } };
  }
  return { damage: maximum };
}

function calculateConventionalInfantryDamage(components: readonly UnitComponent[]): number {
  let troopDamage = 0;
  let fieldDamage = 0;
  for (const component of flattenComponents(components)) {
    if (!component.md) continue;
    const damage = Number(component.md);
    if (!Number.isFinite(damage)) continue;
    if (component.l === 'Troop') troopDamage += damage * component.q;
    else fieldDamage += damage * component.q;
  }
  return Math.round(Math.max(troopDamage, fieldDamage));
}

function calculateFireFraction(entity: BaseEntity, weapons: readonly EntityMountedWeapon[]): number {
  const dissipation = entity.heatDissipation();
  if (dissipation < 0) return 1;
  const weaponHeat = weapons.reduce((sum, mount) => sum + mount.equipment.heat, 0);
  const totalHeat = Math.max(weaponHeat, entity.heatGeneration());
  return totalHeat > dissipation && totalHeat > 0 ? dissipation / totalHeat : 1;
}
