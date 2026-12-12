// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Signal, computed, signal } from '@angular/core';
import { LargeAeroEntity } from '../aero/large-aero-entity';
import {
  AeroDesignType,
  CAPITAL_SHIP_WEIGHT_LIMITS,
  DriveCoreType,
  EntityType,
  EntityValidationMessage,
  LARGE_CRAFT_LOCATIONS,
  resolveWeightClass,
  WeightClass,
  type EntityDamageLocation,
  type EntityFeature,
  locationArmor,
} from '../../types';
import type { UnitSubtype } from '../../types';
import type { TechRatingSource } from '../../types';
import { getJumpshipConstructionTech } from '../../components';
import { capitalCraftArmorPointsPerTon } from '../../utils/large-craft-armor';
import { MiscEquipment } from '../../../equipment.model';
import {
  isPrintableLargeCraftMisc,
  largeCraftMiscFeatureName,
} from '../../utils/large-craft-features';

// ============================================================================
// JumpShip equipment location tags
// ============================================================================

const JUMPSHIP_EQUIP_LOCS = [
  'Nose', 'FLS', 'FRS', 'ALS', 'ARS', 'Aft', 'Hull',
] as const;

// ============================================================================
// JumpShipEntity - KF-drive capital ships
// ============================================================================

export class JumpShipEntity extends LargeAeroEntity {
  override readonly entityType: EntityType = 'JumpShip';

  override componentLocationOrder(): readonly string[] {
    return ['Nose', 'FLS', 'FRS', 'Aft', 'ALS', 'ARS', 'Hull'];
  }

  override componentLocationLabel(location: string): string {
    return location === 'Hull' ? 'HULL' : super.componentLocationLabel(location);
  }

  override damageLocations(): readonly EntityDamageLocation[] {
    const locations = super.damageLocations().map(location => location.code === 'SI'
      ? { ...location, sheetCode: this.entityType === 'WarShip' ? 'SI' : undefined }
      : location);
    if (this.driveCoreType() !== 'None') {
      locations.push({
        code: 'KF',
        sheetCode: 'KF',
        internalPoints: this.kfIntegrity(),
        armor: locationArmor(0),
      });
    }
    if (this.sailWeight() > 0) {
      locations.push({
        code: 'SAIL',
        sheetCode: 'SAIL',
        internalPoints: this.sailIntegrity(),
        armor: locationArmor(0),
      });
    }
    const dockingCollars = this.dockingCollarCount();
    if (dockingCollars > 0) {
      locations.push({
        code: 'DC',
        sheetCode: 'DC',
        internalPoints: dockingCollars,
        armor: locationArmor(0),
      });
    }
    return locations;
  }

  override unitSubtype(): UnitSubtype {
    return this.withOmniSubtype('JumpShip');
  }

  protected override computeAeroFeatures(): readonly EntityFeature[] {
    const features = [...super.computeAeroFeatures()];
    if (this.lithiumFusion()) features.push('LF Battery');
    return features;
  }

  protected override computeEntityFeatures(): readonly EntityFeature[] {
    const features = new Set<EntityFeature>(this.computeAeroFeatures());
    for (const mount of this.equipment()) {
      const equipment = mount.equipment;
      if (!(equipment instanceof MiscEquipment) || !isPrintableLargeCraftMisc(equipment)) continue;
      features.add(largeCraftMiscFeatureName(equipment, mount.size ?? 1));
    }
    for (const feature of this.computeTransportFeatures()) features.add(feature);
    return [...features];
  }

  override entityTechAdvancements(): readonly TechRatingSource[] {
    return [getJumpshipConstructionTech(this.driveCoreType() === 'Primitive')];
  }

