// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { EquipmentRegistry } from '../models/equipment-lookup';
import { TestAeroSpaceFighterEntity, TestBipedMekEntity, TestInfantryEntity, TestTankEntity } from '../models/entity/testing/test-entities';
import { WeaponEquipment } from '../models/equipment.model';
import { addTestEquipment } from '../models/entity/testing/test-mounted-equipment';
import { buildEquipmentRegistry } from '../services/catalogs/equipment-catalog-builder';
import { calculateUnitSustainedDamage } from './unit-sustained-damage';
import { UnitSummaryBuilder } from './unit-summary-builder';
import { CORE_2026_RULESET, TOTAL_WARFARE_RULESET } from '../models/cbt-ruleset.model';
import { MM_DATA_UNIT_PROVIDER_ID, asSourceHash, asUnitUuid } from '../services/unit-catalog/unit-catalog.types';

describe('unit sustained damage', () => {
  let registry: EquipmentRegistry;
  beforeAll(async () => {
    registry = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
  });

  it('keeps both HAG/40s firing when the Cygnus 2 adds four lasers to the Marauder IIC 4 loadout', () => {
    const mek = new TestBipedMekEntity(registry);
    for (const location of ['LA', 'RA']) addTestEquipment(mek, registry.findEquipment('CLHAG40')!, { location });
    addTestEquipment(mek, registry.findEquipment('Hyper-Assault Gauss Rifle/40 Ammo')!, { location: 'LT', shotsCount: 24 });
    for (let i = 0; i < 10; i++) addTestEquipment(mek, registry.findEquipment('CLDoubleHeatSink')!, { location: 'RT' });
    expect(calculateUnitSustainedDamage(mek)).toBe(44.4);

    addTestEquipment(mek, registry.findEquipment('CLDoubleHeatSink')!, { location: 'RT' });
    for (let i = 0; i < 4; i++) addTestEquipment(mek, registry.findEquipment('CLERMediumLaser')!, { location: 'LT' });
    // 220 heat over ten turns covers 20 HAG attacks and 12 laser attacks.
    expect(calculateUnitSustainedDamage(mek)).toBe(50.4);
  });

  it('can switch off a null signature system to make heat available for firing', () => {
    const mek = new TestBipedMekEntity(registry);
    for (let i = 0; i < 5; i++) addTestEquipment(mek, registry.findEquipment('CLDoubleHeatSink')!, { location: 'RT' });
    addTestEquipment(mek, registry.findEquipment('Mek Null Signature System')!, { location: 'CT' });
    addTestEquipment(mek, registry.findEquipment('ISMediumLaser')!, { location: 'RA' });
    expect(mek.heatGeneration()).toBe(13);
    expect(calculateUnitSustainedDamage(mek)).toBe(3.6);
  });

  it('rounds three Clan medium pulse lasers at the 19.25 DPT boundary', () => {
    const tank = new TestTankEntity(registry);
    for (let i = 0; i < 3; i++) addTestEquipment(tank, registry.findEquipment('CLMediumPulseLaser')!, { location: 'Front' });
    expect(calculateUnitSustainedDamage(tank)).toBe(19.3);
  });

  it('rounds the Ahab AHB-MD to 51.8 after sorting the attacks by efficiency', () => {
    const fighter = new TestAeroSpaceFighterEntity(registry);
    fighter.heatSinkCount.set(44);
    addTestEquipment(fighter, registry.findEquipment('ISTargeting Computer')!, { location: 'Nose' });
    for (const id of ['ISLargePulseLaser', 'Medium Laser', 'Medium Laser', 'MRM 40', 'MRM 40']) {
      addTestEquipment(fighter, registry.findEquipment(id)!, { location: 'Nose' });
    }
    addTestEquipment(fighter, registry.findEquipment('IS MRM 40 Ammo')!, { location: 'Nose', shotsCount: 24 });
    expect(calculateUnitSustainedDamage(fighter)).toBe(51.8);
  });

  for (const [system, groundDamage, aerospaceDamage] of [
    ['ISArtemisIVProto', 9.6, 8.7], ['ISArtemisIV', 10.1, 10.1], ['CLArtemisV', 11.5, 11.0],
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
        expect(calculateUnitSustainedDamage(entity)).toBe(0);
        addTestEquipment(entity, registry.findEquipment('IS Ammo LRM-10')!, { location, shotsCount: 20 });
        expect(calculateUnitSustainedDamage(entity)).toBe(entity === fighter ? aerospaceDamage : groundDamage);
      }
    });
  }

  for (const [weapon, bin, groundDamage, aerospaceDamage] of [
    ['CLHAG40', 'Hyper-Assault Gauss Rifle/40 Ammo', 22.2, 23.1],
    ['CLATM12', 'Clan Ammo ATM-12', 13.9, 14.4],
    ['ISUltraAC20', 'IS Ultra AC/20 Ammo', 20.5, 21.7],
    ['ISRotaryAC5', 'ISRotaryAC5 Ammo', 11.4, 14.4],
  ] as const) {
    it(`uses ground cluster hits and aerospace Attack Values for ${weapon}`, () => {
      const fighter = new TestAeroSpaceFighterEntity(registry);
      fighter.heatSinkCount.set(50);
      for (const entity of [new TestTankEntity(registry), fighter]) {
        const location = entity === fighter ? 'Nose' : 'Front';
        addTestEquipment(entity, registry.findEquipment(weapon)!, { location });
        addTestEquipment(entity, registry.findEquipment(bin)!, { location, shotsCount: 60 });
        expect(calculateUnitSustainedDamage(entity)).toBe(entity === fighter ? aerospaceDamage : groundDamage);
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
      expect(calculateUnitSustainedDamage(entity)).toBe(entity === fighter ? 21.7 : 20.9);
    }
  });

  it('gives an aerospace attack without a rated range zero DPT', () => {
    const fighter = new TestAeroSpaceFighterEntity(registry);
    addTestEquipment(fighter, registry.findEquipment('DiveBombAttack')!, { location: 'Nose' });
    expect(calculateUnitSustainedDamage(fighter)).toBe(0);
  });

  for (const [weapon, bare, withComputer] of [
    ['ISMediumLaser', 3.6, 4.2], ['ISMediumPulseLaser', 5.5, 5.8],
    ['CLHeavyMediumLaser', 5.8, 7.2], ['ISLargeVSPLaser', 10.7, 11],
  ] as const) {
    it(`rates ${weapon} at short range with its own accuracy and the installed targeting computer`, () => {
      const tank = new TestTankEntity(registry);
      addTestEquipment(tank, registry.findEquipment(weapon)!, { location: 'Front' });
      expect(calculateUnitSustainedDamage(tank)).toBe(bare);
      addTestEquipment(tank, registry.findEquipment('ISTargeting Computer')!, { location: 'Body' });
      expect(calculateUnitSustainedDamage(tank)).toBe(withComputer);
    });
  }

  it('removes the Core MRM cluster penalty only on the launcher linked to Apollo', () => {
    const tank = new TestTankEntity(registry);
    const weapon = registry.findEquipment('ISMRM10')!;
    const first = addTestEquipment(tank, weapon, { location: 'Front' });
    addTestEquipment(tank, weapon, { location: 'Front' });
    addTestEquipment(tank, registry.findEquipment('IS MRM 10 Ammo')!, { location: 'Body', shotsCount: 20 });
    expect(calculateUnitSustainedDamage(tank)).toBe(8.2);
    tank.linkEquipment(addTestEquipment(tank, registry.findEquipment('ISApollo')!, { location: 'Front' }), first);
    expect(calculateUnitSustainedDamage(tank)).toBe(8.6);
  });

  it('publishes the same Core MRM DPT for both summary rulesets', () => {
    const tank = new TestTankEntity(registry);
    const uuid = asUnitUuid('019f583e-a182-7f8d-a210-1cb31c1114cb');
    tank.uuid.set(uuid);
    const entryKey = { origin: 'megamek', design: { provider: MM_DATA_UNIT_PROVIDER_ID, uuid },
      sourceRevision: asSourceHash('AAAAAAAAAAAAAAAAAAAAAAAAAAA') } as const;
    addTestEquipment(tank, registry.findEquipment('ISMRM10')!, { location: 'Front' });
    addTestEquipment(tank, registry.findEquipment('IS MRM 10 Ammo')!, { location: 'Body', shotsCount: 10 });
    for (const ruleset of [CORE_2026_RULESET, TOTAL_WARFARE_RULESET]) {
      expect(new UnitSummaryBuilder().build(tank, { entryKey, format: 'blk', ruleset }).dpt).toBe(4.1);
    }
  });

  it('cancels the target movement modifier with precision ammo and respects its bin size', () => {
    const tank = new TestTankEntity(registry);
    addTestEquipment(tank, registry.findEquipment('Autocannon/10')!, { location: 'Front' });
    addTestEquipment(tank, registry.findEquipment('IS Precision Ammo AC/10')!, { location: 'Body' });
    // Six rounds over ten turns, 33/36 to hit, 10 damage.
    expect(calculateUnitSustainedDamage(tank)).toBe(5.5);
    addTestEquipment(tank, registry.findEquipment('IS Precision Ammo AC/10')!, { location: 'Body' });
    expect(calculateUnitSustainedDamage(tank)).toBe(9.2);
  });

  it('keeps a guided MML on the range and damage profile of the installed missile bin', () => {
    const tank = new TestTankEntity(registry);
    const mml = addTestEquipment(tank, registry.findEquipment('ISMML7')!, { location: 'Front' });
    tank.linkEquipment(addTestEquipment(tank, registry.findEquipment('ISArtemisIV')!, { location: 'Front' }), mml);
    addTestEquipment(tank, registry.findEquipment('IS Ammo MML-7 LRM')!, { location: 'Body', shotsCount: 10 });
    // 195/36 missiles after Artemis IV on a seven-missile rack, one damage each for LRMs.
    expect(calculateUnitSustainedDamage(tank)).toBe(3.9);
    addTestEquipment(tank, registry.findEquipment('IS Ammo MML-7 SRM')!, { location: 'Body', shotsCount: 10 });
    expect(calculateUnitSustainedDamage(tank)).toBe(7.8);
  });

  it('keeps LB-X cluster accuracy and damage together when choosing from installed bins', () => {
    const tank = new TestTankEntity(registry);
    addTestEquipment(tank, registry.findEquipment('ISLBXAC10')!, { location: 'Front' });
    addTestEquipment(tank, registry.findEquipment('IS LB 10-X Cluster Ammo')!, { location: 'Body', shotsCount: 10 });
    addTestEquipment(tank, registry.findEquipment('ISTargeting Computer')!, { location: 'Body' });
    expect(calculateUnitSustainedDamage(tank)).toBe(5.3);
    addTestEquipment(tank, registry.findEquipment('IS LB 10-X AC Ammo')!, { location: 'Body', shotsCount: 10 });
    expect(calculateUnitSustainedDamage(tank)).toBe(8.3);
  });

  it('gives a locked Streak SRM-6 all six missiles and preserves ammunition on a failed lock', () => {
    const tank = new TestTankEntity(registry);
    addTestEquipment(tank, registry.findEquipment('ISStreakSRM6')!, { location: 'Front' });
    addTestEquipment(tank, registry.findEquipment('IS Streak SRM 6 Ammo')!, { location: 'Body', shotsCount: 7 });
    expect(calculateUnitSustainedDamage(tank)).toBe(7.9);
    addTestEquipment(tank, registry.findEquipment('IS Streak SRM 6 Ammo')!, { location: 'Body', shotsCount: 3 });
    expect(calculateUnitSustainedDamage(tank)).toBe(8.7);
  });

  it('generates Streak heat only on a successful lock', () => {
    const fighter = new TestAeroSpaceFighterEntity(registry);
    fighter.heatSinkCount.set(10);
    for (let i = 0; i < 3; i++) addTestEquipment(fighter, registry.findEquipment('ISStreakSRM6')!, { location: 'Nose' });
    addTestEquipment(fighter, registry.findEquipment('IS Streak SRM 6 Ammo')!, { location: 'Nose', shotsCount: 30 });
    // All three launchers can try every turn: their expected heat is 12 × 26/36, below ten sinks.
    expect(calculateUnitSustainedDamage(fighter)).toBe(26);
  });

  it('rates the better of a platoon attack and its field guns over the same ten turns', () => {
    const infantry = new TestInfantryEntity(registry);
    infantry.squadSize.set(4);
    infantry.squadCount.set(2);
    const shotgun = registry.findEquipment('Shotgun (Marburg-20)');
    if (!(shotgun instanceof WeaponEquipment) || !shotgun.isInfantryWeapon()) throw new Error('Missing infantry shotgun');
    infantry.setPlatoonWeapon('primary', shotgun);
    expect(calculateUnitSustainedDamage(infantry)).toBe(1.3);
    addTestEquipment(infantry, registry.findEquipment('Autocannon/10')!, { location: 'Field Guns' });
    addTestEquipment(infantry, registry.findEquipment('IS Ammo AC/10')!, { location: 'Field Guns', shotsCount: 4 });
    expect(calculateUnitSustainedDamage(infantry)).toBe(2.9);
  });
});
