// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { ASUnitTypeCode } from '../models/unit-summary.model';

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
