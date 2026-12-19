// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ArmorEquipment, MiscEquipment, StructureEquipment, WeaponEquipment } from '../../../equipment.model';
import {
  MountedArmor,
  MountedEngine,
  MountedStructure,
  STANDARD_STRUCTURE_EQUIPMENT,
} from '../../components';
import { BaseEntity } from '../../base-entity';
import { AS_MOVEMENT_CALCULATION, BV_MOVEMENT_CALCULATION, STANDARD_MOVEMENT_CALCULATION, EntityMountedEquipment } from '../../types';
import {
  TestBipedMekEntity as BipedMekEntity,
  TestLamEntity as LamEntity,
  TestQuadMekEntity as QuadMekEntity,
  TestTripodMekEntity as TripodMekEntity,
} from '../../testing/test-entities';
import { addTestEquipment, addTestEquipmentWithFlags } from '../../testing/test-mounted-equipment';
import { EquipmentRegistry } from '../../../equipment-lookup';
import { TEST_EQUIPMENT_REGISTRY } from '../../testing/test-equipment-registry';
import { EquipmentFlag } from '../../../equipment-flags.type';
import { wholeJumpJetMp } from '../../../jump-equipment.model';

const TEST_IS_ENDO_STRUCTURE = new StructureEquipment({
  id: 'IS Endo Steel',
  name: 'Endo Steel',
  type: 'structure',
  tech: { base: 'IS' },
  structure: { typeId: 1 },
});

function standardStructure(tonnage: number): MountedStructure {
  return new MountedStructure({ tonnage, structure: STANDARD_STRUCTURE_EQUIPMENT });
}

describe('MekEntity optional systems', () => {
  it('contributes technology only for installed optional systems', () => {
    const entity = new BipedMekEntity();
    const baseSourceCount = entity.entityTechAdvancements().length;

    entity.hasFullHeadEjectionSystem.set(true);
    expect(entity.entityTechAdvancements()).toHaveSize(baseSourceCount + 1);
    expect(entity.entityTechAdvancements().at(-1)?.rating).toBe('D');

    entity.hasRiscHeatSinkOverrideKit.set(true);
    expect(entity.entityTechAdvancements()).toHaveSize(baseSourceCount + 2);
    const riscTech = entity.entityTechAdvancements().at(-1);
    expect(riscTech?.techBase).toBe('IS');
    expect(riscTech?.dates).toEqual({ prototype: 3134 });
  });

  it('treats armored mounted equipment as Advanced static technology', () => {
    const entity = new BipedMekEntity();
    const laser = new WeaponEquipment({
      id: 'armored laser',
      name: 'Armored Laser',
      type: 'weapon',
      weapon: { damage: 5, ranges: [3, 6, 9, 12] },
    });
    addTestEquipment(entity, laser, { location: 'CT', armored: true });

    expect(entity.staticTechLevel()).toBe('Advanced');
  });
});

describe('MekEntity features', () => {

  function removeArmActuators(entity: BipedMekEntity): void {
    entity.hasLowerArmActuator.set({ left: false, right: false });
    entity.hasHandActuator.set({ left: false, right: false });
  }

  function addSplitComponent(
    entity: BipedMekEntity,
    locations: readonly [string, string],
  ): void {
    const component = new WeaponEquipment({
      id: `split-${locations.join('-')}`,
      name: 'Split Component',
      type: 'weapon',
      weapon: { damage: 5, ranges: [3, 6, 9, 12] },
    });
    addTestEquipment(entity, component, {
      allocation: {
        kind: 'location',
        location: locations[1],
        placements: locations.map((location, slotIndex) => ({ location, slotIndex })),
      },
    });
  }

  it('derives Reversible Arms when all lower-arm and hand actuators are absent', () => {
    const entity = new BipedMekEntity();

    expect(entity.entityFeatures()).not.toContain('Reversible Arms');

    removeArmActuators(entity);
    expect(entity.entityFeatures()).toEqual(jasmine.arrayWithExactContents(['Reversible Arms']));

    entity.hasHandActuator.set({ left: true, right: false });
    expect(entity.entityFeatures()).not.toContain('Reversible Arms');

    entity.hasLowerArmActuator.set({ left: true, right: false });
    expect(entity.entityFeatures()).not.toContain('Reversible Arms');

    entity.hasLowerArmActuator.set({ left: false, right: true });
    expect(entity.entityFeatures()).not.toContain('Reversible Arms');
  });

  it('derives the Mek features exported by SVGMassPrinter', () => {
    const entity = new BipedMekEntity();
    entity.cockpitType.set('Small');
    entity.gyroType.set('XL');
    entity.hasFullHeadEjectionSystem.set(true);
    entity.hasRiscHeatSinkOverrideKit.set(true);
    entity.setTonnage(50);
    entity.setStructureAt('LA', standardStructure(70));

    expect(entity.entityFeatures()).toEqual(jasmine.arrayWithExactContents([
      'Small Cockpit',
      'XL Gyro',
      'Full Head Ejection System',
      'RISC Heat Sink Override Kit',
      'FrankenMek',
    ]));
  });

  for (const locations of [['LA', 'LT'], ['RA', 'RT']] as const) {
    it(`does not derive Reversible Arms with a ${locations.join('/')} split component`, () => {
      const entity = new BipedMekEntity();
      removeArmActuators(entity);

      expect(entity.entityFeatures()).toContain('Reversible Arms');

      addSplitComponent(entity, locations);

      expect(entity.entityFeatures()).not.toContain('Reversible Arms');
    });
  }

  it('allows Reversible Arms when a split component does not occupy an arm', () => {
    const entity = new BipedMekEntity();
    removeArmActuators(entity);
    addSplitComponent(entity, ['LT', 'CT']);

    expect(entity.entityFeatures()).toContain('Reversible Arms');
  });

  it('does not add arm-specific features to a Quad Mek', () => {
    expect(new QuadMekEntity().entityFeatures()).not.toContain('Reversible Arms');
  });
});

