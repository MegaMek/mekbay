// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { AmmoEquipment, findIntrinsicAmmoForWeapon, precisionAmmoMovementModifier, weaponTypesWithAmmo, type WeaponEquipment } from '../models/equipment.model';
import { resolveAmmoWeaponProfile } from '../models/ammo-weapon-profile.model';
import { artemisClusterBonus, artemisKind, firesArtemisAmmo, isArtemisCompatibleWeapon, isArtemisEquipment, type ArtemisKind } from '../models/artemis-equipment.model';
import { isApolloCompatibleWeapon, isApolloLink } from '../models/apollo-mode.model';
import { BOMBAST_LASER_DAMAGE_12_MODE, bombastLaserEquipmentProfile } from '../models/bombast-laser-mode.model';
import { riscLaserPulseHeat, riscLaserPulseToHitAdjustment } from '../models/risc-laser-mode.model';
import { CORE_2026_GAME_RULES as rules, type ToHitAdjustment } from '../models/rules/game-rules';
import { locksOnTarget } from '../models/rules/weapon-attack-resolution';
import { conventionalInfantryRangeWeapon, projectConventionalInfantryCombat } from '../models/rules/conventional-infantry-combat-rules';
import { fireControlKind } from '../models/entity/utils/fire-control';
import { entityHasTargetingComputer } from '../models/entity/utils/targeting-computer';
import { MekEntity } from '../models/entity/entities/mek/mek-entity';
import { HAG_SHORT_RANGE_CLUSTER_BONUS, isHagEquipment } from '../models/hag-mode.model';
import type { BaseEntity } from '../models/entity/base-entity';
import { AeroEntity } from '../models/entity/entities/aero/aero-entity';
import { BattleArmorEntity } from '../models/entity/entities/infantry/battle-armor-entity';
import { InfantryEntity } from '../models/entity/entities/infantry/infantry-entity';
import type { EntityMountedWeapon } from '../models/entity/types';
import { isFusilladeLauncher } from '../models/entity/utils/weapon-damage-kernel';
import { expectedClusterHits, meanClusterResult } from './cluster-hit-table';
import { aerospaceAttackValues } from './aerospace-range.util';
import {
  calculateSustainedDamageFromFacts,
  DPT_TARGET_MOVEMENT,
  expectedAttackDamage,
  maximumGroundSustainedWeaponDamage,
  sustainedHitChance,
  sustainedDamageAmmoKey,
  type SustainedDamageWeaponFact,
} from './unit-sustained-damage-kernel';

/** One Core rating for catalog searches and force members, independent of the playing ruleset. */
export function calculateUnitSustainedDamage(entity: BaseEntity): number {
  const platoon = entity instanceof InfantryEntity;
  const weapons = platoon ? entity.rangedWeapons().filter(mount => mount.location === 'Field Guns') : entity.rangedWeapons();
  const computer = entityHasTargetingComputer(entity);
  const platformModifier = platformFireControlModifier(entity);
  const availableShots = new Map<string, number>();
  const munitions = new Map<string, Set<AmmoEquipment>>();
  for (const mount of entity.equipment()) {
    const ammo = mount.equipment;
    if (!(ammo instanceof AmmoEquipment)) continue;
    const key = sustainedDamageAmmoKey(ammo.ammoType, ammo.rackSize);
    const shots = mount.shotsCount ?? rules.getAmmoShots(ammo, entity.getEquipmentRegistry());
    if (shots <= 0) continue;
    availableShots.set(key, (availableShots.get(key) ?? 0) + shots);
    const bins = munitions.get(key);
    if (bins) bins.add(ammo);
    else munitions.set(key, new Set([ammo]));
  }
  let baseWeaponHeat = 0;
  let heatAdjustment = 0;
  const facts = weapons.map(mount => {
    const weapon = mount.equipment;
    const bins = munitions.get(sustainedDamageAmmoKey(weapon.ammoType, weapon.rackSize));
    const estimate = rateMountedWeapon(entity, mount, bins, computer, platformModifier);
    baseWeaponHeat += weapon.heat;
    heatAdjustment += estimate.expectedHeat - weapon.heat;
    return estimate;
  });
  if (platoon) {
    const profile = projectConventionalInfantryCombat(entity);
    const weapon = conventionalInfantryRangeWeapon(entity);
    const rangeModifier = profile.rangeModifiers[weapon?.infantry.range ?? 0] ?? 0;
    const troopDamage = meanClusterResult(profile.maximumStrength, 0, profile.damageByStrength)
      * sustainedHitChance(rangeModifier + (weapon ? shortRangeModifier(weapon) : 0));
    // The platoon fires either its troop weapons or its field guns.
    const fieldDamage = calculateSustainedDamageFromFacts({ fireFraction: 1, weapons: facts, availableShots });
    return Math.max(Math.round(10 * troopDamage) / 10, fieldDamage);
  }
  const heat = Math.max(baseWeaponHeat, entity.heatGeneration()) + heatAdjustment;
  const dissipation = entity.heatDissipation();
  const fireFraction = dissipation >= 0 && heat > dissipation ? dissipation / heat : 1;
  return calculateSustainedDamageFromFacts({ fireFraction, weapons: facts, availableShots });
}

