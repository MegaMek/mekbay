// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { calculateSustainedDamageFromFacts, maximumGroundSustainedWeaponDamage, sustainedHitChance } from './unit-sustained-damage-kernel';

describe('unit sustained-damage kernel', () => {
  it('uses the exact 2d6 odds for Gunnery 4 and two points of target movement', () => {
    for (let modifier = -6; modifier <= 8; modifier++) {
      let successes = 0;
      for (let first = 1; first <= 6; first++) {
        for (let second = 1; second <= 6; second++) successes += Number(first + second >= 6 + modifier);
      }
      expect(sustainedHitChance(modifier)).withContext(String(modifier)).toBe(successes / 36);
    }
  });

  it('gives a one-shot Streak ten opportunities to acquire a lock, including heat-limited turns', () => {
    const weapon = { damage: 12, ammoType: 'SRM_STREAK', rackSize: 6, rapidFireCount: 0, oneShotCount: 1, hitChance: 0.2 } as const;
    const facts = { fireFraction: 0.5, availableShots: new Map<string, number>() };
    // Each turn has a 10% chance to fire. P(at least one lock) = 1 - 0.9^10.
    expect(calculateSustainedDamageFromFacts({ ...facts, weapons: [{ ...weapon, requiresLock: true }] })).toBe(0.8);
  });
  it('rounds after summing the damage from two SRM-2 launchers', () => {
    const srm = {
      damage: 2, hitChance: 26 / 36, ammoType: 'SRM', rackSize: 2, rapidFireCount: 0, oneShotCount: 0, cluster: { size: 2 },
    } as const;
    expect(calculateSustainedDamageFromFacts({
      fireFraction: 1, weapons: [srm, srm], availableShots: new Map([['SRM:2', 20]]),
    })).toBe(4.1);
  });

  for (const ammoType of ['AC_ULTRA', 'AC_ULTRA_THB']) {
    it(`uses the two-shot cluster column for ${ammoType} regardless of caliber`, () => {
      expect(calculateSustainedDamageFromFacts({
        fireFraction: 1,
        weapons: [{ damage: 20, hitChance: 26 / 36, ammoType, rackSize: 20, rapidFireCount: 2, oneShotCount: 0, cluster: { size: 2 } }],
        availableShots: new Map([[`${ammoType}:20`, 20]]),
      })).toBe(20.5);
    });
  }

  it('uses five shots for rotary AC damage and six for ammo consumption', () => {
    expect(calculateSustainedDamageFromFacts({
      fireFraction: 1,
      weapons: [{
        damage: 5, hitChance: 26 / 36, ammoType: 'AC_ROTARY', rackSize: 5, rapidFireCount: 6, oneShotCount: 0, cluster: { size: 5 },
      }],
      availableShots: new Map([['AC_ROTARY:5', 32]]),
    })).toBe(6.1);
  });

  it('does not count a machine-gun array as another weapon', () => {
    expect(maximumGroundSustainedWeaponDamage({
      id: 'ISMGA', damage: 2, rackSize: 0, ammoType: 'NA', flags: new Set(['F_MGA']),
    })).toBe(0);
  });

  it('uses the strongest installed ATM munition and the canonical fallback', () => {
    const profile = {
      id: 'CLATM6', damage: 'cluster' as const, rackSize: 6, ammoType: 'ATM', flags: new Set<string>(),
    };
    expect(maximumGroundSustainedWeaponDamage(profile)).toBe(12);
    expect(maximumGroundSustainedWeaponDamage({ ...profile, ammoDamagePerShot: 3 })).toBe(18);
  });

  it('does not invent damage for unresolved variable profiles', () => {
    expect(maximumGroundSustainedWeaponDamage({
      id: 'ISMediumVSPLaser', damage: 'variable', rackSize: 9, ammoType: 'NA', flags: new Set(),
    })).toBe(0);
  });
});