describe('MekEntity technology', () => {
  it('includes automatically generated Clan CASE in its composite technology rating', () => {
    const clanCase = new MiscEquipment({
      id: 'CLCASE', name: 'CASE', type: 'misc', tech: {
        base: 'Clan', rating: 'F', availability: { sl: 'X', sw: 'F', clan: 'D', da: 'C' },
      }, flags: ['F_CASE'],
    });
    const ammo = new MiscEquipment({
      id: 'explosive-ammo', name: 'Explosive Ammo', type: 'misc',
      tech: { base: 'All', rating: 'A', availability: { sl: 'A', sw: 'A', clan: 'A', da: 'A' } },
      stats: { explosive: true },
    });
    const entity = new BipedMekEntity(new EquipmentRegistry({
      ...TEST_EQUIPMENT_REGISTRY.equipment, CLCASE: clanCase, [ammo.id]: ammo,
    }));
    entity.techBase.set('Clan');
    entity.year.set(2850);
    addTestEquipment(entity, ammo, { location: 'RT' });

    expect(entity.automaticClanCaseLocations()).toEqual(new Set(['RT']));
    expect(entity.techRating()).toBe('F/X-F-E-E');
  });

  it('does not generate Clan CASE technology for an explicitly protected location', () => {
    const clanCase = new MiscEquipment({
      id: 'CLCASE', name: 'CASE', type: 'misc', tech: {
        base: 'Clan', rating: 'F', availability: { sl: 'X', sw: 'F', clan: 'D', da: 'C' },
      }, flags: ['F_CASE'],
    });
    const ammo = new MiscEquipment({
      id: 'explosive-ammo', name: 'Explosive Ammo', type: 'misc',
      tech: { base: 'All', rating: 'A', availability: { sl: 'A', sw: 'A', clan: 'A', da: 'A' } },
      stats: { explosive: true },
    });
    const entity = new BipedMekEntity(new EquipmentRegistry({
      ...TEST_EQUIPMENT_REGISTRY.equipment, CLCASE: clanCase, [ammo.id]: ammo,
    }));
    entity.techBase.set('Clan');
    addTestEquipment(entity, clanCase, { location: 'RT' });
    addTestEquipment(entity, ammo, { location: 'RT' });

    expect(entity.automaticClanCaseLocations()).toEqual(new Set());
  });

  it('includes mounted equipment in its composite technology rating', () => {
    const entity = new BipedMekEntity();
    addRatedWeaponMount(entity, 'experimental laser');

    expect(entity.techRating()).toBe('F/X-X-X-X');
  });

  it('uses the highest static technology level in the entity composite', () => {
    const entity = new BipedMekEntity();
    expect(entity.staticTechLevel()).toBe('Advanced');

    addRatedWeaponMount(entity, 'experimental laser');
    expect(entity.staticTechLevel()).toBe('Experimental');
  });

  it('classifies a hybrid-structure Mek as Experimental technology', () => {
    const entity = new BipedMekEntity();
    entity.setUniformStructure(standardStructure(60));
    const conventionalLevel = entity.staticTechLevel();
    const conventionalRating = entity.techRating();
    entity.setStructureAt('LA', standardStructure(70));

    expect(entity.hasHybridStructure()).toBeTrue();
    expect(entity.staticTechLevel()).toBe('Experimental');
    expect(entity.techRating()).toBe(conventionalRating);

    entity.setStructureAt('LA', standardStructure(60));
    expect(entity.hasHybridStructure()).toBeFalse();
    expect(entity.staticTechLevel()).toBe(conventionalLevel);
  });

  it('classifies a non-fusion BattleMek as Experimental', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(50);
    entity.mountedEngine.set(new MountedEngine({ type: 'ICE', rating: 100, techBase: 'IS' }));

    expect(entity.staticTechLevel()).toBe('Experimental');
  });

  it('includes entity-specific systems in the composite technology rating', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(50);
    entity.year.set(2500);

    expect(entity.techRating()).toBe('D/C-E-D-C');

    entity.year.set(3080);
    entity.cockpitType.set('Small');

    expect(entity.techRating()).toBe('E/X-X-E-D');
  });

  it('starts its composite technology rating with Mek construction technology', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(50);
    entity.year.set(2500);

    expect(entity.techRating()).toBe('D/C-E-D-C');
  });
});

