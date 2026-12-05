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
  readonly fireFraction: number;
  readonly weapons: readonly SustainedDamageWeaponFact[];
  /** Already-resolved installed capacity by exact ammo type and rack size. */
  readonly availableShots: ReadonlyMap<string, number>;
}

/** Average damage per turn over ten turns, rounded after summing all weapons. */
export function calculateSustainedDamageFromFacts(facts: SustainedDamageFacts): number {
  const ammoMultipliers = calculateAmmoMultipliers(facts);
  let total = 0;
  for (const weapon of facts.weapons) {
    let multiplier = weapon.oneShotCount > 0 ? weapon.oneShotCount / SUSTAINED_TURNS : 1;
    if (weapon.requiresLock && weapon.oneShotCount > 0) {
      // A failed lock preserves an integral round for the next turn, including a one-shot launcher.
      const shots = expectedCappedLocks([weapon], facts.fireFraction, weapon.oneShotCount);
      total += weapon.damage * (weapon.damageMultiplier ?? 1) * shots / SUSTAINED_TURNS;
      continue;
    }
    if (weapon.ammoType !== 'NA' && weapon.oneShotCount === 0) {
      multiplier *= ammoMultipliers.get(sustainedDamageAmmoKey(weapon.ammoType, weapon.rackSize)) ?? 1;
    }
    multiplier *= weapon.damageMultiplier ?? 1;
    total += expectedAttackDamage(weapon) * multiplier * facts.fireFraction;
  }
  return Math.round(total * 10) / 10;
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

function calculateAmmoMultipliers(facts: SustainedDamageFacts): ReadonlyMap<string, number> {
  const groups = new Map<string, SustainedDamageWeaponFact[]>();
  const effectiveTurns = SUSTAINED_TURNS * facts.fireFraction;
  for (const weapon of facts.weapons) {
    if (weapon.ammoType === 'NA' || weapon.oneShotCount > 0) continue;
    const key = sustainedDamageAmmoKey(weapon.ammoType, weapon.rackSize);
    const group = groups.get(key);
    if (group) group.push(weapon);
    else groups.set(key, [weapon]);
  }
  return new Map([...groups].map(([key, weapons]) => {
    const available = facts.availableShots.get(key) ?? 0;
    if (available <= 0) return [key, 0];
    let ordinary = 0;
    let locks = 0;
    let maxLocks = 0;
    for (const weapon of weapons) {
      const shots = shotsPerAttack(weapon);
      if (weapon.requiresLock) {
        maxLocks += SUSTAINED_TURNS * shots;
        locks += effectiveTurns * shots * weapon.hitChance;
      } else ordinary += effectiveTurns * shots;
    }
    const needed = ordinary + locks;
    if (needed === 0 || available >= ordinary + maxLocks) return [key, 1];
    const lockBudget = Math.max(0, available - ordinary);
    const funded = Math.min(available, ordinary)
      + (locks > 0 && lockBudget > 0 ? expectedCappedLocks(weapons.filter(w => w.requiresLock), facts.fireFraction, lockBudget) : 0);
    return [key, funded / needed];
  }));
}

function shotsPerAttack(weapon: SustainedDamageWeaponFact): number {
  return Math.max(1, weapon.rapidFireCount) * (weapon.ammoDemandMultiplier ?? 1);
}

/** Expected rounds spent on successful locks in ten turns, capped by the shared ammunition supply. */
function expectedCappedLocks(weapons: readonly SustainedDamageWeaponFact[], fireFraction: number, capacity: number): number {
  const limit = Math.ceil(capacity);
  const probabilities = Array<number>(limit + 1).fill(0);
  probabilities[0] = 1;
  for (const weapon of weapons) {
    const chance = fireFraction * weapon.hitChance;
    const shots = weapon.oneShotCount ? 1 : shotsPerAttack(weapon);
    for (let turn = 0; turn < SUSTAINED_TURNS; turn++) {
      for (let spent = limit - 1; spent >= 0; spent--) {
        const success = probabilities[spent] * chance;
        probabilities[spent] -= success;
        probabilities[Math.min(limit, spent + shots)] += success;
      }
    }
  }
  return probabilities.reduce((sum, probability, spent) => sum + probability * Math.min(spent, capacity), 0);
}
