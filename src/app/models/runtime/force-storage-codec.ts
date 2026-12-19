// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { eraMetadata } from '../../data/era-definitions';
import type { ArtilleryLaunch } from '../rules/artillery-flight';

import { isMekConvertedMode, type MekConvertedMode } from '../mek-conversion-mode';
import { packUuid, unpackUuid, packOpaqueId, unpackOpaqueId, UUID_PATTERN, COMPACT_UUID_PATTERN } from './compact-uuid';
import type { StoredForceRecord, StoredForceUnit, StoredForceGroup, StoredForceCrew } from './force-storage.model';
import { packForcePersonnel, unpackForcePersonnel, savedCrewHealthTarget, type AssignedForcePerson, type DecodedForcePersonnel } from './force-personnel-storage';
export type { StoredForceRecord } from './force-storage.model';

import { BOMB_SECTIONS, type BombSection } from '../aerospace-bomb.model';
import { VELOCITY_RECORD_FIELDS, type VelocityRecordField } from '../aerospace-velocity-record.model';
import { GameSystem } from '../common.model';
import { readInternalBayLoads } from './internal-bay-loads';
import { readVehicleCrewStun } from './non-mek-unit-persistence';
import { DEFAULT_GUNNERY_SKILL, DEFAULT_PILOTING_SKILL } from '../crew-member.model';
import type {
    ASSerializedForce,
    ASSerializedGroup,
    ASSerializedState,
    ASSerializedUnit,
    SerializedC3NetworkGroup,
    SerializedCondition,
    SerializedForce,
} from '../force-serialization';
import { isUnitConditionKey, type UnitConditionKey } from '../unit-condition.model';
import { isASMovementMode, isASUnitStatusId, type ASUnitStatusId } from '../as-turn-markers.model';
import {
    isC3NetworkRole,
    isC3NetworkType,
    type C3UnitPosition,
} from '../c3-network.model';
import { asUnitUuid, type UnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { asSourceHashCanary } from '../source-hash-canary';
import type { PinnedCustomUnitSource } from '../pinned-custom-unit-source';
import { planEmbeddedDesigns, decompressEmbeddedCustomDesigns, type EmbeddedCustomDesign } from '../custom-design-policy';
import {
    asArmorFaceId,
    asComponentId,
    asCrewPositionId,
    asLocationId,
    asSystemDamageTrackId,
} from '../entity/entity-identifiers';
import { isNativeEntityType } from '../entity/codec-capabilities';
import {
    isEquipmentStatus,
    isUnavailableEquipmentStatus,
    type EquipmentStatus,
    type UnavailableEquipmentStatus,
} from '../equipment-status.model';
import type {
    SerializedCBTEncounterStateV2,
    SerializedCBTForceV2,
    SerializedCBTUnitV2,
    SerializedEncounterNetworkV2,
    SerializedForceUnitEntryV2,
} from './persistence-v2';
import {
    asForceId,
    asSavedTargetRef,
} from './persistence-v2';
import {
    type SerializedCBTForceRoster,
} from './cbt-force-roster';
import {
    isNonMekEntityType,
    isSerializedNonMekUnit,
    type SerializedNonMekUnit,
} from './non-mek-unit-persistence';
import {
    DEFAULT_NON_MEK_INITIAL_STATE_PROFILE_ID,
    DEFAULT_FORCE_DEPLOYMENT_ID,
    DEFAULT_MEK_INITIAL_STATE_PROFILE_ID,
} from './unit-state-initializer';
import {
    isBombastLaserChargeState,
    isC3EmergencyMasterModeOverride,
    isC3EmergencyMasterOperatingTurns,
    isMekLocationConditionKey,
    isPpcCapacitorChargeState,
    type BombastLaserChargeState,
    type C3EmergencyMasterModeOverride,
    type C3EmergencyMasterOperatingTurns,
    type MekLocationConditionKey,
    type PpcCapacitorChargeState,
} from './runtime-state';
import {
    deserializeMekMovementPsrStateV2,
    serializeMekMovementPsrStateV2,
    type SerializedMekMovementPsrStateV2,
} from './mek-movement-psr-v2';
import {
    deserializeMekTurnStateV2,
    serializeMekTurnStateV2,
    type SerializedMekTurnStateV2,
} from './mek-turn-state-v2';
import type { EndTurnCheckpoint } from './end-turn-checkpoint';
import type { EquipmentRowOrderState } from './equipment-row-order';
import { isSparseMekGaussPowerState, type SparseMekGaussPowerState } from './mek-gauss-power';
import {
    isRuntimeHistoryMessageId,
    RUNTIME_HISTORY_MESSAGE,
    runtimeHistoryMessageCanReferenceUnit,
    type SerializedRuntimeHistoryMessage,
    type SerializedRuntimeHistoryTurn,
} from './runtime-history';
import {
    asMekRuleCheckTokenV2,
    isMekRuleCheckKeyV2,
    isMekRuleCheckStatusV2,
    type MekRuleCheckKeyV2,
    type MekRuleCheckStatusV2,
} from './mek-destruction-state-v2';
import {
    AS_FORCE_FIELD,
    AS_NETWORK_FIELD,
    AS_STATE_FIELD,
    CBT_BOMB_SECTION,
    CBT_BOMBAST_LASER_FIELD,
    CBT_VELOCITY_RECORD_FIELD,
    CBT_C3_EMERGENCY_MASTER_FIELD,
    CBT_COMPONENT_STATE_FIELD,
    CBT_DEPLOYMENT_METADATA_FIELD,
    CBT_ENCOUNTER_ENDPOINT_INDEX,
    CBT_ENCOUNTER_NETWORK_INDEX,
    CBT_EQUIPMENT_ROW_ORDER_FIELD,
    CBT_FORCE_FIELD,
    CBT_HEAT_FIELD,
    CBT_HISTORY_FIELD,
    CBT_HISTORY_MUTATION_TARGET_CODE,
    CBT_HISTORY_TURN_FIELD,
    CBT_MOVEMENT_DECLARATION_INDEX,
    CBT_MOVEMENT_FIELD,
    CBT_MOVEMENT_SOURCE_FIELD,
    CBT_NON_MEK_PENDING_COMBAT_FIELD,
    CBT_PENDING_COMBAT_FIELD,
    CBT_PPC_CAPACITOR_FIELD,
    CBT_TURN_FIELD,
    CBT_UNIT_FAMILY,
    CBT_UNIT_FIELD,
    FORCE_PAYLOAD_FIELD,
} from './force-storage-vocabulary';

/** Named identity and roster facts support database projection; state remains sparse. */
type CompactUnitUuid = string;
type CompactForce = Readonly<{
    [CBT_FORCE_FIELD.revision]: number;
    [CBT_FORCE_FIELD.history]?: readonly SerializedRuntimeHistoryTurn[];
    [CBT_FORCE_FIELD.encounter]?: unknown;
}>;
type DecodedCrewPosition = {
    positionId: ReturnType<typeof asCrewPositionId>;
    name: string;
    gunnery: number;
    piloting: number;
};
type DecodedUnitHeader = {
    instanceId: string;
    entity: UnitUuid;
    sourceHashCanary?: ReturnType<typeof asSourceHashCanary>;
    customSource?: PinnedCustomUnitSource;
    destroyed?: true;
    crew: DecodedCrewPosition[];
    members: readonly AssignedForcePerson[];
};
type DecodedGroup = {
    id: string;
    name?: string;
    color?: string;
    formationId?: string;
    formationLock?: true;
    formationTargetGroupId?: string;
    units: number[];
};

type CompactASNetwork = Readonly<{
    [AS_NETWORK_FIELD.instanceId]: string;
    [AS_NETWORK_FIELD.type]: string;
    [AS_NETWORK_FIELD.color]: string;
    [AS_NETWORK_FIELD.peerIds]?: readonly string[];
    [AS_NETWORK_FIELD.masterId]?: string;
    [AS_NETWORK_FIELD.masterComponentIndex]?: number;
    [AS_NETWORK_FIELD.members]?: readonly string[];
}>;

const UNIT_INSTANCE_ID_PREFIX = 'unit:';
const COMPACT_UNIT_INSTANCE_ID_PREFIX = '~u';

export function encodeForceForStorage(force: SerializedForce): StoredForceRecord {
    if (force.version === 1) return Object.freeze(clone(force)) as unknown as StoredForceRecord;
    if (force.version !== 2) throw new Error('Unsupported force persistence version');
    const { groups: _groups, c3Networks: _networks, cbt: _cbt, personnel: _personnel, ...metadata } = force;
    const people = packForcePersonnel(force);
    const current = { ...clone(metadata), timestamp: packTimestamp(force.timestamp),
        ...(people.personnel.length ? { personnel: people.personnel } : {}) };
    if (force.type === GameSystem.AS) {
        if (!Array.isArray(force.groups)) throw new Error('Current Alpha Strike persistence requires force groups');
        const groups = force.groups as ASSerializedGroup[];
        const units = groups.flatMap(group => group.units);
        const unitIndexes = new Map(units.map((unit, index) => [unit.id, index] as const));
        const groupIndexes = new Map(groups.map((group, index) => [group.id, index] as const));
        return Object.freeze({
            ...current,
            units: units.map(unit => packASUnit(unit, people.crewByUnit.get(unit.id))),
            groups: groups.map(group => packGroup(group, group.units.map(unit => unitIndexes.get(unit.id)!), groupIndexes)),
            ...(force.c3Networks?.length ? { a: { n: force.c3Networks.map(packASNetwork) } } : {}),
        });
    }
    if (force.type !== GameSystem.CBT || force.cbt === undefined) {
        throw new Error('Current CBT persistence requires a current CBT snapshot');
    }
    const cbt = force.cbt;
    const positions = new Map((cbt.encounter.c3Positions ?? []).map(position => [position.unitId, position] as const));
    const custom = cbt.units.filter(e => e.unit.customSource !== undefined);
    const plan = planEmbeddedDesigns(custom.map(e => ({ uuid: e.unit.entity, source: e.unit.customSource! })));
    const customIndexes = new Map(custom.map((e, i) => [e.instanceId, plan.indexes[i]]));
    const packedUnits = cbt.units.map(entry => packCBTUnit(entry.unit, people.crewByUnit.get(entry.instanceId),
        positions.get(entry.instanceId), customIndexes.get(entry.instanceId)));
    return Object.freeze({
        ...current,
        ...(plan.compressed ? { customDesigns: plan.compressed } : {}),
        units: packedUnits,
        groups: packRoster(cbt.roster, cbt.units),
        cbt: packForce(cbt),
    });
}

/**
 * Reads a stored force. Fields this version does not know are dropped, so a field retired from the format is shed by
 * the next save. A unit whose saved state cannot be read fails the whole force unless `onUnreadableUnitState` is given:
 * then the unit loads pristine, keeping its identity and crew, and the callback hears its ID.
 */
export function decodeForceFromStorage(
    value: unknown,
    onUnreadableUnitState?: (unitId: string) => void,
): SerializedForce {
    const root = record(value, 'force');
    if (root['version'] === 1 || root['version'] === undefined) {
        const { eraId, ...legacy } = root;
        return { ...clone(legacy), version: 1, ...eraMetadata(eraId) } as unknown as SerializedForce;
    }
    if (root['version'] !== 2) throw new Error('Unsupported force persistence version');
    const metadata = unpackMetadata(root);
    const designs = decompressEmbeddedCustomDesigns(root['customDesigns']);
    if (metadata.type !== GameSystem.CBT && designs.length) throw new Error('Custom designs require a CBT force');
    const units = array(root['units'], 'force.units');
    const groups = unpackGroups(root['groups'], units.length);
    const unitIds = units.map((unit, index) => {
        const path = `force.units[${index}].id`;
        const id = text(record(unit, `force.units[${index}]`)['id'], path);
        return metadata.type === GameSystem.AS ? unpackOpaqueId(id, path) : unpackUnitInstanceId(id, path);
    });
    requireUniqueIds(unitIds, 'force.units');
    const people = unpackForcePersonnel(root['personnel'], units, unitIds, metadata.type);
    const common = { ...metadata, personnel: people.snapshot };
    if (metadata.type === GameSystem.AS) return unpackASForce(root, common, units, groups, onUnreadableUnitState);
    return { ...common, cbt: unpackForce(record(root['cbt'], 'force.cbt'), metadata.instanceId, units, groups, people, designs,
        onUnreadableUnitState) };
}

function packASUnit(unit: ASSerializedUnit, crew: StoredForceCrew | undefined): StoredForceUnit {
    const state = packASState(unit);
    return compactObject({
        id: packOpaqueId(unit.id),
        uuid: packUuid(unit.uuid),
        sourceHash: unit.sourceHashCanary,
        updatedTs: unit.updatedTs,
        crew,
        destroyed: unit.state?.destroyed || undefined,
        state,
    }) as unknown as StoredForceUnit;
}

function packASState(unit: ASSerializedUnit): Readonly<Record<string, unknown>> | undefined {
    const state = unit.state;
    const packed = compactObject({
        [AS_STATE_FIELD.formationAbilities]: unit.formationAbilities === undefined ? undefined : [...unit.formationAbilities],
        [AS_STATE_FIELD.c3Position]: state?.c3Position === undefined ? undefined : [state.c3Position.x, state.c3Position.y],
        [AS_STATE_FIELD.modified]: state?.modified ? 1 : undefined,
        [AS_STATE_FIELD.conditions]: state?.conditions?.map(packASCondition),
        [AS_STATE_FIELD.heat]: state?.heat?.slice(),
        [AS_STATE_FIELD.armor]: state?.armor?.slice(),
        [AS_STATE_FIELD.internal]: state?.internal?.slice(),
        [AS_STATE_FIELD.criticals]: state?.crits?.map(row => [...row]),
        [AS_STATE_FIELD.physicalCriticals]: state?.pCrits?.map(row => [...row]),
        [AS_STATE_FIELD.consumed]: state?.consumed === undefined ? undefined
            : Object.fromEntries(Object.entries(state.consumed).map(([key, pair]) => [key, [...pair]])),
        [AS_STATE_FIELD.exhausted]: state?.exhausted?.map(row => [...row]),
        [AS_STATE_FIELD.movement]: state?.move,
        [AS_STATE_FIELD.statuses]: state?.statuses?.map(row => [...row]),
    });
    return Object.keys(packed).length === 0 ? undefined : packed;
}

function packASCondition(condition: SerializedCondition): unknown {
    if (typeof condition === 'string') return condition;
    return tuple(
        condition.key,
        condition.value === undefined && condition.pending ? null : condition.value,
        condition.pending ? 1 : undefined,
    );
}

function packASNetwork(network: SerializedC3NetworkGroup): CompactASNetwork {
    return compactObject({
        [AS_NETWORK_FIELD.instanceId]: packOpaqueId(network.id),
        [AS_NETWORK_FIELD.type]: network.type,
        [AS_NETWORK_FIELD.color]: network.color,
        [AS_NETWORK_FIELD.peerIds]: network.peerIds?.map(packOpaqueId),
        [AS_NETWORK_FIELD.masterId]: network.masterId === undefined
            ? undefined
            : packOpaqueId(network.masterId),
        [AS_NETWORK_FIELD.masterComponentIndex]: network.masterCompIndex,
        [AS_NETWORK_FIELD.members]: network.members?.map(packNetworkMember),
    }) as CompactASNetwork;
}

function unpackASForce(
    root: Record<string, unknown>, metadata: Omit<SerializedForce, 'groups' | 'cbt' | 'c3Networks'>,
    rows: readonly unknown[], groups: readonly DecodedGroup[], onUnreadableUnitState?: (unitId: string) => void,
): ASSerializedForce {
    const compact = root['a'] === undefined ? {} : record(root['a'], 'force.a');
    const units = rows.map((row, index) => unpackASUnit(row, 'force.units[' + index + ']', onUnreadableUnitState));
    requireUniqueIds(units.map(unit => unit.id), 'force.units');
    const networks = compact[AS_FORCE_FIELD.networks] === undefined ? undefined
        : array(compact[AS_FORCE_FIELD.networks], 'force.a.n').map((value, index) => unpackASNetwork(value, 'force.a.n[' + index + ']'));
    return {
        ...metadata, version: 2, type: GameSystem.AS,
        groups: groups.map(group => ({ ...group, units: group.units.map(index => units[index]!) })),
        ...(networks === undefined ? {} : { c3Networks: networks }),
    };
}

function unpackASUnit(value: unknown, path: string, onUnreadableUnitState?: (unitId: string) => void): ASSerializedUnit {
    const unit = record(value, path);
    const identity = {
        id: unpackOpaqueId(text(unit['id'], path + '.id'), path + '.id'),
        uuid: unpackUnitUuid(unit['uuid'], path + '.uuid'),
        ...(unit['sourceHash'] === undefined ? {} : { sourceHashCanary: unpackSourceHashCanary(unit['sourceHash'], path + '.sourceHash') }),
        ...(unit['updatedTs'] === undefined ? {} : { updatedTs: finiteNumber(unit['updatedTs'], path + '.updatedTs') }),
    };
    try {
        const state = unit['state'] === undefined ? {} : record(unit['state'], path + '.state');
        const mutableState = unpackASState(state, path + '.state');
        const destroyed = optionalTrue(unit['destroyed'], path + '.destroyed');
        const c3Position = state[AS_STATE_FIELD.c3Position] === undefined ? undefined
            : unpackC3Position(state[AS_STATE_FIELD.c3Position], path + '.state.c3');
        return {
            ...identity,
            ...(state[AS_STATE_FIELD.formationAbilities] === undefined ? {} : { formationAbilities: unpackTextArray(state[AS_STATE_FIELD.formationAbilities], path + '.state.f') }),
            ...(Object.keys(mutableState).length || c3Position || destroyed ? { state: {
                ...mutableState, ...(destroyed ? { destroyed } : {}), ...(c3Position ? { c3Position } : {}),
            } } : {}),
        };
    } catch (error) {
        if (onUnreadableUnitState === undefined) throw error;
        onUnreadableUnitState(identity.id);
        return identity;
    }
}

function unpackASState(value: unknown, path: string): ASSerializedState {
    const state = record(value, path);
    const movement = state[AS_STATE_FIELD.movement];
    return {
        ...(state[AS_STATE_FIELD.modified] === undefined ? {} : {
            modified: truthyOne(
                state[AS_STATE_FIELD.modified],
                `${path}.${AS_STATE_FIELD.modified}`,
            ),
        }),
        ...(state[AS_STATE_FIELD.conditions] === undefined ? {} : {
            conditions: array(
                state[AS_STATE_FIELD.conditions],
                `${path}.${AS_STATE_FIELD.conditions}`,
            ).map((condition, index) => unpackASCondition(
                condition,
                `${path}.${AS_STATE_FIELD.conditions}[${index}]`,
            )),
        }),
        ...(state[AS_STATE_FIELD.heat] === undefined ? {} : {
            heat: unpackASPair(state[AS_STATE_FIELD.heat], `${path}.${AS_STATE_FIELD.heat}`),
        }),
        ...(state[AS_STATE_FIELD.armor] === undefined ? {} : {
            armor: unpackASPair(state[AS_STATE_FIELD.armor], `${path}.${AS_STATE_FIELD.armor}`),
        }),
        ...(state[AS_STATE_FIELD.internal] === undefined ? {} : {
            internal: unpackASPair(
                state[AS_STATE_FIELD.internal],
                `${path}.${AS_STATE_FIELD.internal}`,
            ),
        }),
        ...(state[AS_STATE_FIELD.criticals] === undefined ? {} : {
            crits: unpackASCriticalRows(
                state[AS_STATE_FIELD.criticals],
                `${path}.${AS_STATE_FIELD.criticals}`,
            ),
        }),
        ...(state[AS_STATE_FIELD.physicalCriticals] === undefined ? {} : {
            pCrits: unpackASCriticalRows(
                state[AS_STATE_FIELD.physicalCriticals],
                `${path}.${AS_STATE_FIELD.physicalCriticals}`,
            ),
        }),
        ...(state[AS_STATE_FIELD.consumed] === undefined ? {} : {
            consumed: unpackASConsumed(
                state[AS_STATE_FIELD.consumed],
                `${path}.${AS_STATE_FIELD.consumed}`,
            ),
        }),
        ...(state[AS_STATE_FIELD.exhausted] === undefined ? {} : {
            exhausted: unpackASExhausted(
                state[AS_STATE_FIELD.exhausted],
                `${path}.${AS_STATE_FIELD.exhausted}`,
            ),
        }),
        // A mode or status this build does not know is dropped; the rest of the unit's state stays readable.
        ...(isASMovementMode(movement) ? { move: movement } : {}),
        ...(state[AS_STATE_FIELD.statuses] === undefined ? {} : {
            statuses: unpackASCriticalRows(state[AS_STATE_FIELD.statuses], `${path}.${AS_STATE_FIELD.statuses}`)
                .filter((row): row is [ASUnitStatusId, number] => isASUnitStatusId(row[0])),
        }),
    };
}

function unpackASCondition(value: unknown, path: string): SerializedCondition {
    if (typeof value === 'string') {
        if (!isUnitConditionKey(value)) throw new Error(`${path} is not a unit condition`);
        return value;
    }
    const row = array(value, path);
    if (row.length < 1 || row.length > 3) throw new Error(`${path} is not a compact condition`);
    const key = text(row[0], `${path}[0]`);
    if (!isUnitConditionKey(key)) throw new Error(`${path}[0] is not a unit condition`);
    const counted = row[1] === undefined || row[1] === null
        ? undefined
        : finiteNumber(row[1], `${path}[1]`);
    return {
        key,
        ...(counted === undefined ? {} : { value: counted }),
        ...(row[2] === undefined ? {} : { pending: truthyOne(row[2], `${path}[2]`) }),
    };
}

function unpackC3Position(value: unknown, path: string): { x: number; y: number } {
    const row = array(value, path);
    if (row.length !== 2) throw new Error(`${path} is not a C3 position`);
    return { x: finiteNumber(row[0], `${path}[0]`), y: finiteNumber(row[1], `${path}[1]`) };
}

function unpackASPair(value: unknown, path: string): [number, number] {
    const row = array(value, path);
    if (row.length !== 2) throw new Error(`${path} is not an Alpha Strike value pair`);
    return [finiteNumber(row[0], `${path}[0]`), finiteNumber(row[1], `${path}[1]`)];
}

function unpackASCriticalRows(value: unknown, path: string): [string, number][] {
    return array(value, path).map((entry, index) => {
        const rowPath = `${path}[${index}]`;
        const row = array(entry, rowPath);
        if (row.length !== 2) throw new Error(`${rowPath} is not an Alpha Strike critical row`);
        return [text(row[0], `${rowPath}[0]`), finiteNumber(row[1], `${rowPath}[1]`)];
    });
}

function unpackASConsumed(value: unknown, path: string): Record<string, [number, number]> {
    const source = record(value, path);
    return Object.fromEntries(Object.entries(source).map(([key, pair]) => [
        key,
        unpackASPair(pair, `${path}.${key}`),
    ]));
}

function unpackASExhausted(value: unknown, path: string): [string[], string[], string[]] {
    const row = array(value, path);
    if (row.length !== 3) throw new Error(`${path} is not an Alpha Strike exhausted-ability row`);
    return [
        unpackTextArray(row[0], `${path}[0]`),
        unpackTextArray(row[1], `${path}[1]`),
        unpackTextArray(row[2], `${path}[2]`),
    ];
}

function unpackASNetwork(value: unknown, path: string): SerializedC3NetworkGroup {
    const network = record(value, path);
    return {
        id: unpackOpaqueId(
            text(network[AS_NETWORK_FIELD.instanceId], `${path}.${AS_NETWORK_FIELD.instanceId}`),
            `${path}.${AS_NETWORK_FIELD.instanceId}`,
        ),
        type: text(
            network[AS_NETWORK_FIELD.type],
            `${path}.${AS_NETWORK_FIELD.type}`,
        ) as SerializedC3NetworkGroup['type'],
        color: text(network[AS_NETWORK_FIELD.color], `${path}.${AS_NETWORK_FIELD.color}`),
        ...(network[AS_NETWORK_FIELD.peerIds] === undefined ? {} : {
            peerIds: unpackTextArray(
                network[AS_NETWORK_FIELD.peerIds],
                `${path}.${AS_NETWORK_FIELD.peerIds}`,
            ).map((id, index) => unpackOpaqueId(
                id,
                `${path}.${AS_NETWORK_FIELD.peerIds}[${index}]`,
            )),
        }),
        ...(network[AS_NETWORK_FIELD.masterId] === undefined ? {} : {
            masterId: unpackOpaqueId(
                text(network[AS_NETWORK_FIELD.masterId], `${path}.${AS_NETWORK_FIELD.masterId}`),
                `${path}.${AS_NETWORK_FIELD.masterId}`,
            ),
        }),
        ...(network[AS_NETWORK_FIELD.masterComponentIndex] === undefined ? {} : {
            masterCompIndex: integer(
                network[AS_NETWORK_FIELD.masterComponentIndex],
                `${path}.${AS_NETWORK_FIELD.masterComponentIndex}`,
            ),
        }),
        ...(network[AS_NETWORK_FIELD.members] === undefined ? {} : {
            members: unpackTextArray(
                network[AS_NETWORK_FIELD.members],
                `${path}.${AS_NETWORK_FIELD.members}`,
            ).map((member, index) => unpackNetworkMember(
                member,
                `${path}.${AS_NETWORK_FIELD.members}[${index}]`,
            )),
        }),
    };
}

function packTimestamp(value: string): number {
    const parsed = Date.parse(value);
    if (!Number.isSafeInteger(parsed)) throw new Error('Force timestamp is invalid');
    return parsed;
}

function unpackTimestamp(value: unknown, path: string): string {
    const parsed = integer(value, path);
    const date = new Date(parsed);
    if (!Number.isFinite(date.getTime())) throw new Error(`${path} is not a valid timestamp`);
    return date.toISOString();
}

function packUnitInstanceId(value: string): string {
    if (value.startsWith(UNIT_INSTANCE_ID_PREFIX)) {
        const uuid = value.slice(UNIT_INSTANCE_ID_PREFIX.length);
        if (UUID_PATTERN.test(uuid)) return `${COMPACT_UNIT_INSTANCE_ID_PREFIX}${packUuid(uuid)}`;
    }
    return packOpaqueId(value);
}

function unpackUnitInstanceId(value: string, path: string): string {
    const compactUuid = value.startsWith(COMPACT_UNIT_INSTANCE_ID_PREFIX)
        ? value.slice(COMPACT_UNIT_INSTANCE_ID_PREFIX.length)
        : null;
    return compactUuid !== null && COMPACT_UUID_PATTERN.test(compactUuid)
        ? `${UNIT_INSTANCE_ID_PREFIX}${unpackUuid(compactUuid, path)}`
        : unpackOpaqueId(value, path);
}

function packNetworkMember(value: string): string {
    const matched = value.match(/^([0-9a-f-]{36}):(\d+)$/iu);
    return matched && UUID_PATTERN.test(matched[1]!)
        ? `${packOpaqueId(matched[1]!)}:${matched[2]}`
        : packOpaqueId(value);
}

function unpackNetworkMember(value: string, path: string): string {
    const matched = value.match(/^(~[A-Za-z0-9_-]{22}):(\d+)$/u);
    return matched
        ? `${unpackOpaqueId(matched[1]!, path)}:${matched[2]}`
        : unpackOpaqueId(value, path);
}

function unpackMetadata(root: Record<string, unknown>): Omit<SerializedForce, 'groups' | 'cbt' | 'c3Networks'> {
    const type = root['type'];
    if (type !== GameSystem.AS && type !== GameSystem.CBT) throw new Error('Unsupported force game system');
    return {
        version: 2, type,
        timestamp: unpackTimestamp(root['timestamp'], 'force.timestamp'),
        instanceId: text(root['instanceId'], 'force.instanceId'),
        name: text(root['name'], 'force.name'),
        ...(root['note'] === undefined ? {} : { note: text(root['note'], 'force.note') }),
        ...(root['tags'] === undefined ? {} : { tags: unpackTextArray(root['tags'], 'force.tags') }),
        ...(root['factionId'] === undefined ? {} : { factionId: integer(root['factionId'], 'force.factionId') }),
        ...(root['factionLock'] === undefined ? {} : { factionLock: booleanValue(root['factionLock'], 'force.factionLock') }),
        ...eraMetadata(root['eraId']),
        ...(root['eraLock'] === undefined ? {} : { eraLock: booleanValue(root['eraLock'], 'force.eraLock') }),
        ...(root['bv'] === undefined ? {} : { bv: finiteNumber(root['bv'], 'force.bv') }),
        ...(root['pv'] === undefined ? {} : { pv: finiteNumber(root['pv'], 'force.pv') }),
        ...(root['owned'] === undefined ? {} : { owned: booleanValue(root['owned'], 'force.owned') }),
    };
}

function packForce(force: SerializedCBTForceV2): CompactForce {
    const historyEmpty = force.history[CBT_HISTORY_FIELD.unitIds].length === 0
        && force.history[CBT_HISTORY_FIELD.turns].length === 0;
    const encounterEmpty = force.encounter.networks.length === 0;
    return Object.freeze({
        [CBT_FORCE_FIELD.revision]: force.forceRevision,
        ...(historyEmpty ? {} : {
            [CBT_FORCE_FIELD.history]: packHistory(force.history, force.units),
        }),
        ...(encounterEmpty ? {} : {
            [CBT_FORCE_FIELD.encounter]: packEncounter(force.encounter, force.units),
        }),
    });
}

function unpackForce(value: Record<string, unknown>, forceId: string, compactUnits: readonly unknown[], groups: readonly DecodedGroup[], people: DecodedForcePersonnel, designs: readonly EmbeddedCustomDesign[], onUnreadableUnitState?: (unitId: string) => void): SerializedCBTForceV2 {
    const forcePath = `force.${FORCE_PAYLOAD_FIELD.classicBattleTech}`;
    const revision = integer(
        value[CBT_FORCE_FIELD.revision],
        `${forcePath}.${CBT_FORCE_FIELD.revision}`,
    );
    const unitsPath = 'force.units';
    const decodedUnits = compactUnits.map((entry, index) =>
        unpackUnitEntry(entry, `${unitsPath}[${index}]`, people, designs, onUnreadableUnitState));
    const units = decodedUnits.map(decoded => decoded.entry);
    requireUniqueIds(units.map(unit => unit.instanceId), unitsPath);
    const c3Positions = decodedUnits.flatMap(({ entry, c3Position }): C3UnitPosition[] =>
        c3Position === undefined ? [] : [{ unitId: entry.instanceId, ...c3Position }])
        .sort((left, right) => left.unitId < right.unitId ? -1 : left.unitId > right.unitId ? 1 : 0);
    const unpackedEncounter = value[CBT_FORCE_FIELD.encounter] === undefined
        ? emptyEncounter()
        : unpackEncounter(
            value[CBT_FORCE_FIELD.encounter],
            `${forcePath}.${CBT_FORCE_FIELD.encounter}`,
            units,
        );
    const encounter = c3Positions.length === 0 ? unpackedEncounter : {
        ...unpackedEncounter,
        c3Positions,
    };
    return {
        forceId: asForceId(forceId),
        forceRevision: revision,
        history: value[CBT_FORCE_FIELD.history] === undefined
            ? {
                [CBT_HISTORY_FIELD.unitIds]: [],
                [CBT_HISTORY_FIELD.turns]: [],
            }
            : unpackHistory(
                value[CBT_FORCE_FIELD.history],
                `${forcePath}.${CBT_FORCE_FIELD.history}`,
                units,
            ),
        units,
        roster: unpackRoster(groups, units, people),
        encounter,
    };
}

/**
 * Storage history uses force-unit ordinals directly. A recently removed unit has
 * no force ordinal, so only that uncommon reference carries its compact ID inline.
 */
function packHistory(
    history: SerializedCBTForceV2['history'],
    units: readonly SerializedForceUnitEntryV2[],
): readonly SerializedRuntimeHistoryTurn[] {
    const forceUnitIndexes = new Map(units.map((unit, index) => [unit.instanceId, index] as const));
    const historyToStorageReference = history[CBT_HISTORY_FIELD.unitIds].map(instanceId =>
        forceUnitIndexes.get(instanceId) ?? packUnitInstanceId(instanceId));
    return mapHistoryTurns(
        history[CBT_HISTORY_FIELD.turns],
        (message, messagePath) => packHistoryMutationTarget(remapHistoryUnitReference(
            message,
            historyToStorageReference,
            messagePath,
        ), messagePath),
    );
}

function unpackHistory(
    value: unknown,
    path: string,
    units: readonly SerializedForceUnitEntryV2[],
): SerializedCBTForceV2['history'] {
    const historyUnitIds: string[] = [];
    const historyIndexByUnitId = new Map<string, number>();
    const turns = mapHistoryTurns(array(value, path), (compactMessage, messagePath) => {
        const message = unpackHistoryMutationTarget(compactMessage, messagePath);
        if (!runtimeHistoryMessageCanReferenceUnit(message[0]) || message.length < 2) {
            return message;
        }
        const rawReference = message[1];
        const instanceId = typeof rawReference === 'number'
            ? units[integer(rawReference, `${messagePath}[1]`)]?.instanceId
            : typeof rawReference === 'string'
                ? unpackUnitInstanceId(rawReference, `${messagePath}[1]`)
                : undefined;
        if (instanceId === undefined) throw new Error(`${messagePath}[1] has no force unit`);
        let historyIndex = historyIndexByUnitId.get(instanceId);
        if (historyIndex === undefined) {
            historyIndex = historyUnitIds.length;
            historyUnitIds.push(instanceId);
            historyIndexByUnitId.set(instanceId, historyIndex);
        }
        return Object.freeze([
            message[0],
            historyIndex,
            ...message.slice(2),
        ]) as SerializedRuntimeHistoryMessage;
    }, path);
    return {
        [CBT_HISTORY_FIELD.unitIds]: Object.freeze(historyUnitIds),
        [CBT_HISTORY_FIELD.turns]: turns,
    };
}

function mapHistoryTurns(
    value: readonly unknown[],
    mapMessage: (
        message: SerializedRuntimeHistoryMessage,
        path: string,
    ) => SerializedRuntimeHistoryMessage,
    path = 'history',
): readonly SerializedRuntimeHistoryTurn[] {
    // A message of a kind this version does not know is dropped, like an unknown field; so is a phase or turn it leaves
    // empty (saves keep only phases with messages).
    return Object.freeze(value.flatMap((rawTurn, turnIndex) => {
        const turnPath = `${path}[${turnIndex}]`;
        const turn = record(rawTurn, turnPath);
        const numberField = CBT_HISTORY_TURN_FIELD.turnNumber;
        const phasesField = CBT_HISTORY_TURN_FIELD.phases;
        const turnNumber = integer(turn[numberField], `${turnPath}.${numberField}`);
        const phases = array(turn[phasesField], `${turnPath}.${phasesField}`).flatMap((rawPhase, phaseIndex) => {
            const messages = array(rawPhase, `${turnPath}.${phasesField}[${phaseIndex}]`).flatMap((rawMessage, messageIndex) => {
                const messagePath = `${turnPath}.${phasesField}[${phaseIndex}][${messageIndex}]`;
                const row = array(rawMessage, messagePath);
                if (!isRuntimeHistoryMessageId(row[0])) return [];
                return [mapMessage(
                    Object.freeze(row.map(value => value !== null && typeof value === 'object'
                        ? clone(value)
                        : value)) as SerializedRuntimeHistoryMessage,
                    messagePath,
                )];
            });
            return messages.length === 0 ? [] : [Object.freeze(messages)];
        });
        return phases.length === 0 ? [] : [Object.freeze({
            [numberField]: turnNumber,
            [phasesField]: Object.freeze(phases),
        })];
    }));
}

function remapHistoryUnitReference(
    message: SerializedRuntimeHistoryMessage,
    historyToStorageReference: readonly (number | string)[],
    path: string,
): SerializedRuntimeHistoryMessage {
    if (!runtimeHistoryMessageCanReferenceUnit(message[0]) || typeof message[1] !== 'number') {
        return message;
    }
    const storageReference = historyToStorageReference[message[1]];
    if (storageReference === undefined) throw new Error(`${path} has an invalid unit index`);
    return Object.freeze([
        message[0],
        storageReference,
        ...message.slice(2),
    ]) as SerializedRuntimeHistoryMessage;
}

function packHistoryMutationTarget(
    message: SerializedRuntimeHistoryMessage,
    path: string,
): SerializedRuntimeHistoryMessage {
    const index = historyMutationTargetIndex(message[0]);
    if (index === null || message.length <= index) return message;
    const target = message[index];
    const code = target === 'committed'
        ? CBT_HISTORY_MUTATION_TARGET_CODE.committed
        : target === 'pending'
            ? CBT_HISTORY_MUTATION_TARGET_CODE.pending
            : undefined;
    if (code === undefined) throw new Error(`${path}[${index}] is not a history mutation target`);
    return Object.freeze([
        ...message.slice(0, index),
        code,
        ...message.slice(index + 1),
    ]) as SerializedRuntimeHistoryMessage;
}

function unpackHistoryMutationTarget(
    message: SerializedRuntimeHistoryMessage,
    path: string,
): SerializedRuntimeHistoryMessage {
    const index = historyMutationTargetIndex(message[0]);
    if (index === null || message.length <= index) return message;
    const code = message[index];
    const target = code === CBT_HISTORY_MUTATION_TARGET_CODE.committed
        ? 'committed'
        : code === CBT_HISTORY_MUTATION_TARGET_CODE.pending
            ? 'pending'
            : undefined;
    if (target === undefined) throw new Error(`${path}[${index}] is not a compact history mutation target`);
    return Object.freeze([
        ...message.slice(0, index),
        target,
        ...message.slice(index + 1),
    ]) as SerializedRuntimeHistoryMessage;
}

function historyMutationTargetIndex(messageId: SerializedRuntimeHistoryMessage[0]): 4 | 6 | null {
    switch (messageId) {
        case RUNTIME_HISTORY_MESSAGE.DAMAGE_ARMOR:
        case RUNTIME_HISTORY_MESSAGE.REPAIR_ARMOR:
        case RUNTIME_HISTORY_MESSAGE.DAMAGE_INTERNAL:
        case RUNTIME_HISTORY_MESSAGE.REPAIR_INTERNAL:
        case RUNTIME_HISTORY_MESSAGE.DAMAGE_CRITICAL:
        case RUNTIME_HISTORY_MESSAGE.REPAIR_CRITICAL:
        case RUNTIME_HISTORY_MESSAGE.COMPONENT_STATUS:
            return 4;
        case RUNTIME_HISTORY_MESSAGE.LOCATION_CONDITION_CHANGED:
            return 6;
        default:
            return null;
    }
}

function packCBTUnit(
    unit: SerializedCBTUnitV2 | SerializedNonMekUnit,
    crew: StoredForceCrew | undefined, c3Position: C3UnitPosition | undefined,
    customDesign: number | undefined,
): StoredForceUnit {
    const state = isSerializedNonMekUnit(unit) ? packNonMekUnit(unit, c3Position) : packMekUnit(unit, c3Position);
    return compactObject({
        id: packUnitInstanceId(unit.instanceId),
        uuid: packUnitUuid(unit.entity),
        sourceHash: unit.sourceHashCanary,
        customDesign,
        destroyed: unit.destroyed || undefined,
        crew,
        state: Object.keys(state).length === 0 ? undefined : state,
    }) as unknown as StoredForceUnit;
}

type DecodedUnitEntry = Readonly<{ entry: SerializedForceUnitEntryV2; c3Position?: { x: number; y: number } }>;

function unpackUnitEntry(
    value: unknown,
    path: string,
    people: DecodedForcePersonnel,
    designs: readonly EmbeddedCustomDesign[],
    onUnreadableUnitState?: (unitId: string) => void,
): DecodedUnitEntry {
    const row = record(value, path);
    const instanceId = unpackUnitInstanceId(text(row['id'], path + '.id'), path + '.id');
    const entity = unpackUnitUuid(row['uuid'], path + '.uuid');
    const design = row['customDesign'] === undefined ? undefined : designs[integer(row['customDesign'], path + '.customDesign')];
    if (row['customDesign'] !== undefined && (!design || design.uuid !== entity)) {
        throw new Error('Invalid embedded custom design reference');
    }
    const members = people.membersByUnit.get(instanceId) ?? [];
    const destroyed = optionalTrue(row['destroyed'], path + '.destroyed');
    const header: DecodedUnitHeader = {
        instanceId,
        entity,
        ...(row['sourceHash'] === undefined ? {} : { sourceHashCanary: unpackSourceHashCanary(row['sourceHash'], path + '.sourceHash') }),
        ...(design === undefined ? {} : { customSource: design.source }),
        ...(destroyed ? { destroyed } : {}),
        crew: members.map(({ positionId, person }) => ({
            positionId: asCrewPositionId(positionId),
            name: person.name ?? '',
            gunnery: person.gunnery ?? DEFAULT_GUNNERY_SKILL,
            piloting: person.piloting ?? DEFAULT_PILOTING_SKILL,
            ...(person.aeroGunnery === undefined ? {} : { aeroGunnery: person.aeroGunnery }),
            ...(person.aeroPiloting === undefined ? {} : { aeroPiloting: person.aeroPiloting }),
        })),
        members,
    };
    const statePath = path + '.state';
    try {
        return unpackUnitState(row['state'] === undefined ? {} : record(row['state'], statePath), statePath, header);
    } catch (error) {
        if (onUnreadableUnitState === undefined) throw error;
        onUnreadableUnitState(instanceId);
        return unpackUnitState(pristineUnitState(row['state']), statePath, header);
    }
}

function unpackUnitState(state: Record<string, unknown>, path: string, header: DecodedUnitHeader): DecodedUnitEntry {
    const family = state[CBT_UNIT_FIELD.family];
    const unit = family === undefined || family === CBT_UNIT_FAMILY.mek
        ? unpackMekUnit(state, path, header)
        : family === CBT_UNIT_FAMILY.nonMekEntity
            ? unpackNonMekUnit(state, path, header)
            : fail(path + '.k is not a current unit family');
    const c3Position = state[CBT_UNIT_FIELD.c3Position] === undefined
        ? undefined
        : unpackC3Position(state[CBT_UNIT_FIELD.c3Position], `${path}.${CBT_UNIT_FIELD.c3Position}`);
    return {
        entry: { instanceId: unit.instanceId, stateRevision: unit.stateRevision, unit },
        ...(c3Position === undefined ? {} : { c3Position }),
    };
}

/** All a reset keeps of a unit's saved state: a non-Mek's family and entity type. The rest is rebuilt from its Entity. */
function pristineUnitState(state: unknown): Record<string, unknown> {
    if (state === null || typeof state !== 'object' || Array.isArray(state)) return {};
    const saved = state as Record<string, unknown>;
    const entityType = saved[CBT_UNIT_FIELD.entityType];
    return saved[CBT_UNIT_FIELD.family] === CBT_UNIT_FAMILY.nonMekEntity && typeof entityType === 'string'
        && isNativeEntityType(entityType) && isNonMekEntityType(entityType)
        ? { [CBT_UNIT_FIELD.family]: CBT_UNIT_FAMILY.nonMekEntity, [CBT_UNIT_FIELD.entityType]: entityType }
        : {};
}

function packMekUnit(unit: SerializedCBTUnitV2, c3Position: C3UnitPosition | undefined): Readonly<Record<string, unknown>> {
    const pristineHeat = unit.deployment.values.initialHeat ?? 0;
    const heatIsPristine = unit.heat?.heat === pristineHeat
        && unit.heat.previous === undefined
        && unit.heat.pendingOverride === undefined
        && unit.heat.heatsinksOff === undefined
        && unit.heat.heatsinksOffNext === undefined;
    return compactObject({
        [CBT_UNIT_FIELD.deployment]: packDeployment(unit.deployment.values),
        [CBT_UNIT_FIELD.stateRevision]: unit.stateRevision === 0 ? undefined : unit.stateRevision,
        [CBT_UNIT_FIELD.locationState]: packRows(
            unit.locationState,
            row => [row.target, row.damage],
        ),
        [CBT_UNIT_FIELD.locationConditions]: packRows(
            unit.locationConditions,
            row => [row.target, row.condition, row.value],
        ),
        [CBT_UNIT_FIELD.slotState]: packRows(
            unit.slotState,
            row => tuple(row.target, row.hits, row.destroyedTurn),
        ),
        [CBT_UNIT_FIELD.componentState]: packRows(unit.componentState, packComponentState),
        [CBT_UNIT_FIELD.ammoState]: packRows(
            unit.ammoState,
            row => tuple(row.target, row.shotsSpent, row.munitionOverride, row.hotLoaded),
        ),
        [CBT_UNIT_FIELD.heat]: heatIsPristine ? undefined : packHeat(unit.heat),
        [CBT_UNIT_FIELD.ruleChecks]: unit.ruleChecks.entries.length === 0
            ? undefined
            : unit.ruleChecks.entries.map(row => [
                row.key, row.token, row.trigger, row.openedRevision, row.status,
            ]),
        [CBT_UNIT_FIELD.movementPsr]: packMovement(unit.movementPsr),
        [CBT_UNIT_FIELD.conversionMode]: unit.conversionMode,
        [CBT_UNIT_FIELD.equipmentRowOrder]: packEquipmentRowOrder(unit.equipmentRowOrder),
        [CBT_UNIT_FIELD.conditions]: unit.conditions?.values.length
            ? [...unit.conditions.values]
            : undefined,
        [CBT_UNIT_FIELD.c3Position]: c3Position === undefined
            ? undefined
            : [c3Position.x, c3Position.y],
        [CBT_UNIT_FIELD.mekTurn]: packTurn(unit.turn),
        [CBT_UNIT_FIELD.pendingCombat]: packPending(unit.pendingCombat),
    });
}

function unpackMekUnit(value: Record<string, unknown>, path: string, header: DecodedUnitHeader): SerializedCBTUnitV2 {
    const { crew, members, ...identity } = header;
    const baseline = defaultBaseline(header.entity, DEFAULT_MEK_INITIAL_STATE_PROFILE_ID);
    const deployment = unpackDeployment(value[CBT_UNIT_FIELD.deployment], path + '.d', crew);
    const pristineHeat = deployment.values.initialHeat ?? 0;
    return {
        ...identity,
        baselineRefAtSave: baseline,
        // Exact Entity topology is rebuilt after native source resolution.
        blueprintReferences: { targets: {} },
        deployment,
        stateRevision: value[CBT_UNIT_FIELD.stateRevision] === undefined ? 0 : integer(value[CBT_UNIT_FIELD.stateRevision], path + '.r'),

        ...(value[CBT_UNIT_FIELD.locationState] === undefined ? {} : {
            locationState: unpackRows(
                value[CBT_UNIT_FIELD.locationState],
                `${path}.${CBT_UNIT_FIELD.locationState}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                damage: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.locationConditions] === undefined ? {} : {
            locationConditions: unpackRows(
                value[CBT_UNIT_FIELD.locationConditions],
                `${path}.${CBT_UNIT_FIELD.locationConditions}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                condition: unpackMekLocationCondition(row[1], `${rowPath}[1]`),
                value: rowInteger(row, 2, rowPath),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.slotState] === undefined ? {} : {
            slotState: unpackRows(
                value[CBT_UNIT_FIELD.slotState],
                `${path}.${CBT_UNIT_FIELD.slotState}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                hits: rowInteger(row, 1, rowPath),
                ...(row[2] === undefined ? {} : { destroyedTurn: rowInteger(row, 2, rowPath) }),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.componentState] === undefined ? {} : {
            componentState: unpackRows(
                value[CBT_UNIT_FIELD.componentState],
                `${path}.${CBT_UNIT_FIELD.componentState}`,
                unpackComponentState,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.ammoState] === undefined ? {} : {
            ammoState: unpackRows(
                value[CBT_UNIT_FIELD.ammoState],
                `${path}.${CBT_UNIT_FIELD.ammoState}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                shotsSpent: rowInteger(row, 1, rowPath),
                ...(row[2] == null ? {} : { munitionOverride: rowText(row, 2, rowPath) }),
                ...(row[3] === undefined ? {} : { hotLoaded: optionalTrue(row[3], `${rowPath}[3]`) }),
                }),
            ),
        }),
        crew: {
            positions: members.flatMap(({ positionId, person }) => person.health ? [{
                target: savedCrewHealthTarget(positionId),
                wounds: person.health.wounds,
                unconscious: person.health.unconscious,
                ...(person.health.ejected ? { ejected: true as const } : {}),
                ...(person.health.dead ? { dead: true as const } : {}),
                ...(person.health.recoveryReadyTurn === undefined ? {} : { recoveryReadyTurn: person.health.recoveryReadyTurn }),
            }] : []),
        },
        heat: value[CBT_UNIT_FIELD.heat] === undefined
            ? { heat: pristineHeat }
            : unpackHeat(value[CBT_UNIT_FIELD.heat], `${path}.${CBT_UNIT_FIELD.heat}`),
        family: { kind: 'mek' },
        ruleChecks: {
            entries: value[CBT_UNIT_FIELD.ruleChecks] === undefined ? [] : unpackRows(
                value[CBT_UNIT_FIELD.ruleChecks],
                `${path}.${CBT_UNIT_FIELD.ruleChecks}`,
                (row, rowPath) => ({
                key: unpackMekRuleCheckKey(row[0], `${rowPath}[0]`),
                token: asMekRuleCheckTokenV2(rowText(row, 1, rowPath)),
                trigger: asSavedTargetRef(rowText(row, 2, rowPath)),
                openedRevision: rowInteger(row, 3, rowPath),
                status: unpackMekRuleCheckStatus(row[4], `${rowPath}[4]`),
                }),
            ),
        },
        movementPsr: unpackMovement(
            value[CBT_UNIT_FIELD.movementPsr],
            `${path}.${CBT_UNIT_FIELD.movementPsr}`,
        ),
        ...(value[CBT_UNIT_FIELD.conversionMode] === undefined ? {} : {
            conversionMode: unpackMekConvertedMode(
                value[CBT_UNIT_FIELD.conversionMode],
                `${path}.${CBT_UNIT_FIELD.conversionMode}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.equipmentRowOrder] === undefined ? {} : {
            equipmentRowOrder: unpackEquipmentRowOrder(
                value[CBT_UNIT_FIELD.equipmentRowOrder],
                `${path}.${CBT_UNIT_FIELD.equipmentRowOrder}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.conditions] === undefined ? {} : {
            conditions: {
                values: unpackUnitConditions(
                    value[CBT_UNIT_FIELD.conditions],
                    `${path}.${CBT_UNIT_FIELD.conditions}`,
                ),
            },
        }),
        turn: unpackTurn(value[CBT_UNIT_FIELD.mekTurn], `${path}.${CBT_UNIT_FIELD.mekTurn}`),
        ...(value[CBT_UNIT_FIELD.pendingCombat] === undefined ? {} : {
            pendingCombat: unpackPending(
                value[CBT_UNIT_FIELD.pendingCombat],
                `${path}.${CBT_UNIT_FIELD.pendingCombat}`,
            ),
        }),
    };
}

function packNonMekUnit(unit: SerializedNonMekUnit, c3Position: C3UnitPosition | undefined): Readonly<Record<string, unknown>> {
    return compactObject({
        [CBT_UNIT_FIELD.family]: CBT_UNIT_FAMILY.nonMekEntity,
        [CBT_UNIT_FIELD.entityType]: unit.family.entityType,
        [CBT_UNIT_FIELD.deployment]: packDeployment(unit.deployment.values),
        [CBT_UNIT_FIELD.stateRevision]: unit.stateRevision === 0 ? undefined : unit.stateRevision,
        [CBT_UNIT_FIELD.locationState]: packRows(unit.locationState, row => tuple(
            row.locationId,
            row.internalDamage ?? 0,
            row.armorDamage?.map(armor => [armor.faceId, armor.damage]),
        )),
        [CBT_UNIT_FIELD.componentState]: packRows(unit.componentState, row => [
            row.componentId,
            compactObject({
            [CBT_COMPONENT_STATE_FIELD.status]: row.status,
            [CBT_COMPONENT_STATE_FIELD.mode]: row.mode,
            [CBT_COMPONENT_STATE_FIELD.jammed]: row.jammed ? 1 : undefined,
            [CBT_COMPONENT_STATE_FIELD.autocannonHit]: row.autocannonHit ? 1 : undefined,
            [CBT_COMPONENT_STATE_FIELD.escalatingFailure]: row.escalatingFailure
                && [row.escalatingFailure.sequence, row.escalatingFailure.active ? 1 : 0],
            }),
        ]),
        [CBT_UNIT_FIELD.damageTrackState]: packRows(
            unit.damageTrackState,
            row => [row.damageTrackId, row.hits, row.hitTimestamps?.slice()],
        ),
        [CBT_UNIT_FIELD.ammoState]: packRows(
            unit.ammoState,
            row => tuple(row.componentId, row.shotsSpent, row.munitionOverride, row.hotLoaded),
        ),
        [CBT_UNIT_FIELD.bombState]: packRows(
            unit.bombState,
            row => tuple(CBT_BOMB_SECTION[row.section], row.bombId, row.count, row.spent),
        ),
        [CBT_UNIT_FIELD.conditions]: unit.conditions?.length ? [...unit.conditions] : undefined,
        [CBT_UNIT_FIELD.heat]: packNonMekHeat(unit.heat),
        [CBT_UNIT_FIELD.nonMekTurn]: packNonMekTurn(unit.turn),
        [CBT_UNIT_FIELD.equipmentRowOrder]: packEquipmentRowOrder(unit.equipmentRowOrder),
        [CBT_UNIT_FIELD.c3Position]: c3Position === undefined
            ? undefined
            : [c3Position.x, c3Position.y],
        [CBT_UNIT_FIELD.pendingCombat]: packNonMekPending(unit.pendingCombat),
        [CBT_UNIT_FIELD.velocityRecord]: packRows(
            unit.velocityRecord,
            row => [row.turn, CBT_VELOCITY_RECORD_FIELD[row.field], row.value],
        ),
        [CBT_UNIT_FIELD.swarming]: unit.swarming,
        [CBT_UNIT_FIELD.narcPods]: unit.narcPods?.slice(),
        [CBT_UNIT_FIELD.vehicleCrewStun]: unit.vehicleCrewStun?.slice(),
        [CBT_UNIT_FIELD.internalBayLoads]: unit.internalBayLoads?.map(load => ({ ...load })),
        [CBT_UNIT_FIELD.towedBy]: unit.towedBy,
        [CBT_UNIT_FIELD.elevationRecord]: packRows(unit.elevationRecord, row => [row.turn, row.value]),
    });
}

function unpackNonMekUnit(value: Record<string, unknown>, path: string, header: DecodedUnitHeader): SerializedNonMekUnit {
    const { crew, members, ...identity } = header;
    const baseline = defaultBaseline(header.entity, DEFAULT_NON_MEK_INITIAL_STATE_PROFILE_ID);
    const deployment = unpackNonMekDeployment(value[CBT_UNIT_FIELD.deployment], path + '.d', crew);
    return {
        ...identity,
        baselineRefAtSave: baseline,
        deployment,
        family: { kind: 'non-mek', entityType: unpackNonMekEntityType(value[CBT_UNIT_FIELD.entityType], path + '.t') },
        stateRevision: value[CBT_UNIT_FIELD.stateRevision] === undefined ? 0 : integer(value[CBT_UNIT_FIELD.stateRevision], path + '.r'),

        ...(value[CBT_UNIT_FIELD.locationState] === undefined ? {} : {
            locationState: unpackRows(
                value[CBT_UNIT_FIELD.locationState],
                `${path}.${CBT_UNIT_FIELD.locationState}`,
                (row, rowPath) => ({
                locationId: asLocationId(rowText(row, 0, rowPath)),
                ...(rowInteger(row, 1, rowPath) === 0 ? {} : { internalDamage: rowInteger(row, 1, rowPath) }),
                ...(row[2] === undefined ? {} : {
                    armorDamage: unpackRows(row[2], `${rowPath}[2]`, (armor, armorPath) => ({
                        faceId: asArmorFaceId(rowText(armor, 0, armorPath)),
                        damage: rowInteger(armor, 1, armorPath),
                    })),
                }),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.componentState] === undefined ? {} : {
            componentState: unpackRows(
                value[CBT_UNIT_FIELD.componentState],
                `${path}.${CBT_UNIT_FIELD.componentState}`,
                (row, rowPath) => {
                const state = record(row[1], `${rowPath}[1]`);
                const escalating = state[CBT_COMPONENT_STATE_FIELD.escalatingFailure] === undefined
                    ? undefined
                    : array(
                        state[CBT_COMPONENT_STATE_FIELD.escalatingFailure],
                        `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
                    );
                return {
                    componentId: asComponentId(rowText(row, 0, rowPath)),
                    ...(state[CBT_COMPONENT_STATE_FIELD.status] === undefined ? {} : {
                        status: unpackUnavailableEquipmentStatus(
                            state[CBT_COMPONENT_STATE_FIELD.status],
                            `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.status}`,
                        ),
                    }),
                    ...(state[CBT_COMPONENT_STATE_FIELD.mode] === undefined ? {} : {
                        mode: text(
                            state[CBT_COMPONENT_STATE_FIELD.mode],
                            `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.mode}`,
                        ),
                    }),
                    ...(state[CBT_COMPONENT_STATE_FIELD.jammed] === undefined ? {} : {
                        jammed: truthyOne(
                            state[CBT_COMPONENT_STATE_FIELD.jammed],
                            `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.jammed}`,
                        ),
                    }),
                    ...(state[CBT_COMPONENT_STATE_FIELD.autocannonHit] === undefined ? {} : {
                        autocannonHit: truthyOne(
                            state[CBT_COMPONENT_STATE_FIELD.autocannonHit],
                            `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.autocannonHit}`,
                        ),
                    }),
                    ...(escalating === undefined ? {} : {
                        escalatingFailure: {
                            sequence: rowInteger(
                                escalating,
                                0,
                                `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
                            ),
                            ...(rowBit(
                                escalating,
                                1,
                                `${rowPath}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
                            )
                                ? { active: true as const }
                                : {}),
                        },
                    }),
                };
                },
            ),
        }),
        ...(value[CBT_UNIT_FIELD.damageTrackState] === undefined ? {} : {
            damageTrackState: unpackRows(
                value[CBT_UNIT_FIELD.damageTrackState],
                `${path}.${CBT_UNIT_FIELD.damageTrackState}`,
                (row, rowPath) => ({
                damageTrackId: asSystemDamageTrackId(rowText(row, 0, rowPath)),
                hits: rowInteger(row, 1, rowPath),
                hitTimestamps: unpackIntegerArray(row[2], `${rowPath}[2]`),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.ammoState] === undefined ? {} : {
            ammoState: unpackRows(
                value[CBT_UNIT_FIELD.ammoState],
                `${path}.${CBT_UNIT_FIELD.ammoState}`,
                (row, rowPath) => ({
                componentId: asComponentId(rowText(row, 0, rowPath)),
                shotsSpent: rowInteger(row, 1, rowPath),
                ...(row[2] == null ? {} : { munitionOverride: rowText(row, 2, rowPath) }),
                ...(row[3] === undefined ? {} : { hotLoaded: optionalTrue(row[3], `${rowPath}[3]`) }),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.bombState] === undefined ? {} : {
            bombState: unpackRows(
                value[CBT_UNIT_FIELD.bombState],
                `${path}.${CBT_UNIT_FIELD.bombState}`,
                (row, rowPath) => ({
                section: unpackBombSection(rowText(row, 0, rowPath), `${rowPath}[0]`),
                bombId: rowText(row, 1, rowPath),
                count: rowInteger(row, 2, rowPath),
                ...(row[3] === undefined ? {} : { spent: rowInteger(row, 3, rowPath) }),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.velocityRecord] === undefined ? {} : {
            velocityRecord: unpackRows(
                value[CBT_UNIT_FIELD.velocityRecord],
                `${path}.${CBT_UNIT_FIELD.velocityRecord}`,
                (row, rowPath) => ({
                turn: rowInteger(row, 0, rowPath),
                field: unpackVelocityRecordField(rowText(row, 1, rowPath), `${rowPath}[1]`),
                value: finiteNumber(row[2], `${rowPath}[2]`),
                }),
            ),
        }),
        ...(value[CBT_UNIT_FIELD.narcPods] === undefined ? {} : { narcPods: array(value[CBT_UNIT_FIELD.narcPods], path)
            .map(id => asLocationId(text(id, path))) }),
        ...(value[CBT_UNIT_FIELD.towedBy] === undefined ? {} : { towedBy: text(value[CBT_UNIT_FIELD.towedBy], path + '.tow') }),
        ...(value[CBT_UNIT_FIELD.internalBayLoads] === undefined ? {} : { internalBayLoads: readInternalBayLoads(value[CBT_UNIT_FIELD.internalBayLoads]) }),
        ...(value[CBT_UNIT_FIELD.vehicleCrewStun] === undefined ? {} : {
            vehicleCrewStun: readVehicleCrewStun(value[CBT_UNIT_FIELD.vehicleCrewStun]),
        }),
        ...(value[CBT_UNIT_FIELD.swarming] === undefined ? {} : {
            swarming: text(value[CBT_UNIT_FIELD.swarming], `${path}.${CBT_UNIT_FIELD.swarming}`),
        }),
        ...(value[CBT_UNIT_FIELD.elevationRecord] === undefined ? {} : {
            elevationRecord: unpackRows(
                value[CBT_UNIT_FIELD.elevationRecord],
                `${path}.${CBT_UNIT_FIELD.elevationRecord}`,
                (row, rowPath) => ({ turn: rowInteger(row, 0, rowPath), value: rowInteger(row, 1, rowPath) }),
            ),
        }),
        crewState: members.flatMap(({ positionId, person }) => person.health ? [{
            positionId: asCrewPositionId(positionId), ...person.health,
        }] : []),
        ...(value[CBT_UNIT_FIELD.conditions] === undefined ? {} : {
            conditions: unpackUnitConditions(
                value[CBT_UNIT_FIELD.conditions],
                `${path}.${CBT_UNIT_FIELD.conditions}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.heat] === undefined ? {} : {
            heat: unpackNonMekHeat(
                value[CBT_UNIT_FIELD.heat],
                `${path}.${CBT_UNIT_FIELD.heat}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.nonMekTurn] === undefined ? {} : {
            turn: unpackNonMekTurn(
                value[CBT_UNIT_FIELD.nonMekTurn],
                `${path}.${CBT_UNIT_FIELD.nonMekTurn}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.equipmentRowOrder] === undefined ? {} : {
            equipmentRowOrder: unpackEquipmentRowOrder(
                value[CBT_UNIT_FIELD.equipmentRowOrder],
                `${path}.${CBT_UNIT_FIELD.equipmentRowOrder}`,
            ),
        }),
        ...(value[CBT_UNIT_FIELD.pendingCombat] === undefined ? {} : {
            pendingCombat: unpackNonMekPending(
                value[CBT_UNIT_FIELD.pendingCombat],
                `${path}.${CBT_UNIT_FIELD.pendingCombat}`,
            ),
        }),
    };
}

function packEquipmentRowOrder(value: EquipmentRowOrderState | undefined): unknown {
    if (value === undefined) return undefined;
    return compactObject({
        [CBT_EQUIPMENT_ROW_ORDER_FIELD.ranged]: value.ranged?.slice(),
        [CBT_EQUIPMENT_ROW_ORDER_FIELD.physical]: value.physical?.slice(),
    });
}

function unpackEquipmentRowOrder(value: unknown, path: string): EquipmentRowOrderState {
    const order = record(value, path);
    const read = (key: typeof CBT_EQUIPMENT_ROW_ORDER_FIELD[keyof typeof CBT_EQUIPMENT_ROW_ORDER_FIELD]): readonly number[] | undefined => order[key] === undefined
        ? undefined
        : Object.freeze(array(order[key], `${path}.${key}`).map((entry, index) =>
            integer(entry, `${path}.${key}[${index}]`)));
    const ranged = read(CBT_EQUIPMENT_ROW_ORDER_FIELD.ranged);
    const physical = read(CBT_EQUIPMENT_ROW_ORDER_FIELD.physical);
    return Object.freeze({
        ...(ranged === undefined ? {} : { ranged }),
        ...(physical === undefined ? {} : { physical }),
    });
}

function packNonMekTurn(value: SerializedNonMekUnit['turn']): unknown {
    if (value === undefined) return undefined;
    const movement = value.movement === undefined
        ? undefined
        : tuple(
            value.movement.mode,
            value.movement.distance,
            value.movement.boosterComponentIds.length
                ? [...value.movement.boosterComponentIds]
                : undefined,
            value.movement.erratic ? 1 : undefined,
        );
    const airborne = value.airborne === undefined ? 0 : value.airborne ? 1 : -1;
    return tuple(
        value.turnCounter ?? 0,
        movement === undefined && airborne === 0 ? undefined : airborne,
        movement,
        value.weaponsHeat ?? (value.cover !== undefined || value.spotting ? 0 : undefined),
        value.cover,
        packSpotting(value.spotting),
        packEndTurnCheckpoint(value.endTurnCheckpoint),
        value.controlRecovery === undefined
            ? undefined
            : [
                value.controlRecovery.readyTurn,
                value.controlRecovery.cause === 'controller-loss' ? 1 : 0,
            ],
        value.phaseStateChanged ? 1 : undefined,
        value.heatDissipationConsumed,
        value.turnStep,
        value.joinedStep,
        value.outsideHeat,
        value.infernoMissiles,
        value.settledHeat?.map(row => [row.sourceId, row.heat]),
        value.firedWeapons?.slice(),
        value.amsEngagements?.slice(),
        value.artillery && clone(value.artillery),
    );
}

function unpackNonMekTurn(value: unknown, path: string): NonNullable<SerializedNonMekUnit['turn']> {
    const turn = array(value, path);
    if (turn.length < 1 || turn.length > 18) throw new Error(`${path} is not a compact non-Mek turn`);
    const turnCounter = rowInteger(turn, 0, path);
    const airborneCode = optionalInteger(turn[1], `${path}[1]`) ?? 0;
    if (airborneCode !== -1 && airborneCode !== 0 && airborneCode !== 1) {
        throw new Error(`${path}[1] is not a non-Mek airborne state`);
    }
    const movement = turn[2] === undefined || turn[2] === null
        ? undefined
        : unpackNonMekMovement(turn[2], `${path}[2]`);
    const weaponsHeat = optionalInteger(turn[3], `${path}[3]`) ?? 0;
    return {
        ...(turnCounter === 0 ? {} : { turnCounter }),
        ...(airborneCode === 0 ? {} : { airborne: airborneCode === 1 }),
        ...(movement === undefined ? {} : { movement }),
        ...(weaponsHeat === 0 ? {} : { weaponsHeat }),
        ...(turn[4] === undefined || turn[4] === null ? {} : {
            cover: rowInteger(turn, 4, path) as NonNullable<SerializedNonMekUnit['turn']>['cover'],
        }),
        ...(turn[5] === undefined || turn[5] === null ? {} : {
            spotting: unpackSpotting(turn[5], `${path}[5]`),
        }),
        ...(turn[6] === undefined || turn[6] === null ? {} : {
            endTurnCheckpoint: unpackEndTurnCheckpoint(turn[6], `${path}[6]`),
        }),
        ...(turn[7] === undefined || turn[7] === null ? {} : {
            controlRecovery: unpackNonMekControlRecovery(turn[7], `${path}[7]`),
        }),
        ...(turn[8] === undefined || turn[8] === null ? {} : {
            phaseStateChanged: truthyOne(turn[8], `${path}[8]`),
        }),
        ...(turn[9] === undefined || turn[9] === null ? {} : {
            heatDissipationConsumed: rowInteger(turn, 9, path),
        }),
        ...(turn[10] === undefined || turn[10] === null ? {} : {
            turnStep: rowInteger(turn, 10, path),
        }),
        ...(turn[11] === undefined || turn[11] === null ? {} : {
            joinedStep: rowInteger(turn, 11, path),
        }),
        ...(turn[12] === undefined || turn[12] === null ? {} : {
            outsideHeat: rowInteger(turn, 12, path),
        }),
        ...(turn[13] === undefined || turn[13] === null ? {} : {
            infernoMissiles: rowInteger(turn, 13, path),
        }),
        ...(turn[14] === undefined || turn[14] === null ? {} : {
            settledHeat: unpackSettledHeat(turn[14], `${path}[14]`),
        }),
        ...(turn[15] === undefined || turn[15] === null ? {} : {
            firedWeapons: clone(turn[15]) as NonNullable<SerializedNonMekUnit['turn']>['firedWeapons'],
        }),
        ...(turn[17] == null ? {} : { artillery: clone(turn[17]) as readonly ArtilleryLaunch[] }),
        ...(turn[16] == null ? {} : { amsEngagements: clone(turn[16]) as NonNullable<SerializedNonMekUnit['turn']>['amsEngagements'] }),
    };
}

function unpackNonMekControlRecovery(
    value: unknown,
    path: string,
): NonNullable<NonNullable<SerializedNonMekUnit['turn']>['controlRecovery']> {
    const recovery = array(value, path);
    if (recovery.length !== 2) throw new Error(`${path} is not a compact Control recovery`);
    const cause = rowInteger(recovery, 1, path);
    if (cause !== 0 && cause !== 1) throw new Error(`${path}[1] is not a Control recovery cause`);
    return {
        readyTurn: rowInteger(recovery, 0, path),
        cause: cause === 0 ? 'heat-random-movement' : 'controller-loss',
    };
}

function unpackNonMekMovement(
    value: unknown,
    path: string,
): NonNullable<NonNullable<SerializedNonMekUnit['turn']>['movement']> {
    const movement = array(value, path);
    if (movement.length < 2 || movement.length > 4 || (movement[3] !== undefined && movement[3] !== 1)) {
        throw new Error(`${path} is not a compact non-Mek movement`);
    }
    const mode = rowText(movement, 0, path);
    if (mode !== 'stationary' && mode !== 'walk' && mode !== 'run'
        && mode !== 'jump' && mode !== 'UMU' && mode !== 'VTOL') {
        throw new Error(`${path}[0] is not a non-Mek movement mode`);
    }
    const boosterComponentIds = movement[2] == null
        ? []
        : array(movement[2], `${path}[2]`).map((id, index) =>
            asComponentId(text(id, `${path}[2][${index}]`)));
    return {
        mode,
        distance: rowInteger(movement, 1, path),
        boosterComponentIds,
        ...(movement[3] === 1 ? { erratic: true as const } : {}),
    };
}

function packUnitUuid(uuid: UnitUuid): CompactUnitUuid {
    return packUuid(String(uuid));
}

function unpackUnitUuid(value: unknown, path: string): UnitUuid {
    return asUnitUuid(unpackUuid(text(value, path), path));
}

function unpackSourceHashCanary(value: unknown, path: string) {
    try {
        return asSourceHashCanary(text(value, path));
    } catch {
        throw new Error(`${path} must be a four-character base64url canary`);
    }
}

function defaultBaseline(
    entity: UnitUuid,
    defaultProfileId: string,
): SerializedCBTUnitV2['baselineRefAtSave'] {
    return {
        entity,
        initialStateProfile: {
            profileId: defaultProfileId,
        },
    };
}

function packDeployment(values: { readonly id: string; readonly initialHeat?: number }): Readonly<Record<string, unknown>> | undefined {
    const metadata = compactObject({
        [CBT_DEPLOYMENT_METADATA_FIELD.id]: values.id === DEFAULT_FORCE_DEPLOYMENT_ID ? undefined : values.id,
        [CBT_DEPLOYMENT_METADATA_FIELD.initialHeat]: values.initialHeat,
    });
    return Object.keys(metadata).length === 0 ? undefined : metadata;
}

function unpackDeployment(value: unknown, path: string, crew: DecodedCrewPosition[]): SerializedCBTUnitV2['deployment'] {
    return { values: unpackDeploymentValues(value, path, crew) };
}

function unpackNonMekDeployment(value: unknown, path: string, crew: DecodedCrewPosition[]): SerializedNonMekUnit['deployment'] {
    const values = unpackDeploymentValues(value, path, crew);
    if (values.initialHeat !== undefined) throw new Error(path + ' cannot carry a Mek-only initialHeat');
    return { values };
}

function unpackDeploymentValues(value: unknown, path: string, crew: DecodedCrewPosition[]) {
    const metadata = value === undefined ? {} : record(value, path);
    return {
        id: metadata[CBT_DEPLOYMENT_METADATA_FIELD.id] === undefined ? DEFAULT_FORCE_DEPLOYMENT_ID : text(metadata[CBT_DEPLOYMENT_METADATA_FIELD.id], path + '.i'),
        ...(metadata[CBT_DEPLOYMENT_METADATA_FIELD.initialHeat] === undefined ? {} : { initialHeat: integer(metadata[CBT_DEPLOYMENT_METADATA_FIELD.initialHeat], path + '.h') }),
        crewAssignment: { positions: crew },
    };
}

function packComponentState(row: NonNullable<SerializedCBTUnitV2['componentState']>[number]): unknown {
    return [row.target, compactObject({
        [CBT_COMPONENT_STATE_FIELD.status]: row.statusOverride,
        [CBT_COMPONENT_STATE_FIELD.mode]: row.mode,
        [CBT_COMPONENT_STATE_FIELD.jammed]: row.jammed ? 1 : undefined,
        [CBT_COMPONENT_STATE_FIELD.escalatingFailure]: row.escalatingFailure
            && [row.escalatingFailure.sequence, row.escalatingFailure.active ? 1 : 0],
        [CBT_COMPONENT_STATE_FIELD.ppcCapacitor]: row.ppcCapacitor && compactObject({
            [CBT_PPC_CAPACITOR_FIELD.weaponId]: row.ppcCapacitor.weaponId,
            [CBT_PPC_CAPACITOR_FIELD.chargeState]: row.ppcCapacitor.chargeState,
            [CBT_PPC_CAPACITOR_FIELD.firedThisTurn]: row.ppcCapacitor.firedThisTurn
                ? 1
                : undefined,
        }),
        [CBT_COMPONENT_STATE_FIELD.bombastLaser]: row.bombastLaser && compactObject({
            [CBT_BOMBAST_LASER_FIELD.chargeState]: row.bombastLaser.chargeState,
            [CBT_BOMBAST_LASER_FIELD.firedThisTurn]: row.bombastLaser.firedThisTurn
                ? 1
                : undefined,
        }),
        [CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster]: row.c3EmergencyMaster && compactObject({
            [CBT_C3_EMERGENCY_MASTER_FIELD.mode]: row.c3EmergencyMaster.mode,
            [CBT_C3_EMERGENCY_MASTER_FIELD.operatingTurns]: row.c3EmergencyMaster.operatingTurns,
        }),
        [CBT_COMPONENT_STATE_FIELD.gaussPower]: row.gaussPower,
        [CBT_COMPONENT_STATE_FIELD.shieldDamage]: row.shieldDamage
            && [row.shieldDamage.absorptionDamage, row.shieldDamage.capacityDamage],
        [CBT_COMPONENT_STATE_FIELD.modularArmorDamage]: row.modularArmorDamage,
    })];
}

function unpackComponentState(row: readonly unknown[], path: string): NonNullable<SerializedCBTUnitV2['componentState']>[number] {
    const state = record(row[1], `${path}[1]`);
    const escalating = state[CBT_COMPONENT_STATE_FIELD.escalatingFailure] === undefined
        ? undefined
        : array(
            state[CBT_COMPONENT_STATE_FIELD.escalatingFailure],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
        );
    const ppc = state[CBT_COMPONENT_STATE_FIELD.ppcCapacitor] === undefined
        ? undefined
        : record(
            state[CBT_COMPONENT_STATE_FIELD.ppcCapacitor],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.ppcCapacitor}`,
        );
    const bombast = state[CBT_COMPONENT_STATE_FIELD.bombastLaser] === undefined
        ? undefined
        : record(
            state[CBT_COMPONENT_STATE_FIELD.bombastLaser],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.bombastLaser}`,
        );
    const emergency = state[CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster] === undefined
        ? undefined
        : record(
            state[CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster}`,
        );
    const shield = state[CBT_COMPONENT_STATE_FIELD.shieldDamage] === undefined
        ? undefined
        : array(
            state[CBT_COMPONENT_STATE_FIELD.shieldDamage],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.shieldDamage}`,
        );

    const statusOverride = optionalUnavailableEquipmentStatus(
        state[CBT_COMPONENT_STATE_FIELD.status],
        `${path}[1].${CBT_COMPONENT_STATE_FIELD.status}`,
    );
    const chargeState = ppc === undefined
        ? undefined
        : optionalPpcChargeState(
            ppc[CBT_PPC_CAPACITOR_FIELD.chargeState],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.ppcCapacitor}.${CBT_PPC_CAPACITOR_FIELD.chargeState}`,
        );
    const bombastChargeState = bombast === undefined
        ? undefined
        : optionalBombastChargeState(
            bombast[CBT_BOMBAST_LASER_FIELD.chargeState],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.bombastLaser}.${CBT_BOMBAST_LASER_FIELD.chargeState}`,
        );
    const emergencyMode = emergency === undefined
        ? undefined
        : optionalC3EmergencyMasterMode(
            emergency[CBT_C3_EMERGENCY_MASTER_FIELD.mode],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster}.${CBT_C3_EMERGENCY_MASTER_FIELD.mode}`,
        );
    const operatingTurns = emergency === undefined
        ? undefined
        : optionalC3EmergencyMasterOperatingTurns(
            emergency[CBT_C3_EMERGENCY_MASTER_FIELD.operatingTurns],
            `${path}[1].${CBT_COMPONENT_STATE_FIELD.c3EmergencyMaster}.${CBT_C3_EMERGENCY_MASTER_FIELD.operatingTurns}`,
        );
    const gaussPower = optionalSparseMekGaussPower(
        state[CBT_COMPONENT_STATE_FIELD.gaussPower],
        `${path}[1].${CBT_COMPONENT_STATE_FIELD.gaussPower}`,
    );

    return {
        target: asSavedTargetRef(rowText(row, 0, path)),
        ...(statusOverride === undefined ? {} : { statusOverride }),
        ...(state[CBT_COMPONENT_STATE_FIELD.mode] === undefined ? {} : {
            mode: text(
                state[CBT_COMPONENT_STATE_FIELD.mode],
                `${path}[1].${CBT_COMPONENT_STATE_FIELD.mode}`,
            ),
        }),
        ...(state[CBT_COMPONENT_STATE_FIELD.jammed] === undefined ? {} : {
            jammed: truthyOne(
                state[CBT_COMPONENT_STATE_FIELD.jammed],
                `${path}[1].${CBT_COMPONENT_STATE_FIELD.jammed}`,
            ),
        }),
        ...(escalating === undefined ? {} : {
            escalatingFailure: {
                sequence: rowInteger(
                    escalating,
                    0,
                    `${path}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
                ),
                ...(rowBit(
                    escalating,
                    1,
                    `${path}[1].${CBT_COMPONENT_STATE_FIELD.escalatingFailure}`,
                ) ? { active: true as const } : {}),
            },
        }),
        ...(ppc === undefined ? {} : {
            ppcCapacitor: {
                weaponId: asComponentId(text(
                    ppc[CBT_PPC_CAPACITOR_FIELD.weaponId],
                    `${path}[1].${CBT_COMPONENT_STATE_FIELD.ppcCapacitor}.${CBT_PPC_CAPACITOR_FIELD.weaponId}`,
                )),
                ...(chargeState === undefined ? {} : { chargeState }),
                ...(ppc[CBT_PPC_CAPACITOR_FIELD.firedThisTurn] === undefined ? {} : {
                    firedThisTurn: truthyOne(
                        ppc[CBT_PPC_CAPACITOR_FIELD.firedThisTurn],
                        `${path}[1].${CBT_COMPONENT_STATE_FIELD.ppcCapacitor}.${CBT_PPC_CAPACITOR_FIELD.firedThisTurn}`,
                    ),
                }),
            },
        }),
        ...(bombast === undefined ? {} : {
            bombastLaser: {
                ...(bombastChargeState === undefined ? {} : { chargeState: bombastChargeState }),
                ...(bombast[CBT_BOMBAST_LASER_FIELD.firedThisTurn] === undefined ? {} : {
                    firedThisTurn: truthyOne(
                        bombast[CBT_BOMBAST_LASER_FIELD.firedThisTurn],
                        `${path}[1].${CBT_COMPONENT_STATE_FIELD.bombastLaser}.${CBT_BOMBAST_LASER_FIELD.firedThisTurn}`,
                    ),
                }),
            },
        }),
        ...(emergency === undefined ? {} : {
            c3EmergencyMaster: {
                ...(emergencyMode === undefined ? {} : { mode: emergencyMode }),
                ...(operatingTurns === undefined ? {} : { operatingTurns }),
            },
        }),
        ...(gaussPower === undefined ? {} : { gaussPower }),
        ...(shield === undefined ? {} : {
            shieldDamage: {
                absorptionDamage: rowInteger(
                    shield,
                    0,
                    `${path}[1].${CBT_COMPONENT_STATE_FIELD.shieldDamage}`,
                ),
                capacityDamage: rowInteger(
                    shield,
                    1,
                    `${path}[1].${CBT_COMPONENT_STATE_FIELD.shieldDamage}`,
                ),
            },
        }),
        ...(state[CBT_COMPONENT_STATE_FIELD.modularArmorDamage] === undefined ? {} : {
            modularArmorDamage: integer(
                state[CBT_COMPONENT_STATE_FIELD.modularArmorDamage],
                `${path}[1].${CBT_COMPONENT_STATE_FIELD.modularArmorDamage}`,
            ),
        }),
    };
}

