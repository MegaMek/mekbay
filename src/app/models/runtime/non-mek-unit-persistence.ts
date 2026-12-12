// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { readArtilleryLaunches, type ArtilleryLaunch } from '../rules/artillery-flight';

import { readInternalBayLoads, type InternalBayLoad } from './internal-bay-loads';
import type { BoundOptionalRules } from './bound-optional-rules';
import { asUnitUuid,type UnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { compareText } from '../../utils/string.util';
import { BOMB_SECTIONS,bombLoadoutIssue,type BombLoad,type BombSection } from '../aerospace-bomb.model';
import { velocityRecordEntryIssue,type VelocityRecordEntry } from '../aerospace-velocity-record.model';
import type { CBTRuleset } from '../cbt-ruleset.model';
import type { BaseEntity } from '../entity/base-entity';
import { nonMekFliesAtElevation } from './non-mek-airborne-state';
import { elevationRecordEntryIssue, type ElevationRecordEntry } from '../elevation-record.model';
import { isNativeEntityType } from '../entity/codec-capabilities';
import {
asArmorFaceId,
asComponentId,
asCrewPositionId,
asLocationId,
asSystemDamageTrackId,
type ArmorFaceId,
type ComponentId,
type CrewPositionId,
type LocationId,
type SystemDamageTrackId,
} from '../entity/entity-identifiers';
import type { EntityType } from '../entity/types';
import type { EquipmentStatus } from '../equipment-status.model';
import { asSourceHashCanary,type SourceHashCanary } from '../source-hash-canary';
import { decodePinnedCustomUnitSource, type PinnedCustomUnitSource } from '../pinned-custom-unit-source';
import { requireUnitConditionKey,type UnitConditionKey } from '../unit-condition.model';
import { deserializeUnitCover,type SerializedUnitCover } from '../unit-cover.model';
import { readFiredWeapons, serializeSharedTurnFacts } from './cbt-unit-runtime';
import { readTurnHeatLedger } from './turn-heat-ledger';
import {
createPristineAttackerTargetingState,
} from './attacker-targeting-state';
import type { CrewAssignment } from './crew-assignment';
import { assertCanonicalCrewAssignment } from './crew-assignment';
import { componentEscalatingFailureProfile } from './component-escalating-failure';
import { rapidFireAutocannonSupportsJamming } from './component-rapid-fire-autocannon';
import { entityAmmoLoadout } from './mek-ammo';
import { gameRulesFor } from '../rules/game-rules';
import { canRecordAutocannonHit } from '../rules/equipment-critical-hit-rules';
import { HEAT_TURN_STEP } from '../rules/turn-sequence';
import { isEndTurnCheckpoint,type EndTurnCheckpoint } from './end-turn-checkpoint';
import { freezeEquipmentRowOrder,type EquipmentRowOrderState } from './equipment-row-order';
import { buildNonMekRuntimeIndex,type NonMekRuntimeIndex } from './non-mek-runtime-index';
import {
createNonMekRuntimeBinding,
freezeNonMekUnitState,
nonMekComponentStateModes,
type NonMekEntityType,
type NonMekMovementDeclaration,
type NonMekRuntimeBinding,
type NonMekUnitRuntimeState,
} from './non-mek-unit-instance';
import {
serializeInstanceBaselineRef,
type ComponentRuntimeState,
type InstanceBaselineRef,
type SerializedInstanceBaselineRef,
} from './runtime-state';

const SERIALIZED_NON_MEK_UNIT_KEYS = new Set([
    'instanceId', 'entity', 'sourceHashCanary', 'customSource',
    'baselineRefAtSave', 'deployment', 'family', 'stateRevision',
    'destroyed', 'locationState', 'componentState', 'damageTrackState',
    'ammoState', 'bombState', 'crewState', 'conditions', 'heat', 'turn',
    'equipmentRowOrder', 'pendingCombat', 'velocityRecord', 'swarming', 'elevationRecord', 'vehicleCrewStun', 'internalBayLoads', 'towedBy', 'narcPods',
]);

export function readVehicleCrewStun(value: unknown): readonly [number, number] {
    if (!Array.isArray(value) || value.length !== 2 || !value.every(n => Number.isSafeInteger(n) && n >= 0)
        || value[1] < value[0]) throw new Error('Invalid vehicle crew stun turns');
    return Object.freeze([value[0], value[1]] as const);
}

export interface NonMekDeploymentConfiguration {
    readonly id: string;
    readonly crewAssignment: CrewAssignment;
}

export interface SerializedNonMekDeployment {
    readonly values: NonMekDeploymentConfiguration;
}

export interface SerializedNonMekUnit {
    readonly instanceId: string;
    readonly entity: UnitUuid;
    readonly sourceHashCanary?: SourceHashCanary;
    readonly customSource?: PinnedCustomUnitSource;
    readonly baselineRefAtSave: SerializedInstanceBaselineRef;
    readonly deployment: SerializedNonMekDeployment;
    readonly family: Readonly<{ readonly kind: 'non-mek'; readonly entityType: NonMekEntityType }>;
    readonly stateRevision: number;
    readonly destroyed?: true;
    readonly locationState?: readonly Readonly<{
        readonly locationId: LocationId;
        readonly internalDamage?: number;
        readonly armorDamage?: readonly Readonly<{
            readonly faceId: ArmorFaceId;
            readonly damage: number;
        }>[];
    }>[];
    readonly componentState?: readonly Readonly<{
        readonly componentId: ComponentId;
        readonly status?: Exclude<EquipmentStatus, 'available'>;
        readonly mode?: string;
        readonly jammed?: true;
        readonly autocannonHit?: true;
        readonly escalatingFailure?: ComponentRuntimeState['escalatingFailure'];
    }>[];
    readonly damageTrackState?: readonly Readonly<{
        readonly damageTrackId: SystemDamageTrackId;
        readonly hits: number;
        readonly hitTimestamps: readonly number[];
    }>[];
    readonly ammoState?: readonly Readonly<{
        readonly componentId: ComponentId;
        readonly shotsSpent: number;
        readonly munitionOverride?: string;
        readonly hotLoaded?: true;
    }>[];
    readonly velocityRecord?: readonly VelocityRecordEntry[];
    /** The encounter target id of the unit an infantry unit is swarming. */
    readonly swarming?: string;
    readonly narcPods?: readonly LocationId[];
    readonly vehicleCrewStun?: readonly [number, number];
    readonly internalBayLoads?: readonly InternalBayLoad[];
    readonly towedBy?: string;
    /** The Elevations recorded turn by turn for a flying unit, in turn order. */
    readonly elevationRecord?: readonly Readonly<{ readonly turn: number; readonly value: number }>[];
    readonly bombState?: readonly Readonly<{
        readonly section: BombSection;
        readonly bombId: string;
        readonly count: number;
        readonly spent?: number;
    }>[];
    readonly crewState?: readonly Readonly<{
        readonly positionId: CrewPositionId;
        readonly wounds: number;
        readonly unconscious: boolean;
        readonly ejected: boolean;
        readonly dead?: true;
        readonly recoveryReadyTurn?: number | null;
    }>[];
    readonly conditions?: readonly UnitConditionKey[];
    readonly heat?: Readonly<{
        readonly current: number;
        readonly previous: number;
        readonly pendingOverride?: number;
        readonly pendingOffset?: number;
        readonly heatsinksOff: number;
        /** The switch set during the turn, which holds from its End Phase. */
        readonly heatsinksOffNext?: number;
    }>;
    readonly turn?: Readonly<{
        readonly turnCounter?: number;
        readonly airborne?: boolean;
        readonly movement?: NonMekMovementDeclaration;
        readonly weaponsHeat?: number;
        readonly firedWeapons?: readonly ComponentId[];
        readonly amsEngagements?: readonly ComponentId[];
        readonly artillery?: readonly ArtilleryLaunch[];
        readonly outsideHeat?: number;
        readonly infernoMissiles?: number;
        readonly settledHeat?: readonly Readonly<{ readonly sourceId: string; readonly heat: number }>[];
        readonly heatDissipationConsumed?: number;
        readonly cover?: SerializedUnitCover;
        readonly spotting?: true | 'tag';
        readonly phaseStateChanged?: true;
        readonly endTurnCheckpoint?: EndTurnCheckpoint;
        readonly turnStep?: number;
        readonly joinedStep?: number;
        readonly controlRecovery?: NonMekUnitRuntimeState['turn']['controlRecovery'];
    }>;
    readonly equipmentRowOrder?: EquipmentRowOrderState;
    readonly pendingCombat?: Readonly<{
        readonly narcPods?: readonly LocationId[];
        readonly destroyed?: true;
        readonly lostCargo?: readonly InternalBayLoad[];
        readonly crewStuns?: number;
        readonly internalDamage?: readonly Readonly<{
            readonly locationId: LocationId;
            readonly damage: number;
        }>[];
        readonly armorDamage?: readonly Readonly<{
            readonly faceId: ArmorFaceId;
            readonly damage: number;
        }>[];
        readonly componentStatus?: readonly Readonly<{
            readonly componentId: ComponentId;
            readonly status: EquipmentStatus;
        }>[];
        readonly damageTrackHits?: readonly Readonly<{
            readonly damageTrackId: SystemDamageTrackId;
            readonly hitDelta: number;
            readonly hitTimestamps: readonly number[];
        }>[];
        readonly autocannonHits?: readonly ComponentId[];
        readonly outsideHeat?: number;
        readonly infernoMissiles?: number;
    }>;
}

export interface SerializeNonMekUnitInput {
    readonly entity: BaseEntity;
    readonly index: NonMekRuntimeIndex;
    readonly baselineRef: InstanceBaselineRef;
    readonly instanceId: string;
    readonly state: NonMekUnitRuntimeState;
    readonly uuid: UnitUuid;
    readonly sourceHashCanary?: SourceHashCanary;
    readonly deployment: SerializedNonMekDeployment;
}

export interface SerializedNonMekUnitInspection {
    readonly instanceId: string;
    readonly stateRevision: number;
}

/** Small wire guard used before a current force installs a non-Mek runtime. */
export function inspectSerializedNonMekUnit(value: unknown): SerializedNonMekUnitInspection {
    const record = requireRecord(value, 'non-Mek unit');
    const unknownKey = Object.keys(record).find(key => !SERIALIZED_NON_MEK_UNIT_KEYS.has(key));
    if (unknownKey !== undefined) throw new Error(`Unknown non-Mek unit field ${unknownKey}`);
    const instanceId = requireString(record['instanceId'], 'instanceId');
    const stateRevision = requireInteger(record['stateRevision'], 'stateRevision');
    const entity = parseCurrentUnitUuid(record['entity'], 'entity');
    if (record['customSource'] !== undefined) decodePinnedCustomUnitSource(record['customSource']);
    if (record['sourceHashCanary'] !== undefined) {
        asSourceHashCanary(requireString(record['sourceHashCanary'], 'sourceHashCanary'));
    }
    const baseline = requireRecord(record['baselineRefAtSave'], 'baselineRefAtSave');
    const baselineEntity = parseCurrentUnitUuid(baseline['entity'], 'baselineRefAtSave.entity');
    if (baselineEntity !== entity) {
        throw new Error('Non-Mek unit baseline identity does not match its source');
    }
    const family = requireRecord(record['family'], 'family');
    if (family['kind'] !== 'non-mek' || !isNativeEntityType(family['entityType'])
        || family['entityType'] === 'Mek') {
        throw new Error('Non-Mek unit family is invalid');
    }
    if (record['equipmentRowOrder'] !== undefined) {
        freezeEquipmentRowOrder(
            requireRecord(record['equipmentRowOrder'], 'equipmentRowOrder') as EquipmentRowOrderState,
        );
    }
    validateSerializedNonMekTurn(record['turn']);
    return Object.freeze({ instanceId, stateRevision });
}

export function serializeNonMekUnit(input: SerializeNonMekUnitInput): SerializedNonMekUnit {
    const entity = input.entity;
    if (entity.entityType === 'Mek') throw new Error('Meks require the Mek serializer');
    const state = input.state;
    const index = input.index;
    if (input.uuid !== entity.uuid()
        || input.baselineRef.entity !== entity.uuid()) {
        throw new Error('Non-Mek runtime identity changed before serialization');
    }
    assertCanonicalCrewAssignment(
        index.crewPositions,
        input.deployment.values.crewAssignment,
    );

    const locationState = [...state.locations]
        .sort(([left], [right]) => compareText(left, right))
        .map(([locationId, location]) => Object.freeze({
            locationId,
            ...(location.internalDamage === 0 ? {} : { internalDamage: location.internalDamage }),
            ...(location.armorDamage.length === 0
                ? {}
                : { armorDamage: Object.freeze([...location.armorDamage]
                    .sort((left, right) => compareText(left.faceId, right.faceId))
                    .map(entry => Object.freeze({ ...entry }))) }),
        }));
    const componentState = [...state.components]
        .sort(([left], [right]) => compareText(left, right))
        .flatMap(([componentId, component]) => {
            const status = component.statusOverride;
            if (status === undefined && component.mode === undefined && component.jammed !== true
                && component.autocannonHit !== true && component.escalatingFailure === undefined) return [];
            return [Object.freeze({
                componentId,
                ...(status === undefined ? {} : { status }),
                ...(component.mode === undefined ? {} : { mode: component.mode }),
                ...(component.jammed === true ? { jammed: true as const } : {}),
                ...(component.autocannonHit === true ? { autocannonHit: true as const } : {}),
                ...(component.escalatingFailure === undefined
                    ? {}
                    : { escalatingFailure: Object.freeze({ ...component.escalatingFailure }) }),
            })];
        });
    const ammoState = [...state.ammo]
        .sort(([left], [right]) => compareText(left, right))
        .map(([componentId, ammo]) => Object.freeze({ componentId, ...ammo }));
    const bombState = (state.bombs ?? []).map(load => Object.freeze({
        section: load.section,
        bombId: load.bombId,
        count: load.count,
        ...(load.spent === 0 ? {} : { spent: load.spent }),
    }));
    const damageTrackState = [...state.damageTracks]
        .sort(([left], [right]) => compareText(left, right))
        .map(([damageTrackId, damageTrack]) => Object.freeze({
            damageTrackId,
            hits: damageTrack.hits,
            hitTimestamps: Object.freeze([...damageTrack.hitTimestamps]),
        }));
    const crewState = [...state.crew]
        .sort(([left], [right]) => compareText(left, right))
        .map(([positionId, crew]) => Object.freeze({ positionId, ...crew }));
    const conditions = [...state.conditions]
        .filter(condition => condition !== 'crippled')
        .sort(compareText);
    const turn = serializeNonMekTurn(state);
    const pendingCombat = serializePendingCombat(state);
    const equipmentRowOrder = freezeEquipmentRowOrder(state.equipmentRowOrder);

    return Object.freeze({
        instanceId: input.instanceId,
        entity: input.uuid,
        ...(input.sourceHashCanary === undefined ? {} : { sourceHashCanary: input.sourceHashCanary }),
        baselineRefAtSave: serializeInstanceBaselineRef(input.baselineRef),
        deployment: freezeDeployment(input.deployment),
        family: Object.freeze({ kind: 'non-mek', entityType: entity.entityType }),
        stateRevision: state.stateRevision,
        ...(state.explicitlyDestroyed ? { destroyed: true as const } : {}),
        ...(locationState.length === 0 ? {} : { locationState: Object.freeze(locationState) }),
        ...(componentState.length === 0 ? {} : { componentState: Object.freeze(componentState) }),
        ...(damageTrackState.length === 0 ? {} : { damageTrackState: Object.freeze(damageTrackState) }),
        ...(ammoState.length === 0 ? {} : { ammoState: Object.freeze(ammoState) }),
        ...(bombState.length === 0 ? {} : { bombState: Object.freeze(bombState) }),
        ...(crewState.length === 0 ? {} : { crewState: Object.freeze(crewState) }),
        ...(conditions.length === 0 ? {} : { conditions: Object.freeze(conditions) }),
        ...(isPristineHeat(state.heat) ? {} : { heat: Object.freeze({ ...state.heat }) }),
        ...(turn === undefined ? {} : { turn }),
        ...(equipmentRowOrder === undefined ? {} : { equipmentRowOrder }),
        ...(pendingCombat === undefined ? {} : { pendingCombat }),
        ...(state.velocityRecord === undefined ? {} : { velocityRecord: state.velocityRecord }),
        ...(state.swarming === undefined ? {} : { swarming: state.swarming }),
        ...(state.narcPods?.length ? { narcPods: state.narcPods } : {}),
        ...(state.towedBy ? { towedBy: state.towedBy } : {}),
        ...(state.internalBayLoads?.length ? { internalBayLoads: state.internalBayLoads } : {}),
        ...(state.vehicleCrewStun ? { vehicleCrewStun: state.vehicleCrewStun } : {}),
        ...(state.elevationRecord === undefined ? {} : {
            elevationRecord: Object.freeze(state.elevationRecord.map(entry => Object.freeze({ ...entry }))),
        }),
    });
}

export function restoreNonMekRuntime(
    saved: SerializedNonMekUnit,
    entity: BaseEntity,
    ruleset: CBTRuleset,
    rules: BoundOptionalRules,
): Readonly<{ binding: NonMekRuntimeBinding; state: NonMekUnitRuntimeState; baselineRef: InstanceBaselineRef; skipped: number }> {
    // State of a component or ammunition bin the design no longer has is dropped rather than failing the whole unit.
    let skipped = 0;
    if (entity.entityType === 'Mek' || saved.family.kind !== 'non-mek'
        || saved.family.entityType !== entity.entityType) {
        throw new Error('Persisted runtime family does not match the entity');
    }
    if (saved.entity !== entity.uuid()
        || saved.baselineRefAtSave.entity !== entity.uuid()) {
        throw new Error('Persisted runtime identity does not match the entity');
    }
    const index = buildNonMekRuntimeIndex(entity);
    assertCanonicalCrewAssignment(index.crewPositions, saved.deployment.values.crewAssignment);

    const locations = new Map<LocationId, NonMekUnitRuntimeState['locations'] extends ReadonlyMap<LocationId, infer T> ? T : never>();
    for (const entry of saved.locationState ?? []) {
        const locationId = asLocationId(entry.locationId);
        if (locations.has(locationId)) throw new Error(`Duplicate persisted location ${locationId}`);
        locations.set(locationId, Object.freeze({
            internalDamage: entry.internalDamage ?? 0,
            armorDamage: Object.freeze((entry.armorDamage ?? []).map(armor => Object.freeze({
                faceId: asArmorFaceId(armor.faceId),
                damage: armor.damage,
            }))),
        }));
    }
    const components = new Map<ComponentId, NonMekUnitRuntimeState['components'] extends ReadonlyMap<ComponentId, infer T> ? T : never>();
    const seenComponents = new Set<ComponentId>();
    for (const entry of saved.componentState ?? []) {
        const componentId = asComponentId(entry.componentId);
        if (seenComponents.has(componentId)) throw new Error(`Duplicate persisted component ${componentId}`);
        seenComponents.add(componentId);
        const component = index.components.get(componentId);
        if (component === undefined) {
            skipped++;
            continue;
        }
        const modes = nonMekComponentStateModes(entity, component.mount, ruleset);
        const mode = entry.mode !== undefined
            && modes?.modes.includes(entry.mode) === true
            && entry.mode !== modes.defaultMode
            ? entry.mode
            : undefined;
        // Like a mode, a jam or failure step the ruleset does not have is skipped, not refused.
        const equipment = component?.mount.equipment;
        const failureSteps = equipment === undefined
            ? 0
            : componentEscalatingFailureProfile(equipment.flags, ruleset)?.targets.length ?? 0;
        const restored: ComponentRuntimeState = Object.freeze({
            ...(entry.status === undefined ? {} : { statusOverride: entry.status }),
            ...(mode === undefined ? {} : { mode }),
            ...(entry.jammed === true && rapidFireAutocannonSupportsJamming(equipment, ruleset) ? { jammed: true } : {}),
            ...(entry.autocannonHit === true && canRecordAutocannonHit(equipment, ruleset)
                ? { autocannonHit: true } : {}),
            ...(entry.escalatingFailure === undefined || entry.escalatingFailure.sequence > failureSteps
                ? {}
                : { escalatingFailure: Object.freeze({ ...entry.escalatingFailure }) }),
        });
        if (Object.keys(restored).length > 0) components.set(componentId, restored);
    }
    const damageTracks = new Map<SystemDamageTrackId, NonMekUnitRuntimeState['damageTracks'] extends ReadonlyMap<SystemDamageTrackId, infer T> ? T : never>();
    for (const entry of saved.damageTrackState ?? []) {
        const damageTrackId = asSystemDamageTrackId(entry.damageTrackId);
        if (damageTracks.has(damageTrackId)) throw new Error(`Duplicate persisted damage track ${damageTrackId}`);
        damageTracks.set(damageTrackId, Object.freeze({
            hits: entry.hits,
            hitTimestamps: Object.freeze([...entry.hitTimestamps]),
        }));
    }
    const ammo = new Map<ComponentId, NonMekUnitRuntimeState['ammo'] extends ReadonlyMap<ComponentId, infer T> ? T : never>();
    for (const entry of saved.ammoState ?? []) {
        const componentId = asComponentId(entry.componentId);
        if (ammo.has(componentId)) throw new Error(`Duplicate persisted ammunition ${componentId}`);
        const mount = index.components.get(componentId)?.mount;
        // Rulesets size some munitions differently; spent shots never exceed the bin.
        const capacity = mount === undefined ? undefined : entityAmmoLoadout(entity, mount, ruleset, entry.munitionOverride)?.capacity;
        if (capacity === undefined) {
            skipped++;
            continue;
        }
        ammo.set(componentId, Object.freeze({
            shotsSpent: Math.min(entry.shotsSpent, capacity),
            ...(entry.munitionOverride === undefined ? {} : { munitionOverride: entry.munitionOverride }),
            ...(entry.hotLoaded === undefined ? {} : { hotLoaded: entry.hotLoaded }),
        }));
    }
    const crew = new Map<CrewPositionId, NonMekUnitRuntimeState['crew'] extends ReadonlyMap<CrewPositionId, infer T> ? T : never>();
    for (const entry of saved.crewState ?? []) {
        const positionId = asCrewPositionId(entry.positionId);
        if (crew.has(positionId)) throw new Error(`Duplicate persisted crew position ${positionId}`);
        crew.set(positionId, Object.freeze({
            wounds: entry.wounds,
            unconscious: entry.unconscious,
            ejected: entry.ejected,
            ...(entry.dead ? { dead: true as const } : {}),
            ...(entry.recoveryReadyTurn === undefined
                ? {}
                : { recoveryReadyTurn: entry.recoveryReadyTurn }),
        }));
    }
    const persistedConditions = (saved.conditions ?? []).map(requireUnitConditionKey);
    if (new Set(persistedConditions).size !== persistedConditions.length) {
        throw new Error('Duplicate persisted condition');
    }
    // Crippled is derived; a condition the ruleset lacks, such as skidding under Core, is skipped.
    const conditions = new Set(persistedConditions.filter(condition => condition !== 'crippled'
        && (condition !== 'skidding' || gameRulesFor(ruleset).supportsSkidding)));
    const equipmentRowOrder = freezeEquipmentRowOrder(saved.equipmentRowOrder);
    const bombs = restoreBombLoads(saved.bombState, entity);
    const velocityRecord = restoreVelocityRecord(saved.velocityRecord, entity.motiveType() === 'Airship');
    const state = freezeNonMekUnitState({
        stateRevision: saved.stateRevision,
        explicitlyDestroyed: saved.destroyed === true,
        locations,
        components,
        damageTracks,
        ammo,
        crew,
        conditions,
        heat: Object.freeze({
            current: saved.heat?.current ?? 0,
            previous: saved.heat?.previous ?? 0,
            ...(saved.heat?.pendingOverride === undefined
                ? {}
                : { pendingOverride: saved.heat.pendingOverride }),
            ...(saved.heat?.pendingOffset === undefined ? {} : { pendingOffset: saved.heat.pendingOffset }),
            heatsinksOff: saved.heat?.heatsinksOff ?? 0,
            ...(saved.heat?.heatsinksOffNext === undefined ? {} : { heatsinksOffNext: saved.heat.heatsinksOffNext }),
        }),
        turn: restoreNonMekTurn(saved),
        attackerTargeting: createPristineAttackerTargetingState(),
        ...(equipmentRowOrder === undefined ? {} : { equipmentRowOrder }),
        ...(bombs === undefined ? {} : { bombs }),
        ...(velocityRecord.length === 0 ? {} : { velocityRecord }),
        ...(saved.swarming === undefined ? {} : { swarming: requireString(saved.swarming, 'swarming') }),
        ...(saved.narcPods?.length ? { narcPods: saved.narcPods.map(asLocationId) } : {}),
        ...(saved.towedBy === undefined ? {} : { towedBy: requireString(saved.towedBy, 'towedBy') }),
        ...(saved.internalBayLoads === undefined ? {} : { internalBayLoads: readInternalBayLoads(saved.internalBayLoads) }),
        ...(saved.vehicleCrewStun === undefined ? {} : { vehicleCrewStun: readVehicleCrewStun(saved.vehicleCrewStun) }),
        ...(saved.elevationRecord === undefined ? {} : { elevationRecord: restoreElevationRecord(entity, saved.elevationRecord) }),
        pendingCombat: restorePendingCombat(saved, componentId => {
            if (index.components.has(componentId)) return true;
            skipped++;
            return false;
        }, componentId => canRecordAutocannonHit(index.components.get(componentId)?.mount.equipment, ruleset)),
    });
    return Object.freeze({
        skipped,
        baselineRef: Object.freeze({
            ...saved.baselineRefAtSave,
            ruleset,
            initialStateProfile: Object.freeze({ ...saved.baselineRefAtSave.initialStateProfile }),
        }),
        ...createNonMekRuntimeBinding(entity, ruleset, state, rules, saved.deployment.values.crewAssignment),
    });
}

function restoreBombLoads(rows: SerializedNonMekUnit['bombState'], entity: BaseEntity): readonly BombLoad[] | undefined {
    const loads = (rows ?? []).map(row => {
        const spent = row.spent ?? 0;
        if (!BOMB_SECTIONS.includes(row.section) || !Number.isSafeInteger(row.count) || row.count <= 0
            || !Number.isSafeInteger(spent) || spent < 0 || spent > row.count) {
            throw new Error(`Invalid persisted bomb load ${row.bombId}`);
        }
        return Object.freeze({ section: row.section, bombId: row.bombId, count: row.count, spent });
    });
    if (new Set(loads.map(load => `${load.section}:${load.bombId}`)).size !== loads.length) {
        throw new Error('Duplicate persisted bomb load');
    }
    // Unknown bomb types, or a refit that removed the hardpoints, leave a loadout the unit cannot carry.
    return loads.length > 0 && bombLoadoutIssue(loads, entity.bombCapacity()) === null ? loads : undefined;
}

function restoreVelocityRecord(rows: SerializedNonMekUnit['velocityRecord'], airship: boolean): readonly VelocityRecordEntry[] {
    const entries = (rows ?? []).map(row => {
        const entry = Object.freeze({ turn: row.turn, field: row.field, value: row.value });
        const issue = velocityRecordEntryIssue(entry, airship);
        if (issue !== null) throw new Error(`Invalid persisted velocity record: ${issue}`);
        return entry;
    });
    if (new Set(entries.map(entry => `${entry.turn}:${entry.field}`)).size !== entries.length) {
        throw new Error('Duplicate persisted velocity record entry');
    }
    return entries;
}

function serializeNonMekTurn(state: NonMekUnitRuntimeState): SerializedNonMekUnit['turn'] {
    const turn = state.turn;
    if (turn.turnCounter === 0 && turn.airborne === null && turn.movement === null
        && turn.weaponsHeat === 0 && turn.firedWeapons === undefined && !turn.amsEngagements && !turn.artillery && !turn.outsideHeat && !turn.infernoMissiles
        && turn.settledHeat.size === 0 && turn.heatDissipationConsumed === undefined
        && turn.cover === null && !turn.spotting
        && !turn.phaseStateChanged
        && turn.endTurnCheckpoint === undefined
        && turn.turnStep === 0
        && turn.joinedStep === undefined
        && turn.controlRecovery === undefined) return undefined;
    return Object.freeze({
        ...serializeSharedTurnFacts(turn),
        ...(turn.infernoMissiles ? { infernoMissiles: turn.infernoMissiles } : {}),
        ...(turn.controlRecovery === undefined
            ? {}
            : { controlRecovery: Object.freeze({ ...turn.controlRecovery }) }),
        ...(turn.movement === null
            ? {}
            : {
                movement: Object.freeze({
                    ...turn.movement,
                    boosterComponentIds: Object.freeze([...turn.movement.boosterComponentIds]),
                }),
            }),
    });
}

function isPristineHeat(state: NonMekUnitRuntimeState['heat']): boolean {
    return state.current === 0
        && state.previous === 0
        && state.pendingOverride === undefined
        && state.heatsinksOff === 0
        && state.heatsinksOffNext === undefined;
}

function restoreNonMekTurn(saved: SerializedNonMekUnit): NonMekUnitRuntimeState['turn'] {
    validateSerializedNonMekTurn(saved.turn);
    return Object.freeze({
        turnCounter: saved.turn?.turnCounter ?? 0,
        airborne: saved.turn?.airborne ?? null,
        weaponsHeat: saved.turn?.weaponsHeat ?? 0,
        ...(saved.turn?.firedWeapons === undefined
            ? {}
            : { firedWeapons: readFiredWeapons(saved.turn.firedWeapons, 'entity turn fired weapons', failTurn) }),
        ...(saved.turn?.artillery === undefined ? {} : { artillery: readArtilleryLaunches(saved.turn.artillery) }),
        ...(saved.turn?.amsEngagements ? { amsEngagements: readFiredWeapons(saved.turn.amsEngagements, 'entity turn AMS', failTurn) } : {}),
        ...(saved.turn?.outsideHeat ? { outsideHeat: saved.turn.outsideHeat } : {}),
        ...(saved.turn?.infernoMissiles ? { infernoMissiles: saved.turn.infernoMissiles } : {}),
        ...readTurnHeatLedger(saved.turn?.settledHeat, saved.turn?.heatDissipationConsumed, 'entity turn', failTurn),
        cover: saved.turn?.cover === undefined
            ? null
            : deserializeUnitCover(saved.turn.cover) ?? null,
        spotting: saved.turn?.spotting ?? false,
        phaseStateChanged: saved.turn?.phaseStateChanged === true,
        ...(saved.turn?.endTurnCheckpoint === undefined
            ? {}
            : { endTurnCheckpoint: saved.turn.endTurnCheckpoint }),
        turnStep: saved.turn?.turnStep ?? 0,
        ...(saved.turn?.joinedStep === undefined ? {} : { joinedStep: saved.turn.joinedStep }),
        ...(saved.turn?.controlRecovery === undefined
            ? {}
            : { controlRecovery: Object.freeze({ ...saved.turn.controlRecovery }) }),
        movement: saved.turn?.movement === undefined
            ? null
            : Object.freeze({
                ...saved.turn.movement,
                boosterComponentIds: Object.freeze([...saved.turn.movement.boosterComponentIds]),
            }),
    });
}

function failTurn(message: string, path: string): never {
    throw new Error(`Non-Mek ${path}: ${message}`);
}

function validateSerializedNonMekTurn(value: unknown): void {
    if (value === undefined) return;
    const turn = requireRecord(value, 'entity turn');
    const keys = Object.keys(turn);
    if (keys.some(key => key !== 'turnCounter' && key !== 'airborne'
        && key !== 'movement' && key !== 'weaponsHeat' && key !== 'firedWeapons' && key !== 'outsideHeat'
        && key !== 'infernoMissiles' && key !== 'amsEngagements' && key !== 'artillery'
        && key !== 'settledHeat' && key !== 'heatDissipationConsumed'
        && key !== 'cover' && key !== 'spotting' && key !== 'endTurnCheckpoint'
        && key !== 'controlRecovery' && key !== 'phaseStateChanged' && key !== 'turnStep'
        && key !== 'joinedStep')) {
        throw new Error('Non-Mek turn contains unknown fields');
    }
    if (turn['turnCounter'] !== undefined) requireInteger(turn['turnCounter'], 'entity turn counter');
    if (turn['weaponsHeat'] !== undefined) requireInteger(turn['weaponsHeat'], 'entity weapon heat');
    if (turn['outsideHeat'] !== undefined) requireInteger(turn['outsideHeat'], 'entity outside heat');
    if (turn['infernoMissiles'] !== undefined) requireInteger(turn['infernoMissiles'], 'entity inferno missiles');
    if (turn['airborne'] !== undefined && typeof turn['airborne'] !== 'boolean') {
        throw new Error('Non-Mek airborne state must be boolean');
    }
    if (turn['cover'] !== undefined && deserializeUnitCover(turn['cover']) === undefined) {
        throw new Error('Non-Mek cover state is invalid');
    }
    if (turn['spotting'] !== undefined && turn['spotting'] !== true && turn['spotting'] !== 'tag') {
        throw new Error('Invalid non-Mek spotting state');
    }
    readTurnHeatLedger(turn['settledHeat'], turn['heatDissipationConsumed'], 'entity turn', failTurn);
    if (turn['firedWeapons'] !== undefined) readFiredWeapons(turn['firedWeapons'], 'entity turn fired weapons', failTurn);
    if (turn['amsEngagements'] !== undefined) readFiredWeapons(turn['amsEngagements'], 'entity turn AMS', failTurn);
    if (turn['phaseStateChanged'] !== undefined && turn['phaseStateChanged'] !== true) {
        throw new Error('Non-Mek phase state marker must be true when present');
    }
    if (turn['turnStep'] !== undefined && (!Number.isSafeInteger(turn['turnStep'])
        || (turn['turnStep'] as number) < 1 || (turn['turnStep'] as number) > HEAT_TURN_STEP)) {
        throw new Error('Non-Mek real-phase step must be a positive step index when present');
    }
    if (turn['joinedStep'] !== undefined && (!Number.isSafeInteger(turn['joinedStep'])
        || (turn['joinedStep'] as number) < 1 || (turn['joinedStep'] as number) > HEAT_TURN_STEP)) {
        throw new Error('Non-Mek late join must be a step after Movement when present');
    }
    if (turn['endTurnCheckpoint'] !== undefined
        && !isEndTurnCheckpoint(turn['endTurnCheckpoint'])) {
        throw new Error('Non-Mek End Turn checkpoint is invalid');
    }
    if (turn['controlRecovery'] !== undefined) {
        const recovery = requireRecord(turn['controlRecovery'], 'entity Control recovery');
        if (Object.keys(recovery).some(key => key !== 'readyTurn' && key !== 'cause')) {
            throw new Error('Non-Mek Control recovery contains unknown fields');
        }
        requireInteger(recovery['readyTurn'], 'entity Control recovery turn');
        if (recovery['cause'] !== 'heat-random-movement'
            && recovery['cause'] !== 'controller-loss') {
            throw new Error('Non-Mek Control recovery cause is invalid');
        }
    }
    if (turn['movement'] === undefined) return;
    const movement = requireRecord(turn['movement'], 'entity movement');
    if (Object.keys(movement).some(key =>
        key !== 'mode' && key !== 'distance' && key !== 'boosterComponentIds' && key !== 'erratic')) {
        throw new Error('Non-Mek movement contains unknown fields');
    }
    if (movement['erratic'] !== undefined && movement['erratic'] !== true) {
        throw new Error('Non-Mek erratic manoeuvres are invalid');
    }
    const mode = movement['mode'];
    if (mode !== 'stationary' && mode !== 'walk' && mode !== 'run'
        && mode !== 'jump' && mode !== 'UMU' && mode !== 'VTOL') {
        throw new Error('Non-Mek movement mode is invalid');
    }
    requireInteger(movement['distance'], 'entity movement distance');
    if (!Array.isArray(movement['boosterComponentIds'])
        || movement['boosterComponentIds'].some(id => typeof id !== 'string')) {
        throw new Error('Non-Mek movement boosters are invalid');
    }
}

function serializePendingCombat(state: NonMekUnitRuntimeState): SerializedNonMekUnit['pendingCombat'] {
    const pending = state.pendingCombat;
    if (!pending.destroyed && !pending.crewStuns && !pending.lostCargo?.length && !pending.narcPods?.length && pending.locationInternalDamage.size === 0
        && pending.armorDamage.size === 0
        && pending.componentStatus.size === 0
        && pending.damageTrackHits.size === 0
        && !pending.autocannonHits?.size
        && pending.outsideHeat === undefined
        && pending.infernoMissiles === undefined) return undefined;
    const internalDamage = [...pending.locationInternalDamage]
        .sort(([left], [right]) => compareText(left, right))
        .map(([locationId, damage]) => Object.freeze({ locationId, damage }));
    const armorDamage = [...pending.armorDamage]
        .sort(([left], [right]) => compareText(left, right))
        .map(([faceId, damage]) => Object.freeze({ faceId, damage }));
    const componentStatus = [...pending.componentStatus]
        .sort(([left], [right]) => compareText(left, right))
        .map(([componentId, status]) => Object.freeze({ componentId, status }));
    const damageTrackHits = [...pending.damageTrackHits]
        .sort(([left], [right]) => compareText(left, right))
        .map(([damageTrackId, damageTrack]) => Object.freeze({
            damageTrackId,
            hitDelta: damageTrack.hitDelta,
            hitTimestamps: Object.freeze([...damageTrack.hitTimestamps]),
        }));
    return Object.freeze({
        ...(pending.destroyed ? { destroyed: true as const } : {}),
        ...(pending.crewStuns ? { crewStuns: pending.crewStuns } : {}),
        ...(pending.lostCargo?.length ? { lostCargo: pending.lostCargo } : {}),
        ...(pending.narcPods?.length ? { narcPods: pending.narcPods } : {}),
        ...(internalDamage.length === 0 ? {} : { internalDamage: Object.freeze(internalDamage) }),
        ...(armorDamage.length === 0 ? {} : { armorDamage: Object.freeze(armorDamage) }),
        ...(componentStatus.length === 0 ? {} : { componentStatus: Object.freeze(componentStatus) }),
        ...(damageTrackHits.length === 0 ? {} : { damageTrackHits: Object.freeze(damageTrackHits) }),
        ...(!pending.autocannonHits?.size ? {} : {
            autocannonHits: Object.freeze([...pending.autocannonHits].sort(compareText)),
        }),
        ...(pending.outsideHeat === undefined ? {} : { outsideHeat: pending.outsideHeat }),
        ...(pending.infernoMissiles === undefined ? {} : { infernoMissiles: pending.infernoMissiles }),
    });
}

function restorePendingCombat(
    saved: SerializedNonMekUnit,
    installed: (componentId: ComponentId) => boolean,
    survivesAutocannonHit: (componentId: ComponentId) => boolean,
): NonMekUnitRuntimeState['pendingCombat'] {
    return Object.freeze({
        locationInternalDamage: new Map((saved.pendingCombat?.internalDamage ?? []).map(entry => [
            asLocationId(entry.locationId), entry.damage,
        ])),
        armorDamage: new Map((saved.pendingCombat?.armorDamage ?? []).map(entry => [
            asArmorFaceId(entry.faceId), entry.damage,
        ])),
        componentStatus: new Map((saved.pendingCombat?.componentStatus ?? [])
            .map(entry => [asComponentId(entry.componentId), entry.status] as const)
            .filter(([componentId]) => installed(componentId))),
        damageTrackHits: new Map((saved.pendingCombat?.damageTrackHits ?? []).map(entry => [
            asSystemDamageTrackId(entry.damageTrackId), Object.freeze({
                hitDelta: entry.hitDelta,
                hitTimestamps: Object.freeze([...entry.hitTimestamps]),
            }),
        ])),
        ...(saved.pendingCombat?.autocannonHits === undefined ? {} : {
            autocannonHits: new Set(saved.pendingCombat.autocannonHits.map(asComponentId)
                .filter(componentId => installed(componentId) && survivesAutocannonHit(componentId))),
        }),
        ...(saved.pendingCombat?.destroyed === true ? { destroyed: true as const } : {}),
        ...(saved.pendingCombat?.crewStuns !== undefined ? { crewStuns: requireInteger(saved.pendingCombat.crewStuns, 'crewStuns') } : {}),
        ...(saved.pendingCombat?.lostCargo?.length ? { lostCargo: readInternalBayLoads(saved.pendingCombat.lostCargo) } : {}),
        ...(saved.pendingCombat?.narcPods?.length ? { narcPods: saved.pendingCombat.narcPods.map(asLocationId) } : {}),
        ...(saved.pendingCombat?.outsideHeat === undefined ? {} : { outsideHeat: saved.pendingCombat.outsideHeat }),
        ...(saved.pendingCombat?.infernoMissiles === undefined ? {} : {
            infernoMissiles: saved.pendingCombat.infernoMissiles,
        }),
    });
}

function parseCurrentUnitUuid(value: unknown, label: string): UnitUuid {
    if (typeof value !== 'string') throw new Error(`${label} must be a UUID string`);
    return asUnitUuid(value);
}

function freezeDeployment(value: SerializedNonMekDeployment): SerializedNonMekDeployment {
    if (!value.values.id.trim() || value.values.id.includes('\0')) {
        throw new Error('Invalid entity deployment');
    }
    return Object.freeze({
        values: Object.freeze({
            id: value.values.id,
            crewAssignment: Object.freeze({
                ...value.values.crewAssignment,
                positions: Object.freeze(value.values.crewAssignment.positions.map(position =>
                    Object.freeze({ ...position }))),
            }),
        }),
    });
}

function requireRecord(value: unknown, label: string): Record<string, unknown> {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`${label} must be an object`);
    }
    return value as Record<string, unknown>;
}

