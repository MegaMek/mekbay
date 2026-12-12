// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import { asComponentId, type ComponentId } from '../entity/entity-identifiers';
import { isPlainRecord } from '../../utils/json-value.util';
import { GROUND_MAPSHEET_HEXES, groundMapsheetsForHexes, type ArtilleryRange, type ArtilleryShotRange } from './artillery-range';

/** Facts fixed when a shell is fired. The target registry can be cleared before impact. */
export interface ArtilleryLaunch {
    readonly id: string;
    readonly componentId: ComponentId;
    readonly weaponId: string;
    readonly ammoId: string;
    readonly targetId: string;
    readonly targetName: string;
    readonly targetNumber: number;
    /** One-based tabletop turn. */
    readonly impactTurn: number;
    readonly ruleset: CBTRuleset;
    readonly unguided?: true;
    readonly firingSuits?: number;
    readonly airborneTarget?: 'aero' | 'vtol-wige';
}

/** Core p. 182 and TO:AR pp. 148–149. Distance is measured on the ground map. */
export function artilleryFlightTurns(range: ArtilleryRange, mode: ArtilleryShotRange['mode'], distance: number): number {
    if (mode === 'distant') return 1;
    if (mode !== 'indirect') return 0;
    if (range.airborneAltitude !== undefined) return range.airborneAltitude >= 9 ? 2 : 1;
    const mapsheets = groundMapsheetsForHexes(distance);
    if (range.kind === 'cruise') return 1 + Math.floor(mapsheets / 5);
    if (distance <= GROUND_MAPSHEET_HEXES) return 0;
    if (mapsheets <= 8) return 1;
    if (mapsheets <= 15) return 2;
    if (mapsheets <= 21) return 3;
    if (mapsheets <= 26) return 4;
    return 5;
}

export function readArtilleryLaunches(value: unknown): readonly ArtilleryLaunch[] {
    if (!Array.isArray(value) || value.length === 0) throw new Error('Invalid artillery launches');
    const ids = new Set<string>();
    return Object.freeze(value.map(row => {
        if (!isPlainRecord(row) || typeof row.id !== 'string' || !row.id || ids.has(row.id)
            || typeof row.componentId !== 'string' || !row.componentId
            || typeof row.weaponId !== 'string' || !row.weaponId || typeof row.ammoId !== 'string' || !row.ammoId
            || typeof row.targetId !== 'string' || !row.targetId || typeof row.targetName !== 'string'
            || typeof row.targetNumber !== 'number' || !Number.isSafeInteger(row.targetNumber)
            || typeof row.impactTurn !== 'number' || !Number.isSafeInteger(row.impactTurn) || row.impactTurn < 1
            || (row.ruleset !== 'core-2026' && row.ruleset !== 'total-warfare')
            || (row.firingSuits !== undefined && (typeof row.firingSuits !== 'number' || !Number.isSafeInteger(row.firingSuits) || row.firingSuits < 1))
            || (row.unguided !== undefined && row.unguided !== true)
            || (row.airborneTarget !== undefined && row.airborneTarget !== 'aero' && row.airborneTarget !== 'vtol-wige')) {
            throw new Error('Invalid artillery launch');
        }
        ids.add(row.id);
        return Object.freeze({ id: row.id, componentId: asComponentId(row.componentId), weaponId: row.weaponId,
            ammoId: row.ammoId, targetId: row.targetId, targetName: row.targetName, targetNumber: row.targetNumber,
            impactTurn: row.impactTurn, ruleset: row.ruleset, ...(row.unguided === true ? { unguided: true as const } : {}),
            ...(row.firingSuits === undefined ? {} : { firingSuits: row.firingSuits }),
            ...(row.airborneTarget === undefined ? {} : { airborneTarget: row.airborneTarget }) });
    }));
}

export function acknowledgeArtillery<T extends { readonly turnCounter: number; readonly artillery?: readonly ArtilleryLaunch[] }>(
    turn: T, ids: readonly string[], battlefieldTurn: number,
): T | null {
    const shots = turn.artillery;
    if (!shots || !ids.length || !ids.every(id => shots.some(shot => shot.id === id && shot.impactTurn <= battlefieldTurn))) return null;
    const remaining = shots.filter(shot => !ids.includes(shot.id));
    const { artillery, ...rest } = turn;
    return { ...rest, ...(remaining.length ? { artillery: remaining } : {}) } as T;
}
