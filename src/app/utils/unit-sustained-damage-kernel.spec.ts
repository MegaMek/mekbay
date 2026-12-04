// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { calculateSustainedDamageFromFacts, maximumGroundSustainedWeaponDamage } from './unit-sustained-damage-kernel';

describe('unit sustained-damage kernel', () => {
  it('rounds after summing the damage from two SRM-2 launchers', () => {
    const srm = {
      damage: 2, ammoType: 'SRM', rackSize: 2, rapidFireCount: 0, oneShotCount: 0, cluster: { size: 2 },
    } as const;
    expect(calculateSustainedDamageFromFacts({
      fireFraction: 1, weapons: [srm, srm], availableShots: new Map([['SRM:2', 20]]),
    })).toBe(5.7);
  });

  for (const ammoType of ['AC_ULTRA', 'AC_ULTRA_THB']) {
    it(`uses the two-shot cluster column for ${ammoType} regardless of caliber`, () => {
      expect(calculateSustainedDamageFromFacts({
        fireFraction: 1,
        weapons: [{ damage: 20, ammoType, rackSize: 20, rapidFireCount: 2, oneShotCount: 0, cluster: { size: 2 } }],
        availableShots: new Map([[`${ammoType}:20`, 20]]),
      })).toBe(28.3);
    });
  }

  it('uses five shots for rotary AC damage and six for ammo consumption', () => {
    expect(calculateSustainedDamageFromFacts({
      fireFraction: 1,
      weapons: [{
        damage: 5, ammoType: 'AC_ROTARY', rackSize: 5, rapidFireCount: 6, oneShotCount: 0, cluster: { size: 5 },
      }],
      availableShots: new Map([['AC_ROTARY:5', 32]]),
    })).toBe(8.4);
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