function packHeat(value: SerializedCBTUnitV2['heat']): unknown {
    if (value === undefined) return undefined;
    return compactObject({
        [CBT_HEAT_FIELD.current]: value.heat,
        [CBT_HEAT_FIELD.previous]: value.previous,
        [CBT_HEAT_FIELD.pendingOverride]: value.pendingOverride,
        [CBT_HEAT_FIELD.pendingOffset]: value.pendingOffset,
        [CBT_HEAT_FIELD.heatsinksOff]: value.heatsinksOff,
        [CBT_HEAT_FIELD.heatsinksOffNext]: value.heatsinksOffNext,
    });
}

function packNonMekHeat(value: SerializedNonMekUnit['heat']): unknown {
    if (value === undefined) return undefined;
    return compactObject({
        [CBT_HEAT_FIELD.current]: value.current || undefined,
        [CBT_HEAT_FIELD.previous]: value.previous || undefined,
        [CBT_HEAT_FIELD.pendingOverride]: value.pendingOverride,
        [CBT_HEAT_FIELD.pendingOffset]: value.pendingOffset,
        [CBT_HEAT_FIELD.heatsinksOff]: value.heatsinksOff || undefined,
        [CBT_HEAT_FIELD.heatsinksOffNext]: value.heatsinksOffNext,
    });
}

