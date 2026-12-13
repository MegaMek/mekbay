// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { StaticEmplacementEntity } from '../models/entity/entities/misc/static-emplacement-entity';
import type { BaseEntity } from '../models/entity/base-entity';
import { buildingLocationName } from '../models/entity/types/building';
import { STANDARD_ARMOR_EQUIPMENT } from '../models/entity/components/armor';
import {
  TestBipedMekEntity as BipedMekEntity,
  TestSupportTankEntity,
  TestTankEntity,
  TestAeroSpaceFighterEntity,
  TestConvFighterEntity,
  TestDropShipEntity,
  TestSmallCraftEntity,
  TestJumpShipEntity,
  TestProtoMekEntity,
  TestBattleArmorEntity,
  TestInfantryEntity,
} from '../models/entity/testing/test-entities';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import { addTestEquipment, addTestEquipmentWithFlags } from '../models/entity/testing/test-mounted-equipment';
import { ArmorEquipment, MiscEquipment, WeaponEquipment } from '../models/equipment.model';
import {
  CUSTOM_UNIT_PROVIDER_ID,
  MM_DATA_UNIT_PROVIDER_ID,
  asSourceHash,
  asUnitUuid,
  type CatalogEntryKey,
} from '../services/unit-catalog/unit-catalog.types';
import { UnitSummaryBuilder } from './unit-summary-builder';
import { createUnitIconResolver, resolveUnitSpritePath } from './unit-sprite-resolver';
import { getUnitComponentData } from './unit-search-shared.util';
import { CORE_2026_RULESET } from '../models/cbt-ruleset.model';