describe('MekEntity patchwork armor', () => {
  it('supports assigning armor per location without parsing a unit file', () => {
    const entity = new BipedMekEntity();
    const reactive = new ArmorEquipment({
      id: 'IS Reactive', name: 'Reactive', type: 'armor',
      armor: { type: 'REACTIVE' },
      tech: { base: 'IS', rating: 'E', availability: { sl: 'X', sw: 'X', clan: 'E', da: 'D' } },
    });
    const standard = new ArmorEquipment({
      id: 'Standard Armor', name: 'Standard', type: 'armor',
      armor: { type: 'STANDARD' },
      tech: { base: 'All', rating: 'D', availability: { sl: 'C', sw: 'C', clan: 'C', da: 'C' } },
    });

    const uniform = new MountedArmor({ armor: standard, techBase: 'IS' });
    entity.setUniformArmor(uniform);
    entity.setArmorEquipmentAt('LA', reactive);
    entity.setArmorEquipmentAt('RA', standard, 'Clan');

    expect(entity.hasPatchworkArmor()).toBeTrue();
    expect(entity.armorAt('LA').armor).toBe(reactive);
    expect(entity.armorAt('RA').armor).toBe(standard);
    expect(entity.armorAt('RA').techBase).toBe('Clan');
    expect(entity.armorAt('CT')).toBe(uniform);
    expect(entity.implicitSystemEquipment()).not.toContain(reactive);

    entity.setArmorAt('LA', uniform);
    expect(entity.armorAt('LA')).toBe(uniform);
    expect(entity.hasPatchworkArmor()).toBeTrue();
    entity.setArmorAt('RA', uniform);
    expect(entity.hasPatchworkArmor()).toBeFalse();
  });

  it('rejects patchwork armor as a patchwork location', () => {
    const entity = new BipedMekEntity();
    const nested = new ArmorEquipment({
      id: 'Patchwork Armor', name: 'Patchwork', type: 'armor',
      armor: { type: 'PATCHWORK' },
      tech: { base: 'All', rating: 'E', availability: { sl: 'X', sw: 'X', clan: 'E', da: 'E' } },
    });

    expect(() => entity.setArmorEquipmentAt('LA', nested)).toThrowError(
      'Patchwork is an entity layout, not an installable location armor',
    );
  });
});

describe('MekEntity location structures', () => {
  it('provides one effective uniform structure at every active location', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(55);
    const standard = standardStructure(55);
    entity.setUniformStructure(standard);

    expect([...entity.structureByLocation().keys()]).toEqual(entity.locationOrder);
    expect([...entity.structureByLocation().values()].every(structure => structure === standard)).toBeTrue();
    expect(entity.tonnage()).toBe(55);
    expect(entity.hasHybridStructure()).toBeFalse();
  });

  it('derives Mek tonnage from the center torso structure', () => {
    const entity = new BipedMekEntity();
    entity.setUniformStructure(standardStructure(60));
    entity.setStructureAt('LA', standardStructure(70));

    expect(entity.hasHybridStructure()).toBeTrue();
    expect(entity.tonnage()).toBe(60);

    entity.setStructureAt('CT', standardStructure(80));
    expect(entity.tonnage()).toBe(80);
  });

  it('compares complete location structures by material and tonnage', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(60);
    const standard = standardStructure(60);
    const equivalentStandard = new StructureEquipment({
      id: 'Standard', name: 'Standard', type: 'structure',
      tech: { base: 'All' }, structure: { typeId: 0 },
    });
    const distinctStandard = new MountedStructure({ tonnage: 60, structure: equivalentStandard });
    const heavierStandard = standardStructure(70);
    const endo = new MountedStructure({ tonnage: 70, structure: TEST_IS_ENDO_STRUCTURE });
    entity.setUniformStructure(standard);

    entity.setStructureAt('LA', distinctStandard);
    expect(entity.hasHybridStructure()).toBeFalse();
    expect(entity.hasMixedStructureMaterials()).toBeFalse();

    entity.setStructureAt('RA', heavierStandard);
    expect(entity.hasHybridStructure()).toBeTrue();
    expect(entity.hasMixedStructureMaterials()).toBeFalse();

    entity.setStructureAt('RA', endo);
    expect(entity.hasMixedStructureMaterials()).toBeTrue();
    expect(entity.structureAt('RA')).toBe(endo);
    expect(entity.structureAt('CT')).toBe(standard);

    entity.setStructureAt('RA', standard);
    expect(entity.hasHybridStructure()).toBeFalse();
  });

  it('retains donor metadata only while normalized location structure remains unchanged', () => {
    const entity = new BipedMekEntity();
    const standard = standardStructure(60);
    entity.setUniformStructure(standard);
    entity.setStructureAt('LA', standard.withTonnage(70));
    entity.setStructureDonor('LA', { name: 'Donor', unitType: 'BattleMek' });

    entity.setStructureAt('LA', standardStructure(70));
    expect(entity.structureDonorAt('LA')).toEqual({ name: 'Donor', unitType: 'BattleMek' });

    entity.setStructureAt('LA', standard.withTonnage(75));
    expect(entity.structureDonorAt('LA')).toBeNull();
  });

  it('returns to non-Hybrid when the differing location is restored', () => {
    const entity = new BipedMekEntity();
    const standard = standardStructure(60);
    entity.setUniformStructure(standard);
    const endo = new MountedStructure({ tonnage: 70, structure: TEST_IS_ENDO_STRUCTURE });
    entity.setStructureAt('LA', endo);
    entity.setStructureDonor('LA', { name: 'Donor', unitType: null });

    entity.setStructureAt('LA', standard);

    expect(entity.hasHybridStructure()).toBeFalse();
    expect(entity.structureDonorAt('LA')).toBeNull();
    expect([...entity.structureByLocation().values()].every(structure => structure === standard)).toBeTrue();
  });
});

