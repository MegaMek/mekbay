// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import type { AmmoType } from '../equipment.model';
import type { TnTargetUnitType } from '../target-number-calculator.model';

// TO:AR pp. 147, 149, 153 and TO:AUE p. 165. The target editor measures a straight distance on a ground map.
export const GROUND_MAPSHEET_HEXES = 17;
const ARTILLERY_DIRECT_MINIMUM = 7;
const MAPSHEET_SYMBOL = '‡';

export function isMapsheetRange(text: string | undefined): boolean {
    return text?.endsWith(MAPSHEET_SYMBOL) === true;
}

export function mapsheetRangeFootnote(ruleset: CBTRuleset): string {
    const reference = ruleset === 'core-2026' ? 'Core p. 182 (artillery) and p. 63 (to-hit)'
        : 'Artillery (TO:AR, pp. 147–154)';
    return `${MAPSHEET_SYMBOL} distance in mapsheets. See ${reference}.`;
}

export interface ArtilleryShotRange {
    readonly range: 'short' | 'medium' | 'long';
    readonly mode: 'close' | 'distant' | 'direct' | 'indirect' | 'flak' | 'air-defense';
    readonly outOfRange: boolean;
    readonly rangeModifier: number;
}

const MAPSHEET_WEAPONS = new Set<AmmoType>([
    'ARROW_IV', 'ARROWIV_PROTO', 'ARROW_IV_BOMB', 'BA_TUBE',
    'THUMPER', 'SNIPER', 'LONG_TOM', 'LONG_TOM_PRIM', 'CRUISE_MISSILE',
]);

export class ArtilleryRange {
    private constructor(readonly mapsheets: number, readonly kind: 'standard' | 'cruise' | 'air-defense') {}

    static fromWeapon(ammoType: AmmoType | undefined, maximum: number | undefined): ArtilleryRange | undefined {
        if (!ammoType || !maximum || !MAPSHEET_WEAPONS.has(ammoType)) return undefined;
        return new ArtilleryRange(maximum, ammoType === 'CRUISE_MISSILE' ? 'cruise' : 'standard');
    }

    // ADA counts the firing sheet, then one and two sheets away (TO:AUE p. 165).
    static readonly airDefense = new ArtilleryRange(3, 'air-defense');

    get maximumHexes(): number { return this.mapsheets * GROUND_MAPSHEET_HEXES; }

    get hexRanges(): number[] {
        const close = this.kind === 'cruise' ? 0 : GROUND_MAPSHEET_HEXES;
        const medium = this.kind === 'air-defense' ? 2 * GROUND_MAPSHEET_HEXES : close;
        return [close, medium, this.maximumHexes, this.maximumHexes];
    }

    get minimumText(): string {
        return this.kind === 'standard' ? String(ARTILLERY_DIRECT_MINIMUM) : '—';
    }

    get rangeTexts(): readonly string[] {
        if (this.kind === 'air-defense') return [...this.hexRanges.slice(0, 3).map(String), '—'];
        return [this.kind === 'cruise' ? '—' : String(GROUND_MAPSHEET_HEXES), '—', `${this.mapsheets}${MAPSHEET_SYMBOL}`, '—'];
    }

    get description(): string {
        if (this.kind === 'air-defense') return `Air-defense ranges ${this.hexRanges.slice(0, 3).join('/')} hexes`;
        const reach = `${this.mapsheets} mapsheets (${this.maximumHexes} hexes)`;
        return this.kind === 'cruise' ? `Indirect fire only, up to ${reach}`
            : `Direct fire ${ARTILLERY_DIRECT_MINIMUM}–${GROUND_MAPSHEET_HEXES} hexes. Maximum ${reach}.`;
    }

    /** Core p. 182 and TO:AR pp. 147, 150, 153. Without sheet coordinates the entered distance sets the band. */
    resolve(distance: number, ruleset: CBTRuleset, indirectFire: boolean, unitType?: TnTargetUnitType, isAirborne = false): ArtilleryShotRange {
        const airborne = isAirborne && (unitType === 'aero' || unitType === 'vtol-wige');
        const distant = distance > GROUND_MAPSHEET_HEXES;
        const beyondMaximum = distance > this.maximumHexes;
        if (this.kind === 'air-defense') {
            const range = !distant ? 'short' : distance <= this.hexRanges[1] ? 'medium' : 'long';
            return { range, mode: 'air-defense', outOfRange: !airborne || indirectFire || beyondMaximum,
                rangeModifier: { short: 0, medium: 2, long: 4 }[range] };
        }
        const range = distant || this.kind === 'cruise' ? 'long' : 'short';
        const insideMinimum = distance < ARTILLERY_DIRECT_MINIMUM;
        const indirect = distant || indirectFire;
        const directCruise = this.kind === 'cruise' && !indirect;
        if (ruleset === 'core-2026') {
            return { range, mode: distant ? 'distant' : 'close', rangeModifier: 4,
                outOfRange: insideMinimum || beyondMaximum || directCruise };
        }
        if (airborne) {
            return { range, mode: 'flak', rangeModifier: 3,
                outOfRange: indirect || this.kind === 'cruise' || (insideMinimum && unitType !== 'aero') };
        }
        return { range, mode: indirect ? 'indirect' : 'direct', rangeModifier: indirect ? 7 : 4,
            outOfRange: beyondMaximum || directCruise || (!indirect && insideMinimum) };
    }
}