describe('UnitSummaryBuilder', () => {
  const uuid = asUnitUuid('019f583e-a182-7f8d-a210-1cb31c1114cb');
  const sourceHash = asSourceHash('AAAAAAAAAAAAAAAAAAAAAAAAAAA');
  const entryKey: CatalogEntryKey = {
    origin: 'megamek',
    design: { provider: MM_DATA_UNIT_PROVIDER_ID, uuid },
    sourceRevision: sourceHash,
  };

  function mek() {
    const entity = new BipedMekEntity();
    entity.uuid.set(uuid);
    return entity;
  }

  function equipmentCounts(entity: BaseEntity, key = entryKey) {
    entity.uuid.set(uuid);
    return getUnitComponentData(new UnitSummaryBuilder().build(entity, {
      entryKey: key, ruleset: CORE_2026_RULESET, format: entity.entityType === 'Mek' ? 'mtf' : 'blk',
    })).counts;
  }

  function staticEntity() {
    const entity = new StaticEmplacementEntity(createTestEquipmentRegistry({
      [STANDARD_ARMOR_EQUIPMENT.id]: STANDARD_ARMOR_EQUIPMENT,
    }));
    entity.uuid.set(uuid);
    entity.chassis.set('Fortress Turret');
    entity.model.set('Heavy');
    entity.setTonnage(35);
    entity.constructionFactor.set(20);
    return entity;
  }

  it('builds a gameplay-ready Mek summary from the canonical entity', () => {
    const summary = new UnitSummaryBuilder().build(mek(), {
      entryKey,
      ruleset: CORE_2026_RULESET,
      format: 'mtf',
    });
    expect(summary.uuid).toBe(uuid);
    expect(summary.entityType).toBe('Mek');
    expect(summary.heat).toBe(0);
    expect(summary.dissipation).toBe(mek().heatDissipation());
  });

  it('keeps suppressed quirks in export facts but excludes them from displayed summaries and issues', () => {
    const entity = mek();
    entity.quirks.set(['la', 'ra'].map(side => ({ quirk: {
      key: `battle_fists_${side}`, name: `Battle Fists (${side.toUpperCase()})`, type: 'positive', description: '',
    } })));
    for (const left of [false, true]) {
      entity.hasHandActuator.update(hands => ({ ...hands, left }));
      const summary = new UnitSummaryBuilder().build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'mtf' });
      expect(summary.assignedQuirks).toEqual(['Battle Fists (LA)', 'Battle Fists (RA)']);
      expect(summary.quirks).toEqual(left ? summary.assignedQuirks : ['Battle Fists (RA)']);
      expect(summary.loadIssues.some(issue => issue.code.includes('QUIRK'))).toBeFalse();
    }
  });

  it('retains vehicle defaults when resolving a catalog summary again', () => {
    const assignments = {
      exact: {
        DEFAULT_RAIL_TRACTOR: 'defaults/default_rail_tractor.png',
        DEFAULT_TRAILER: 'defaults/default_trailer.png',
        DEFAULT_TRAILER_SMALL: 'defaults/default_trailer_small.png',
        DEFAULT_WHEELED_HEAVY: 'defaults/default_wheeled_heavy.png',
      },
      chassis: {},
    };
    const builder = new UnitSummaryBuilder(createUnitIconResolver(assignments));
    const tractor = new TestSupportTankEntity();
    tractor.motiveType.set('Rail');
    tractor.setTonnage(120);
    addTestEquipmentWithFlags(tractor, 'F_TRACTOR_MODIFICATION');
    const trailer = new TestTankEntity();
    trailer.motiveType.set('Wheeled');
    trailer.isTrailer.set(true);
    trailer.setTonnage(10);
    const small = new TestSupportTankEntity();
    small.setTonnage(4);
    addTestEquipmentWithFlags(small, 'F_TRAILER_MODIFICATION');
    const wheeled = new TestTankEntity();
    wheeled.motiveType.set('Wheeled');
    wheeled.setTonnage(80);

    for (const [entity, expected] of [
      [tractor, assignments.exact.DEFAULT_RAIL_TRACTOR],
      [trailer, assignments.exact.DEFAULT_TRAILER],
      [small, assignments.exact.DEFAULT_TRAILER_SMALL],
      [wheeled, assignments.exact.DEFAULT_WHEELED_HEAVY],
    ] as const) {
      entity.uuid.set(uuid);
      const summary = builder.build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'blk' });
      expect(summary.icon).toBe(expected);
      if (entity === wheeled) expect(Object.hasOwn(summary, 'vehicleSpriteRole')).toBeFalse();
      expect(resolveUnitSpritePath(JSON.parse(JSON.stringify(summary)), assignments)).toBe(expected);
    }
  });

  it('serializes both MUL references for standard and static summaries', () => {
    for (const entity of [mek(), staticEntity()]) {
      entity.mulId.set(123);
      entity.mul2Id.set('002JQKJ7MB');
      const summary = new UnitSummaryBuilder().build(entity, {
        entryKey,
        ruleset: CORE_2026_RULESET,
        format: entity instanceof StaticEmplacementEntity ? 'blk' : 'mtf',
      });
      expect(summary.mul1id).toBe(123);
      expect(summary.mul2id).toBe('002JQKJ7MB');
      expect(Object.hasOwn(summary, 'id')).toBeFalse();
    }
  });

  it('generates nullable heat measurements from the native capability', () => {
    for (const [entity, tracksHeat] of [
      [new TestTankEntity(), false],
      [new TestConvFighterEntity(), false],
      [new TestAeroSpaceFighterEntity(), true],
    ] as const) {
      entity.uuid.set(uuid);
      const summary = new UnitSummaryBuilder().build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'blk' });
      expect(summary.heat).withContext(entity.entityType).toBe(tracksHeat ? entity.heatGeneration() : null);
      expect(summary.dissipation).withContext(entity.entityType).toBe(tracksHeat ? entity.heatDissipation() : null);
      expect(JSON.parse(JSON.stringify(summary)).heat).toBe(summary.heat);
    }
  });

  it('projects bulk cooling and optional construction equipment for core and custom designs', () => {
    const fighter = new TestAeroSpaceFighterEntity();
    const conventional = new TestConvFighterEntity();
    const proto = new TestProtoMekEntity();
    fighter.heatSinkCount.set(30);
    fighter.heatSinkType.set('Double');
    fighter.cockpitType.set('Small');
    conventional.heatSinkCount.set(0);
    conventional.vstol.set(true);
    proto.interfaceCockpit.set(true);
    const customKey: CatalogEntryKey = { origin: 'user', design: { provider: CUSTOM_UNIT_PROVIDER_ID, uuid }, sourceRevision: '1' };
    for (const key of [entryKey, customKey]) {
      const fighterCounts = equipmentCounts(fighter, key);
      const conventionalCounts = equipmentCounts(conventional, key);
      expect(fighterCounts.get('double heat sink')).toBe(30);
      expect(fighterCounts.get('small cockpit')).toBe(1);
      expect(conventionalCounts.has('heat sink')).toBeFalse();
      expect(conventionalCounts.get('vstol equipment')).toBe(1);
      expect(equipmentCounts(proto, key).get('interface cockpit')).toBe(1);
    }
  });

  it('counts infantry weapons by assigned troopers and battle armor equipment by equipped suits', () => {
    const infantry = new TestInfantryEntity();
    infantry.squadCount.set(4);
    infantry.squadSize.set(7);
    infantry.secondaryCount.set(2);
    for (const role of ['primary', 'secondary', 'disposable'] as const) {
      const weapon = new WeaponEquipment({ id: role, name: role, type: 'weapon', flags: ['F_INFANTRY'], infantry: {} });
      if (!weapon.isInfantryWeapon()) throw new Error('Expected infantry weapon');
      infantry.setPlatoonWeapon(role, weapon);
    }
    const weapons = equipmentCounts(infantry);
    expect(weapons.get('primary')).toBe(20);
    expect(weapons.get('secondary')).toBe(8);
    expect(weapons.get('disposable')).toBe(28);

    const armor = new TestBattleArmorEntity();
    armor.trooperCount.set(4);
    armor.motiveType.set('Jump');
    armor.propulsionMP.set(2);
    const jet = new MiscEquipment({ id: 'BAJumpJet', name: 'Suit jump jet', type: 'misc' });
    const sensor = new MiscEquipment({ id: 'sensor', name: 'Sensor', type: 'misc' });
    addTestEquipment(armor, jet, { location: 'None' });
    addTestEquipment(armor, jet, { location: 'None' });
    addTestEquipment(armor, sensor, { location: 'Squad', isSSWM: true });
    const gear = equipmentCounts(armor);
    expect(gear.get('suit jump jet')).toBe(4);
    expect(gear.get('sensor')).toBe(1);
    armor.propulsionMP.set(0);
    expect(equipmentCounts(armor).has('suit jump jet')).toBeFalse();
  });

  it('counts explicitly installed spacecraft hardware and respects historical collar settings', () => {
    const transport = new TestDropShipEntity();
    const capital = new TestJumpShipEntity();
    expect(equipmentCounts(new TestSmallCraftEntity()).get('fusion engine')).toBe(1);
    expect(equipmentCounts(transport).get('fusion engine')).toBe(1);
    transport.year.set(2423);
    expect(equipmentCounts(transport).has('docking collar')).toBeFalse();
    transport.year.set(2458);
    transport.collarType.set('Prototype');
    expect(equipmentCounts(transport).get('k-f boom')).toBe(1);
    transport.year.set(2470);
    transport.collarType.set('Unspecified');
    expect(equipmentCounts(transport).get('docking collar')).toBe(1);
    transport.collarType.set('No Boom');
    expect(equipmentCounts(transport).has('k-f boom')).toBeFalse();
    capital.lithiumFusion.set(true);
    capital.hpg.set(true);
    capital.escapePods.set(4);
    const fleetEquipment = equipmentCounts(capital);
    expect(fleetEquipment.get('lf battery')).toBe(1);
    expect(fleetEquipment.get('mobile hpg')).toBe(1);
    expect(fleetEquipment.get('jump sail')).toBe(1);
    expect(fleetEquipment.get('escape pod')).toBe(4);
  });

  it('counts suit turrets and integral Clan HarJel per equipped trooper', () => {
    const squad = new TestBattleArmorEntity();
    squad.chassisType.set('Quad');
    squad.trooperCount.set(4);
    squad.turretConfig.set('Modular:6');
    const fenrir = equipmentCounts(squad);
    expect(fenrir.get('configurable turret mount')).toBe(4);
    expect(fenrir.get('turret')).toBe(4);
    expect(fenrir.has('harjel')).toBeFalse();
    squad.turretConfig.set('Standard:3');
    expect(equipmentCounts(squad).get('standard turret mount')).toBe(4);
    squad.turretConfig.set('');
    squad.techBase.set('Clan');
    squad.trooperCount.set(5);
    expect(equipmentCounts(squad).has('turret')).toBeFalse();
    expect(equipmentCounts(squad).get('harjel')).toBe(5);
    squad.declaredWeightClass.set('Ultra Light');
    expect(equipmentCounts(squad).has('harjel')).toBeFalse();
    squad.isExoskeleton.set(true);
    expect(equipmentCounts(squad).get('harjel')).toBe(5);
    squad.clanExoWithoutHarJel.set(true);
    expect(equipmentCounts(squad).has('harjel')).toBeFalse();
  });

  it('counts one roof turret per occupied hex and reads the mobile power plant', () => {
    const weapon = new WeaponEquipment({ id: 'gun', name: 'Gun', type: 'weapon', stats: { tonnage: 1 } });
    const building = staticEntity();
    const mobile = new StaticEmplacementEntity(building.getEquipmentRegistry(), 'MobileStructure');
    const hexes = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }];
    for (const entity of [building, mobile]) {
      entity.coordinates.set(hexes);
      for (const hex of [hexes[0], hexes[0], hexes[1]]) {
        addTestEquipment(entity, weapon, { location: buildingLocationName(hex, 0), turretType: 'sponson' });
      }
      addTestEquipment(entity, weapon, { location: buildingLocationName(hexes[2], 0), turretType: 'pintle' });
      const counts = equipmentCounts(entity);
      expect(counts.get('roof turret')).toBe(2);
      expect(counts.get('turret')).toBe(2);
      expect(counts.has('fusion engine')).toBe(entity.isMobile());
    }
    mobile.mobilePowerSystem.set('FISSION');
    expect(equipmentCounts(mobile).get('fission engine')).toBe(1);
    expect(equipmentCounts(mobile).has('fusion engine')).toBeFalse();
  });

  it('indexes allocated armor, including rear plating, and preserves infantry armor kits', () => {
    const unit = mek();
    unit.armorValues.set(new Map());
    expect(equipmentCounts(unit).has('standard armor')).toBeFalse();
    unit.setArmorValue('CT', 'rear', 1);
    expect(equipmentCounts(unit).get('standard armor')).toBe(1);
    const infantry = new TestInfantryEntity();
    addTestEquipment(infantry, new MiscEquipment({
      id: 'kit', name: 'Infantry Armor Kit', type: 'misc', flags: ['F_ARMOR_KIT'],
    }), { location: 'Infantry' });
    expect(equipmentCounts(infantry).get('infantry armor kit')).toBe(1);
  });

  it('persists optional per-location material layouts', () => {
    const entity = mek();
    entity.setArmorEquipmentAt('LA', new ArmorEquipment({
      id: 'Impact-Resistant Armor',
      name: 'Impact-Resistant',
      type: 'armor',
      armor: { type: 'IMPACT_RESISTANT' },
    }), 'Clan');

    const summary = new UnitSummaryBuilder().build(entity, {
      entryKey,
      ruleset: CORE_2026_RULESET,
      format: 'mtf',
    });

    expect(summary.patchworkLayout?.['LA']).toEqual({ type: 25, clan: true });
    expect(summary.hybridLayout).toBeUndefined();
  });

  it('combines parsing diagnostics and validation errors without changing the entity diagnostics', () => {
    const entity = mek();
    const missing = { code: 'EQUIPMENT_NOT_FOUND', severity: 'error', message: 'Equipment not found: "Missing Test Equipment"' } as const;
    entity.setLoadIssues([{ ...missing, field: 'RA' }, { ...missing, field: 'LA' }, {
      code: 'SOURCE_WARNING',
      severity: 'warning',
      field: 'source',
      message: 'Source parsing warning',
    }]);
    entity.setArmorValue('RA', 'front', (entity.maxArmorValues().get('RA') ?? 0) + 1);
    entity.originalBuildYear.set(entity.year() + 1);
    const originalDiagnostics = [...entity.loadIssues()];

    const builder = new UnitSummaryBuilder();
    const summary = builder.build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'mtf' });

    // Identical issues from different locations collapse into one counted entry.
    expect(summary.loadIssues).toEqual(jasmine.arrayContaining([
      { ...missing, count: 2 },
      { code: 'SOURCE_WARNING', severity: 'warning', message: 'Source parsing warning', count: 1 },
      jasmine.objectContaining({ code: 'ARMOR_EXCEEDS_MAX', severity: 'error', count: 1 }),
      jasmine.objectContaining({ code: 'OEM_YEAR_AFTER_INTRODUCTION', severity: 'error', count: 1 }),
    ]));
    expect(entity.loadIssues()).toEqual(originalDiagnostics);
    expect(builder.build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'mtf' }).loadIssues).toEqual(summary.loadIssues);
    expect(JSON.parse(JSON.stringify(summary)).loadIssues).toEqual(summary.loadIssues);
  });

  it('does not turn construction warnings into catalog errors', () => {
    const entity = mek();
    entity.setTonnage(50);
    entity.originalWalkMP.set(5);
    expect(entity.validationResult().messages).toContain(jasmine.objectContaining({
      code: 'ENGINE_RATING_MISMATCH', severity: 'warning',
    }));

    const summary = new UnitSummaryBuilder().build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'mtf' });
    expect(summary.loadIssues.some(issue => issue.code === 'ENGINE_RATING_MISMATCH')).toBeFalse();
  });

  it('includes construction errors for static families and leaves valid designs issue-free', () => {
    const entity = staticEntity();
    const builder = new UnitSummaryBuilder();
    expect(builder.build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'blk' }).loadIssues).toEqual([]);

    entity.originalBuildYear.set(entity.year() + 1);
    expect(builder.build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'blk' }).loadIssues).toEqual([
      jasmine.objectContaining({ code: 'OEM_YEAR_AFTER_INTRODUCTION', severity: 'error', count: 1 }),
    ]);
  });

  it('rejects identity and native-format mismatches', () => {
    const builder = new UnitSummaryBuilder();
    expect(() => builder.build(staticEntity(), {
      entryKey: { ...entryKey, design: { ...entryKey.design, uuid: asUnitUuid('019f583e-a185-783a-a706-48217ac1f149') } },
      format: 'blk',
      ruleset: CORE_2026_RULESET,
    })).toThrowError(/does not match catalog UUID/u);
    expect(() => builder.build(staticEntity(), {
      entryKey,
      ruleset: CORE_2026_RULESET,
      format: 'mtf',
    })).toThrowError(/requires native BLK/u);
    expect(() => builder.build(staticEntity(), {
      entryKey,
      ruleset: CORE_2026_RULESET,
    })).toThrowError(/MegaMek summary entries require/u);
  });

  it('summarizes static families as native entity runtimes without persisting source fluff', () => {
    const entity = staticEntity();
    entity.fluff.set({ overview: 'Catalog prose remains available.' });

    const summary = new UnitSummaryBuilder().build(entity, {
      entryKey,
      ruleset: CORE_2026_RULESET,
      format: 'blk',
    });
    expect(summary.type).toBe('Building');
    expect(summary.subtype).toBe('Building');
    expect(summary.entityType).toBe('BuildingEntity');
    expect(summary.weightClass).toBe('Medium');
    expect(summary.bv).toBe(0);
    expect(summary.cost).toBe(0);
    expect(summary.as.TP).toBe('XX');
    expect(summary.heat).toBeNull();
    expect(summary.dissipation).toBeNull();
    expect(summary.dpt).toBe(0);
    addTestEquipment(entity, new WeaponEquipment({
      id: 'Laser', name: 'Laser', type: 'weapon', weapon: { damage: 5, ranges: [3, 6, 9, 12] },
    }), { location: buildingLocationName({ q: 0, r: 0 }, 0) });
    expect(new UnitSummaryBuilder().build(entity, { entryKey, ruleset: CORE_2026_RULESET, format: 'blk' }).dpt).toBe(3.6);
    expect(entity.fluff().overview).toBe('Catalog prose remains available.');
    expect(Object.prototype.hasOwnProperty.call(summary, 'fluff')).toBeFalse();
  });

  it('uses authored BV in ordinary and static catalog summaries', () => {
    for (const entity of [mek(), staticEntity()]) {
      entity.manualBV.set(1234);
      const summary = new UnitSummaryBuilder().build(entity, {
        entryKey,
        ruleset: CORE_2026_RULESET,
        format: entity.entityType === 'Mek' ? 'mtf' : 'blk',
      });
      expect(summary.bv).withContext(entity.entityType).toBe(1234);
    }
  });
});
