// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import type { AmmoEquipment, AmmoType } from '../equipment.model';
import type { TnTargetUnitType } from '../target-number-calculator.model';

// TO:AR pp. 147, 149, 153 and TO:AUE p. 165. The target editor measures a straight distance on a ground map.
export const GROUND_MAPSHEET_HEXES = 17;
const ARTILLERY_DIRECT_MINIMUM = 7;
const MAPSHEET_SYMBOL = '‡';

export function groundMapsheetsForHexes(hexes: number): number {
  return Math.ceil(hexes / GROUND_MAPSHEET_HEXES);
}

export function formatMapsheetRange(mapsheets: number): string {
  return `${mapsheets}${MAPSHEET_SYMBOL}`;
}

export function isMapsheetRange(text: string | undefined): boolean {
  return text?.endsWith(MAPSHEET_SYMBOL) === true;
}

export function isAirborneFlakTarget(unitType?: TnTargetUnitType, isAirborne = false): boolean {
  return isAirborne && (unitType === 'aero' || unitType === 'vtol-wige');
}

export function mapsheetRangeFootnote(ruleset: CBTRuleset): string {
  const reference =
    ruleset === 'core-2026' ? 'Core p. 182 (Artillery) and p. 63 (To-hit)' : 'Artillery (TO:AR, pp. 147–154)';
  return `${MAPSHEET_SYMBOL} distance in mapsheets. See ${reference}.`;
}

export interface ArtilleryShotRange {
  readonly range: 'short' | 'medium' | 'long';
  readonly mode: 'close' | 'distant' | 'direct' | 'indirect' | 'flak' | 'air-defense';
  readonly outOfRange: boolean;
  readonly rangeModifier: number;
}

const MAPSHEET_WEAPONS = new Set<AmmoType>([
  'ARROW_IV',
  'ARROWIV_PROTO',
  'BA_TUBE',
  'THUMPER',
  'SNIPER',
  'LONG_TOM',
  'LONG_TOM_PRIM',
  'CRUISE_MISSILE',
]);

/** Type F on the TO:AR p. 152 ordnance table. Other weapon families have their own flak rules. */
export function artilleryAmmoFlak(ammo: AmmoEquipment): boolean | undefined {
  if (!MAPSHEET_WEAPONS.has(ammo.ammoType)) return undefined;
  return ammo.ammoType !== 'CRUISE_MISSILE' && (ammo.munitionType.size === 0 || ammo.hasMunitionType('M_STANDARD')
    || ammo.hasMunitionType('M_HIGH_EXPLOSIVE') || ammo.hasMunitionType('M_CLUSTER') || ammo.hasMunitionType('M_ADA'));
}

export class ArtilleryRange {
  private constructor(
    readonly mapsheets: number,
    readonly kind: 'standard' | 'cruise' | 'air-defense',
    readonly canFireFlak = kind !== 'cruise',
    readonly airborneAltitude?: number,
  ) {}

  static fromWeapon(ammoType: AmmoType | undefined, maximum: number | undefined): ArtilleryRange | undefined {
    if (!ammoType || !maximum || !MAPSHEET_WEAPONS.has(ammoType)) return undefined;
    return new ArtilleryRange(maximum, ammoType === 'CRUISE_MISSILE' ? 'cruise' : 'standard');
  }

  // ADA counts the firing sheet, then one and two sheets away (TO:AUE p. 165).
  static readonly airDefense = new ArtilleryRange(3, 'air-defense');

  forAmmo(ammo: AmmoEquipment | null): ArtilleryRange {
    if (ammo?.hasMunitionType('M_ADA')) return ArtilleryRange.airDefense;
    return ammo && this.canFireFlak && artilleryAmmoFlak(ammo) === false
      ? new ArtilleryRange(this.mapsheets, this.kind, false) : this;
  }

  /** TO:AR pp. 148–149, mounted Arrow IV on an airborne aerospace unit. */
  fromAirborneLauncher(altitude: number): ArtilleryRange {
    return new ArtilleryRange(this.mapsheets, this.kind, false, altitude);
  }