describe('MekEntity jumpMP', () => {
  it('reacts to jump jets, partial wings, and shields', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(55);
    addMountsWithFlag(entity, 'F_JUMP_JET', 6);
    addTestEquipmentWithFlags(entity, 'F_PARTIAL_WING', { location: 'CT' });

    expect(entity.jumpMP()).toBe(8);
    expect(entity.installedJumpJetMP()).toBe(6);

    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_MEDIUM'], { location: 'CT' });
    expect(entity.jumpMP()).toBe(7);
    expect(entity.installedJumpJetMP()).toBe(6);

    addTestEquipmentWithFlags(entity, 'F_MODULAR_ARMOR', { location: 'CT' });
    expect(entity.jumpMP()).toBe(6);
    expect(entity.installedJumpJetMP()).toBe(6);

    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: 'CT' });
    expect(entity.jumpMP()).toBe(0);
    expect(entity.installedJumpJetMP()).toBe(6);
  });

  it('does not treat UMUs as jump movement', () => {
    const entity = new BipedMekEntity();
    addMountsWithFlag(entity, 'F_UMU', 4);

    expect(entity.installedJumpJetMP()).toBe(0);
    expect(entity.jumpMP()).toBe(0);
    expect(entity.installedUmuMP()).toBe(4);
    expect(entity.umuMP()).toBe(4);

    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: 'CT' });
    expect(entity.installedUmuMP()).toBe(4);
    expect(entity.umuMP()).toBe(0);
  });

  it('uses the smaller partial-wing bonus for heavy Meks', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(75);
    addMountsWithFlag(entity, 'F_JUMP_JET', 4);
    addTestEquipmentWithFlags(entity, 'F_PARTIAL_WING', { location: 'CT' });

    expect(entity.jumpMP()).toBe(5);
  });

  it('weights FrankenMek jump jets by their donor location tonnage', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(100);
    entity.originalWalkMP.set(4);
    entity.setStructureAt('CT', standardStructure(100));
    entity.setStructureAt('LT', standardStructure(50));
    const jumpJet = new MiscEquipment({
      id: 'FrankenJumpJet', name: 'Jump Jet', type: 'misc',
      stats: { tonnage: 'variable' }, flags: ['F_JUMP_JET'],
    });
    for (let count = 0; count < 4; count++) addTestEquipment(entity, jumpJet, { location: 'LT' });

    expect(entity.installedJumpJetMP()).toBe(1);
    expect(entity.jumpMP()).toBe(1);
  });

  it('drops a FrankenMek\'s fractional Jumping MP as the game does for its surviving jets (CO p. 213)', () => {
    // CO p. 213: six half-ton jets give a 60-ton FrankenMek 3 Jumping MP; with five, the half MP is dropped.
    const entity = new BipedMekEntity();
    entity.setTonnage(60);
    entity.originalWalkMP.set(5);
    entity.setStructureAt('CT', standardStructure(60));
    entity.setStructureAt('LT', standardStructure(55));
    const jumpJet = new MiscEquipment({
      id: 'FrankenJumpJet', name: 'Jump Jet', type: 'misc',
      stats: { tonnage: 'variable' }, flags: ['F_JUMP_JET'],
    });
    for (let count = 0; count < 5; count++) addTestEquipment(entity, jumpJet, { location: 'LT' });
    const jets = entity.equipment().filter(mount => mount.equipment === jumpJet)
      .map(mount => ({ mpContribution: entity.jumpJetMpContribution(mount) }));

    expect(jets.map(jet => jet.mpContribution)).toEqual(Array(5).fill(0.5));
    expect(entity.installedJumpJetMP()).toBe(2);
    expect(wholeJumpJetMp(jets)).toBe(entity.installedJumpJetMP());
  });

  it('calculates maximum jump directly when modular armor reduces normal jump to zero', () => {
    const entity = new BipedMekEntity();
    addTestEquipmentWithFlags(entity, 'F_JUMP_JET', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_MODULAR_ARMOR', { location: 'CT' });

    expect(entity.jumpMP()).toBe(0);
    expect(entity.computeJumpMP(BV_MOVEMENT_CALCULATION)).toBe(1);
  });

  it('counts mechanical jump boosters as Jumping MP, apart from the jump jets (TO:AUE pp. 104-105)', () => {
    const entity = new BipedMekEntity();
    const jumpBooster = new MiscEquipment({
      id: 'Jump Booster', name: 'Jump Booster', type: 'misc', flags: ['F_JUMP_BOOSTER'],
    });
    addTestEquipment(entity, jumpBooster, { location: 'CT', size: 4 });

    expect(entity.jumpMP()).toBe(4);
    expect(entity.computeJumpJetMP(STANDARD_MOVEMENT_CALCULATION)).toBe(0);

    // The jets and the boosters are alternatives; modular armor slows both (TO:AUE p. 93).
    addTestEquipmentWithFlags(entity, 'F_JUMP_JET', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_MODULAR_ARMOR', { location: 'CT' });
    expect(entity.jumpMP()).toBe(3);
    expect(entity.computeJumpJetMP(STANDARD_MOVEMENT_CALCULATION)).toBe(0);
    expect(entity.computeJumpJetMP(BV_MOVEMENT_CALCULATION)).toBe(1);
  });

  it('reduces run MP by one for hardened armor', () => {
    const entity = new BipedMekEntity();
    entity.originalWalkMP.set(5);

    expect(entity.runMP()).toBe(8);

    entity.setUniformArmor(new MountedArmor({
      armor: new ArmorEquipment({
        id: 'Hardened Armor',
        name: 'Hardened',
        type: 'armor',
        armor: { type: 'HARDENED' },
      }),
      techBase: 'IS',
    }));
    expect(entity.runMP()).toBe(7);
  });

  it('applies static shield, modular armor, and chain drape walk penalties', () => {
    const entity = new BipedMekEntity();
    entity.originalWalkMP.set(8);
    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_MEDIUM'], { location: 'CT' });
    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_MODULAR_ARMOR', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_MODULAR_ARMOR', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_CHAIN_DRAPE', { location: 'CT' });

    expect(entity.walkMP()).toBe(4);
    expect(entity.runMP()).toBe(6);
    expect(entity.maxWalkMP()).toBe(5);
    expect(entity.maxRunMP()).toBe(8);
  });

  for (const Entity of [BipedMekEntity, TripodMekEntity]) {
    it(`caps only CORE shield walking penalties for ${Entity.name}`, () => {
      const entity = new Entity();
      addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_MEDIUM'], { location: 'RA' });
      addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: 'LA' });
      const core = { ...STANDARD_MOVEMENT_CALCULATION, ruleset: 'core-2026' as const };
      const tw = { ...STANDARD_MOVEMENT_CALCULATION, ruleset: 'total-warfare' as const };

      for (const [baseWalkMp, coreWalkMp, twWalkMp] of [[0, 0, 0], [1, 1, 0], [2, 1, 0], [4, 2, 2]]) {
        entity.originalWalkMP.set(baseWalkMp);
        expect(entity.computeWalkMP(core)).withContext(`CORE base ${baseWalkMp}`)
          .toBe(coreWalkMp);
        expect(entity.computeWalkMP(tw)).withContext(`TW base ${baseWalkMp}`)
          .toBe(twWalkMp);
        expect(entity.computeWalkMP(AS_MOVEMENT_CALCULATION)).withContext(`AS base ${baseWalkMp}`)
          .toBe(twWalkMp);
      }
      entity.originalWalkMP.set(2);
      expect(entity.computeRunMP(core)).toBe(2);
      expect(entity.computeRunMP(tw)).toBe(0);
      expect(entity.computeWalkMP({ ...core, ignoreShield: true })).toBe(2);
    });
  }

  for (const equipmentFlag of ['F_MODULAR_ARMOR', 'F_CHAIN_DRAPE'] as const) {
    it(`allows ${equipmentFlag} to reduce CORE walking MP below the shield minimum`, () => {
      const entity = new BipedMekEntity();
      entity.originalWalkMP.set(2);
      addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_MEDIUM'], { location: 'RA' });
      addTestEquipmentWithFlags(entity, equipmentFlag, { location: 'CT' });

      expect(entity.computeWalkMP({ ...STANDARD_MOVEMENT_CALCULATION, ruleset: 'core-2026' })).toBe(0);
    });
  }

  it('uses TSM and movement boosters for maximum movement', () => {
    const entity = new BipedMekEntity();
    entity.originalWalkMP.set(5);
    addTestEquipmentWithFlags(entity, 'F_TSM', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_MASC', { location: 'CT' });

    expect(entity.walkMP()).toBe(5);
    expect(entity.runMP()).toBe(8);
    expect(entity.maxWalkMP()).toBe(6);
    expect(entity.maxRunMP()).toBe(12);
  });

  it('does not apply shield walk penalties to quad Meks', () => {
    const entity = new QuadMekEntity();
    entity.originalWalkMP.set(6);
    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_MEDIUM'], { location: 'CT' });

    expect(entity.walkMP()).toBe(6);
  });
});

