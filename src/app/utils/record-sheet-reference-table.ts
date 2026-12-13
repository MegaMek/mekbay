// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { flattenComponents, type UnitSummary } from '../models/unit-summary.model';
import { WeaponEquipment, type Equipment } from '../models/equipment.model';
import type { EquipmentFlag } from '../models/equipment-flags.type';
import type { MekEntity } from '../models/entity/entities/mek/mek-entity';
import type { BaseEntity } from '../models/entity/base-entity';
import type { CBTRuleset } from '../models/cbt-ruleset.model';
import { gameRulesFor, type PhysicalLocationRow } from '../models/rules/game-rules';
import { getMekLocationAbbreviation } from '../models/entity/types/mek';
import { clusterHits } from './cluster-hit-table';
import { isHagEquipment } from '../models/hag-mode.model';
import { isApolloCompatibleWeapon, isApolloEquipment, isApolloLink, mrmClusterModifier, supportsApolloSaturationModeForRuleset } from '../models/apollo-mode.model';
import { artemisReferenceNoteFromFlags } from '../models/artemis-equipment.model';

export type MekHitLocationTable = 'biped' | 'quad' | 'tripod';
export type MekHitArc = 'front' | 'rear' | 'left' | 'right';

export interface ClusterTableData {
    readonly hitLocationTable?: MekHitLocationTable;
    readonly clusterSizes: readonly number[];
    readonly equipment: readonly Equipment[];
    readonly mrmCount: number;
    readonly apolloCount: number;
}

export interface HitLocationRow {
    readonly roll: string;
    readonly leftSide: string;
    readonly frontRear: string;
    readonly rightSide: string;
}

export interface HitLocationCellDefinition {
    readonly tableText: string;
    readonly tableLabel: string;
    readonly location: string | null;
    readonly throughArmorCritical: boolean;
    readonly tripodLegModifier?: -1 | 0 | 1;
}

interface HitLocationDefinitionRow {
    readonly roll: string;
    readonly leftSide: HitLocationCellDefinition;
    readonly frontRear: HitLocationCellDefinition;
    readonly rightSide: HitLocationCellDefinition;
}

export type PhysicalLocationColumn =
    | 'punchLeftSide'
    | 'punchFrontRear'
    | 'punchRightSide'
    | 'kickLeftSide'
    | 'kickFrontRear'
    | 'kickRightSide';

export type { PhysicalLocationRow } from '../models/rules/game-rules';

export interface ReferenceTableNote {
    readonly id: string;
    readonly text: string;
}

export type ReferenceTableNoteId = 'artemisIV' | 'artemisV' | 'artemisProto' | 'mrm' | 'mrmWithoutApollo' | 'apollo' | 'apolloSaturation' | 'hag';

const HIT_LOCATION_CELLS = {
    LA: locationCell('LA', 'LA'), RA: locationCell('RA', 'RA'),
    LL: locationCell('LL', 'LL'), RL: locationCell('RL', 'RL'),
    LT: locationCell('LT', 'LT'), CT: locationCell('CT', 'CT'),
    RT: locationCell('RT', 'RT'), HD: locationCell('HD', 'HD'),
    LEFT_TORSO_CRITICAL: locationCell('LT(C)', 'LT', 'LT', true),
    CENTER_TORSO_CRITICAL: locationCell('CT(C)', 'CT', 'CT', true),
    RIGHT_TORSO_CRITICAL: locationCell('RT(C)', 'RT', 'RT', true),
    LEFT_FRONT_LEG: locationCell(getMekLocationAbbreviation('FLL'), 'FLL'),
    RIGHT_FRONT_LEG: locationCell(getMekLocationAbbreviation('FRL'), 'FRL'),
    LEFT_REAR_LEG: locationCell(getMekLocationAbbreviation('RLL'), 'RLL'),
    RIGHT_REAR_LEG: locationCell(getMekLocationAbbreviation('RRL'), 'RRL'),
    TRIPOD_LEFT_LEG: tripodLegCell('Leg (+1)†', 'Leg (+1)', 1),
    TRIPOD_CENTER_LEG: tripodLegCell('Leg†', 'Leg', 0),
    TRIPOD_RIGHT_LEG: tripodLegCell('Leg (-1)†', 'Leg (-1)', -1),
} as const satisfies Readonly<Record<string, HitLocationCellDefinition>>;

