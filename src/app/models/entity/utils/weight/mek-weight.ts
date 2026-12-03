// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import {
  AmmoEquipment,
  ArmorEquipment,
  MiscEquipment,
  StructureEquipment,
  WeaponEquipment,
} from '../../../equipment.model';
import type { MekEntity } from '../../entities/mek/mek-entity';
import { STRUCTURE_TYPE } from '../../types/structure';
import { getBayConstructionWeight, isQuartersBay } from '../../bays/bay-definitions';
import { ceilToHalfTon, ceilToWholeTon } from './weight-rounding';
import { flamerRequiresPower } from '../../../flamer-mode.model';
import { isPpcCapacitorEquipment, isPpcEquipment } from '../../../ppc-capacitor.model';
import { isConstructionSystemEquipment } from '../../../construction-equipment.model';

export interface MekWeightBreakdown {
  readonly engine: number;
  readonly structure: number;
  readonly cockpit: number;
  readonly gyro: number;
  readonly heatSinks: number;
  readonly armor: number;
  readonly conversion: number;
  readonly equipment: number;
  readonly powerAmplifiers: number;
  readonly carryingSpace: number;
  readonly armoredComponents: number;
  readonly exact: number;
  readonly rounded: number;
}

const STRUCTURE_DIVISORS: Readonly<Record<number, { normal: number; superHeavy: number }>> = {
  [STRUCTURE_TYPE.STANDARD]: { normal: 10, superHeavy: 5 },
  [STRUCTURE_TYPE.INDUSTRIAL]: { normal: 5, superHeavy: 2.5 },
  [STRUCTURE_TYPE.ENDO_STEEL]: { normal: 20, superHeavy: 10 },
  [STRUCTURE_TYPE.ENDO_STEEL_PROTOTYPE]: { normal: 20, superHeavy: 20 },
  [STRUCTURE_TYPE.REINFORCED]: { normal: 5, superHeavy: 5 },
  [STRUCTURE_TYPE.COMPOSITE]: { normal: 20, superHeavy: 20 },
  [STRUCTURE_TYPE.ENDO_COMPOSITE]: { normal: 10 / 0.75, superHeavy: 10 / 1.5 },
};

const HYBRID_STRUCTURE_FRACTIONS: Readonly<Record<string, number>> = {
  HD: 0.05,
  CT: 0.25,
  RT: 0.15,
  LT: 0.15,
  RA: 0.1,
  LA: 0.1,
  RL: 0.1,
  LL: 0.1,
  FRL: 0.1,
  FLL: 0.1,
  RRL: 0.1,
  RLL: 0.1,
};

export function calculateMekEffectiveTonnage(entity: MekEntity): number {
  return calculateMekWeightBreakdown(entity).rounded;
}

export function calculateMekWeightBreakdown(entity: MekEntity): MekWeightBreakdown {
  const engine = entity.mountedEngine().installed ? entity.mountedEngine().getWeight() : 0;
  const structure = calculateMekStructureWeight(entity);
  const cockpit = entity.mountedCockpit().weight;
  const gyro = calculateMekGyroWeight(entity);
  const heatSinks = calculateMekHeatSinkWeight(entity);
  const armor = calculateMekArmorWeight(entity);
  const conversion = calculateMekConversionWeight(entity);
  const equipment = calculateMekEquipmentWeight(entity);
  const powerAmplifiers = calculateMekPowerAmplifierWeight(entity);
  const carryingSpace = calculateMekCarryingSpaceWeight(entity);
  const armoredComponents = calculateMekArmoredComponentWeight(entity);
  const exact =
    engine +
    structure +
    cockpit +
    gyro +
    heatSinks +
    armor +
    conversion +
    equipment +
    powerAmplifiers +
    carryingSpace +
    armoredComponents;
  return {
    engine,
    structure,
    cockpit,
    gyro,
    heatSinks,
    armor,
    conversion,
    equipment,
    powerAmplifiers,
    carryingSpace,
    armoredComponents,
    exact,
    rounded: ceilToHalfTon(exact),
  };
}

/** Gyro mass the Mek sizes from its engine rating (TM p. 50, Master Engine Table). */
export function calculateMekGyroWeight(entity: MekEntity, rating = entity.mountedEngine().rating): number {
  return ceilToHalfTon(Math.ceil(rating / 100) * entity.mountedGyro().weightMultiplier);
}

export function calculateMekStructureWeight(entity: MekEntity): number {
  if (!entity.hasHybridStructure()) {
    const structure = entity.structureAt('CT');
    return fullStructureWeight(entity, structure.tonnage, structure.structure.structureTypeId);
  }

  const total = entity.locationOrder.reduce((sum, location) => {
    const fraction = HYBRID_STRUCTURE_FRACTIONS[location] ?? 0;
    if (fraction === 0) return sum;
    const structure = entity.structureAt(location);
    return sum + fullStructureWeight(entity, structure.tonnage, structure.structure.structureTypeId) * fraction;
  }, 0);
  return ceilToHalfTon(total);
}

