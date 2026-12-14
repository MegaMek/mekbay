// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CaseEquipmentKind } from '../case-equipment.model';
import type { BaseEntity } from '../entity/base-entity';
import { isCapitalAeroVessel } from '../entity/utils/entity-type-guards';
import type { NonMekHitArc } from '../runtime/non-mek-hit-location';

/** The critical damage a hit-location result threatens (TW p.237, SO:AA p.83). */
export type AeroCriticalType =
    | 'weapon' | 'sensors' | 'heat-sink' | 'avionics' | 'control' | 'fcs' | 'gear' | 'fuel' | 'engine'
    | 'crew' | 'bomb' | 'life-support' | 'thruster' | 'door' | 'cargo' | 'docking-collar' | 'kf-boom'
    | 'cic' | 'kf-drive' | 'grav-deck' | 'front-side-weapon' | 'broadside-weapon' | 'aft-side-weapon';

type Column = 'nose' | 'aft' | 'side';

/** Rolls 2 through 12 of each attack direction. */
const FIGHTER_CRITICALS: Readonly<Record<Column, readonly AeroCriticalType[]>> = {
    nose: ['weapon', 'sensors', 'heat-sink', 'weapon', 'avionics', 'control', 'fcs', 'weapon', 'heat-sink', 'gear', 'weapon'],
    aft: ['weapon', 'heat-sink', 'fuel', 'weapon', 'engine', 'control', 'engine', 'weapon', 'fuel', 'heat-sink', 'weapon'],
    side: ['weapon', 'gear', 'sensors', 'crew', 'weapon', 'avionics', 'bomb', 'control', 'engine', 'gear', 'weapon'],
};

const SMALL_CRAFT_CRITICALS: Readonly<Record<Column, readonly AeroCriticalType[]>> = {
    nose: ['crew', 'avionics', 'weapon', 'thruster', 'fcs', 'weapon', 'control', 'thruster', 'weapon', 'sensors', 'kf-boom'],
    aft: ['life-support', 'control', 'weapon', 'door', 'engine', 'weapon', 'docking-collar', 'door', 'weapon', 'gear', 'fuel'],
    side: ['weapon', 'fcs', 'sensors', 'thruster', 'cargo', 'weapon', 'door', 'thruster', 'avionics', 'engine', 'weapon'],
};

/** SO:AA p.83. The capital ship hit table lists a broadside weapon for a side 7. */
const CAPITAL_CRITICALS: Readonly<Record<Column, readonly AeroCriticalType[]>> = {
    nose: ['life-support', 'control', 'weapon', 'thruster', 'cic', 'weapon', 'sensors', 'thruster', 'weapon', 'crew', 'kf-drive'],
    aft: ['fuel', 'avionics', 'weapon', 'thruster', 'engine', 'weapon', 'engine', 'thruster', 'weapon', 'control', 'kf-drive'],
    side: ['avionics', 'sensors', 'front-side-weapon', 'docking-collar', 'kf-drive', 'broadside-weapon', 'grav-deck',
        'door', 'aft-side-weapon', 'cargo', 'engine'],
};

export const AERO_CRITICAL_LABELS: Readonly<Record<AeroCriticalType, string>> = {
    weapon: 'Weapon', sensors: 'Sensors', 'heat-sink': 'Heat Sink', avionics: 'Avionics', control: 'Control',
    fcs: 'FCS', gear: 'Gear', fuel: 'Fuel', engine: 'Engine', crew: 'Crew', bomb: 'Bomb', 'life-support': 'Life Support',
    thruster: 'Thruster', door: 'Door', cargo: 'Cargo', 'docking-collar': 'Docking Collar', 'kf-boom': 'K-F Boom',
    cic: 'CIC', 'kf-drive': 'K-F Drive', 'grav-deck': 'Grav Deck', 'front-side-weapon': 'Front Side Weapon',
    'broadside-weapon': 'Broadside Weapon', 'aft-side-weapon': 'Aft-Side Weapon',
};

/**
 * The structural integrity a fighter or small craft loses to an internal explosion: its damage / 10, / 20 with CASE
 * (round down, minimum 1), 1 with CASE II (TW p.161; TO:AUE p.111: "CASE II reduces ammunition explosion effects
 * against such units ... to 1 point against the unit's SI").
 */
export function aeroExplosionStructuralIntegrityDamage(rawDamage: number, protection: CaseEquipmentKind | null): number {
    return protection === 'case-ii' ? 1 : Math.max(1, Math.floor(rawDamage / (protection !== null ? 20 : 10)));
}

/** Ordinary aerospace critical checks use 8+ (TW p.238, SO:AA p.82). */
export const AERO_CRITICAL_TARGET = 8;

/** The critical damage threatened by the same 2D6 roll that selected the armor facing. */
export function aeroCriticalType(entity: BaseEntity, arc: NonMekHitArc, roll: number): AeroCriticalType | undefined {
    const table = isCapitalAeroVessel(entity) ? CAPITAL_CRITICALS
        : entity.entityType === 'SmallCraft' || entity.entityType === 'DropShip' ? SMALL_CRAFT_CRITICALS
            : FIGHTER_CRITICALS;
    if (table === FIGHTER_CRITICALS && (arc === 'above' || arc === 'below') && roll === 8) return 'weapon';
    const critical = table[arc === 'front' ? 'nose' : arc === 'rear' ? 'aft' : 'side'][roll - 2];
    // Follow MegaMek for JumpShips and stations, which lack broadside arcs (SO:AA p.133).
    return critical === 'broadside-weapon' && entity.entityType !== 'WarShip' ? 'aft-side-weapon' : critical;
}