const BIPED_DEFINITION_ROWS: readonly HitLocationDefinitionRow[] = [
    definitionRow('2*', 'LEFT_TORSO_CRITICAL', 'CENTER_TORSO_CRITICAL', 'RIGHT_TORSO_CRITICAL'),
    definitionRow('3', 'LL', 'RA', 'RL'), definitionRow('4', 'LA', 'RA', 'RA'),
    definitionRow('5', 'LA', 'RL', 'RA'), definitionRow('6', 'LL', 'RT', 'RL'),
    definitionRow('7', 'LT', 'CT', 'RT'), definitionRow('8', 'CT', 'LT', 'CT'),
    definitionRow('9', 'RT', 'LL', 'LT'), definitionRow('10', 'RA', 'LA', 'LA'),
    definitionRow('11', 'RL', 'LA', 'LL'), definitionRow('12', 'HD', 'HD', 'HD'),
];

const QUAD_DEFINITION_ROWS: readonly HitLocationDefinitionRow[] = [
    definitionRow('2*', 'LEFT_TORSO_CRITICAL', 'CENTER_TORSO_CRITICAL', 'RIGHT_TORSO_CRITICAL'),
    definitionRow('3', 'LEFT_REAR_LEG', 'RIGHT_FRONT_LEG', 'RIGHT_REAR_LEG'),
    definitionRow('4', 'LEFT_FRONT_LEG', 'RIGHT_FRONT_LEG', 'RIGHT_FRONT_LEG'),
    definitionRow('5', 'LEFT_FRONT_LEG', 'RIGHT_REAR_LEG', 'RIGHT_FRONT_LEG'),
    definitionRow('6', 'LEFT_REAR_LEG', 'RT', 'RIGHT_REAR_LEG'),
    definitionRow('7', 'LT', 'CT', 'RT'), definitionRow('8', 'CT', 'LT', 'CT'),
    definitionRow('9', 'RT', 'LEFT_REAR_LEG', 'LT'),
    definitionRow('10', 'RIGHT_FRONT_LEG', 'LEFT_FRONT_LEG', 'LEFT_FRONT_LEG'),
    definitionRow('11', 'RIGHT_REAR_LEG', 'LEFT_FRONT_LEG', 'LEFT_REAR_LEG'),
    definitionRow('12', 'HD', 'HD', 'HD'),
];

const TRIPOD_DEFINITION_ROWS: readonly HitLocationDefinitionRow[] = [
    definitionRow('2*', 'LEFT_TORSO_CRITICAL', 'CENTER_TORSO_CRITICAL', 'RIGHT_TORSO_CRITICAL'),
    definitionRow('3', 'TRIPOD_LEFT_LEG', 'RA', 'TRIPOD_RIGHT_LEG'),
    definitionRow('4', 'LA', 'RA', 'RA'), definitionRow('5', 'LA', 'TRIPOD_CENTER_LEG', 'RA'),
    definitionRow('6', 'TRIPOD_LEFT_LEG', 'RT', 'TRIPOD_RIGHT_LEG'),
    definitionRow('7', 'LT', 'CT', 'RT'), definitionRow('8', 'CT', 'LT', 'CT'),
    definitionRow('9', 'RT', 'TRIPOD_CENTER_LEG', 'LT'),
    definitionRow('10', 'RA', 'LA', 'LA'),
    definitionRow('11', 'TRIPOD_LEFT_LEG', 'LA', 'TRIPOD_RIGHT_LEG'),
    definitionRow('12', 'HD', 'HD', 'HD'),
];

const LOCATION_DEFINITION_ROWS: Readonly<Record<MekHitLocationTable, readonly HitLocationDefinitionRow[]>> = {
    biped: BIPED_DEFINITION_ROWS,
    quad: QUAD_DEFINITION_ROWS,
    tripod: TRIPOD_DEFINITION_ROWS,
};

