// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { expectedClusterHits, type ClusterRollBonus } from './cluster-hit-table';

const SUSTAINED_TURNS = 10;
export const DPT_TARGET_MOVEMENT = 2;
const GUNNERY = 4;
// Number of successful outcomes on two dice for TN 2 through 12, inclusive.
const SUCCESSFUL_ROLLS = [36, 35, 33, 30, 26, 21, 15, 10, 6, 3, 1];

export function sustainedHitChance(modifier: number): number {
  const target = GUNNERY + DPT_TARGET_MOVEMENT + modifier;
  return (SUCCESSFUL_ROLLS[Math.max(0, target - 2)] ?? 0) / 36;
}

export interface SustainedDamageWeaponFact {
  /** Damage per cluster hit, or the whole attack's damage when no cluster roll is made. */
  readonly damage: number;
  /** Heat per firing, including all rounds of a rapid-fire attack. */
  readonly heat: number;
  readonly hitChance: number;
  readonly requiresLock?: boolean;
  readonly ammoType: string;
  readonly rackSize: number;
  readonly rapidFireCount: number;
  readonly oneShotCount: 0 | 1 | 2;
  readonly cluster?: { readonly size: number; readonly bonus?: ClusterRollBonus };
  /** Battle Armor squad mounts demand one shot per trooper. */
  readonly ammoDemandMultiplier?: number;
  /** Family-specific static multiplier, e.g. Battle Armor squad clusters. */
  readonly damageMultiplier?: number;
}

export interface GroundSustainedWeaponProfile {
  readonly id: string;
  readonly damage: string | number | readonly number[];
  readonly rackSize: number;
  readonly ammoType: string;
  readonly flags: ReadonlySet<string>;
  /** Damage per shot of the munition being rated. */
  readonly ammoDamagePerShot?: number;
}

export interface SustainedDamageFacts {
  readonly heatPerTurn: number;
  readonly weapons: readonly SustainedDamageWeaponFact[];
  /** Already-resolved installed capacity by exact ammo type and rack size. */
  readonly availableShots: ReadonlyMap<string, number>;
}

/** Average damage per turn over ten turns, rounded after summing all weapons. */
export function calculateSustainedDamageFromFacts(facts: SustainedDamageFacts): number {
  // A failed lock costs neither heat nor ammunition. Count successful locks as firings.
  const attacks = facts.weapons.map(weapon => {
    const damage = (weapon.requiresLock ? weapon.damage : expectedAttackDamage(weapon)) * (weapon.damageMultiplier ?? 1);
    return { weapon, damage, efficiency: weapon.heat > 0 ? damage / weapon.heat : Infinity };
  });
  attacks.sort((a, b) => b.efficiency - a.efficiency || b.damage - a.damage);

  let heat = SUSTAINED_TURNS * facts.heatPerTurn;
  const pools = new Map<string, Map<number, number>>();
  let total = 0;
  for (const { weapon, damage } of attacks) {
    if (weapon.heat > 0 && heat <= 0) break;
    if (damage <= 0) continue;
    let firings = SUSTAINED_TURNS;
    if (weapon.oneShotCount) {
      firings = fundedFirings(weapon, new Map([[weapon.oneShotCount, 1]]));
    } else if (weapon.ammoType !== 'NA') {
      const key = sustainedDamageAmmoKey(weapon.ammoType, weapon.rackSize);
      let pool = pools.get(key);
      if (!pool) {
        pool = new Map([[facts.availableShots.get(key) ?? 0, 1]]);
        pools.set(key, pool);
      }
      firings = fundedFirings(weapon, pool);
    }
    // Fractional firings represent average use over the ten-turn heat budget.
    if (weapon.heat > 0) firings = Math.min(firings, heat / weapon.heat);
    heat -= firings * weapon.heat;
    total += damage * (firings / SUSTAINED_TURNS);
  }
  // Sorting by efficiency can put an exact half-tenth one floating-point step below the tie.
  return Math.round((total + total * Number.EPSILON) * 10) / 10;
}

export function expectedAttackDamage(weapon: Pick<SustainedDamageWeaponFact, 'damage' | 'hitChance' | 'cluster'>): number {
  const hits = weapon.cluster ? expectedClusterHits(weapon.cluster.size, weapon.cluster.bonus) : 1;
  return weapon.damage * hits * weapon.hitChance;
}

export function sustainedDamageAmmoKey(ammoType: string, rackSize: number): string {
  return `${ammoType}:${rackSize}`;
}

/** Short-range damage before the attack and cluster rolls. */
export function maximumGroundSustainedWeaponDamage(profile: GroundSustainedWeaponProfile): number {
  // An MGA changes how its linked machine guns resolve; it is not another gun.
  if (profile.flags.has('F_MGA')) return 0;
  const damage = profile.damage;
  if (damage === '') return 0;
  if (damage === 'cluster') {
    const perMissile = profile.ammoType === 'ATM' || profile.ammoType === 'IATM' || profile.ammoType === 'MML'
      ? profile.ammoDamagePerShot ?? 2
      : profile.flags.has('F_SRM')
        || profile.ammoType === 'SRM_TORPEDO' ? 2 : 1;
    return profile.rackSize * perMissile;
  }
  if (damage === 'variable' || damage === 'special') return 0;
  if (damage === 'artillery') return profile.rackSize;
  if (Array.isArray(damage)) return damage[0] ?? 0;
  return typeof damage === 'number' && damage >= 0 ? damage : Math.max(0, profile.rackSize);
}

/** Carry the probability of each remaining ammo count across mounts sharing a bin. */
function fundedFirings(weapon: SustainedDamageWeaponFact, pool: Map<number, number>): number {
  const shots = weapon.oneShotCount ? 1 : Math.max(1, weapon.rapidFireCount) * (weapon.ammoDemandMultiplier ?? 1);
  // Ordinary attacks spend ammunition on misses too, so settle all ten turns together.
  const chance = weapon.requiresLock ? weapon.hitChance : 1;
  const attempts = weapon.requiresLock ? SUSTAINED_TURNS : 1;
  const demand = weapon.requiresLock ? shots : shots * SUSTAINED_TURNS;
  let spent = 0;
  for (let turn = 0; turn < attempts; turn++) {
    const before = [...pool];
    pool.clear();
    for (const [remaining, probability] of before) {
      const used = Math.min(remaining, demand);
      const after = remaining - used;
      if (chance < 1) pool.set(remaining, (pool.get(remaining) ?? 0) + probability * (1 - chance));
      pool.set(after, (pool.get(after) ?? 0) + probability * chance);
      spent += used * probability * chance;
    }
  }
  return spent / shots;
}