function unpackNonMekHeat(
    value: unknown,
    path: string,
): NonNullable<SerializedNonMekUnit['heat']> {
    const heat = record(value, path);
    return {
        current: optionalInteger(
            heat[CBT_HEAT_FIELD.current],
            `${path}.${CBT_HEAT_FIELD.current}`,
        ) ?? 0,
        previous: optionalInteger(
            heat[CBT_HEAT_FIELD.previous],
            `${path}.${CBT_HEAT_FIELD.previous}`,
        ) ?? 0,
        ...(heat[CBT_HEAT_FIELD.pendingOverride] === undefined
            ? {}
            : {
                pendingOverride: integer(
                    heat[CBT_HEAT_FIELD.pendingOverride],
                    `${path}.${CBT_HEAT_FIELD.pendingOverride}`,
                ),
            }),
        ...(heat[CBT_HEAT_FIELD.pendingOffset] === undefined ? {} : {
            pendingOffset: integer(heat[CBT_HEAT_FIELD.pendingOffset], `${path}.${CBT_HEAT_FIELD.pendingOffset}`),
        }),
        heatsinksOff: optionalInteger(
            heat[CBT_HEAT_FIELD.heatsinksOff],
            `${path}.${CBT_HEAT_FIELD.heatsinksOff}`,
        ) ?? 0,
        ...(heat[CBT_HEAT_FIELD.heatsinksOffNext] === undefined ? {} : {
            heatsinksOffNext: integer(heat[CBT_HEAT_FIELD.heatsinksOffNext], `${path}.${CBT_HEAT_FIELD.heatsinksOffNext}`),
        }),
    };
}

