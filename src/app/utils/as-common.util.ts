// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { ASUnitTypeCode } from '../models/unit-summary.model';

export function formatMovement(value: number, suffix: string, useHex: boolean, alternate?: number): string {
    const thrust = suffix === 'a' || suffix === 'p';
    const inHexes = useHex && !thrust;
    const amount = (n: number) => inHexes ? Math.floor(n) / 2 : n;
    const unit = thrust ? '' : inHexes ? '<span class="hex-symbol">⬢</span>' : '″';
    const adjustment = alternate === undefined ? '' : `(${amount(alternate)})`;
    return `${amount(value)}${adjustment}${unit}${suffix}`;
}

export function isAerospace(type: ASUnitTypeCode, movementModes: Readonly<Record<string, number>>): boolean {
    return type === 'AF' || type === 'CF' || type === 'DA' || type === 'DS' 
    || type === 'SC' || type === 'WS' || type === 'SS' || type === 'JS' 
    || (type === 'SV' && hasAerospaceMovementMode(movementModes));
}

export function hasAerospaceMovementMode(movementModes: Readonly<Record<string, number>>): boolean {
    return movementModes['a'] !== undefined || movementModes['p'] !== undefined || movementModes['k'] !== undefined;
}

export function isAerospaceMovementMode(mode: string): boolean {
    return mode === 'a' || mode === 'p' || mode === 'k';
}

export function isGroundMovementMode(mode: string): boolean {
    return !isAerospaceMovementMode(mode) && mode !== 'j';
}
