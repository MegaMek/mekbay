// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { compareText } from '../../utils/string.util';
import type { CrewMemberRuntimeState } from '../crew-member.model';
import { CrewMember,DEFAULT_GUNNERY_SKILL,DEFAULT_PILOTING_SKILL } from '../crew-member.model';
import type { BaseEntity } from '../entity/base-entity';
import type { CrewPositionId } from '../entity/entity-identifiers';
import { ImmutableIndex } from '../entity/immutable-collections';
import { effectiveEntityPilotingSkill } from '../entity/utils/battle-value/skill-facts';
import { crewSkillsForUnit } from '../unit-crew-policy';

export const MAX_CREW_NAME_LENGTH = 160;
export const MIN_CREW_SKILL = 0;
export const MAX_CREW_SKILL = 8;

export interface CrewAssignmentPosition {
    readonly positionId: CrewPositionId;
    readonly name: string;
    readonly gunnery: number;
    readonly piloting: number;
    readonly aeroGunnery?: number;
    readonly aeroPiloting?: number;
}

/** Immutable deployment facts; combat wounds and consciousness remain sparse runtime state. */
export interface CrewAssignment {
    readonly positions: readonly CrewAssignmentPosition[];
}

/** The skills used in an attack, whether this crew is the attacker or a linked defender. */
export function attackCrewSkills(entity: BaseEntity, crew: CrewAssignment) {
    if (entity.entityType === 'Mek') {
        const pilot = crew.positions.slice().sort((left, right) => compareText(left.positionId, right.positionId))[0];
        return Object.freeze({
            gunnery: pilot?.gunnery ?? DEFAULT_GUNNERY_SKILL,
            piloting: pilot?.piloting ?? DEFAULT_PILOTING_SKILL,
        });
    }
    const skills = crewSkillsForUnit(crew.positions[0], entity.unitType(), entity.unitSubtype());
    return Object.freeze({ gunnery: skills.gunnery, piloting: effectiveEntityPilotingSkill(entity, skills.piloting) });
}

export interface CrewPositionDefinition {
    readonly id: CrewPositionId;
    readonly occurrence: number;
}

export type CrewTopology = ReadonlyMap<CrewPositionId, CrewPositionDefinition>;

/** Health belongs to assigned people; vacant stations cannot retain combat state. */
export function assignedCrewRuntimeState(
    crew: ReadonlyMap<CrewPositionId, CrewMemberRuntimeState>,
    assignment: CrewAssignment,
): ReadonlyMap<CrewPositionId, CrewMemberRuntimeState> {
    const assigned = (id: CrewPositionId): boolean =>
        assignment.positions.some(position => position.positionId === id);
    for (const id of crew.keys()) {
        if (!assigned(id)) return new ImmutableIndex([...crew].filter(([positionId]) => assigned(positionId)));
    }
    return crew;
}

/** Commits pending wound deaths at the boundary selected by each unit's mechanics. */
export function commitCrewDeaths<State extends { readonly crew: ReadonlyMap<CrewPositionId, CrewMemberRuntimeState> }>(
    state: State,
): State {
    let crew: Map<CrewPositionId, CrewMemberRuntimeState> | undefined;
    for (const [positionId, current] of state.crew) {
        const member = CrewMember.from(current);
        const committed = member.commitDeath();
        if (committed === member) continue;
        crew ??= new Map(state.crew);
        crew.set(positionId, committed.toRuntimeState());
    }
    return crew === undefined ? state : { ...state, crew: new ImmutableIndex(crew) };
}

export function createDefaultCrewAssignment(crewPositions: CrewTopology): CrewAssignment {
    return freezeAssignment(canonicalCrewPositions(crewPositions).map(position => ({
        positionId: position.id,
        name: '',
        gunnery: DEFAULT_GUNNERY_SKILL,
        piloting: DEFAULT_PILOTING_SKILL,
    })));
}