function unpackHeat(value: unknown, path: string): NonNullable<SerializedCBTUnitV2['heat']> {
    const heat = record(value, path);
    return {
        heat: integer(heat[CBT_HEAT_FIELD.current], `${path}.${CBT_HEAT_FIELD.current}`),
        ...(heat[CBT_HEAT_FIELD.previous] === undefined ? {} : {
            previous: integer(
                heat[CBT_HEAT_FIELD.previous],
                `${path}.${CBT_HEAT_FIELD.previous}`,
            ),
        }),
        ...(heat[CBT_HEAT_FIELD.pendingOverride] === undefined ? {} : {
            pendingOverride: integer(
                heat[CBT_HEAT_FIELD.pendingOverride],
                `${path}.${CBT_HEAT_FIELD.pendingOverride}`,
            ),
        }),
        ...(heat[CBT_HEAT_FIELD.pendingOffset] === undefined ? {} : {
            pendingOffset: integer(heat[CBT_HEAT_FIELD.pendingOffset], `${path}.${CBT_HEAT_FIELD.pendingOffset}`),
        }),
        ...(heat[CBT_HEAT_FIELD.heatsinksOff] === undefined ? {} : {
            heatsinksOff: integer(
                heat[CBT_HEAT_FIELD.heatsinksOff],
                `${path}.${CBT_HEAT_FIELD.heatsinksOff}`,
            ),
        }),
        ...(heat[CBT_HEAT_FIELD.heatsinksOffNext] === undefined ? {} : {
            heatsinksOffNext: integer(heat[CBT_HEAT_FIELD.heatsinksOffNext], `${path}.${CBT_HEAT_FIELD.heatsinksOffNext}`),
        }),
    };
}