const LOCATION_ROWS: Readonly<Record<MekHitLocationTable, readonly HitLocationRow[]>> = {
    biped: displayHitLocationRows(BIPED_DEFINITION_ROWS),
    quad: displayHitLocationRows(QUAD_DEFINITION_ROWS),
    tripod: displayHitLocationRows(TRIPOD_DEFINITION_ROWS),
};


const NOTE_TEXT: Readonly<Record<string, string>> = {
    tripodLeg: '† For a tripod, apply the indicated modifier when determining the leg hit.',
    artemisIV: 'Artemis IV ammunition modifies the cluster-hit roll as described by the rules.',
    artemisV: 'Artemis V ammunition modifies the cluster-hit roll as described by the rules.',
    artemisProto: 'Prototype Artemis ammunition modifies the cluster-hit roll as described by the rules.',
    mrm: 'MRMs apply -1 to the Cluster Hits roll.',
    mrmWithoutApollo: 'MRMs without working Apollo apply -1 to the Cluster Hits roll.',
    apollo: 'MRMs with working Apollo apply -1 to the Cluster Hits roll.',
    apolloSaturation: 'Apollo saturation uses one roll for the hex. One eligible AMS can apply -4. Divide the hits by 3 and round to the nearest whole number for AE damage.',
    hag: 'HAG cluster hits use the HAG rules.',
    atm: 'ATM cluster hits use the ATM/Artemis rules.',
};

export function hitLocationRows(table: MekHitLocationTable): readonly HitLocationRow[] {
    return LOCATION_ROWS[table];
}

/** Exact hit-location fact used by floating criticals and falling damage. */
export function hitLocationCellDefinition(
    table: MekHitLocationTable,
    roll: number,
    arc: MekHitArc,
): HitLocationCellDefinition {
    const row = LOCATION_DEFINITION_ROWS[table][roll - 2];
    if (!row) throw new RangeError('Hit-location roll must be an integer from 2 to 12.');
    if (arc === 'left') return row.leftSide;
    if (arc === 'right') return row.rightSide;
    return row.frontRear;
}

function locationCell(
    tableText: string,
    location: string,
    tableLabel = tableText,
    throughArmorCritical = false,
): HitLocationCellDefinition {
    return Object.freeze({ tableText, tableLabel, location, throughArmorCritical });
}

function tripodLegCell(
    tableText: string,
    tableLabel: string,
    tripodLegModifier: -1 | 0 | 1,
): HitLocationCellDefinition {
    return Object.freeze({ tableText, tableLabel, location: null, throughArmorCritical: false, tripodLegModifier });
}

function definitionRow(
    roll: string,
    left: keyof typeof HIT_LOCATION_CELLS,
    front: keyof typeof HIT_LOCATION_CELLS,
    right: keyof typeof HIT_LOCATION_CELLS,
): HitLocationDefinitionRow {
    return Object.freeze({
        roll,
        leftSide: HIT_LOCATION_CELLS[left],
        frontRear: HIT_LOCATION_CELLS[front],
        rightSide: HIT_LOCATION_CELLS[right],
    });
}

function displayHitLocationRows(rows: readonly HitLocationDefinitionRow[]): readonly HitLocationRow[] {
    return Object.freeze(rows.map(row => Object.freeze({
        roll: row.roll,
        leftSide: row.leftSide.tableText,
        frontRear: row.frontRear.tableText,
        rightSide: row.rightSide.tableText,
    })));
}

/**
 * The punch/kick location rows a Mek is struck on, naming location codes. Core Appendix A: a tripod uses the
 * standard tables and every leg hit rolls for its leg, so its punches read the biped table and its kicks the leg roll.
 */
export function mekPhysicalLocationRows(
    table: MekHitLocationTable,
    ruleset: CBTRuleset,
): readonly PhysicalLocationRow[] {
    const rules = gameRulesFor(ruleset);
    if (table === 'biped') return rules.physicalLocationRows;
    if (table === 'quad') return rules.quadPhysicalLocationRows;
    return Object.freeze(rules.physicalLocationRows.map(row => Object.freeze({
        ...row,
        kickLeftSide: tripodLegLocation(row.roll + 1),
        kickFrontRear: tripodLegLocation(row.roll),
        kickRightSide: tripodLegLocation(row.roll - 1),
    })));
}