/** A saved Elevation record, only for a unit that flies at an Elevation: one entry per turn, in turn order. */
function restoreElevationRecord(
    entity: BaseEntity,
    rows: NonNullable<SerializedNonMekUnit['elevationRecord']>,
): readonly ElevationRecordEntry[] {
    if (!nonMekFliesAtElevation(entity) || !Array.isArray(rows) || rows.length === 0) {
        throw new Error('Elevation record does not fit the unit');
    }
    return Object.freeze(rows.map((row, index) => {
        const entry = Object.freeze({ turn: row.turn, value: row.value });
        const issue = elevationRecordEntryIssue(entry);
        if (issue !== null) throw new Error(`Invalid persisted elevation record: ${issue}`);
        if (index > 0 && rows[index - 1]!.turn >= entry.turn) throw new Error('Elevation record is out of turn order');
        return entry;
    }));
}

function requireString(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.trim() || value.includes('\0')) {
        throw new Error(`${label} must be a non-empty string`);
    }
    return value;
}

function requireInteger(value: unknown, label: string): number {
    if (!Number.isSafeInteger(value) || (value as number) < 0) {
        throw new Error(`${label} must be a non-negative integer`);
    }
    return value as number;
}

export function isNonMekEntityType(value: EntityType): value is NonMekEntityType {
    return value !== 'Mek';
}

export function isSerializedNonMekUnit(value: unknown): value is SerializedNonMekUnit {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const family = (value as { readonly family?: unknown }).family;
    return family !== null && typeof family === 'object' && !Array.isArray(family)
        && (family as { readonly kind?: unknown }).kind === 'non-mek';
}