function packMovement(value: SerializedMekMovementPsrStateV2): unknown {
    const compact = compactObject({
        [CBT_MOVEMENT_FIELD.movement]: packMekMovementDeclaration(value.movement),
        [CBT_MOVEMENT_FIELD.action]: value.action?.kind,
        [CBT_MOVEMENT_FIELD.standAttempts]: value.standAttempts,
        [CBT_MOVEMENT_FIELD.carefulStand]: value.carefulStand ? 1 : undefined,
        [CBT_MOVEMENT_FIELD.damageThisPhase]: value.damageThisPhase,
        [CBT_MOVEMENT_FIELD.undeclaredWaterEntries]: value.undeclaredWaterEntries?.slice(),
        [CBT_MOVEMENT_FIELD.checks]: value.checks?.map(check => tuple(
            check.checkId,
            compactObject({
                [CBT_MOVEMENT_SOURCE_FIELD.sourceKind]: check.source.sourceKind,
                [CBT_MOVEMENT_SOURCE_FIELD.triggerKind]: check.source.triggerKind,
                [CBT_MOVEMENT_SOURCE_FIELD.witness]: check.source.witness,
                [CBT_MOVEMENT_SOURCE_FIELD.criticalSlotIds]: check.source.criticalSlotIds.length
                    ? [...check.source.criticalSlotIds]
                    : undefined,
                [CBT_MOVEMENT_SOURCE_FIELD.locationIds]: check.source.locationIds.length
                    ? [...check.source.locationIds]
                    : undefined,
            }),
            check.producingRevision,
            check.ordinal,
            check.reason,
            check.status,
            check.resolution
                ? [[...check.resolution.dice], check.resolution.total, check.resolution.targetNumber]
                : check.immediate ? null : undefined,
            check.immediate ? 1 : undefined,
        )),
        [CBT_MOVEMENT_FIELD.automaticFalls]: value.automaticFalls === undefined
            ? undefined : clone(value.automaticFalls),
    });
    return Object.keys(compact).length === 0 ? undefined : compact;
}