function fullStructureWeight(entity: MekEntity, tonnage: number, typeId: number): number {
  const divisor = STRUCTURE_DIVISORS[typeId] ?? STRUCTURE_DIVISORS[STRUCTURE_TYPE.STANDARD];
  const tripodMultiplier = entity.motiveType() === 'Tripod' ? 1.1 : 1;
  return ceilToHalfTon((tonnage * tripodMultiplier) / (tonnage > 100 ? divisor.superHeavy : divisor.normal));
}

export function calculateMekArmorWeight(entity: MekEntity): number {
  const raw = [...entity.armorByLocation()].reduce((total, [location, mountedArmor]) => {
    const allocation = entity.armorValues().get(location);
    const points = (allocation?.front ?? 0) + (allocation?.rear ?? 0);
    return total + points / (16 * mountedArmor.armor.pptMultiplier);
  }, 0);
  return ceilToHalfTon(raw);
}

function calculateMekHeatSinkWeight(entity: MekEntity): number {
  const compactTonnage = entity.equipment().reduce((sum, mount) => {
    const equipment = mount.equipment;
    if (!(equipment instanceof MiscEquipment) || !equipment.isCompactHeatSink) return sum;
    return sum + requireMountTonnage(entity, mount);
  }, 0);
  const free = entity.mountedEngine().weightFreeHeatSinks;
  return Math.max(0, compactTonnage > 0 ? compactTonnage - free * 1.5 : entity.heatSinkCount() - free);
}

export function calculateMekConversionWeight(entity: MekEntity): number {
  if (entity.chassisConfig === 'LAM') {
    const lamType =
      'lamType' in entity && typeof entity.lamType === 'function' ? String(entity.lamType()).toLowerCase() : 'standard';
    return ceilToWholeTon(entity.tonnage() * (lamType === 'bimodal' ? 0.15 : 0.1));
  }
  return entity.chassisConfig === 'QuadVee' ? ceilToWholeTon(entity.tonnage() * 0.1) : 0;
}

function calculateMekEquipmentWeight(entity: MekEntity): number {
  return calculateMekEquipmentWeightDetails(entity).reduce((total, entry) => total + entry.tonnage, 0);
}

export function calculateMekEquipmentWeightDetails(entity: MekEntity) {
  return entity.equipment().flatMap((mount) => {
    const equipment = mount.equipment;
    if (!equipment) throw new Error(`Unresolved equipment ${mount.equipmentId} on ${entity.displayName()}`);
    if (equipment instanceof ArmorEquipment || equipment instanceof StructureEquipment) return [];
    if (equipment instanceof MiscEquipment && isConstructionSystemEquipment(equipment)) return [];
    if (equipment instanceof AmmoEquipment && mount.allocation.kind === 'unallocated') return [];
    return [{ mount, tonnage: requireMountTonnage(entity, mount) }];
  });
}

export function calculateMekPowerAmplifierWeight(entity: MekEntity): number {
  const engine = entity.mountedEngine();
  if (engine.installed && !engine.isICE && engine.type() !== 'Fuel Cell') return 0;
  const poweredWeight = entity.equipment().reduce((total, mount) => {
    const equipment = mount.equipment;
    if (!(equipment instanceof WeaponEquipment)) return total;
    const requiresPower =
      equipment.hasFlag('F_LASER') ||
      equipment.hasFlag('F_PLASMA') ||
      equipment.hasFlag('F_PLASMA_MFUK') ||
      isPpcEquipment(equipment) ||
      flamerRequiresPower(equipment);
    if (!requiresPower) return total;
    const capacitor = entity.getLinkingMounts(mount).find(source => isPpcCapacitorEquipment(source.equipment));
    return (
      total +
      requireMountTonnage(entity, mount) +
      (capacitor ? requireMountTonnage(entity, capacitor) : 0)
    );
  }, 0);
  return ceilToHalfTon(poweredWeight / 10);
}

function calculateMekCarryingSpaceWeight(entity: MekEntity): number {
  return entity.transporters().reduce((total, transporter) => {
    if (transporter.kind === 'troop-space') return total + transporter.totalSpace;
    if (transporter.kind !== 'bay' || isQuartersBay(transporter)) return total;
    return total + getBayConstructionWeight(transporter);
  }, 0);
}

function calculateMekArmoredComponentWeight(entity: MekEntity): number {
  let weight = 0;
  let armoredCockpit = false;
  for (const slots of entity.criticalSlotGrid().values()) {
    for (const slot of slots) {
      if (!slot.armored) continue;
      if (slot.type === 'system' && slot.systemType === 'Cockpit') armoredCockpit = true;
      else weight += 0.5;
    }
  }
  return weight + (armoredCockpit ? 1 : 0);
}

function requireMountTonnage(
  entity: MekEntity,
  mount: { equipmentId: string; getTonnage(owner: MekEntity): number | undefined },
): number {
  const tonnage = mount.getTonnage(entity);
  if (tonnage === undefined) {
    throw new Error(`Unable to calculate tonnage for ${mount.equipmentId} on ${entity.displayName()}`);
  }
  return tonnage;
}