type AttackEstimate = Pick<SustainedDamageWeaponFact, 'damage' | 'cluster' | 'hitChance'>;

function rateMountedWeapon(
  entity: BaseEntity,
  mount: EntityMountedWeapon,
  bins: ReadonlySet<AmmoEquipment> | undefined,
  computer: boolean,
  platformModifier: number,
): SustainedDamageWeaponFact & { readonly expectedHeat: number } {
  const weapon = mount.equipment;
  const links = entity.getLinkingMounts(mount);
  const artemis = isArtemisCompatibleWeapon(weapon)
    ? artemisKind(links.find(link => isArtemisEquipment(link.equipment))?.equipment) : null;
  const apollo = links.some(link => isApolloLink(link.equipment, weapon));
  const bombast = bombastLaserEquipmentProfile(weapon, rules.id, BOMBAST_LASER_DAMAGE_12_MODE);
  const adjustments: ToHitAdjustment[] = [];
  if (riscLaserPulseHeat(links)) adjustments.push(riscLaserPulseToHitAdjustment('RISC Laser Pulse Module', true));
  if (bombast) adjustments.push({ kind: 'replace-base', label: 'Bombast Laser', value: bombast.toHitModifier });
  const baseModifier = shortRangeModifier(weapon, adjustments) + platformModifier;
  const aerospace = entity instanceof AeroEntity;

  const profileFor = (ammo: AmmoEquipment | null, guidance: ArtemisKind | null): AttackEstimate => {
    const ammoProfile = resolveAmmoWeaponProfile(ammo);
    const min = ammoProfile?.minimumRange ?? weapon.minimumRange;
    const short = ammoProfile?.ranges[0] ?? (weapon.ranges[0] || weapon.weapon.wRanges[0] || 0);
    const minPenalty = aerospace || min <= 0 ? 0 : Math.max(0, min - short + 1);
    const computerModifier = computer ? rules.targetingComputerModifier({
      equipment: weapon, effectiveWeaponTypes: weaponTypesWithAmmo(weapon, ammo),
    }) : 0;
    const modifier = baseModifier + minPenalty + computerModifier + (ammo ? shortRangeModifier(ammo) : 0)
      + precisionAmmoMovementModifier(weapon, ammo, DPT_TARGET_MOVEMENT) - (guidance === 'v' ? 1 : 0);
    const damage = aerospace ? { damage: aerospaceAttackValues(weapon, ammoProfile, guidance)[0] }
      : groundDamage(weapon, ammo, guidance, apollo, bombast?.damage);
    return { ...damage, hitChance: sustainedHitChance(modifier) };
  };

  const registry = entity.getEquipmentRegistry();
  // One-shot launchers carry their own round. Other launchers pool the installed bins.
  const options = new Set<AmmoEquipment | null>(weapon.oneShotCount ? [findIntrinsicAmmoForWeapon(weapon, registry)] : bins);
  if (!options.size) options.add(null);
  if (artemis) {
    // A bin can be loaded with matching Artemis missiles before play, retaining its MML range mode.
    const modes = new Set([...options].map(ammo => resolveAmmoWeaponProfile(ammo)?.id));
    for (const ammo of registry.getAmmoForWeapon(weapon)) {
      if (ammo.munitionType.size === 1 && firesArtemisAmmo(artemis, ammo) && modes.has(resolveAmmoWeaponProfile(ammo)?.id)) options.add(ammo);
    }
  }
  let best: AttackEstimate = { damage: 0, hitChance: 0 };
  for (const ammo of options) {
    const standard = ammo?.munitionType.size === 1 && ammo.hasMunitionType('M_STANDARD');
    const guided = artemis && (firesArtemisAmmo(artemis, ammo) || standard);
    const next = profileFor(ammo, guided ? artemis : null);
    if (expectedAttackDamage(next) >= expectedAttackDamage(best)) best = next;
  }
  const requiresLock = locksOnTarget(weapon);
  const squadMount = entity instanceof BattleArmorEntity && mount.location === 'Squad' && !mount.isSSWM;
  return {
    ...best, requiresLock,
    expectedHeat: (bombast?.heat ?? weapon.heat) * (requiresLock ? best.hitChance : 1),
    ammoType: weapon.ammoType,
    rackSize: weapon.rackSize,
    rapidFireCount: weapon.getRapidFireCount(),
    oneShotCount: weapon.oneShotCount ?? 0,
    ...(squadMount ? {
      ammoDemandMultiplier: entity.squadSize(),
      damageMultiplier: expectedClusterHits(entity.squadSize()),
    } : {}),
  };
}

