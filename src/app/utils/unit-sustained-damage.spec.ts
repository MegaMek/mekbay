// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { EquipmentRegistry } from '../models/equipment-lookup';
import { TestAeroSpaceFighterEntity, TestTankEntity } from '../models/entity/testing/test-entities';
import { addTestEquipment } from '../models/entity/testing/test-mounted-equipment';
import { buildEquipmentRegistry } from '../services/catalogs/equipment-catalog-builder';
import { calculateUnitSustainedDamage } from './unit-sustained-damage';

describe('unit sustained damage', () => {
  let registry: EquipmentRegistry;
  beforeAll(async () => {
    registry = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
  });

  for (const [system, groundDamage, aerospaceDamage] of [
    ['ISArtemisIVProto', 13.3, 12], ['ISArtemisIV', 14, 14], ['CLArtemisV', 14.6, 14],
  ] as const) {
    it(`rates only the LRM linked to ${system}, even with standard ammo in the bin`, () => {
      const fighter = new TestAeroSpaceFighterEntity(registry);
      fighter.heatSinkCount.set(20);
      for (const entity of [new TestTankEntity(registry), fighter]) {
        const location = entity === fighter ? 'Nose' : 'Front';
        const launcher = registry.findEquipment('LRM 10')!;
        const first = addTestEquipment(entity, launcher, { location });
        addTestEquipment(entity, launcher, { location });
        const controller = addTestEquipment(entity, registry.findEquipment(system)!, { location });
        entity.linkEquipment(controller, first);
        expect(calculateUnitSustainedDamage(entity, [])).toBe(0);
        addTestEquipment(entity, registry.findEquipment('IS Ammo LRM-10')!, { location, shotsCount: 20 });
        expect(calculateUnitSustainedDamage(entity, [])).toBe(entity === fighter ? aerospaceDamage : groundDamage);
      }
    });
  }

  for (const [weapon, bin, groundDamage, aerospaceDamage] of [
    ['CLHAG40', 'Hyper-Assault Gauss Rifle/40 Ammo', 30.7, 32],
    ['CLATM12', 'Clan Ammo ATM-12', 19.3, 20],
    ['ISUltraAC20', 'IS Ultra AC/20 Ammo', 28.3, 30],
    ['ISRotaryAC5', 'ISRotaryAC5 Ammo', 15.8, 20],
  ] as const) {
    it(`uses ground cluster hits and aerospace Attack Values for ${weapon}`, () => {
      const fighter = new TestAeroSpaceFighterEntity(registry);
      fighter.heatSinkCount.set(50);
      for (const entity of [new TestTankEntity(registry), fighter]) {
        const location = entity === fighter ? 'Nose' : 'Front';
        addTestEquipment(entity, registry.findEquipment(weapon)!, { location });
        addTestEquipment(entity, registry.findEquipment(bin)!, { location, shotsCount: 60 });
        expect(calculateUnitSustainedDamage(entity, [])).toBe(entity === fighter ? aerospaceDamage : groundDamage);
      }
    });
  }

  it('rates mixed ATM bins at the strongest installed munition using the pooled shot count', () => {
    const fighter = new TestAeroSpaceFighterEntity(registry);
    fighter.heatSinkCount.set(20);
    for (const entity of [new TestTankEntity(registry), fighter]) {
      const location = entity === fighter ? 'Nose' : 'Front';
      addTestEquipment(entity, registry.findEquipment('CLATM12')!, { location });
      addTestEquipment(entity, registry.findEquipment('Clan Ammo ATM-12 HE')!, { location });
      addTestEquipment(entity, registry.findEquipment('Clan Ammo ATM-12 ER')!, { location });
      expect(calculateUnitSustainedDamage(entity, [])).toBe(entity === fighter ? 30 : 28.9);
    }
  });

  it('gives an aerospace attack without a rated range zero DPT', () => {
    const fighter = new TestAeroSpaceFighterEntity(registry);
    addTestEquipment(fighter, registry.findEquipment('DiveBombAttack')!, { location: 'Nose' });
    expect(calculateUnitSustainedDamage(fighter, [])).toBe(0);
  });
});
