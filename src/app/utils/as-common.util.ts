// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { AlphaStrikeUnitStats, ASUnitTypeCode, UnitSummary } from '../models/unit-summary.model';

/** A single jump rating also represents ground Move. A BattleMech may list other modes alongside it. */
export function normalizedASMovement({ TP, MVm }: AlphaStrikeUnitStats): Record<string, number> {
    if (MVm[''] === undefined && MVm['j'] !== undefined && (TP === 'BM' || Object.keys(MVm).length === 1)) {
        return { '': MVm['j'], ...MVm };
    }
    return MVm;
}

/** Station-keeping ratings are stored in tenths. WarShips have thrust with an empty movement code. */
export function asThrustPoints(value: number, mode: string, type?: ASUnitTypeCode): number | undefined {
    if (mode === 'k') return value / 10;
    if (isAerospaceMovementMode(mode) || (mode === '' && type === 'WS')) return value;
    return undefined;
}

export function formatMovement(value: number, suffix: string, useHex: boolean, type?: ASUnitTypeCode, alternate?: number): string {
    const thrust = asThrustPoints(value, suffix, type);
    const distance = (n: number) => useHex ? Math.floor(n) / 2 : n;
    const unit = thrust !== undefined ? '' : useHex ? '<span class="hex-symbol">⬢</span>' : '″';
    const adjustment = alternate === undefined ? '' : `(${asThrustPoints(alternate, suffix, type) ?? distance(alternate)})`;
    return `${thrust ?? distance(value)}${adjustment}${unit}${suffix}`;
}

export function formatASMovement(unit: UnitSummary, useHex: boolean): string {
    const mvm = unit.as.MVm;
    if (!mvm) return unit.as.MV ?? '';

    const entries = Object.entries(mvm)
        .filter(([, value]) => typeof value === 'number' && value > 0) as Array<[string, number]>;

    if (entries.length === 0) return unit.as.MV ?? '';

    return entries
        .sort((a, b) => {
            if (a[0] === '') return -1;
            if (b[0] === '') return 1;
            return 0;
        })
        .map(([mode, inches]) => formatMovement(inches, mode, useHex, unit.as.TP))
        .join('/');
}

export function isAerospace(type: ASUnitTypeCode, movementModes: Readonly<Record<string, number>>): boolean {
    return type === 'AF' || type === 'CF' || type === 'DA' || type === 'DS' 
    || type === 'SC' || type === 'WS' || type === 'SS' || type === 'JS' 
    || (type === 'SV' && hasAerospaceMovementMode(movementModes));
}

export function hasAerospaceMovementMode(movementModes: Readonly<Record<string, number>>): boolean {
    return Object.keys(movementModes).some(isAerospaceMovementMode);
}

export function isAerospaceMovementMode(mode: string): boolean {
    return mode === 'a' || mode === 'i' || mode === 'p' || mode === 'k';
}

export function isGroundMovementMode(mode: string): boolean {
    return !isAerospaceMovementMode(mode) && mode !== 'j';
}
