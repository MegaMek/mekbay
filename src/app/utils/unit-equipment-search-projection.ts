// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ArmorEquipment, formatEquipmentName, StructureEquipment } from '../models/equipment.model';
import { isMobileHpgEquipment } from '../models/aerospace-support-equipment.model';
import { isVstolEquipment } from '../models/chassis-equipment.model';
import type { BaseEntity } from '../models/entity/base-entity';
import { AeroEntity } from '../models/entity/entities/aero/aero-entity';
import { BattleArmorEntity } from '../models/entity/entities/infantry/battle-armor-entity';
import { InfantryEntity } from '../models/entity/entities/infantry/infantry-entity';
import { FULL_HEAD_EJECTION_SYSTEM, MekEntity, RISC_HEAT_SINK_OVERRIDE_KIT } from '../models/entity/entities/mek/mek-entity';
import { VehicleEntity } from '../models/entity/entities/vehicle/vehicle-entity';
import { calculateHeatNeutralRequirement, calculatePowerAmplifierWeight } from '../models/entity/utils/cost/common';
import { ProtoMekEntity } from '../models/entity/entities/protomek/protomek-entity';
import { StaticEmplacementEntity } from '../models/entity/entities/misc/static-emplacement-entity';
import { MOBILE_POWER_SYSTEMS } from '../models/entity/entities/misc/mobile-structure-rules';
import { buildingHexKey } from '../models/entity/types/building';
import { calculateMekPowerAmplifierWeight } from '../models/entity/utils/weight/mek-weight';
import { JumpShipEntity } from '../models/entity/entities/largecraft/jumpship-entity';
import { SmallCraftEntity } from '../models/entity/entities/aero/small-craft-entity';
import { DropShipEntity } from '../models/entity/entities/aero/dropship-entity';
import { SpaceStationEntity } from '../models/entity/entities/largecraft/space-station-entity';
import { BATTLE_ARMOR_PROPULSION_EQUIPMENT, parseBattleArmorTurret } from '../models/battle-armor-equipment.model';
import { countComponentNames, type UnitEquipmentSearchFacts, type UnitSummary } from '../models/unit-summary.model';
import { withMaterialSuffix } from './unit-component-metadata-builder';

