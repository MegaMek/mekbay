// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { BaseEntity } from '../../models/entity/base-entity';
import type { EquipmentRegistry } from '../../models/equipment-lookup';
import { MiscEquipment, WeaponEquipment } from '../../models/equipment.model';
import { MountedArmor, MountedEngine, MountedStructure, getStructureByName } from '../../models/entity/components';
import { resolveArmorEquipment, type EntityType } from '../../models/entity/types';
import { battleArmorSuitMassCapacity } from './construction-family-rules';
import { BipedMekEntity } from '../../models/entity/entities/mek/biped-mek-entity';
import { QuadMekEntity } from '../../models/entity/entities/mek/quad-mek-entity';
import { TripodMekEntity } from '../../models/entity/entities/mek/tripod-mek-entity';
import { AeroSpaceFighterEntity } from '../../models/entity/entities/aero/aero-space-fighter-entity';
import { HandheldWeaponEntity } from '../../models/entity/entities/misc/handheld-weapon-entity';
import { calculateSmallCraftMinimumHeatSinks } from '../../models/entity/utils/weight/small-craft-weight';
import { calculateAdvancedAerospaceMinimumHeatSinks } from '../../models/entity/utils/weight/advanced-aerospace-weight';
import {
  AeroEntity,
  BattleArmorEntity,
  ConvFighterEntity,
  DropShipEntity,
  FixedWingSupportEntity,
  InfantryEntity,
  JumpShipEntity,
  LamEntity,
  LargeSupportTankEntity,
  MekEntity,
  NavalEntity,
  ProtoMekEntity,
  QuadVeeEntity,
  SmallCraftEntity,
  SpaceStationEntity,
  StaticEmplacementEntity,
  SupportNavalEntity,
  SupportTankEntity,
  SupportVtolEntity,
  TankEntity,
  VehicleEntity,
  VtolEntity,
  WarShipEntity,
} from '../../models/entity/entities';

export type ConstructionUnitKind = EntityType | 'Biped' | 'Quad' | 'Tripod' | 'LAM' | 'QuadVee';

export const CONSTRUCTION_UNIT_TYPES: readonly { id: ConstructionUnitKind; label: string }[] = [
  { id: 'Biped', label: 'BattleMek / IndustrialMek' },
  { id: 'Quad', label: 'Quad Mek' },
  { id: 'Tripod', label: 'Tripod Mek' },
  { id: 'LAM', label: 'Land-Air Mek' },
  { id: 'QuadVee', label: 'QuadVee' },
  { id: 'ProtoMek', label: 'ProtoMek' },
  { id: 'Tank', label: 'Combat Vehicle' },
  { id: 'Naval', label: 'Naval Vehicle' },
  { id: 'VTOL', label: 'VTOL' },
  { id: 'SupportTank', label: 'Support Vehicle' },
  { id: 'SupportNaval', label: 'Support Naval Vehicle' },
  { id: 'SupportVTOL', label: 'Support VTOL' },
  { id: 'LargeSupportTank', label: 'Large Support Vehicle' },
  { id: 'Infantry', label: 'Conventional Infantry' },
  { id: 'BattleArmor', label: 'Battle Armor' },
  { id: 'Aero', label: 'Aerospace Fighter' },
  { id: 'ConvFighter', label: 'Conventional Fighter' },
  { id: 'FixedWingSupport', label: 'Fixed-Wing Support' },
  { id: 'SmallCraft', label: 'Small Craft' },
  { id: 'DropShip', label: 'DropShip' },
  { id: 'JumpShip', label: 'JumpShip' },
  { id: 'WarShip', label: 'WarShip' },
  { id: 'SpaceStation', label: 'Space Station' },
  { id: 'HandheldWeapon', label: 'Handheld Weapon' },
  { id: 'BuildingEntity', label: 'Building' },
  { id: 'MobileStructure', label: 'Mobile Structure' },
];