describe('MekEntity weapons', () => {
  it('derives separate reactive ranged and physical weapon indexes from canonical equipment', () => {
    const entity = new BipedMekEntity();
    const laser = new WeaponEquipment({
      id: 'laser', name: 'Laser', type: 'weapon', weapon: { damage: 5 },
    });
    const heatSink = new MiscEquipment({
      id: 'heat-sink', name: 'Heat Sink', type: 'misc', flags: ['F_HEAT_SINK'],
    });
    const hatchet = new WeaponEquipment({
      id: 'hatchet', name: 'Hatchet', type: 'weapon', flags: ['F_CLUB', 'S_HATCHET'],
    });

    const laserMount = addTestEquipment(entity, laser, { location: 'CT' });
    const hatchetMount = addTestEquipment(entity, hatchet, { location: 'RA' });
    const heatSinkMount = addTestEquipment(entity, heatSink, { location: 'CT' });
    expect(entity.equipment()).toEqual([laserMount, hatchetMount, heatSinkMount]);
    expect(entity.mountedWeapons().map(mount => mount.equipment.id)).toEqual(['laser', 'hatchet']);
    expect(entity.rangedWeapons().map(mount => mount.mountId)).toEqual([laserMount.mountId]);
    expect(entity.rangedWeapons()[0] as EntityMountedEquipment).toBe(laserMount);
    expect(entity.physicalWeapons().some(weapon =>
      'mountId' in weapon && weapon.mountId === hatchetMount.mountId)).toBeTrue();
    expect(entity.physicalWeapons()[0] as EntityMountedEquipment).toBe(hatchetMount);
    // A brush off joins the left arm's punch; the hatchet arm brushes nothing off (TW p. 221).
    expect(entity.physicalWeapons().filter(weapon => 'source' in weapon).length).toBe(8);

    entity.setEquipment([]);
    addTestEquipment(entity, heatSink, { location: 'CT' });
    expect(entity.mountedWeapons()).toEqual([]);
    expect(entity.rangedWeapons()).toEqual([]);
    expect(entity.physicalWeapons().every(weapon => 'source' in weapon)).toBeTrue();
  });

  it('exposes semantic intrinsic weapons', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(55);

    const attacks = entity.intrinsicWeapons();
    expect(attacks.map(attack => attack.name)).toEqual([
      'Punch', 'Brush Off', 'Punch', 'Brush Off', 'Kick', 'Club/Improvised', 'Charge', 'Push', 'Thrash',
    ]);
    expect(attacks.find(attack => attack.id === 'intrinsic:punch:LA')?.damage).toEqual({
      kind: 'fixed', value: 6,
    });
    expect(attacks.find(attack => attack.id === 'intrinsic:kick')?.hitModifierAdjustment).toBe(0);
    expect(attacks.every(attack => attack.source === 'intrinsic')).toBeTrue();
  });

  it('reacts to actuator, AES, claw, TSM, talon, and jump equipment state', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(55);
    entity.hasLowerArmActuator.set({ left: false, right: true });
    entity.hasHandActuator.set({ left: false, right: true });
    addTestEquipmentWithFlags(entity, ['F_ACTUATOR_ENHANCEMENT_SYSTEM'], { location: 'LA' });
    addTestEquipmentWithFlags(entity, ['F_HAND_WEAPON', 'S_CLAW'], { location: 'RA' });
    addTestEquipmentWithFlags(entity, 'F_TSM', { location: 'CT' });
    addTestEquipmentWithFlags(entity, 'F_TALON', { location: 'LL' });
    addTestEquipmentWithFlags(entity, 'F_TALON', { location: 'RL' });
    addTestEquipmentWithFlags(entity, 'F_JUMP_JET', { location: 'CT' });
    addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: 'CT' });

    const attacks = entity.intrinsicWeapons();
    expect(attacks.find(attack => attack.id === 'intrinsic:punch:LA')).toEqual(
      jasmine.objectContaining({
        damage: { kind: 'fixed', value: 3, boostedValue: 6 },
        hitModifierAdjustment: 2,
      }),
    );
    expect(attacks.some(attack => attack.id === 'intrinsic:punch:RA')).toBeFalse();
    expect(attacks.find(attack => attack.id === 'intrinsic:kick')).toEqual(
      jasmine.objectContaining({
        name: 'Kick [Talons]',
        damage: { kind: 'fixed', value: 17, boostedValue: 34 },
      }),
    );
    expect(attacks.some(attack => attack.kind === 'death-from-above')).toBeTrue();
    expect(entity.jumpMP()).toBe(0);
  });

  it("gives a LAM a 'Mech's punch and kick, and the AirMech Ram", () => {
    const entity = new LamEntity();
    entity.setTonnage(55);

    expect(entity.intrinsicWeapons().find(attack => attack.kind === 'kick')?.damage).toEqual({ kind: 'fixed', value: 11 });
    expect(entity.intrinsicWeapons().find(attack => attack.kind === 'punch')?.damage).toEqual({ kind: 'fixed', value: 6 });
    expect(entity.intrinsicWeapons().some(attack => attack.kind === 'airmek-ram')).toBeTrue();
  });

  it('requires talons in every leg before advertising talon attacks', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(55);
    addTestEquipmentWithFlags(entity, 'F_TALON', { location: 'LL' });

    expect(entity.intrinsicWeapons().find(attack => attack.kind === 'kick')?.name).toBe('Kick');

    addTestEquipmentWithFlags(entity, 'F_TALON', { location: 'RL' });
    expect(entity.intrinsicWeapons().find(attack => attack.kind === 'kick')?.name).toBe('Kick [Talons]');
  });
});

