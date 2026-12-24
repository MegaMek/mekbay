// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { AlphaStrikeUnitStats } from './unit-summary.model';
import { isAerospace } from '../utils/as-common.util';

/*
 * What an Alpha Strike unit carries on its card during play: the movement mode it declared this turn and the
 * statuses that outlast an attack. Page numbers refer to Alpha Strike: Commander's Edition.
 */

/** This turn's declaration. Aerospace units record activation here and flight status separately. */
export const AS_MOVEMENT_MODES = ['standstill', 'ground', 'minimum', 'jump', 'sprint', 'submerge', 'sub-sprint', 'immobile', 'activated', 'taxi', 'hover', 'liftoff', 'land'] as const;
export type ASMovementMode = typeof AS_MOVEMENT_MODES[number];
export type ASMovementTokenMode = ASMovementMode | 'airborne' | 'grounded';

export function isASFlightToken(mode: ASMovementTokenMode | null): mode is 'airborne' | 'grounded' {
    return mode === 'airborne' || mode === 'grounded';
}

export function isASMovementMode(value: unknown): value is ASMovementMode {
    return AS_MOVEMENT_MODES.includes(value as ASMovementMode);
}

/** A target number modifier as printed in the rules: +2, +0, −4. */
export function formatASModifier(value: number): string {
    return value < 0 ? `−${-value}` : `+${value}`;
}

export interface ASMovementModeDefinition {
    readonly label: string;
    /** Attacker movement modifier (p. 44); null when the unit cannot attack this turn (sprinting, p. 38). */
    readonly attackModifier: number | null;
    /** What the mode itself adds to the unit's TMM (p. 44). */
    readonly tmmModifier?: number;
    /** Token colors, after the movement dice convention (p. 37). */
    readonly color: string;
    readonly textColor: string;
}

/** A movement mode a unit can declare, with the target movement and attacker movement modifiers it gives that unit. */
export interface ASMovementOption {
    readonly mode: ASMovementTokenMode;
    /** Fighters in flight have no TMM (p. 187). */
    readonly tmm: number | null;
    /** Additional modifier to hit an airborne target (pp. 44, 187). */
    readonly airborneModifier?: number;
    /** Small craft have a distinct target-type modifier on the aerospace attack table (p. 183). */
    readonly airToAirModifier?: number;
    /** Null when the unit cannot attack. */
    readonly attack: number | null;
}

/** The TMM as the card prints it: 2, −4. Null when the target modifier is not the TMM alone. */
export function formatASTmm({ tmm, airborneModifier }: ASMovementOption): string | null {
    return tmm === null || airborneModifier ? null : String(tmm).replace('-', '−');
}

export function formatASTargetModifier(option: ASMovementOption): string | null {
    if (option.tmm === null && option.airborneModifier === undefined) return null;
    return formatASModifier((option.tmm ?? 0) + (option.airborneModifier ?? 0));
}

export const AS_MOVEMENT_MODE_DEFINITIONS: Readonly<Record<ASMovementTokenMode, ASMovementModeDefinition>> = Object.freeze({
    standstill: { label: 'Standstill', attackModifier: -1, color: '#1d1d1d', textColor: '#fff' },
    ground: { label: 'Ground', attackModifier: 0, color: '#ecece8', textColor: '#1d1d1d' },
    minimum: { label: 'Minimum', attackModifier: 0, color: '#ecece8', textColor: '#1d1d1d' },
    submerge: { label: 'Submerged', attackModifier: 0, color: '#295369', textColor: '#fff' },
    'sub-sprint': { label: 'Sub sprint', attackModifier: null, color: '#f5a81c', textColor: '#1d1d1d' },
    jump: { label: 'Jump', attackModifier: 2, tmmModifier: 1, color: '#c62828', textColor: '#fff' },
    sprint: { label: 'Sprint', attackModifier: null, color: '#f5a81c', textColor: '#1d1d1d' },
    immobile: { label: 'Immobile', attackModifier: -1, color: '#455a64', textColor: '#fff' },
    airborne: { label: 'Airborne', attackModifier: 0, color: '#176486', textColor: '#fff' },
    grounded: { label: 'Grounded', attackModifier: 0, color: '#455a64', textColor: '#fff' },
    taxi: { label: 'Taxi', attackModifier: 0, color: '#455a64', textColor: '#fff' },
    hover: { label: 'Hover', attackModifier: 0, color: '#176486', textColor: '#fff' },
    liftoff: { label: 'Liftoff', attackModifier: 0, color: '#176486', textColor: '#fff' },
    land: { label: 'Land', attackModifier: 0, color: '#455a64', textColor: '#fff' },
    activated: { label: 'Activated', attackModifier: 0, color: '#455a64', textColor: '#fff' },
});