function unpackMovement(value: unknown, path: string): SerializedMekMovementPsrStateV2 {
    if (value === undefined) return {};
    const movement = record(value, path);
    const expanded = compactObject({
        movement: movement[CBT_MOVEMENT_FIELD.movement] === undefined
            ? undefined
            : unpackMekMovementDeclaration(
                movement[CBT_MOVEMENT_FIELD.movement],
                `${path}.${CBT_MOVEMENT_FIELD.movement}`,
            ),
        action: movement[CBT_MOVEMENT_FIELD.action] === undefined
            ? undefined
            : {
                kind: text(
                    movement[CBT_MOVEMENT_FIELD.action],
                    `${path}.${CBT_MOVEMENT_FIELD.action}`,
                ),
            },
        standAttempts: optionalInteger(
            movement[CBT_MOVEMENT_FIELD.standAttempts],
            `${path}.${CBT_MOVEMENT_FIELD.standAttempts}`,
        ),
        carefulStand: movement[CBT_MOVEMENT_FIELD.carefulStand] === undefined
            ? undefined
            : truthyOne(
                movement[CBT_MOVEMENT_FIELD.carefulStand],
                `${path}.${CBT_MOVEMENT_FIELD.carefulStand}`,
            ),
        undeclaredWaterEntries: movement[CBT_MOVEMENT_FIELD.undeclaredWaterEntries] === undefined ? undefined
            : unpackIntegerArray(movement[CBT_MOVEMENT_FIELD.undeclaredWaterEntries], path),
        damageThisPhase: optionalInteger(
            movement[CBT_MOVEMENT_FIELD.damageThisPhase],
            `${path}.${CBT_MOVEMENT_FIELD.damageThisPhase}`,
        ),
        checks: movement[CBT_MOVEMENT_FIELD.checks] === undefined ? undefined : unpackRows(
            movement[CBT_MOVEMENT_FIELD.checks],
            `${path}.${CBT_MOVEMENT_FIELD.checks}`,
            (row, rowPath) => {
            if (row.length > 8) throw new Error(`${rowPath} is not a compact check row`);
            const source = record(row[1], `${rowPath}[1]`);
            // [7] marks an immediate check; a pending one holds null at the resolution's [6].
            const immediate = row[7] === undefined ? undefined : truthyOne(row[7], `${rowPath}[7]`);
            const resolution = row[6] === undefined || (row[6] === null && immediate)
                ? undefined
                : array(row[6], `${rowPath}[6]`);
            return compactObject({
                checkId: rowText(row, 0, rowPath),
                source: compactObject({
                    sourceKind: text(
                        source[CBT_MOVEMENT_SOURCE_FIELD.sourceKind],
                        `${rowPath}[1].${CBT_MOVEMENT_SOURCE_FIELD.sourceKind}`,
                    ),
                    triggerKind: text(
                        source[CBT_MOVEMENT_SOURCE_FIELD.triggerKind],
                        `${rowPath}[1].${CBT_MOVEMENT_SOURCE_FIELD.triggerKind}`,
                    ),
                    witness: text(
                        source[CBT_MOVEMENT_SOURCE_FIELD.witness],
                        `${rowPath}[1].${CBT_MOVEMENT_SOURCE_FIELD.witness}`,
                    ),
                    criticalSlotIds: unpackTextArray(
                        source[CBT_MOVEMENT_SOURCE_FIELD.criticalSlotIds] ?? [],
                        `${rowPath}[1].${CBT_MOVEMENT_SOURCE_FIELD.criticalSlotIds}`,
                    ),
                    locationIds: unpackTextArray(
                        source[CBT_MOVEMENT_SOURCE_FIELD.locationIds] ?? [],
                        `${rowPath}[1].${CBT_MOVEMENT_SOURCE_FIELD.locationIds}`,
                    ),
                }),
                producingRevision: rowInteger(row, 2, rowPath),
                ordinal: rowInteger(row, 3, rowPath),
                reason: rowText(row, 4, rowPath),
                status: rowText(row, 5, rowPath),
                resolution: resolution === undefined ? undefined : compactObject({
                    dice: clone(resolution[0]),
                    total: rowInteger(resolution, 1, `${rowPath}[6]`),
                    targetNumber: rowInteger(resolution, 2, `${rowPath}[6]`),
                }),
                immediate,
            });
            },
        ),
        automaticFalls: movement[CBT_MOVEMENT_FIELD.automaticFalls] === undefined
            ? undefined
            : clone(movement[CBT_MOVEMENT_FIELD.automaticFalls]),
    });
    return serializeMekMovementPsrStateV2(deserializeMekMovementPsrStateV2(expanded));
}

function packMekMovementDeclaration(
    value: SerializedMekMovementPsrStateV2['movement'],
): readonly unknown[] | undefined {
    if (value === undefined) return undefined;
    return tuple(
        value.mode,
        value.distance,
        value.boosterComponentIds.length === 0 ? undefined : [...value.boosterComponentIds],
        value.jumpJetsFired,
        value.jumpFromDepth,
        value.mechanicalJumpBoosters ? 1 : undefined,
    );
}

function unpackMekMovementDeclaration(value: unknown, path: string): unknown {
    const declaration = array(value, path);
    const mechanicalJumpBoosters = declaration[CBT_MOVEMENT_DECLARATION_INDEX.mechanicalJumpBoosters];
    if (declaration.length < 2 || declaration.length > 6 || (mechanicalJumpBoosters != null && mechanicalJumpBoosters !== 1)) {
        throw new Error(`${path} is not a compact Mek movement declaration`);
    }
    const boosters = declaration[CBT_MOVEMENT_DECLARATION_INDEX.boosterComponentIds] == null
        ? []
        : unpackTextArray(
            declaration[CBT_MOVEMENT_DECLARATION_INDEX.boosterComponentIds],
            `${path}[${CBT_MOVEMENT_DECLARATION_INDEX.boosterComponentIds}]`,
        ).map(asComponentId);
    return {
        mode: rowText(declaration, CBT_MOVEMENT_DECLARATION_INDEX.mode, path),
        distance: rowInteger(declaration, CBT_MOVEMENT_DECLARATION_INDEX.distance, path),
        boosterComponentIds: boosters,
        ...(declaration[CBT_MOVEMENT_DECLARATION_INDEX.jumpJetsFired] == null ? {} : { jumpJetsFired: rowInteger(declaration, CBT_MOVEMENT_DECLARATION_INDEX.jumpJetsFired, path) }),
        ...(declaration[CBT_MOVEMENT_DECLARATION_INDEX.jumpFromDepth] == null ? {} : { jumpFromDepth: rowInteger(declaration, CBT_MOVEMENT_DECLARATION_INDEX.jumpFromDepth, path) }),
        ...(mechanicalJumpBoosters === 1 ? { mechanicalJumpBoosters: true as const } : {}),
    };
}

function packWeaponAttack(attack: NonNullable<SerializedMekTurnStateV2['weaponAttack']>): readonly unknown[] {
    // A volley often has dozens of hit groups from the same weapon. Store its damage source once.
    const sources: unknown[] = [];
    const sourceIndexes = new Map<string, number>();
    const groups = attack.hits.map(hit => {
        if (!('location' in hit)) return hit.outsideHeat;
        const key = JSON.stringify(hit.source);
        let source = sourceIndexes.get(key);
        if (source === undefined) {
            source = sources.length;
            sourceIndexes.set(key, source);
            sources.push(clone(hit.source));
        }
        const flags = (hit.rear ? 1 : 0) | (hit.throughArmorCritical ? 2 : 0) | (hit.floatingCritical ? 4 : 0);
        return tuple(hit.location, hit.damage, source || undefined, flags || undefined,
            hit.arc === 'front' ? undefined : hit.arc, hit.outsideHeat || undefined);
    });
    return tuple(attack.target === 'pending' ? 1 : 0, groups, sources.length ? sources : undefined, attack.headHits, attack.cursor && clone(attack.cursor));
}