export function canonicalizeCrewAssignment(
    crewPositions: CrewTopology,
    value: unknown,
): CrewAssignment {
    const record = requireExactRecord(value, ['positions'], 'crewAssignment');
    if (!Array.isArray(record['positions'])) throw new Error('crewAssignment.positions must be an array');

    const expected = canonicalCrewPositions(crewPositions);
    const expectedById = new Map(expected.map(position => [position.id, position] as const));
    const seen = new Set<CrewPositionId>();
    const parsed = new Map<CrewPositionId, CrewAssignmentPosition>();
    for (let index = 0; index < record['positions'].length; index += 1) {
        const path = `crewAssignment.positions[${index}]`;
        const item = requireExactRecord(
            record['positions'][index],
            ['positionId', 'name', 'gunnery', 'piloting'],
            path,
            ['aeroGunnery', 'aeroPiloting'],
        );
        const positionId = boundedPositionId(item['positionId'], `${path}.positionId`);
        if (!expectedById.has(positionId)) throw new Error(`${path}.positionId is not in the entity crew topology`);
        if (seen.has(positionId)) throw new Error(`${path}.positionId is duplicated`);
        seen.add(positionId);
        parsed.set(positionId, Object.freeze({
            positionId,
            name: boundedText(item['name'], MAX_CREW_NAME_LENGTH, `${path}.name`),
            gunnery: boundedSkill(item['gunnery'], `${path}.gunnery`),
            piloting: boundedSkill(item['piloting'], `${path}.piloting`),
            ...(item['aeroGunnery'] === undefined ? {} : { aeroGunnery: boundedSkill(item['aeroGunnery'], `${path}.aeroGunnery`) }),
            ...(item['aeroPiloting'] === undefined ? {} : { aeroPiloting: boundedSkill(item['aeroPiloting'], `${path}.aeroPiloting`) }),
        }));
    }
    return freezeAssignment(expected.flatMap(position => {
        const assigned = parsed.get(position.id);
        return assigned === undefined ? [] : [assigned];
    }));
}

/** Persistence must already use canonical entity-position order. */
export function assertCanonicalCrewAssignment(
    crewPositions: CrewTopology,
    value: unknown,
): CrewAssignment {
    const input = value as { readonly positions?: readonly { readonly positionId?: unknown }[] };
    const originalOrder = Array.isArray(input?.positions)
        ? input.positions.map(position => position?.positionId)
        : [];
    const canonical = canonicalizeCrewAssignment(crewPositions, value);
    if (originalOrder.length !== canonical.positions.length
        || canonical.positions.some((position, index) => originalOrder[index] !== position.positionId)) {
        throw new Error('crewAssignment.positions must use canonical entity-position order');
    }
    return canonical;
}

function canonicalCrewPositions(crewPositions: CrewTopology): readonly CrewPositionDefinition[] {
    return [...crewPositions.values()].sort((left, right) =>
        left.occurrence - right.occurrence || compareText(left.id, right.id));
}

function freezeAssignment(positions: readonly CrewAssignmentPosition[]): CrewAssignment {
    return Object.freeze({
        positions: Object.freeze(positions.map(position => Object.freeze({ ...position }))),
    });
}

function requireExactRecord(value: unknown, keys: readonly string[], path: string, optional: readonly string[] = []): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)
        || Object.getPrototypeOf(value) !== Object.prototype) {
        throw new Error(`${path} must be a plain object`);
    }
    const record = value as Record<string, unknown>;
    const actual = Object.keys(record).filter(key => !optional.includes(key)).sort(compareText);
    const expected = [...keys].sort(compareText);
    if (actual.length !== expected.length || actual.some((key, index) => key !== expected[index])) {
        throw new Error(`${path} must contain exactly: ${expected.join(', ')}`);
    }
    return record;
}

function boundedPositionId(value: unknown, path: string): CrewPositionId {
    if (typeof value !== 'string' || !value.trim() || value.length > 512 || value.includes('\0')) {
        throw new Error(`${path} must be a bounded non-empty string`);
    }
    return value as CrewPositionId;
}

function boundedText(value: unknown, maximum: number, path: string): string {
    if (typeof value !== 'string' || value.length > maximum || value.includes('\0')) {
        throw new Error(`${path} must be a string of at most ${maximum} characters`);
    }
    return value;
}

function boundedSkill(value: unknown, path: string): number {
    if (!Number.isSafeInteger(value) || (value as number) < MIN_CREW_SKILL
        || (value as number) > MAX_CREW_SKILL) {
        throw new Error(`${path} must be an integer from ${MIN_CREW_SKILL} to ${MAX_CREW_SKILL}`);
    }
    return value as number;
}