/** The punch/kick location rows as printed tables show them. */
export function mekPhysicalLocationTableRows(
    table: MekHitLocationTable,
    ruleset: CBTRuleset,
): readonly PhysicalLocationRow[] {
    const text = (cell: string): string => cell.split('/').map(getMekLocationAbbreviation).join('/');
    return Object.freeze(mekPhysicalLocationRows(table, ruleset).map(row => Object.freeze({
        roll: row.roll,
        punchLeftSide: text(row.punchLeftSide),
        punchFrontRear: text(row.punchFrontRear),
        punchRightSide: text(row.punchRightSide),
        kickLeftSide: text(row.kickLeftSide),
        kickFrontRear: text(row.kickFrontRear),
        kickRightSide: text(row.kickRightSide),
    })));
}

/**
 * Core Appendix A: the leg a tripod leg hit strikes, from 1D6 with +1 for an attack from the left side and -1 from
 * the right side.
 */
export function tripodLegLocation(modifiedRoll: number): 'RL' | 'CL' | 'LL' {
    return modifiedRoll <= 2 ? 'RL' : modifiedRoll <= 4 ? 'CL' : 'LL';
}

export function referenceTableNotes(
    table: ClusterTableData,
    ruleset: CBTRuleset,
): readonly ReferenceTableNote[] {
    const ids: string[] = [...referenceTableNoteIds(table, ruleset)];
    if (table.hitLocationTable === 'tripod') ids.push('tripodLeg');
    return [...new Set(ids)].map(id => ({ id, text: NOTE_TEXT[id] ?? id }));
}

/** Short labels for the space below a printed cluster table. */
const RECORD_SHEET_NOTE_TEXT: Readonly<Record<ReferenceTableNoteId, string>> = {
    artemisIV: 'Artemis IV FCS: +2',
    artemisV: 'Artemis V FCS: +3',
    artemisProto: 'Prototype Artemis FCS: +1',
    mrm: 'MRM: -1',
    mrmWithoutApollo: 'MRM without Apollo: -1',
    apollo: 'Apollo MRM FCS: -1',
    apolloSaturation: 'Apollo SAT: AE = round(hits ÷ 3)',
    hag: 'HAG: short range +2, long range -2',
};

/** The equipment notes a record sheet prints under its cluster table. */
export function recordSheetClusterNotes(table: ClusterTableData, ruleset: CBTRuleset): readonly string[] {
    return referenceTableNoteIds(table, ruleset).map(id => RECORD_SHEET_NOTE_TEXT[id]);
}

/**
 * Derives the reference-table data from the unit's native component records.
 */
export function clusterTableForUnit(unit: Pick<UnitSummary, 'type' | 'subtype' | 'comp'>): ClusterTableData {
    // Summaries group identical mounts and retain quantities, but not individual links.
    const equipment: Equipment[] = [];
    let mrmCount = 0;
    let apolloCount = 0;
    for (const { eq, q } of flattenComponents(unit.comp)) {
        if (!eq) continue;
        equipment.push(eq);
        if (eq instanceof WeaponEquipment && isApolloCompatibleWeapon(eq)) mrmCount += q;
        if (isApolloEquipment(eq)) apolloCount += q;
    }
    const hitLocationTable = unit.type === 'Mek'
        ? unit.subtype.startsWith('Tripod') ? 'tripod'
            : unit.subtype.startsWith('Quad') ? 'quad' : 'biped'
        : undefined;
    return clusterTableForEquipment(hitLocationTable, equipment, mrmCount, Math.min(mrmCount, apolloCount));
}

/** The hit-location table a live Mek is struck on. */
export function mekHitLocationTable(entity: Pick<MekEntity, 'chassisConfig'>): MekHitLocationTable {
    return entity.chassisConfig === 'Tripod' ? 'tripod'
        : entity.chassisConfig === 'Quad' || entity.chassisConfig === 'QuadVee' ? 'quad' : 'biped';
}

/** Derives the printed hit-location and cluster columns directly from a live Mek. */
export function clusterTableForMekEntity(entity: MekEntity): ClusterTableData {
    return Object.freeze({ ...clusterTableForEntity(entity), hitLocationTable: mekHitLocationTable(entity) });
}