interface ASUnitStatusDefinition {
    readonly id: string;
    readonly label: string;
    /** Short text on the collapsed card tab. */
    readonly code: string;
    readonly color: string;
    readonly textColor: string;
    /** End Phases the status lasts through, counting the turn it is set in. Absent: it lasts until removed. */
    readonly turns?: number;
    /** Distances are written as [[inches]] and shown in the player's unit by formatSummaryMovement. */
    readonly summary: string;
    readonly page: string;
    /** What the status makes of the target movement modifier of a unit that can move. */
    readonly tmm?: (tmm: number) => number;
    /** The unit is immobile while it has the status. */
    readonly immobile?: true;
    /** Target number modifier to the unit's own attacks (p. 44); null when it cannot attack. */
    readonly attack?: number | null;
    /** The units the rules let the status fall on. Absent: any unit. */
    readonly appliesTo?: (unit: AlphaStrikeUnitStats) => boolean;
}

const aerospace = (unit: AlphaStrikeUnitStats): boolean => isAerospace(unit.TP, unit.MVm);
const ground = (unit: AlphaStrikeUnitStats): boolean => !aerospace(unit);

export function asAirMovementType(unit: AlphaStrikeUnitStats, statuses?: ReadonlyMap<ASUnitStatusId, number>): 'v' | 'g' | 'a' | 'p' | 'i' | undefined {
    if (unit.TP === 'BM') {
        if (statuses?.has('fighter-mode')) return 'a';
        if (statuses?.has('airmech-mode')) return 'g';
        return undefined;
    }
    if (unit.TP === 'AF' || unit.TP === 'CF' || unit.TP === 'DA') return 'a';
    if (unit.TP === 'DS') return 'p';
    if (unit.TP === 'SC' || unit.TP === 'SV') {
        if ('i' in unit.MVm) return 'i';
        if ('p' in unit.MVm) return 'p';
        if ('a' in unit.MVm) return 'a';
    }
    if (ground(unit)) {
        if (unit.MVm['v'] > 0) return 'v';
        if (unit.MVm['g'] > 0) return 'g';
    }
    return undefined;
}

/** A VTOL can hover at a standstill. A WiGE must keep moving to stay aloft (p. 36). */
export function canEndMovementAirborne(type: NonNullable<ReturnType<typeof asAirMovementType>>, mode: ASMovementTokenMode, move: number): boolean {
    if (mode === 'liftoff') return true;
    if (type === 'v') return mode === 'ground' || mode === 'sprint' || mode === 'standstill' || mode === 'minimum';
    if (type === 'g') return (mode === 'ground' && move >= 4) || (mode === 'sprint' && Math.ceil(move * 1.5) >= 4);
    return mode === 'airborne' || mode === 'hover';
}

const hasSpecial = (unit: AlphaStrikeUnitStats, ...specials: string[]): boolean => (unit.specials ?? []).some(special => specials.includes(special));
const large = (unit: AlphaStrikeUnitStats): boolean => hasSpecial(unit, 'LG', 'VLG', 'SLG');
/** A Taser or TSEMP affects anything but conventional infantry, DropShips and large units (p. 90). */
const taserTarget = (unit: AlphaStrikeUnitStats): boolean => unit.TP !== 'CI' && unit.TP !== 'DS' && unit.TP !== 'DA' && !large(unit);