function unpackWeaponAttack(value: unknown, path: string): SerializedMekTurnStateV2['weaponAttack'] {
    const row = array(value, path);
    const sources = row[2] == null ? [] : array(row[2], path);
    if (row[0] !== 1 && row[0] !== 0) throw new Error(`${path}: invalid damage target`);
    return {
        target: row[0] === 1 ? 'pending' : 'committed',
        hits: array(row[1], path).map(value => {
            if (typeof value === 'number') return { outsideHeat: value };
            const group = array(value, path);
            const flags = group[3] == null ? 0 : integer(group[3], path);
            return { location: group[0], damage: group[1], source: sources[group[2] == null ? 0 : integer(group[2], path)],
                rear: !!(flags & 1), throughArmorCritical: !!(flags & 2), ...(flags & 4 ? { floatingCritical: true } : {}),
                arc: group[4] ?? 'front', ...(group[5] == null ? {} : { outsideHeat: group[5] }) };
        }),
        ...(row[3] == null ? {} : { headHits: row[3] }), ...(row[4] == null ? {} : { cursor: row[4] }),
    } as NonNullable<SerializedMekTurnStateV2['weaponAttack']>;
}

function packTurn(value: SerializedMekTurnStateV2): unknown {
    const compact = compactObject({
        [CBT_TURN_FIELD.turnCounter]: value.turnCounter,
        [CBT_TURN_FIELD.airborne]: value.airborne,
        [CBT_TURN_FIELD.cover]: value.cover,
        [CBT_TURN_FIELD.weaponsHeat]: value.weaponsHeat,
        [CBT_TURN_FIELD.outsideHeat]: value.outsideHeat,
        [CBT_TURN_FIELD.settledHeat]: value.settledHeat?.map(row => [row.sourceId, row.heat]),
        [CBT_TURN_FIELD.heatDissipationConsumed]: value.heatDissipationConsumed,
        [CBT_TURN_FIELD.spotting]: packSpotting(value.spotting),
        [CBT_TURN_FIELD.phaseStateChanged]: value.phaseStateChanged ? 1 : undefined,
        [CBT_TURN_FIELD.endTurnCheckpoint]: packEndTurnCheckpoint(value.endTurnCheckpoint),
        [CBT_TURN_FIELD.turnStep]: value.turnStep,
        [CBT_TURN_FIELD.joinedStep]: value.joinedStep,
        [CBT_TURN_FIELD.pendingFallConsequences]: value.pendingFallConsequences === undefined
            ? undefined
            : tuple(
                value.pendingFallConsequences.eventId,
                value.pendingFallConsequences.totalDamage,
                value.pendingFallConsequences.hitArcLabel,
                value.pendingFallConsequences.applyPilotHits ? 1 : 0,
                value.pendingFallConsequences.forceSeatbeltFailure ? 1 : 0,
                [...value.pendingFallConsequences.seatbeltPositionIds],
                value.pendingFallConsequences.headHits,
                FALL_STAGES.indexOf(value.pendingFallConsequences.stage),
                value.pendingFallConsequences.noticeRoll ?? value.pendingFallConsequences.seatbeltFailures?.slice(),
            ),
        [CBT_TURN_FIELD.heatAmmo]: value.heatAmmo && clone(value.heatAmmo),
        [CBT_TURN_FIELD.weaponAttack]: value.weaponAttack && packWeaponAttack(value.weaponAttack),
        [CBT_TURN_FIELD.pendingCriticalEvents]: value.pendingCriticalEvents === undefined
            ? undefined
            : clone(value.pendingCriticalEvents),
        [CBT_TURN_FIELD.consciousnessRollsDue]: value.consciousnessRollsDue?.slice(),
        [CBT_TURN_FIELD.amsEngagements]: value.amsEngagements?.slice(),
        [CBT_TURN_FIELD.artillery]: value.artillery && clone(value.artillery),
        [CBT_TURN_FIELD.firedWeapons]: value.firedWeapons?.slice(),
    });
    return Object.keys(compact).length === 0 ? undefined : compact;
}

function unpackTurn(value: unknown, path: string): SerializedMekTurnStateV2 {
    if (value === undefined) return {};
    const turn = record(value, path);
    const expanded = compactObject({
        turnCounter: optionalInteger(
            turn[CBT_TURN_FIELD.turnCounter],
            `${path}.${CBT_TURN_FIELD.turnCounter}`,
        ),
        airborne: turn[CBT_TURN_FIELD.airborne] as boolean | undefined,
        cover: turn[CBT_TURN_FIELD.cover] === undefined
            ? undefined
            : clone(turn[CBT_TURN_FIELD.cover]),
        weaponsHeat: optionalInteger(
            turn[CBT_TURN_FIELD.weaponsHeat],
            `${path}.${CBT_TURN_FIELD.weaponsHeat}`,
        ),
        outsideHeat: optionalInteger(
            turn[CBT_TURN_FIELD.outsideHeat],
            `${path}.${CBT_TURN_FIELD.outsideHeat}`,
        ),
        settledHeat: turn[CBT_TURN_FIELD.settledHeat] === undefined
            ? undefined
            : unpackSettledHeat(turn[CBT_TURN_FIELD.settledHeat], `${path}.${CBT_TURN_FIELD.settledHeat}`),
        heatDissipationConsumed: optionalInteger(
            turn[CBT_TURN_FIELD.heatDissipationConsumed],
            `${path}.${CBT_TURN_FIELD.heatDissipationConsumed}`,
        ),
        spotting: turn[CBT_TURN_FIELD.spotting] === undefined
            ? undefined
            : unpackSpotting(turn[CBT_TURN_FIELD.spotting], `${path}.${CBT_TURN_FIELD.spotting}`),
        phaseStateChanged: turn[CBT_TURN_FIELD.phaseStateChanged] === undefined
            ? undefined
            : truthyOne(
                turn[CBT_TURN_FIELD.phaseStateChanged],
                `${path}.${CBT_TURN_FIELD.phaseStateChanged}`,
            ),
        endTurnCheckpoint: turn[CBT_TURN_FIELD.endTurnCheckpoint] === undefined
            ? undefined
            : unpackEndTurnCheckpoint(
                turn[CBT_TURN_FIELD.endTurnCheckpoint],
                `${path}.${CBT_TURN_FIELD.endTurnCheckpoint}`,
            ),
        turnStep: optionalInteger(
            turn[CBT_TURN_FIELD.turnStep],
            `${path}.${CBT_TURN_FIELD.turnStep}`,
        ),
        joinedStep: optionalInteger(
            turn[CBT_TURN_FIELD.joinedStep],
            `${path}.${CBT_TURN_FIELD.joinedStep}`,
        ),
        pendingFallConsequences: turn[CBT_TURN_FIELD.pendingFallConsequences] === undefined
            ? undefined
            : unpackPendingFallConsequences(
                turn[CBT_TURN_FIELD.pendingFallConsequences],
                `${path}.${CBT_TURN_FIELD.pendingFallConsequences}`,
            ),
        heatAmmo: turn[CBT_TURN_FIELD.heatAmmo] === undefined ? undefined : clone(turn[CBT_TURN_FIELD.heatAmmo]) as SerializedMekTurnStateV2['heatAmmo'],
        weaponAttack: turn[CBT_TURN_FIELD.weaponAttack] === undefined ? undefined
            : unpackWeaponAttack(turn[CBT_TURN_FIELD.weaponAttack], `${path}.${CBT_TURN_FIELD.weaponAttack}`),
        pendingCriticalEvents: turn[CBT_TURN_FIELD.pendingCriticalEvents] === undefined
            ? undefined
            : clone(
                turn[CBT_TURN_FIELD.pendingCriticalEvents],
            ) as SerializedMekTurnStateV2['pendingCriticalEvents'],
        consciousnessRollsDue: turn[CBT_TURN_FIELD.consciousnessRollsDue] === undefined
            ? undefined
            : clone(
                turn[CBT_TURN_FIELD.consciousnessRollsDue],
            ) as SerializedMekTurnStateV2['consciousnessRollsDue'],
        artillery: turn[CBT_TURN_FIELD.artillery] as SerializedMekTurnStateV2['artillery'],
        amsEngagements: turn[CBT_TURN_FIELD.amsEngagements] === undefined ? undefined
            : clone(turn[CBT_TURN_FIELD.amsEngagements]) as SerializedMekTurnStateV2['amsEngagements'],
        firedWeapons: turn[CBT_TURN_FIELD.firedWeapons] === undefined
            ? undefined
            : clone(turn[CBT_TURN_FIELD.firedWeapons]) as SerializedMekTurnStateV2['firedWeapons'],
    });
    return serializeMekTurnStateV2(deserializeMekTurnStateV2(expanded));
}

const FALL_STAGES = ['head-hits', 'seatbelts', 'crew-hits', 'damage'] as const;

function unpackPendingFallConsequences(
    value: unknown,
    path: string,
): NonNullable<SerializedMekTurnStateV2['pendingFallConsequences']> {
    const row = array(value, path);
    if (row.length < 8 || row.length > 9) throw new Error(`${path} is not a pending fall cursor`);
    const stage = rowInteger(row, 7, path);
    if (stage < 0 || stage >= FALL_STAGES.length) throw new Error(`${path}[7] is not a pending fall stage`);
    const positions = unpackTextArray(row[5], `${path}[5]`).map(asCrewPositionId);
    const noticeRoll = row[8] !== undefined && FALL_STAGES[stage] === 'damage' ? rowInteger(row, 8, path) : undefined;
    const failures = row[8] !== undefined && noticeRoll === undefined
        ? unpackTextArray(row[8], `${path}[8]`).map(asCrewPositionId) : undefined;
    return {
        eventId: rowText(row, 0, path),
        totalDamage: rowInteger(row, 1, path),
        hitArcLabel: rowText(row, 2, path),
        applyPilotHits: rowBit(row, 3, path),
        forceSeatbeltFailure: rowBit(row, 4, path),
        seatbeltPositionIds: positions,
        headHits: rowInteger(row, 6, path),
        stage: FALL_STAGES[stage]!,
        ...(noticeRoll === undefined ? {} : { noticeRoll }),
        ...(failures === undefined ? {} : { seatbeltFailures: failures }),
    };
}

function packEndTurnCheckpoint(value: EndTurnCheckpoint | undefined): 1 | 2 | undefined {
    if (value === undefined) return undefined;
    if (value === 'phase-ended') return 1;
    if (value === 'heat-staged') return 2;
    throw new Error('Cannot compact an invalid End Turn checkpoint');
}

function unpackEndTurnCheckpoint(value: unknown, path: string): EndTurnCheckpoint {
    const code = integer(value, path);
    if (code === 1) return 'phase-ended';
    if (code === 2) return 'heat-staged';
    throw new Error(`${path} is not an End Turn checkpoint`);
}

function packPending(value: SerializedCBTUnitV2['pendingCombat']): unknown {
    if (value === undefined) return undefined;
    return compactObject({
        [CBT_PENDING_COMBAT_FIELD.locationDamage]: packRows(
            value.locationDamage,
            row => [row.target, row.damage],
        ),
        [CBT_PENDING_COMBAT_FIELD.locationConditions]: packRows(
            value.locationConditions,
            row => [row.target, row.condition, row.value],
        ),
        [CBT_PENDING_COMBAT_FIELD.slotHits]: packRows(
            value.slotHits,
            row => [row.target, row.hits],
        ),
        [CBT_PENDING_COMBAT_FIELD.componentStatus]: packRows(
            value.componentStatus,
            row => [row.target, row.status],
        ),
        [CBT_PENDING_COMBAT_FIELD.shieldDamage]: packRows(
            value.shieldDamage,
            row => [row.target, row.absorptionDamage, row.capacityDamage],
        ),
        [CBT_PENDING_COMBAT_FIELD.modularArmorDamage]: packRows(
            value.modularArmorDamage,
            row => [row.target, row.damage],
        ),
        [CBT_PENDING_COMBAT_FIELD.outsideHeat]: value.outsideHeat,
    });
}

function unpackPending(value: unknown, path: string): NonNullable<SerializedCBTUnitV2['pendingCombat']> {
    const pending = record(value, path);
    return {
        ...(pending[CBT_PENDING_COMBAT_FIELD.locationDamage] === undefined ? {} : {
            locationDamage: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.locationDamage],
                `${path}.${CBT_PENDING_COMBAT_FIELD.locationDamage}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                damage: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.locationConditions] === undefined ? {} : {
            locationConditions: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.locationConditions],
                `${path}.${CBT_PENDING_COMBAT_FIELD.locationConditions}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                condition: unpackMekLocationCondition(row[1], `${rowPath}[1]`),
                value: rowInteger(row, 2, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.slotHits] === undefined ? {} : {
            slotHits: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.slotHits],
                `${path}.${CBT_PENDING_COMBAT_FIELD.slotHits}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                hits: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.componentStatus] === undefined ? {} : {
            componentStatus: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.componentStatus],
                `${path}.${CBT_PENDING_COMBAT_FIELD.componentStatus}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                status: unpackEquipmentStatus(row[1], `${rowPath}[1]`),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.shieldDamage] === undefined ? {} : {
            shieldDamage: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.shieldDamage],
                `${path}.${CBT_PENDING_COMBAT_FIELD.shieldDamage}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                absorptionDamage: rowInteger(row, 1, rowPath),
                capacityDamage: rowInteger(row, 2, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.modularArmorDamage] === undefined ? {} : {
            modularArmorDamage: unpackRows(
                pending[CBT_PENDING_COMBAT_FIELD.modularArmorDamage],
                `${path}.${CBT_PENDING_COMBAT_FIELD.modularArmorDamage}`,
                (row, rowPath) => ({
                target: asSavedTargetRef(rowText(row, 0, rowPath)),
                damage: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_PENDING_COMBAT_FIELD.outsideHeat] === undefined ? {} : {
            outsideHeat: integer(pending[CBT_PENDING_COMBAT_FIELD.outsideHeat], `${path}.${CBT_PENDING_COMBAT_FIELD.outsideHeat}`),
        }),
    };
}

function packNonMekPending(value: SerializedNonMekUnit['pendingCombat']): unknown {
    if (value === undefined) return undefined;
    return compactObject({
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.internalDamage]: packRows(
            value.internalDamage,
            row => [row.locationId, row.damage],
        ),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.armorDamage]: packRows(
            value.armorDamage,
            row => [row.faceId, row.damage],
        ),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.componentStatus]: packRows(
            value.componentStatus,
            row => [row.componentId, row.status],
        ),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.damageTrackHits]: packRows(
            value.damageTrackHits,
            row => [row.damageTrackId, row.hitDelta, row.hitTimestamps?.slice()],
        ),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.narcPods]: value.narcPods?.slice(),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.crewStuns]: value.crewStuns,
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.destroyed]: value.destroyed,
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.lostCargo]: value.lostCargo?.map(load => ({ ...load })),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.autocannonHits]: value.autocannonHits?.slice(),
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.outsideHeat]: value.outsideHeat,
        [CBT_NON_MEK_PENDING_COMBAT_FIELD.infernoMissiles]: value.infernoMissiles,
    });
}

function unpackNonMekPending(value: unknown, path: string): NonNullable<SerializedNonMekUnit['pendingCombat']> {
    const pending = record(value, path);
    return {
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.internalDamage] === undefined ? {} : {
            internalDamage: unpackRows(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.internalDamage],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.internalDamage}`,
                (row, rowPath) => ({
                locationId: asLocationId(rowText(row, 0, rowPath)),
                damage: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.armorDamage] === undefined ? {} : {
            armorDamage: unpackRows(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.armorDamage],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.armorDamage}`,
                (row, rowPath) => ({
                faceId: asArmorFaceId(rowText(row, 0, rowPath)),
                damage: rowInteger(row, 1, rowPath),
                }),
            ),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.componentStatus] === undefined ? {} : {
            componentStatus: unpackRows(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.componentStatus],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.componentStatus}`,
                (row, rowPath) => ({
                componentId: asComponentId(rowText(row, 0, rowPath)),
                status: unpackEquipmentStatus(row[1], `${rowPath}[1]`),
                }),
            ),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.damageTrackHits] === undefined ? {} : {
            damageTrackHits: unpackRows(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.damageTrackHits],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.damageTrackHits}`,
                (row, rowPath) => ({
                damageTrackId: asSystemDamageTrackId(rowText(row, 0, rowPath)),
                hitDelta: rowInteger(row, 1, rowPath),
                hitTimestamps: unpackIntegerArray(row[2], `${rowPath}[2]`),
                }),
            ),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.crewStuns] === undefined ? {} : { crewStuns: integer(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.crewStuns], path) }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.destroyed] === true ? { destroyed: true as const } : {}),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.lostCargo] === undefined ? {} : { lostCargo: readInternalBayLoads(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.lostCargo]) }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.narcPods] === undefined ? {} : { narcPods:
            array(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.narcPods], path).map(id => asLocationId(text(id, path))) }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.autocannonHits] === undefined ? {} : {
            autocannonHits: array(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.autocannonHits],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.autocannonHits}`,
            ).map((componentId, index) => asComponentId(text(
                componentId,
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.autocannonHits}[${index}]`,
            ))),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.outsideHeat] === undefined ? {} : {
            outsideHeat: integer(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.outsideHeat],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.outsideHeat}`,
            ),
        }),
        ...(pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.infernoMissiles] === undefined ? {} : {
            infernoMissiles: integer(
                pending[CBT_NON_MEK_PENDING_COMBAT_FIELD.infernoMissiles],
                `${path}.${CBT_NON_MEK_PENDING_COMBAT_FIELD.infernoMissiles}`,
            ),
        }),
    };
}