function shortRangeModifier(equipment: WeaponEquipment | AmmoEquipment, adjustments?: readonly ToHitAdjustment[]): number {
  const { value } = rules.resolveToHit({ subject: equipment, range: 'short', adjustments });
  return typeof value === 'number' ? value : 0;
}

function groundDamage(
  weapon: WeaponEquipment,
  ammo: AmmoEquipment | null,
  artemis: ArtemisKind | null,
  apollo: boolean,
  modeDamage: number | undefined,
): Pick<SustainedDamageWeaponFact, 'damage' | 'cluster'> {
  // DPT follows WeaponType.getDamage(), not the display-oriented domain
  // getter (which intentionally hides AMS/NARC damage from inventory rows).
  const damage = modeDamage ?? weapon.weapon.damage;
  if (damage === '') return { damage: 0 };

  if (weapon.ammoType === 'AC_LBX' && ammo?.hasMunitionType('M_CLUSTER')) {
    return { damage: 1, cluster: { size: weapon.rackSize } };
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
    ammoDamagePerShot: ammo?.damagePerShot,
  });
  if (locksOnTarget(weapon)) return { damage: maximum };
  if (weapon.rackSize > 0 && (damage === 'cluster' || isFusilladeLauncher(weapon))) {
    const bonus = isApolloCompatibleWeapon(weapon) && !apollo ? -1
      : isHagEquipment(weapon) ? HAG_SHORT_RANGE_CLUSTER_BONUS : artemisClusterBonus(weapon, artemis);
    return { damage: maximum / weapon.rackSize, cluster: { size: weapon.rackSize, bonus } };
  }
  return { damage: maximum };
}

function platformFireControlModifier(entity: BaseEntity): number {
  const industrialCockpit = entity instanceof MekEntity && entity.mountedCockpit().isIndustrial;
  if (!industrialCockpit && !entity.isSupportVehicle()) return 0;
  const kinds = entity.equipment().map(mount => fireControlKind(mount.equipment));
  if (kinds.includes('advanced')) return 0;
  return industrialCockpit || kinds.includes('basic') ? 1 : 2;
}