const STATUS_ROWS = [
    {
        id: 'airmech-mode', label: 'AirMech Mode', code: 'AM', color: '#176486', textColor: '#fff', page: 'pp. 177–178',
        summary: 'Uses WiGE movement. Adds +1 to the target modifier and +2 to its attacks.',
        appliesTo: unit => unit.TP === 'BM' && 'g' in unit.MVm && 'a' in unit.MVm,
    },
    {
        id: 'fighter-mode', label: 'Fighter Mode', code: 'FTR', color: '#176486', textColor: '#fff', page: 'pp. 177–178',
        summary: 'Uses aerospace fighter movement. Remove to return to BattleMech mode.',
        appliesTo: unit => unit.TP === 'BM' && 'a' in unit.MVm,
    },
    {
        id: 'vehicle-mode', label: 'Vehicle Mode', code: 'VEH', color: '#455a64', textColor: '#fff', page: 'p. 178',
        summary: 'Uses tracked or wheeled movement. Wheeled QuadVees gain [[2]] Move.',
        appliesTo: unit => hasSpecial(unit, 'QV'),
    },
    {
        id: 'airborne', label: 'Airborne', code: 'AIR', color: '#176486', textColor: '#fff', page: 'pp. 44, 187',
        summary: 'The unit is aloft. Its movement token shows the modifier for this turn. Remove on landing.',
    },
    {
        id: 'hull-down', label: 'Hull Down', code: 'HULL', color: '#6d4c41', textColor: '#fff', page: 'p. 38',
        summary: 'Target movement modifier +0, and +1 to hit it except from the rear. It cannot move until it spends [[4]] to leave the position.',
        tmm: () => 0,
        appliesTo: ground,
    },
    {
        id: 'narc', label: 'Narc Beacon', code: 'NARC', color: '#d50000', textColor: '#fff', page: 'pp. 86-87',
        summary: 'Takes 1 more damage from attacks using IF, LRM or SRM for the rest of the game, unless it is inside a friendly ECM bubble.',
    },
    {
        id: 'hidden', label: 'Hidden', code: 'HIDE', color: '#263238', textColor: '#fff', page: 'p. 168',
        summary: 'Stays hidden until it moves or attacks, or until an enemy ends its move in base-to-base contact or within probe range.',
    },
    {
        id: 'dug-in', label: 'Dug In', code: 'DUG', color: '#827717', textColor: '#fff', page: 'p. 139',
        summary: 'Foot, jump or motorized conventional infantry: +2 to hit it for as long as it stays in the position.',
        appliesTo: unit => unit.TP === 'CI' && ['f', 'j', 'm'].some(mode => mode in unit.MVm),
    },
    {
        id: 'bogged-down', label: 'Bogged Down', code: 'BOG', color: '#00695c', textColor: '#fff', page: 'p. 60',
        summary: 'Stuck: attacks ignore its target movement modifier. It rolls against its Skill at the start of its Movement Phase to escape.',
        tmm: () => 0,
        appliesTo: ground,
    },
    {
        id: 'crippled', label: 'Crippled', code: 'CRIP', color: '#e65100', textColor: '#fff', page: 'pp. 126-127',
        summary: 'Crippling damage under Forced Withdrawal: the unit must withdraw from the battle.',
    },
    {
        id: 'routed', label: 'Routed', code: 'ROUT', color: '#ad1457', textColor: '#fff', page: 'pp. 169-170',
        summary: 'Its morale broke: it retreats, may still attack, and may not spot or move toward the enemy. It rolls to recover its nerve every End Phase.',
        // Ground units check morale, but not large units, drones or units with no Move.
        appliesTo: unit => ground(unit) && !large(unit) && !hasSpecial(unit, 'DRO', 'RBT', 'SDCS') && Object.values(unit.MVm).some(inches => inches > 0),
    },
    {
        id: 'shutdown', label: 'Shutdown', code: 'SHUT', color: '#840000', textColor: '#fff', turns: 2, page: 'p. 90',
        summary: 'Taser or TSEMP: it cannot move or attack and is immobile for 1 turn. A heat shutdown is tracked on the heat scale instead.',
        immobile: true,
        attack: null,
        appliesTo: taserTarget,
    },
    {
        id: 'interference', label: 'Interference', code: 'INTF', color: '#7b1fa2', textColor: '#fff', turns: 2, page: 'p. 90',
        summary: 'Taser or TSEMP: +1 to all its attack and Control rolls for 1 turn.',
        attack: 1,
        appliesTo: taserTarget,
    },
    {
        id: 'magnetic-pulse', label: 'Magnetic Pulse', code: 'MAG', color: '#1565c0', textColor: '#fff', turns: 2, page: 'pp. 86, 149',
        summary: '+1 to its weapon attacks for the whole following turn. A hit by Improved ATM Magnetic Pulse missiles also takes [[2]] off its Move.',
        attack: 1,
        appliesTo: unit => unit.TP !== 'CI',
    },
    {
        id: 'haywire-pod', label: 'Haywire Pod', code: 'HAY', color: '#00838f', textColor: '#fff', turns: 2, page: 'p. 148',
        summary: 'iNarc pod: +1 to its weapon attacks, and it may not spot for indirect fire, for the whole following turn.',
        attack: 1,
    },
    {
        id: 'ecm-pod', label: 'ECM Pod', code: 'ECM', color: '#2e7d32', textColor: '#fff', turns: 2, page: 'p. 148',
        summary: 'iNarc pod: it counts as being inside a hostile ECM field for the whole following turn.',
    },
    {
        id: 'intimidated', label: 'Intimidated', code: 'INTM', color: '#f9c225', textColor: '#1d1d1d', turns: 2, page: 'p. 93',
        summary: 'Demoralizer: −[[2]] Move and −1 target movement modifier (to no less than [[2]] and 0), and +1 to attack the intimidating unit, through the next turn.',
        tmm: (tmm: number) => Math.max(0, tmm - 1),
        appliesTo: ground,
    },
    {
        id: 'enraged', label: 'Enraged', code: 'ENRG', color: '#ec407a', textColor: '#fff', turns: 2, page: 'p. 93',
        summary: 'Antagonizer: it must move as close as it can to the antagonizing unit and attack only that unit, through the next turn.',
        appliesTo: ground,
    },
    {
        id: 'emp', label: 'EMP Mine', code: 'EMP', color: '#5c6bc0', textColor: '#fff', turns: 3, page: 'p. 169',
        summary: '+2 to its attacks for 3 Combat Phases.',
        attack: 2,
        appliesTo: unit => ground(unit) && unit.TP !== 'CI' && unit.TP !== 'BA',
    },
    {
        id: 'tagged', label: 'TAG Designated', code: 'TAG', color: '#3385d7', textColor: '#fff', turns: 1, page: 'p. 90',
        summary: 'Painted by TAG or Light TAG: the designation serves attacks made this turn only.',
    },
    {
        id: 'spotting', label: 'Spotting', code: 'SPOT', color: '#471fad', textColor: '#fff', turns: 1, page: 'pp. 41, 44',
        summary: 'Spotting for indirect fire this turn: +1 to its own attacks, and the indirect attack takes +1 more if the spotter attacks too.',
        attack: 1,
    },
] as const satisfies readonly ASUnitStatusDefinition[];