describe('MekEntity integral heat sinks', () => {
  it('derives reactive intrinsic sink capabilities from total and mounted sinks', () => {
    const entity = new BipedMekEntity();
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 250, techBase: 'IS' }));
    const singleHeatSink = new MiscEquipment({
      id: 'Heat Sink', name: 'Heat Sink', type: 'misc', flags: ['F_HEAT_SINK'],
      stats: { criticalSlots: 1 },
    });
    entity.configureHeatSinks(singleHeatSink, 10);

    expect(entity.integralHeatSinks()).toEqual({
      count: 10,
      equipment: singleHeatSink,
    });

    const doubleHeatSink = new MiscEquipment({
      id: 'ISDoubleHeatSink',
      name: 'Double Heat Sink',
      type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK'],
      stats: { criticalSlots: 3 },
    });
    entity.configureHeatSinks(doubleHeatSink, 12);

    expect(entity.integralHeatSinks()).toEqual({
      count: 10,
      equipment: doubleHeatSink,
    });
    expect(entity.equipment().filter(mount => mount.allocation.kind !== 'engine').length).toBe(2);
    expect(entity.totalHeatSinks()).toBe(12);
  });

  it('uses the single compact component as the selected integral sink type', () => {
    const entity = new BipedMekEntity();
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 125, techBase: 'IS' }));
    const compactHeatSink = new MiscEquipment({
      id: '1 Compact Heat Sink', name: '1 Compact Heat Sink', type: 'misc',
      flags: ['F_HEAT_SINK', 'F_COMPACT_HEAT_SINK'],
      stats: { criticalSlots: 1 },
    });

    entity.configureHeatSinks(compactHeatSink, 10);

    expect(entity.heatSinkType()).toBe('Compact');
    expect(entity.integralHeatSinks()).toEqual({ count: 10, equipment: compactHeatSink });
  });

  it('rebalances integral heat sinks when the engine changes', () => {
    const entity = new BipedMekEntity();
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 250, techBase: 'IS' }));
    const singleHeatSink = new MiscEquipment({
      id: 'Heat Sink', name: 'Heat Sink', type: 'misc', flags: ['F_HEAT_SINK'],
    });
    entity.configureHeatSinks(singleHeatSink, 10);

    entity.configureEngine(new MountedEngine({ type: 'Fusion', rating: 125, techBase: 'IS' }));

    expect(entity.integralHeatSinks()?.count).toBe(5);
    expect(entity.equipment().filter(mount => mount.allocation.kind === 'unallocated').length).toBe(5);
    expect(entity.totalHeatSinks()).toBe(10);
  });

  it('keeps other-type external sinks through engine and count changes', () => {
    const entity = new BipedMekEntity();
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 300, techBase: 'IS' }));
    const singleHeatSink = new MiscEquipment({
      id: 'Heat Sink', name: 'Heat Sink', type: 'misc', flags: ['F_HEAT_SINK'],
    });
    const prototype = new MiscEquipment({
      id: 'ISDoubleHeatSinkPrototype', name: 'Double Heat Sink Prototype', type: 'misc',
      flags: ['F_IS_DOUBLE_HEAT_SINK_PROTOTYPE'],
    });
    const prototypeMounts = ['LT', 'RT'].map(location => new EntityMountedEquipment({
      mountId: `prototype-${location}`,
      equipmentId: prototype.id,
      equipment: prototype,
      allocation: { kind: 'location', location },
      rearMounted: false,
      turretMounted: false,
      omniPodMounted: false,
      armored: false,
    }));
    entity.heatSinkEquipment.set(singleHeatSink);
    entity.setEquipment(prototypeMounts);
    entity.initializeParsedHeatSinkMounts(18);
    const prototypesInstalled = () => entity.equipment().filter(mount => mount.equipment === prototype);

    entity.configureEngine(new MountedEngine({ type: 'Fusion', rating: 250, techBase: 'IS' }));

    expect(prototypesInstalled()).toEqual(prototypeMounts);
    expect(entity.integralHeatSinks()?.count).toBe(10);
    expect(entity.totalHeatSinks()).toBe(18);

    entity.configureHeatSinks(singleHeatSink, 14);

    expect(prototypesInstalled()).toEqual(prototypeMounts);
    expect(entity.totalHeatSinks()).toBe(14);

    entity.configureHeatSinks(prototype, 14);

    expect(prototypesInstalled().length).toBe(14);
  });

  it('keeps fixed Omni sinks beyond engine capacity separate from pod sinks', () => {
    const entity = new BipedMekEntity();
    entity.omni.set(true);
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 250, techBase: 'Clan' }));
    const doubleHeatSink = new MiscEquipment({
      id: 'CLDoubleHeatSink', name: 'Double Heat Sink', type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK'],
      stats: { criticalSlots: 2 },
      tech: { base: 'Clan' },
    });
    entity.heatSinkEquipment.set(doubleHeatSink);

    entity.initializeParsedHeatSinkMounts(15, 12);

    expect(entity.baseChassisHeatSinks()).toBe(12);
    expect(entity.equipment().filter(mount => mount.omniPodMounted).length).toBe(3);
    expect(entity.integralHeatSinks()).toEqual({ count: 10, equipment: doubleHeatSink });
    expect(entity.equipment().filter(mount => mount.allocation.kind === 'engine').length).toBe(10);
    expect(entity.equipment().filter(mount => mount.allocation.kind !== 'engine').length).toBe(5);
    expect(entity.totalHeatSinks()).toBe(15);

    entity.configureHeatSinks(doubleHeatSink, 18);

    expect(entity.baseChassisHeatSinks()).toBe(12);
    expect(entity.equipment().filter(mount => mount.omniPodMounted).length).toBe(6);
    expect(entity.integralHeatSinks()?.count).toBe(10);
    expect(entity.equipment().filter(mount => mount.allocation.kind !== 'engine').length).toBe(8);
  });

  it('normalizes legacy Omni base-chassis counts below ten to total sinks', () => {
    const entity = new BipedMekEntity();
    entity.omni.set(true);
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 200, techBase: 'Clan' }));
    const doubleHeatSink = new MiscEquipment({
      id: 'CLDoubleHeatSink', name: 'Double Heat Sink', type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK'],
      stats: { criticalSlots: 2 },
      tech: { base: 'Clan' },
    });
    entity.heatSinkEquipment.set(doubleHeatSink);

    entity.initializeParsedHeatSinkMounts(10, 8);

    expect(entity.baseChassisHeatSinks()).toBe(10);
    expect(entity.integralHeatSinks()).toEqual({ count: 8, equipment: doubleHeatSink });
    expect(entity.equipment().filter(mount => mount.allocation.kind === 'unallocated').length).toBe(2);
  });

  it('limits Omni integral mounts to the configured engine base count', () => {
    const entity = new BipedMekEntity();
    entity.omni.set(true);
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 300, techBase: 'Clan' }));
    const doubleHeatSink = new MiscEquipment({
      id: 'CLDoubleHeatSink', name: 'Double Heat Sink', type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK'], tech: { base: 'Clan' },
    });
    entity.heatSinkEquipment.set(doubleHeatSink);

    entity.initializeParsedHeatSinkMounts(15, 10);

    expect(entity.mountedEngine().integralHeatSinkCapacity(false)).toBe(12);
    expect(entity.baseChassisHeatSinks()).toBe(10);
    expect(entity.integralHeatSinks()?.count).toBe(10);
    expect(entity.equipment().filter(mount => mount.allocation.kind === 'unallocated').length).toBe(5);
  });

  it('rejects a compact two-pack as the selected integral sink definition', () => {
    const entity = new BipedMekEntity();
    const compactTwoPack = new MiscEquipment({
      id: '2 Compact Heat Sinks', name: '2 Compact Heat Sinks', type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK', 'F_COMPACT_HEAT_SINK'],
    });

    expect(() => entity.configureHeatSinks(compactTwoPack, 10))
      .toThrowError('Compact heat-sink configuration must use the single-unit equipment definition');
  });

  it('preserves parsed compact two-packs before adding integral sinks', () => {
    const entity = new BipedMekEntity();
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 125, techBase: 'IS' }));
    const compactHeatSink = new MiscEquipment({
      id: '1 Compact Heat Sink', name: '1 Compact Heat Sink', type: 'misc',
      flags: ['F_HEAT_SINK', 'F_COMPACT_HEAT_SINK'],
    });
    const compactTwoPack = new MiscEquipment({
      id: '2 Compact Heat Sinks', name: '2 Compact Heat Sinks', type: 'misc',
      flags: ['F_DOUBLE_HEAT_SINK', 'F_COMPACT_HEAT_SINK'],
    });
    const parsedMount = new EntityMountedEquipment({
      mountId: 'parsed-compact-two-pack',
      equipmentId: compactTwoPack.id,
      equipment: compactTwoPack,
      allocation: { kind: 'location', location: 'CT' },
      rearMounted: false,
      turretMounted: false,
      omniPodMounted: false,
      armored: false,
    });
    entity.heatSinkEquipment.set(compactHeatSink);
    entity.setEquipment([parsedMount]);

    entity.initializeParsedHeatSinkMounts(10);

    expect(entity.equipment()).toContain(parsedMount);
    expect(entity.integralHeatSinks()?.count).toBe(8);
    expect(entity.totalHeatSinks()).toBe(10);
  });

  it('does not expose prototype double sinks as engine-integrated', () => {
    const entity = new BipedMekEntity();
    const prototype = new MiscEquipment({
      id: 'ISDoubleHeatSinkPrototype', name: 'Double Heat Sink Prototype', type: 'misc',
      flags: ['F_IS_DOUBLE_HEAT_SINK_PROTOTYPE'],
    });

    entity.configureHeatSinks(prototype, 10);

    expect(entity.integralHeatSinks()).toBeNull();
  });
});

function addMountsWithFlag(entity: BaseEntity, flag: EquipmentFlag, count: number): void {
  for (let index = 0; index < count; index++) {
    addTestEquipmentWithFlags(entity, flag, { location: 'CT' });
  }
}

function addRatedWeaponMount(entity: BaseEntity, id: string): EntityMountedEquipment {
  return addTestEquipment(entity, new WeaponEquipment({
    id,
    name: id,
    type: 'weapon',
    tech: {
      base: 'IS',
      rating: 'F',
      level: 'Experimental',
      availability: { sl: 'X', sw: 'X', clan: 'X', da: 'X' },
      advancement: {},
    },
    weapon: { damage: 5, ranges: [3, 6, 9, 12] },
  }), { location: 'RA' });
}