/** The sheet groups slots and fire groups. Equipment searches count installed items. */
export function projectEquipmentSearch(entity: BaseEntity, summary: UnitSummary): UnitEquipmentSearchFacts | undefined {
  const rows = countComponentNames(summary.comp);
  const installed = new Map<string, number>();
  const aliases: Record<string, string> = {};
  let suitPropulsion: string | undefined;
  for (const mount of entity.equipment()) {
    const item = mount.equipment;
    if (!item || item.isInternalRepresentation || item instanceof ArmorEquipment || item instanceof StructureEquipment) continue;
    const name = formatEquipmentName(item);
    if (isVstolEquipment(item)) aliases['VSTOL Equipment'] = name;
    let quantity = 1;
    if (entity instanceof InfantryEntity && mount.platoonWeapon) {
      quantity = entity.platoonWeaponTroopers(mount.platoonWeapon);
    } else if (entity instanceof BattleArmorEntity && mount.location === 'None'
        && Object.values(BATTLE_ARMOR_PROPULSION_EQUIPMENT).includes(item.id)) {
      // Some BLKs repeat the same slotless marker. Movement specifies one system per equipped suit.
      if (item.id === BATTLE_ARMOR_PROPULSION_EQUIPMENT[entity.motiveType()]) suitPropulsion = name;
      quantity = 0;
    } else if (entity instanceof BattleArmorEntity && !mount.isSSWM && mount.location === 'Squad') {
      quantity = entity.trooperCount();
    }
    installed.set(name, (installed.get(name) ?? 0) + quantity);
  }

  // A system represented by a mount, a summary row and/or a construction setting is installed once.
  function include(name: string, quantity = 1): void {
    if (quantity > 0) installed.set(name, Math.max(installed.get(name) ?? 0, quantity));
  }
  if (entity instanceof BattleArmorEntity) {
    const suits = entity.trooperCount();
    if (entity.propulsionMP() > 0 && suitPropulsion) include(suitPropulsion, suits);
    const turret = parseBattleArmorTurret(entity.turretConfig());
    if (turret && turret.slots > 0) {
      const name = turret.configurable ? 'Configurable Turret Mount' : 'Standard Turret Mount';
      include(name, suits);
      aliases['Turret'] = name;
    }
    // TechManual p. 256. A Clan industrial exoskeleton may omit its integral HarJel.
    if (entity.techBase() === 'Clan'
        && (entity.isExoskeleton() ? !entity.clanExoWithoutHarJel() : entity.weightClass() !== 'Ultra Light')) {
      include('HarJel', suits);
    }
  }
  for (const item of entity.implicitSystemEquipment()) {
    if (!rows.has(item.shortName)) include(item.shortName);
  }
  if (entity instanceof MekEntity) {
    const automatic = entity.automaticClanCaseLocations().size;
    if (automatic) {
      const name = entity.getEquipmentRegistry().findForTechBase('CLCASE', 'Clan')?.shortName;
      if (name) installed.set(name, (installed.get(name) ?? 0) + automatic);
    }
    for (const name of [FULL_HEAD_EJECTION_SYSTEM, RISC_HEAT_SINK_OVERRIDE_KIT]) {
      if (summary.features.includes(name)) include(name);
    }
  }
  const fighter = entity.entityType === 'Aero' || entity.entityType === 'ConvFighter';
  if ((entity instanceof VehicleEntity || fighter || entity.entityType === 'FixedWingSupport')
      && entity.automaticClanCaseLocations().size) include('CASE');
  if (entity instanceof AeroEntity && fighter) {
    const cockpit = entity.cockpitType();
    include(cockpit === 'Command Console' ? cockpit : cockpit + ' Cockpit');
  }
  if (!aliases['VSTOL Equipment'] && summary.features.includes('VSTOL Equipment')) include('VSTOL Equipment');
  if (entity instanceof ProtoMekEntity && entity.interfaceCockpit()) include('Interface Cockpit');
  if (entity instanceof JumpShipEntity) {
    if (entity.lithiumFusion()) include('Lithium-Fusion Battery');
    if (installed.has('Lithium-Fusion Battery')) aliases['LF Battery'] = 'Lithium-Fusion Battery';
    if (entity.hpg() && !entity.equipment().some(mount => isMobileHpgEquipment(mount.equipment))) include('Mobile HPG');
    if (installed.has('Mobile HPG')) aliases['Hyperpulse Generator'] = 'Mobile HPG';
    if (entity.sail()) aliases['Jump Sail'] = 'Solar Sail';
    if (entity.entityType !== 'SpaceStation' && entity.driveCoreType() !== 'None') {
      const name = entity.driveCoreType() + ' K-F Drive Core';
      include(name);
      aliases['K-F Drive Core'] = name;
    }
  }
  if (entity instanceof SpaceStationEntity && entity.hasKFAdapter()) include('K-F Adapter');
  if (entity instanceof SmallCraftEntity) {
    // TechManual p. 180 specifies fusion propulsion for Small Craft and DropShips.
    include('Fusion Engine');
    include('Lifeboat', entity.lifeboats());
    include('Escape Pod', entity.escapePods());
  }
  if (entity instanceof DropShipEntity && entity.hasDockingCollar()) {
    include('Docking Collar');
    include('K-F Boom');
  }
  if (entity instanceof VehicleEntity && entity.hasTurret()) include('Turret', entity.hasDualTurret() ? 2 : 1);
  if (entity instanceof StaticEmplacementEntity) {
    if (entity.isMobile()) include(MOBILE_POWER_SYSTEMS[entity.mobilePowerSystem()].label + ' Engine');
    const roofTurrets = new Set<string>();
    for (const mount of entity.equipment()) {
      if (mount.turretType !== 'sponson') continue;
      for (const position of entity.equipmentPositions(mount)) roofTurrets.add(buildingHexKey(position.hex));
    }
    if (roofTurrets.size) {
      include('Roof Turret', roofTurrets.size);
      aliases['Turret'] = 'Roof Turret';
    }
  }
  const cooling = constructionHeatSinks(entity);
  if (cooling) include(cooling.name, cooling.count);
  if (hasPowerAmplifier(entity)) include('Power Amplifier');

  if (!(entity instanceof InfantryEntity) && !summary.armor
      && !Array.from(entity.armorValues().values()).some(location => location.front > 0 || location.rear > 0)) {
    const uniform = entity.uniformArmor()?.armor;
    if (entity.hasPatchworkArmor()) installed.set('Patchwork Armor', 0);
    else if (uniform) installed.set(withMaterialSuffix(uniform.shortName, 'Armor'), 0);
  } else if (entity.hasPatchworkArmor()) {
    for (const [location, armor] of entity.armorByLocation()) {
      if (entity.getArmorValue(location) + entity.getArmorValue(location, 'rear') > 0) {
        include(withMaterialSuffix(armor.armor.shortName, 'Armor'));
      }
    }
  } else if (summary.armorType) {
    const armor = entity.uniformArmor()?.armor;
    const kit = entity instanceof InfantryEntity ? entity.armorKit() : null;
    const label = withMaterialSuffix(summary.armorType, 'Armor');
    const canonical = kit?.shortName ?? (armor ? withMaterialSuffix(armor.shortName, 'Armor') : undefined);
    if (canonical && canonical !== label) aliases[label] = canonical;
    else if (!canonical && entity instanceof InfantryEntity) include(label);
  }
  if (summary.hybridLayout) {
    include('Hybrid Structure');
    for (const material of entity.structureByLocation().values()) {
      include(withMaterialSuffix(material.structure.shortName, 'Structure'));
    }
  }
  const changes = [...installed].filter(([name, quantity]) => quantity !== (rows.get(name) ?? 0));
  const facts: UnitEquipmentSearchFacts = {};
  if (changes.length) facts.counts = Object.fromEntries(changes);
  if (Object.keys(aliases).length) facts.aliases = aliases;
  return facts.counts || facts.aliases ? facts : undefined;
}