export type ASUnitStatusId = typeof STATUS_ROWS[number]['id'];
export type ASUnitStatus = ASUnitStatusDefinition & { readonly id: ASUnitStatusId };

export const AS_UNIT_STATUSES: readonly ASUnitStatus[] = Object.freeze(STATUS_ROWS);

const AS_UNIT_STATUS_BY_ID: ReadonlyMap<string, ASUnitStatus> = new Map(AS_UNIT_STATUSES.map(status => [status.id, status]));

export function isASUnitStatusId(value: unknown): value is ASUnitStatusId {
    return typeof value === 'string' && AS_UNIT_STATUS_BY_ID.has(value);
}

/** The statuses the rules let fall on a unit, in list order. */
export function asUnitStatusesFor(unit: AlphaStrikeUnitStats, active?: ReadonlyMap<ASUnitStatusId, number>): ASUnitStatus[] {
    return AS_UNIT_STATUSES.filter(status => status.id === 'airborne' ? asAirMovementType(unit, active) !== undefined : status.appliesTo?.(unit) ?? true);
}

export function asUnitStatusDefinition(id: ASUnitStatusId): ASUnitStatus {
    return AS_UNIT_STATUS_BY_ID.get(id)!;
}

/** How long a status with `turns` End Phases left still lasts; 0 stands for one that lasts until removed. */
export function asStatusDurationLabel(turns: number): string {
    if (turns === 0) return 'Until removed';
    if (turns === 1) return 'Ends this turn';
    if (turns === 2) return 'Ends next turn';
    return `Ends in ${turns - 1} turns`;
}