  protected override supportsWeaponBays(): boolean {
    return true;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  SIGNALS
  // ═══════════════════════════════════════════════════════════════════════════

  // ── JumpShip specifics ──
  designType = signal<AeroDesignType>('Civilian');
  driveCoreType = signal<DriveCoreType>('Standard');
  sail = signal<boolean>(true);
  jumpRange = signal<number>(30);
  gravDecks = signal<number[]>([]);
  lithiumFusion = signal<boolean>(false);
  hpg = signal<boolean>(false);

  // ── Crew ──
  crew = signal<number>(0);
  officers = signal<number>(0);
  gunners = signal<number>(0);
  passengers = signal<number>(0);
  marines = signal<number>(0);
  battleArmor = signal<number>(0);
  lifeboats = signal<number>(0);
  escapePods = signal<number>(0);

  jumpDriveWeight = computed(() => {
    const driveCorePercent: Readonly<Record<DriveCoreType, number>> = {
      'Standard': 0.95,
      'Compact': 0.4525,
      'Subcompact': 0.5,
      'None': 0,
      'Primitive': 0.05 + 0.03 * this.jumpRange(),
    };
    const coreType = this.entityType === 'SpaceStation' ? 'None' : this.driveCoreType();
    return Math.ceil(this.tonnage() * driveCorePercent[coreType]);
  });

  // SO:AA pp. 136–137 and IO:AE pp. 123–124. Both integrity and cost use whole tons of sail.
  readonly sailWeight = computed(() => {
    if (!this.sail()) return 0;
    const tons = this.tonnage();
    const primitive = this.driveCoreType() === 'Primitive';
    if (primitive) {
      const year = this.effectiveOriginalBuildYear();
      if (year < 2200) return 0;
      if (year < 2230) return 300 + Math.ceil(tons / 2000);
      if (year < 2260) return 150 + Math.ceil(tons / 4000);
      if (year < 2300) return 75 + Math.ceil(tons / 8000);
    }
    const divisor = primitive || this.entityType === 'WarShip' ? 20000 : 7500;
    return 30 + Math.ceil(tons / divisor);
  });

  sailIntegrity = computed(() => this.sailWeight() ? 1 + Math.ceil(this.sailWeight() / 20) : 0);

  kfIntegrity = computed(() => this.entityType === 'WarShip'
    ? Math.ceil(2 + this.jumpDriveWeight() / 25000)
    : Math.ceil(1.2 + this.jumpDriveWeight() / 60000));

  protected override computeMaximumArmorPoints(): number {
    const mountedArmor = this.uniformArmor();
    const pointsPerTon = mountedArmor
      ? capitalCraftArmorPointsPerTon(this.tonnage(), mountedArmor.armor)
      : 16;

    let maximumArmorWeight: number;
    if (this.entityType === 'WarShip') {
      maximumArmorWeight = this.structuralIntegrity() * this.tonnage() / 50000;
    } else if (this.entityType === 'SpaceStation') {
      maximumArmorWeight = this.structuralIntegrity() * this.tonnage() / 300 + 60;
    } else {
      maximumArmorWeight = this.structuralIntegrity() * this.tonnage() / 1800;
    }
    maximumArmorWeight = Math.floor(maximumArmorWeight * 2) / 2;

    const siBonus = Math.round(this.structuralIntegrity() / 10) * 6;
    const baseArmor = Math.floor(pointsPerTon * maximumArmorWeight + siBonus);
    return this.driveCoreType() === 'Primitive'
      ? Math.floor(baseArmor * 0.66)
      : baseArmor;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  LOCATION OVERRIDES
  // ═══════════════════════════════════════════════════════════════════════════

  get locationOrder(): readonly string[] {
    return LARGE_CRAFT_LOCATIONS;
  }

  get equipLocations(): readonly string[] {
    return [...JUMPSHIP_EQUIP_LOCS];
  }

  get validLocations(): ReadonlySet<string> {
    return new Set([...LARGE_CRAFT_LOCATIONS, 'Hull']);
  }

  override hasRearArmor(_loc: string): boolean {
    return false;
  }

  protected override computeWeightClass(): WeightClass {
    return resolveWeightClass(this.tonnage(), CAPITAL_SHIP_WEIGHT_LIMITS);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  //  ABSTRACT IMPLEMENTATIONS
  // ═══════════════════════════════════════════════════════════════════════════

  protected override computeExpectedEngineRating(): number | null {
    return null; // JumpShips use KF drives, not standard engines
  }

  protected override computeStructureValues(_tonnage: number): Map<string, number> {
    const values = new Map<string, number>();
    const si = this.structuralIntegrity();
    for (const loc of this.locationOrder) {
      values.set(loc, si);
    }
    return values;
  }

  protected override computeMaxArmor(
    _structureValues: Map<string, number>,
  ): Map<string, number> {
    return new Map(this.armorLocations.map(loc => [loc, this.maximumArmorPoints()]));
  }

  // ── Validation ────────────────────────────────────────────────────────

  protected override typeSpecificValidation: Signal<EntityValidationMessage[]> = computed(() => {
    const msgs: EntityValidationMessage[] = [];

    if (this.structuralIntegrity() <= 0) {
      msgs.push({
        severity: 'warning', category: 'structure', code: 'JS_NO_SI',
        message: 'JumpShip has no structural integrity',
      });
    }

    return msgs;
  });
}