function packGroup(
    group: Omit<DecodedGroup, 'units' | 'formationLock'> & { formationLock?: boolean }, units: readonly number[], groupIndexes: ReadonlyMap<string, number>,
): StoredForceGroup {
    const target = group.formationTargetGroupId === undefined ? undefined : groupIndexes.get(group.formationTargetGroupId);
    if (group.formationTargetGroupId !== undefined && target === undefined) throw new Error('Formation target has no force group: ' + group.formationTargetGroupId);
    return compactObject({
        id: packOpaqueId(group.id), name: group.name, color: group.color,
        formationId: group.formationId, formationLock: group.formationLock || undefined,
        formationTarget: target, unitIndices: [...units],
    }) as unknown as StoredForceGroup;
}

function packRoster(roster: SerializedCBTForceRoster, units: readonly SerializedForceUnitEntryV2[]): readonly StoredForceGroup[] {
    const unitIndexes = new Map(units.map((unit, index) => [unit.instanceId, index] as const));
    const groupIndexes = new Map(roster.groups.map((group, index) => [group.groupId, index] as const));
    return roster.groups.map(group => packGroup({ ...group, id: group.groupId }, group.members.map(member => {
        const index = unitIndexes.get(member.instanceId);
        if (index === undefined) throw new Error('Roster member has no force unit: ' + member.instanceId);
        return index;
    }), groupIndexes));
}

function unpackGroups(value: unknown, unitCount: number): DecodedGroup[] {
    const rows = array(value, 'force.groups').map((value, index) => record(value, 'force.groups[' + index + ']'));
    const ids = rows.map((row, index) => unpackOpaqueId(text(row['id'], 'force.groups[' + index + '].id'), 'force.groups[' + index + '].id'));
    requireUniqueIds(ids, 'force.groups');
    const membership = new Set<number>();
    const groups = rows.map((row, index): DecodedGroup => {
        const path = 'force.groups[' + index + ']';
        const target = row['formationTarget'] === undefined ? undefined : integer(row['formationTarget'], path + '.formationTarget');
        if (target !== undefined && ids[target] === undefined) throw new Error(path + '.formationTarget has no force group');
        const lock = optionalTrue(row['formationLock'], path + '.formationLock');
        const units = unpackIntegerArray(row['unitIndices'], path + '.unitIndices');
        for (const unit of units) {
            if (unit < 0 || unit >= unitCount) throw new Error(path + '.units has no force unit at index ' + unit);
            if (membership.has(unit)) throw new Error(path + '.units repeats force membership at index ' + unit);
            membership.add(unit);
        }
        return {
            id: ids[index]!,
            ...(row['name'] === undefined ? {} : { name: text(row['name'], path + '.name') }),
            ...(row['color'] === undefined ? {} : { color: text(row['color'], path + '.color') }),
            ...(row['formationId'] === undefined ? {} : { formationId: text(row['formationId'], path + '.formationId') }),
            ...(lock ? { formationLock: lock } : {}),
            ...(target === undefined ? {} : { formationTargetGroupId: ids[target]! }), units,
        };
    });
    if (membership.size !== unitCount) throw new Error('Force roster must own every force unit');
    return groups;
}

function unpackRoster(groups: readonly DecodedGroup[], units: readonly SerializedForceUnitEntryV2[], people: DecodedForcePersonnel): SerializedCBTForceRoster {
    return {
        groups: groups.map((group, order) => {
            const { id, units: membership, ...metadata } = group;
            return { ...metadata, groupId: id, order, members: membership.map((index, order) => {
                const commander = people.membersByUnit.get(units[index]!.instanceId)?.some(member => member.person.commander) ? true as const : undefined;
                return { instanceId: units[index]!.instanceId, order, ...(commander ? { commander } : {}) };
            }) };
        }),
    };
}

function requireUniqueIds(ids: readonly string[], path: string): void {
    if (new Set(ids).size !== ids.length) throw new Error(path + ' contains duplicate identities');
}

function unpackBombSection(code: string, path: string): BombSection {
    const section = BOMB_SECTIONS.find(candidate => CBT_BOMB_SECTION[candidate] === code);
    if (section === undefined) throw new Error(path + ' must be a bomb section');
    return section;
}

function unpackVelocityRecordField(code: string, path: string): VelocityRecordField {
    const field = VELOCITY_RECORD_FIELDS.find(candidate => CBT_VELOCITY_RECORD_FIELD[candidate] === code);
    if (field === undefined) throw new Error(path + ' must be a velocity record field');
    return field;
}

function optionalTrue(value: unknown, path: string): true | undefined {
    if (value === undefined) return undefined;
    if (value !== true) throw new Error(path + ' must be true or omitted');
    return true;
}

function packEncounter(
    encounter: SerializedCBTEncounterStateV2,
    units: readonly SerializedForceUnitEntryV2[],
): unknown {
    const unitIndexes = new Map(units.map((unit, index) => [unit.instanceId, index] as const));
    return Object.freeze(encounter.networks.map(network => tuple(
        packOpaqueId(network.id),
        network.networkType,
        network.color,
        Object.freeze(network.endpoints.map(endpoint => {
            const unitIndex = unitIndexes.get(endpoint.instanceId);
            if (unitIndex === undefined) {
                throw new Error(`Encounter network endpoint ${endpoint.instanceId} has no force unit`);
            }
            return tuple(
                unitIndex,
                packOpaqueId(endpoint.componentId),
                endpoint.role,
            );
        })),
    )));
}

function unpackEncounter(
    value: unknown,
    path: string,
    units: readonly SerializedForceUnitEntryV2[],
): SerializedCBTEncounterStateV2 {
    const networks = unpackRows(value, path, (row, networkPath): SerializedEncounterNetworkV2 => {
        if (row.length !== 4) throw new Error(`${networkPath} is not a compact encounter network`);
        const networkType = rowText(row, CBT_ENCOUNTER_NETWORK_INDEX.type, networkPath);
        if (!isC3NetworkType(networkType)) {
            throw new Error(`${networkPath}[${CBT_ENCOUNTER_NETWORK_INDEX.type}] is not a C3 network type`);
        }
        const endpointsPath = `${networkPath}[${CBT_ENCOUNTER_NETWORK_INDEX.endpoints}]`;
        const endpoints = unpackRows(
            row[CBT_ENCOUNTER_NETWORK_INDEX.endpoints],
            endpointsPath,
            (endpoint, endpointPath) => {
                if (endpoint.length !== 3) {
                    throw new Error(`${endpointPath} is not a compact encounter network endpoint`);
                }
                const unitIndex = rowInteger(
                    endpoint,
                    CBT_ENCOUNTER_ENDPOINT_INDEX.unit,
                    endpointPath,
                );
                const unit = units[unitIndex];
                if (unit === undefined) {
                    throw new Error(
                        `${endpointPath}[${CBT_ENCOUNTER_ENDPOINT_INDEX.unit}] has no force unit`,
                    );
                }
                const role = rowText(endpoint, CBT_ENCOUNTER_ENDPOINT_INDEX.role, endpointPath);
                if (!isC3NetworkRole(role)) {
                    throw new Error(
                        `${endpointPath}[${CBT_ENCOUNTER_ENDPOINT_INDEX.role}] is not a C3 network role`,
                    );
                }
                return {
                    instanceId: unit.instanceId,
                    componentId: asComponentId(unpackOpaqueId(
                        rowText(endpoint, CBT_ENCOUNTER_ENDPOINT_INDEX.componentId, endpointPath),
                        `${endpointPath}[${CBT_ENCOUNTER_ENDPOINT_INDEX.componentId}]`,
                    )),
                    role,
                };
            },
        );
        return {
            id: unpackOpaqueId(
                rowText(row, CBT_ENCOUNTER_NETWORK_INDEX.instanceId, networkPath),
                `${networkPath}[${CBT_ENCOUNTER_NETWORK_INDEX.instanceId}]`,
            ),
            networkType,
            color: rowText(row, CBT_ENCOUNTER_NETWORK_INDEX.color, networkPath),
            endpoints,
        };
    });
    return { networks };
}

function emptyEncounter(): SerializedCBTEncounterStateV2 {
    return { networks: [] };
}

function packRows<T>(value: readonly T[] | undefined, map: (row: T) => unknown): readonly unknown[] | undefined {
    return value === undefined || value.length === 0 ? undefined : value.map(map);
}

function unpackRows<T>(
    value: unknown,
    path: string,
    map: (row: readonly unknown[], path: string, index: number) => T,
): T[] {
    return array(value, path).map((raw, index) => map(array(raw, `${path}[${index}]`), `${path}[${index}]`, index));
}

/** The turn's settled heat, one `[sourceId, heat]` row per source, in either family's turn. */
function unpackSettledHeat(value: unknown, path: string): { sourceId: string; heat: number }[] {
    return unpackRows(value, path, (row, rowPath) => {
        if (row.length !== 2) throw new Error(`${rowPath} is not a settled heat row`);
        return { sourceId: rowText(row, 0, rowPath), heat: rowInteger(row, 1, rowPath) };
    });
}

function compactObject(value: Record<string, unknown>): Readonly<Record<string, unknown>> {
    return Object.freeze(Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)));
}

function tuple(...values: unknown[]): readonly unknown[] {
    while (values.length > 0 && values.at(-1) === undefined) values.pop();
    return Object.freeze(values);
}

function clone<T>(value: T): T {
    return structuredClone(value);
}

function record(value: unknown, path: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${path} must be an object`);
    }
    return value as Record<string, unknown>;
}

function array(value: unknown, path: string): readonly unknown[] {
    if (!Array.isArray(value)) throw new Error(`${path} must be an array`);
    return value;
}

function unpackTextArray(value: unknown, path: string): string[] {
    return array(value, path).map((entry, index) => text(entry, `${path}[${index}]`));
}

function unpackIntegerArray(value: unknown, path: string): number[] {
    return array(value, path).map((entry, index) => integer(entry, `${path}[${index}]`));
}

function unpackUnitConditions(value: unknown, path: string): UnitConditionKey[] {
    return array(value, path).map((entry, index) => {
        const key = text(entry, `${path}[${index}]`);
        if (!isUnitConditionKey(key)) throw new Error(`${path}[${index}] is not a unit condition`);
        return key;
    });
}

function unpackMekLocationCondition(value: unknown, path: string): MekLocationConditionKey {
    if (!isMekLocationConditionKey(value)) throw new Error(`${path} is not a Mek location condition`);
    return value;
}

function unpackMekRuleCheckKey(value: unknown, path: string): MekRuleCheckKeyV2 {
    if (!isMekRuleCheckKeyV2(value)) throw new Error(`${path} is not a Mek rule-check key`);
    return value;
}

function unpackMekConvertedMode(value: unknown, path: string): MekConvertedMode {
    if (!isMekConvertedMode(value)) throw new Error(`${path} is not a converted Mek mode`);
    return value;
}

function unpackMekRuleCheckStatus(value: unknown, path: string): MekRuleCheckStatusV2 {
    if (!isMekRuleCheckStatusV2(value)) throw new Error(`${path} is not a Mek rule-check status`);
    return value;
}

function unpackNonMekEntityType(value: unknown, path: string): SerializedNonMekUnit['family']['entityType'] {
    const entityType = text(value, path);
    if (!isNativeEntityType(entityType) || !isNonMekEntityType(entityType)) {
        throw new Error(`${path} is not a non-Mek entity type`);
    }
    return entityType;
}

function unpackEquipmentStatus(value: unknown, path: string): EquipmentStatus {
    if (!isEquipmentStatus(value)) throw new Error(`${path} is not an equipment status`);
    return value;
}

function unpackUnavailableEquipmentStatus(value: unknown, path: string): UnavailableEquipmentStatus {
    if (!isUnavailableEquipmentStatus(value)) {
        throw new Error(`${path} is not a sparse equipment status`);
    }
    return value;
}

function optionalUnavailableEquipmentStatus(
    value: unknown,
    path: string,
): UnavailableEquipmentStatus | undefined {
    return value === undefined || value === null
        ? undefined
        : unpackUnavailableEquipmentStatus(value, path);
}

function optionalPpcChargeState(value: unknown, path: string): PpcCapacitorChargeState | undefined {
    if (value === undefined || value === null) return undefined;
    if (!isPpcCapacitorChargeState(value)) throw new Error(`${path} is not a PPC charge state`);
    return value;
}

function optionalBombastChargeState(value: unknown, path: string): BombastLaserChargeState | undefined {
    if (value === undefined || value === null) return undefined;
    if (!isBombastLaserChargeState(value)) throw new Error(`${path} is not a Bombast charge state`);
    return value;
}

function optionalC3EmergencyMasterMode(
    value: unknown,
    path: string,
): C3EmergencyMasterModeOverride | undefined {
    if (value === undefined || value === null) return undefined;
    if (!isC3EmergencyMasterModeOverride(value)) {
        throw new Error(`${path} is not a C3 Emergency Master mode`);
    }
    return value;
}

function optionalC3EmergencyMasterOperatingTurns(
    value: unknown,
    path: string,
): C3EmergencyMasterOperatingTurns | undefined {
    if (value === undefined || value === null) return undefined;
    if (!isC3EmergencyMasterOperatingTurns(value)) {
        throw new Error(`${path} is not a C3 Emergency Master turn count`);
    }
    return value;
}

function optionalSparseMekGaussPower(value: unknown, path: string): SparseMekGaussPowerState | undefined {
    if (value === undefined || value === null) return undefined;
    if (!isSparseMekGaussPowerState(value)) throw new Error(`${path} is not a sparse Gauss power state`);
    return value;
}

function text(value: unknown, path: string): string {
    if (typeof value !== 'string') throw new Error(`${path} must be a string`);
    return value;
}

function integer(value: unknown, path: string): number {
    if (!Number.isSafeInteger(value)) throw new Error(`${path} must be a safe integer`);
    return value as number;
}

function optionalInteger(value: unknown, path: string): number | undefined {
    return value === undefined || value === null ? undefined : integer(value, path);
}

function finiteNumber(value: unknown, path: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`${path} must be a finite number`);
    }
    return value;
}

function booleanValue(value: unknown, path: string): boolean {
    if (typeof value !== 'boolean') throw new Error(`${path} must be a boolean`);
    return value;
}

function packSpotting(value: true | 'tag' | undefined): number | undefined {
    return value === 'tag' ? 2 : value ? 1 : undefined;
}

function unpackSpotting(value: unknown, path: string): true | 'tag' {
    return value === 2 ? 'tag' : truthyOne(value, path);
}

function truthyOne(value: unknown, path: string): true {
    if (value !== 1) throw new Error(`${path} must be one`);
    return true;
}

function rowText(row: readonly unknown[], index: number, path: string): string {
    return text(row[index], `${path}[${index}]`);
}

function rowInteger(row: readonly unknown[], index: number, path: string): number {
    return integer(row[index], `${path}[${index}]`);
}

function rowBit(row: readonly unknown[], index: number, path: string): boolean {
    const value = row[index];
    if (value !== 0 && value !== 1) throw new Error(`${path}[${index}] must be zero or one`);
    return value === 1;
}

function fail(message: string): never {
    throw new Error(message);
}