/** Derives cluster columns for any live entity without family-specific projections. */
export function clusterTableForEntity(entity: BaseEntity): ClusterTableData {
    const equipment: Equipment[] = [];
    let mrmCount = 0;
    let apolloCount = 0;
    for (const mount of entity.equipment()) {
        const item = mount.equipment;
        if (!item) continue;
        equipment.push(item);
        if (!(item instanceof WeaponEquipment) || !isApolloCompatibleWeapon(item)) continue;
        mrmCount++;
        if (entity.getLinkingMounts(mount).some(source => isApolloLink(source.equipment, item))) apolloCount++;
    }
    return clusterTableForEquipment(undefined, equipment, mrmCount, apolloCount);
}

function clusterTableForEquipment(
    hitLocationTable: MekHitLocationTable | undefined,
    equipment: readonly Equipment[],
    mrmCount: number,
    apolloCount: number,
): ClusterTableData {
    const sizes = new Set<number>();

    for (const item of equipment) {
        if (!(item instanceof WeaponEquipment)) continue;
        const rapidFireCount = item.getRapidFireCount();
        if (rapidFireCount > 1) {
            for (let size = 2; size <= rapidFireCount; size++) sizes.add(size);
            continue;
        }
        switch (item.ammoType) {
            case 'AC_LBX':
            case 'EXLRM':
            case 'IATM':
            case 'LRM':
            case 'LRM_IMP':
            case 'LRM_PRIMITIVE':
            case 'LRM_TORPEDO':
            case 'LRM_STREAK':
            case 'MML':
            case 'MRM':
            case 'NLRM':
            case 'ROCKET_LAUNCHER':
            case 'SBGAUSS':
            case 'SRM':
            case 'SRM_ADVANCED':
            case 'SRM_IMP':
            case 'SRM_PRIMITIVE':
            case 'SRM_TORPEDO':
            case 'SRM_STREAK':
            case 'ATM':
            case 'HAG':
                if (item.rackSize > 0) sizes.add(item.rackSize);
                break;
            case 'MG':
            case 'MG_HEAVY':
            case 'MG_LIGHT':
                if (item.hasFlag('F_MGA')) {
                    for (let size = 2; size <= 4; size++) sizes.add(size);
                }
                break;
        }
    }

    return Object.freeze({
        ...(hitLocationTable === undefined ? {} : { hitLocationTable }),
        clusterSizes: Object.freeze([...sizes].sort((left, right) => left - right)),
        equipment,
        mrmCount,
        apolloCount,
    });
}

/** The cluster penalties depend on the ruleset and on each launcher's own Apollo link. */
function referenceTableNoteIds(
    { equipment, mrmCount, apolloCount }: ClusterTableData,
    ruleset: CBTRuleset,
): readonly ReferenceTableNoteId[] {
    const flags = new Set<EquipmentFlag>(equipment.flatMap(item => [...item.flags]));
    const equipmentView = Object.freeze({
        hasFlag: (flag: string) => flags.has(flag as EquipmentFlag),
    });
    const noteIds: ReferenceTableNoteId[] = [];

    const artemisNote = artemisReferenceNoteFromFlags(flags);
    if (artemisNote !== null) noteIds.push(artemisNote);
    if (mrmCount > apolloCount && mrmClusterModifier(ruleset, false) !== 0) {
        noteIds.push(apolloCount > 0 ? 'mrmWithoutApollo' : 'mrm');
    }
    if (apolloCount > 0) {
        if (mrmClusterModifier(ruleset, true) !== 0) noteIds.push('apollo');
        if (supportsApolloSaturationModeForRuleset(ruleset)) noteIds.push('apolloSaturation');
    }
    if (isHagEquipment(equipmentView)) noteIds.push('hag');

    return noteIds;
}

export function clusterTableRows(clusterSizes: readonly number[]): readonly (readonly string[])[] {
    return Array.from({ length: 11 }, (_, index) => {
        const roll = index + 2;
        return [String(roll), ...clusterSizes.map(size => String(clusterHits(roll, size)))];
    });
}