  get maximumHexes(): number {
    return this.mapsheets * GROUND_MAPSHEET_HEXES;
  }

  get hexRanges(): number[] {
    const close = this.kind === 'cruise' ? 0 : GROUND_MAPSHEET_HEXES;
    const medium = this.kind === 'air-defense' ? 2 * GROUND_MAPSHEET_HEXES : close;
    return [close, medium, this.maximumHexes, this.maximumHexes];
  }

  get minimumText(): string {
    return this.kind === 'standard' && this.airborneAltitude === undefined ? String(ARTILLERY_DIRECT_MINIMUM) : '—';
  }

  get rangeTexts(): readonly string[] {
    if (this.kind === 'air-defense') return [...this.hexRanges.slice(0, 3).map(String), '—'];
    return [
      this.kind === 'cruise' || this.airborneAltitude !== undefined ? '—' : String(GROUND_MAPSHEET_HEXES),
      '—',
      formatMapsheetRange(this.mapsheets),
      '—',
    ];
  }

  get description(): string {
    if (this.kind === 'air-defense') return `Air-defense ranges ${this.hexRanges.slice(0, 3).join('/')} hexes`;
    const reach = `${this.mapsheets} mapsheets (${this.maximumHexes} hexes)`;
    return this.kind === 'cruise' || this.airborneAltitude !== undefined
      ? `Indirect fire only, up to ${reach}`
      : `Direct fire ${ARTILLERY_DIRECT_MINIMUM}–${GROUND_MAPSHEET_HEXES} hexes. Maximum ${reach}.`;
  }

  /** Core p. 182 and TO:AR pp. 147, 150, 153. Without sheet coordinates the entered distance sets the band. */
  resolve(
    distance: number,
    ruleset: CBTRuleset,
    indirectFire: boolean,
    unitType?: TnTargetUnitType,
    isAirborne = false,
  ): ArtilleryShotRange {
    const airborne = isAirborneFlakTarget(unitType, isAirborne);
    const distant = distance > GROUND_MAPSHEET_HEXES;
    const beyondMaximum = distance > this.maximumHexes;
    if (this.airborneAltitude !== undefined) {
      // TO:AR errata v7.0, pp. 148–149. On the ground map the hex beneath the aircraft is excluded.
      const altitudeModifier = this.airborneAltitude >= 7 ? 2 : this.airborneAltitude >= 4 ? 1 : 0;
      return { range: 'long', mode: 'indirect', rangeModifier: 7 + altitudeModifier,
        outOfRange: airborne || distance === 0 || beyondMaximum };
    }
    if (this.kind === 'air-defense') {
      const range = !distant ? 'short' : distance <= this.hexRanges[1] ? 'medium' : 'long';
      return {
        range,
        mode: 'air-defense',
        outOfRange: !airborne || indirectFire || beyondMaximum,
        rangeModifier: { short: 0, medium: 2, long: 4 }[range],
      };
    }
    const range = distant || this.kind === 'cruise' ? 'long' : 'short';
    const insideMinimum = distance < ARTILLERY_DIRECT_MINIMUM;
    const indirect = distant || indirectFire;
    const directCruise = this.kind === 'cruise' && !indirect;
    if (ruleset === 'core-2026') {
      return {
        range,
        mode: distant ? 'distant' : 'close',
        rangeModifier: 4,
        outOfRange: insideMinimum || beyondMaximum || directCruise || (airborne && !this.canFireFlak),
      };
    }
    if (airborne) {
      return {
        range,
        mode: 'flak',
        rangeModifier: 3,
        outOfRange: indirect || !this.canFireFlak || (insideMinimum && unitType !== 'aero'),
      };
    }
    return {
      range,
      mode: indirect ? 'indirect' : 'direct',
      rangeModifier: indirect ? 7 : 4,
      outOfRange: beyondMaximum || directCruise || (!indirect && insideMinimum),
    };
  }
}