/** Bulk installations have no individual mounts. A vehicle engine's included sinks are physical sinks. */
function constructionHeatSinks(entity: BaseEntity): { name: string; count: number } | undefined {
  if (entity instanceof AeroEntity && !entity.isSupportVehicle()) {
    const name = { Single: 'Heat Sink', Double: 'Double Heat Sink', Compact: '1 Compact Heat Sink', Laser: 'Laser Heat Sink' };
    return { name: name[entity.heatSinkType()], count: entity.heatSinkCount() };
  }
  if (entity.isSupportVehicle()) {
    return { name: 'Heat Sink', count: entity.weightClass() === 'Small Support' ? 0 : calculateHeatNeutralRequirement(entity) };
  }
  if (entity instanceof VehicleEntity) {
    const engine = entity.mountedEngine();
    const included = engine.installed ? engine.weightFreeHeatSinks : 0;
    return { name: 'Heat Sink', count: Math.max(included, calculateHeatNeutralRequirement(entity)) };
  }
  if (entity instanceof ProtoMekEntity || entity.entityType === 'HandheldWeapon') {
    return { name: entity instanceof ProtoMekEntity ? 'ProtoMech Heat Sink' : 'Heat Sink', count: calculateHeatNeutralRequirement(entity) };
  }
  return undefined;
}

function hasPowerAmplifier(entity: BaseEntity): boolean {
  if (entity instanceof MekEntity) return calculateMekPowerAmplifierWeight(entity) > 0;
  if (entity instanceof StaticEmplacementEntity) {
    return entity.equipment().every(mount => mount.equipment && mount.getTonnage(entity) !== undefined)
      && entity.hexLoads().some(hex => hex.powerAmplifiers > 0);
  }
  return (entity instanceof VehicleEntity || entity.isSupportVehicle() || entity.entityType === 'ConvFighter')
    && calculatePowerAmplifierWeight(entity) > 0;
}
