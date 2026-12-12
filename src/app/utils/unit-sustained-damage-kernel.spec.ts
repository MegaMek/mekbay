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

  it('gives a one-shot Streak ten lock attempts and pays heat only when it fires', () => {
    const weapon = {
      damage: 12, heat: 4, ammoType: 'SRM_STREAK', rackSize: 6, rapidFireCount: 0, oneShotCount: 1, hitChance: 0.2, requiresLock: true,
    } as const;
    // One integral round fits the heat budget. P(at least one lock) = 1 - 0.8^10.
    expect(calculateSustainedDamageFromFacts({
      heatPerTurn: 1, availableShots: new Map(), weapons: [weapon],
    })).toBe(1.1);
  });

  it('shares the last Streak round across both launchers and all ten turns', () => {
    const weapon = {
      damage: 12, heat: 4, ammoType: 'SRM_STREAK', rackSize: 6, rapidFireCount: 0, oneShotCount: 0, hitChance: 0.1, requiresLock: true,
    } as const;
    // The single round fires with probability 1 - 0.9^20.
    expect(calculateSustainedDamageFromFacts({
      heatPerTurn: 1, availableShots: new Map([['SRM_STREAK:6', 1]]), weapons: [weapon, weapon],
    })).toBe(1.1);
  });

  it('spends scarce ammo on the more accurate mount and puts the remaining heat into energy attacks', () => {
    const weapon = { damage: 10, heat: 4, ammoType: 'AC', rackSize: 10, rapidFireCount: 0, oneShotCount: 0, hitChance: 1 } as const;
    const laser = { ...weapon, ammoType: 'NA', damage: 6 };
    const inaccurate = { ...weapon, hitChance: 0.5 };
    // Five AC shots use 20 heat, leaving 20 for five laser shots.
    for (const weapons of [[laser, inaccurate, weapon], [weapon, inaccurate, laser]]) {
      expect(calculateSustainedDamageFromFacts({
        heatPerTurn: 4, availableShots: new Map([['AC:10', 5]]), weapons,
      })).toBe(8);
    }
  });

  it('keeps zero-heat attacks when there is no cooling capacity', () => {
    const weapon = { damage: 2, heat: 0, ammoType: 'NA', rackSize: 0, rapidFireCount: 0, oneShotCount: 0, hitChance: 1 } as const;
    expect(calculateSustainedDamageFromFacts({
      heatPerTurn: 0, availableShots: new Map(), weapons: [{ ...weapon, heat: 1 }, weapon],
    })).toBe(2);
  });

  it('rounds after summing the damage from two SRM-2 launchers', () => {
    const srm = {
      damage: 2, heat: 2, hitChance: 26 / 36, ammoType: 'SRM', rackSize: 2, rapidFireCount: 0, oneShotCount: 0, cluster: { size: 2 },
    } as const;
    expect(calculateSustainedDamageFromFacts({
      heatPerTurn: 4, weapons: [srm, srm], availableShots: new Map([['SRM:2', 20]]),
    })).toBe(4.1);
  });

  for (const ammoType of ['AC_ULTRA', 'AC_ULTRA_THB']) {
    it(`uses the two-shot cluster column for ${ammoType} regardless of caliber`, () => {
      expect(calculateSustainedDamageFromFacts({
        heatPerTurn: Infinity,
        weapons: [{ damage: 20, heat: 16, hitChance: 26 / 36, ammoType, rackSize: 20, rapidFireCount: 2, oneShotCount: 0, cluster: { size: 2 } }],
        availableShots: new Map([[`${ammoType}:20`, 20]]),
      })).toBe(20.5);
    });
  }

  it('uses five shots for rotary AC damage and six for ammo consumption', () => {
    expect(calculateSustainedDamageFromFacts({
      heatPerTurn: Infinity,
      weapons: [{
        damage: 5, heat: 6, hitChance: 26 / 36, ammoType: 'AC_ROTARY', rackSize: 5, rapidFireCount: 6, oneShotCount: 0, cluster: { size: 5 },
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