/** Creates a new design, using the same family classes as native source loading. */
export function createConstructionEntity(kind: ConstructionUnitKind, registry: EquipmentRegistry): BaseEntity {
  let entity: BaseEntity;
  switch (kind) {
    case 'Mek':
    case 'Biped':
      entity = new BipedMekEntity(registry);
      break;
    case 'Quad':
      entity = new QuadMekEntity(registry);
      break;
    case 'Tripod':
      entity = new TripodMekEntity(registry);
      break;
    case 'LAM':
      entity = new LamEntity(registry);
      break;
    case 'QuadVee':
      entity = new QuadVeeEntity(registry);
      break;
    case 'ProtoMek':
      entity = new ProtoMekEntity(registry);
      break;
    case 'Tank':
      entity = new TankEntity(registry);
      break;
    case 'Naval':
      entity = new NavalEntity(registry);
      break;
    case 'VTOL':
      entity = new VtolEntity(registry);
      break;
    case 'SupportTank':
      entity = new SupportTankEntity(registry);
      break;
    case 'SupportNaval':
      entity = new SupportNavalEntity(registry);
      break;
    case 'SupportVTOL':
      entity = new SupportVtolEntity(registry);
      break;
    case 'LargeSupportTank':
      entity = new LargeSupportTankEntity(registry);
      break;
    case 'Infantry':
      entity = new InfantryEntity(registry);
      break;
    case 'BattleArmor':
      entity = new BattleArmorEntity(registry);
      break;
    case 'Aero':
      entity = new AeroSpaceFighterEntity(registry);
      break;
    case 'ConvFighter':
      entity = new ConvFighterEntity(registry);
      break;
    case 'FixedWingSupport':
      entity = new FixedWingSupportEntity(registry);
      break;
    case 'SmallCraft':
      entity = new SmallCraftEntity(registry);
      break;
    case 'DropShip':
      entity = new DropShipEntity(registry);
      break;
    case 'JumpShip':
      entity = new JumpShipEntity(registry);
      break;
    case 'WarShip':
      entity = new WarShipEntity(registry);
      break;
    case 'SpaceStation':
      entity = new SpaceStationEntity(registry);
      break;
    case 'HandheldWeapon':
      entity = new HandheldWeaponEntity(registry);
      break;
    case 'BuildingEntity':
      entity = new StaticEmplacementEntity(registry);
      break;
    case 'MobileStructure':
      entity = new StaticEmplacementEntity(registry, 'MobileStructure');
      break;
  }
  // MegaMekLab BMMainUI: Tripods and QuadVees start in their own cockpit, and QuadVees are Clan designs.
  if (entity instanceof TripodMekEntity) entity.cockpitType.set('Tripod');
  if (entity instanceof QuadVeeEntity) {
    entity.techBase.set('Clan');
    entity.cockpitType.set('QuadVee');
  }
  entity.chassis.set('New Design');
  entity.model.set('Custom');
  entity.year.set(3151);
  entity.setTonnage(
    entity instanceof JumpShipEntity
      ? 100000
      : entity instanceof DropShipEntity
        ? 2000
        : entity instanceof SmallCraftEntity
          ? 100
          : entity instanceof ProtoMekEntity
            ? 5
            : entity instanceof HandheldWeaponEntity
              ? 1
              : 50,
  );

  if (entity instanceof NavalEntity || entity instanceof SupportNavalEntity) entity.motiveType.set('Naval');
  if (entity instanceof VtolEntity || entity instanceof SupportVtolEntity) entity.motiveType.set('VTOL');
  if (entity instanceof MekEntity || entity instanceof VehicleEntity || entity instanceof AeroEntity) {
    entity.originalWalkMP.set(4);
    // A vehicle's rating also depends on the suspension factor of its movement system.
    const rating = entity instanceof VehicleEntity ? entity.calculateEngineRating('Fusion')
      : entity.entityType === 'Aero' ? 100 : 200;
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating, techBase: entity.techBase() }));
  }
  if (entity instanceof MekEntity) {
    const structure = getStructureByName('Standard', entity.techBase(), registry);
    if (structure)
      entity.setUniformStructure(
        new MountedStructure({ structure, tonnage: entity.tonnage(), techBase: entity.techBase() }),
      );
    const sink = registry.findForTechBase('Heat Sink', entity.techBase());
    if (sink instanceof MiscEquipment) entity.configureHeatSinks(sink, 10);
    // MegaMek TestMek: a LAM needs at least three jump MP.
    const jumpJet = entity instanceof LamEntity ? registry.equipment['Jump Jet'] : undefined;
    if (jumpJet) for (let count = 0; count < 3; count++) entity.addEquipment({ equipmentId: jumpJet.id, equipment: jumpJet,
      allocation: { kind: 'unallocated' }, rearMounted: false, turretMounted: false, omniPodMounted: false, armored: false });
    const legsFirst = [...entity.locationOrder].sort(
      (a, b) => Number(entity.locationIsLeg(b)) - Number(entity.locationIsLeg(a)),
    );
    const jumpJetLocations = legsFirst.filter((location) => entity.locationIsLeg(location) || ['LT', 'RT', 'CT'].includes(location));
    for (const mount of entity.equipment().filter((mount) => mount.allocation.kind === 'unallocated')) {
      const locations = mount.equipment === jumpJet ? jumpJetLocations : legsFirst;
      for (const [locationIndex, location] of locations.entries()) {
        const slots = entity.criticalSlotGrid().get(location) ?? [];
        const maxSlots = entity.criticalSlotCapacity(location);
        const index = slots.slice(0, maxSlots).findIndex((slot) => slot.type === 'empty');
        if (index < 0) continue;
        entity.moveEquipment(mount, location, [{ location, slotIndex: index }]);
        // Give the next location priority for the next single-slot item.
        locations.push(...locations.splice(locationIndex, 1));
        break;
      }
    }
  }
  if (entity instanceof AeroEntity) {
    entity.heatSinkCount.set(10);
    entity.structuralIntegrity.set(entity instanceof JumpShipEntity ? 1 : 4);
    if (!(entity instanceof SmallCraftEntity || entity instanceof JumpShipEntity)) entity.autoSetStructuralIntegrity();
    entity.fuel.set(400);
  }
  if (entity instanceof WarShipEntity) {
    entity.driveCoreType.set('Compact');
    entity.structuralIntegrity.set(6);
  }
  if (entity instanceof JumpShipEntity && !(entity instanceof WarShipEntity)) entity.originalWalkMP.set(0);
  if (entity instanceof SmallCraftEntity || entity instanceof JumpShipEntity) {
    const crew =
      entity instanceof JumpShipEntity
        ? ['WarShip', 'SpaceStation'].includes(entity.entityType)
          ? 45 + Math.ceil(entity.tonnage() / 5000)
          : 6 + Math.ceil(entity.tonnage() / 20000)
        : 3 + (entity instanceof DropShipEntity ? Math.ceil(entity.tonnage() / 5000) : 0);
    entity.crew.set(crew);
    entity.officers.set(Math.ceil(crew / (entity instanceof JumpShipEntity ? 6 : 5)));
    entity.heatSinkCount.set(
      Math.max(
        10,
        entity instanceof JumpShipEntity
          ? calculateAdvancedAerospaceMinimumHeatSinks(entity)
          : calculateSmallCraftMinimumHeatSinks(entity),
      ),
    );
    entity.transporters.set([
      {
        id: 'crew-quarters-1',
        kind: 'bay',
        configuration: { type: 'crew-quarters' },
        capacity: crew,
        constructionWeight: crew * 7,
        doors: 0,
        bayNumber: 1,
        omni: false,
      },
    ]);
  }
  if (entity instanceof SpaceStationEntity) {
    entity.motiveType.set('Station Keeping');
    entity.originalWalkMP.set(0);
  }
  if (entity instanceof ProtoMekEntity) {
    entity.techBase.set('Clan');
    entity.originalWalkMP.set(4);
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 30, techBase: 'Clan' }));
  }
  // MegaMekLab createNewUnit armor: BAR 2 at rating D (SVMainUI), ProtoMek standard (PMMainUI),
  // aerospace for small craft and capital ships (DSMainUI, WSMainUI).
  const defaultArmor = entity.isSupportVehicle() ? 'SV_BAR_2'
    : entity instanceof ProtoMekEntity ? 'STANDARD_PROTOMEK'
      : entity instanceof SmallCraftEntity || entity instanceof JumpShipEntity ? 'AEROSPACE' : null;
  const armor = defaultArmor && resolveArmorEquipment(defaultArmor, entity.techBase() === 'Clan', registry);
  if (armor) entity.setUniformArmor(new MountedArmor({ armor, techRating: entity.isSupportVehicle() ? 'D' : null }));
  if (armor && entity.isSupportVehicle()) entity.barRating.set(2);
  if (entity instanceof InfantryEntity) {
    entity.squadSize.set(7);
    entity.squadCount.set(4);
    // MegaMekLab CIMainUI arms a new platoon with assault rifles.
    const rifle = registry.equipment['InfantryAssaultRifle'];
    if (rifle instanceof WeaponEquipment && rifle.isInfantryWeapon()) entity.setPlatoonWeapon('primary', rifle);
  }
  if (entity instanceof BattleArmorEntity) {
    entity.squadSize.set(4);
    entity.motiveType.set('Leg');
    entity.originalWalkMP.set(1);
  }
  if (entity instanceof StaticEmplacementEntity) {
    entity.buildingClass.set(0);
    entity.buildingType.set(2);
    entity.constructionFactor.set(40);
    entity.height.set(1);
    if (entity.isMobile()) {
      entity.coordinates.set([
        { q: 0, r: 0 },
        { q: 1, r: 0 },
      ]);
      entity.motiveType.set('Tracked');
      entity.originalWalkMP.set(1);
      entity.rulesLevel.set(3);
    }
  }
  entity.armorValues.set(
    new Map(
      (entity instanceof BattleArmorEntity ? ['Squad'] : entity.armorLocations).map((location) => [
        location,
        { front: 0, rear: 0 },
      ]),
    ),
  );
  entity.raiseRulesLevelToRequirement();
  return entity;
}

/** Installed mass can be unresolved while editing variable-size equipment. */
export function getConstructionMass(entity: BaseEntity): number | null {
  // Unresolved variable-size equipment is a normal intermediate design state.
  try {
    const mass = entity.loadoutTonnage();
    return Number.isFinite(mass) ? mass : null;
  } catch {
    return null;
  }
}

export function getConstructionMassCapacity(entity: BaseEntity): number {
  if (entity instanceof BattleArmorEntity) {
    return battleArmorSuitMassCapacity(entity) * entity.trooperCount();
  }
  return entity.tonnage();
}
