// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { HeatAutomationPolicy } from './cbt-unit-runtime';
import type { CBTUnitAttackerTargetingCommand,CBTUnitSelectedWeaponFireCommand } from './unit-command';

import type { UnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import type { PinnedCustomUnitSource } from '../pinned-custom-unit-source';
import type { CBTRuleset } from '../cbt-ruleset.model';
import type { BaseEntity } from '../entity/base-entity';
import type { ComponentId } from '../entity/entity-identifiers';
import type { MekEntity } from '../entity/entities/mek/mek-entity';
import { cloneNativeUnitSourceHandle,pinnedCustomSourceForHandle,type NativeUnitSourceHandle } from '../native-unit-source-handle';
import type { PrototypeLaserHeatResult } from '../prototype-laser-heat.model';
import { clearAttackSelections,deselectUnavailableWeapons,type AttackerTargetingState } from './attacker-targeting-state';
import { hydrateInternalPassengerSpaces } from './internal-bay-loads';
import { followCalculatedHeat,type CBTUnitCommandResult,type CBTUnitQueryPort,type CBTUnitRuntimeReadModel,type CBTUnitRuntimeState } from './cbt-unit-runtime';
import { assignedCrewRuntimeState,canonicalizeCrewAssignment,type CrewAssignment } from './crew-assignment';
import type { TargetRegistrySnapshot } from './encounter-runtime';
import { setEquipmentRowOrder,type EquipmentRowOrderGroup } from './equipment-row-order';
import type { MekRuntimeIndex } from './mek-runtime-index';
import type { NonMekRuntimeIndex } from './non-mek-runtime-index';
import { serializeNonMekUnit,type SerializedNonMekDeployment,type SerializedNonMekUnit } from './non-mek-unit-persistence';
import type { SerializedCBTUnitV2,SerializedDeploymentConfigurationV2 } from './persistence-v2';
import { freezeRuntimeState,type InstanceBaselineRef,type MekUnitRuntimeState } from './runtime-state';
import { serializeCBTUnitStateV2 } from './runtime-state-codec-v2';
import type { CBTUnitCommand, ReviewedTurnCommand } from './unit-command';

import {
freezeNonMekUnitState,
planNonMekAttackerTargetingReconciliation,
projectNonMekEndTurnHeat,
queryNonMekRuntime,
reduceNonMekAttackerTargeting,
reduceNonMekRuntime,
vehicleHotLoadBlasts,
reduceNonMekSelectedWeaponFire,
type NonMekRuntimeBinding,type NonMekUnitQueryPort,type NonMekUnitRuntimeState,
} from './non-mek-unit-instance';
import { rollD6 } from './mek-automation-rules';
import { mekNextHeatBasis,planMekAttackerTargetingReconciliation,queryMekRuntime,reduceMekAttackerTargeting,reduceMekRuntime,reduceMekSelectedWeaponFire,type MekRuntimeBinding,type MekUnitQueryPort } from './unit-instance';

export type CBTUnitFamily = 'mek' | 'non-mek';
export type CBTUnitStateFor<F extends CBTUnitFamily> = F extends 'mek' ? MekUnitRuntimeState : NonMekUnitRuntimeState;
type UnitQueryFor<F extends CBTUnitFamily> = F extends 'mek' ? MekUnitQueryPort : NonMekUnitQueryPort;
type UnitIndexFor<F extends CBTUnitFamily> = F extends 'mek' ? MekRuntimeIndex : NonMekRuntimeIndex;
type UnitEntityFor<F extends CBTUnitFamily> = F extends 'mek' ? MekEntity : BaseEntity;
type UnitDeploymentFor<F extends CBTUnitFamily> = F extends 'mek' ? SerializedDeploymentConfigurationV2 : SerializedNonMekDeployment;
type UnitSerializedFor<F extends CBTUnitFamily> = F extends 'mek' ? SerializedCBTUnitV2 : SerializedNonMekUnit;
type UnitMechanicsFor<F extends CBTUnitFamily> = F extends 'mek' ? MekRuntimeBinding : NonMekRuntimeBinding;
type MekBoundRuntime = Readonly<{ kind: 'mek'; binding: MekRuntimeBinding; state: MekUnitRuntimeState; deployment: SerializedDeploymentConfigurationV2 }>;
type NonMekBoundRuntime = Readonly<{ kind: 'non-mek'; binding: NonMekRuntimeBinding; state: NonMekUnitRuntimeState; deployment: SerializedNonMekDeployment }>;
type BoundRuntime = MekBoundRuntime | NonMekBoundRuntime;

export interface CBTUnitInitialization<F extends CBTUnitFamily> {
    readonly uuid: UnitUuid;
    readonly instanceId: string;
    readonly baselineRef: InstanceBaselineRef;
    readonly runtime: F extends 'mek' ? MekBoundRuntime : NonMekBoundRuntime;
    readonly nativeSource?: NativeUnitSourceHandle;
}
export type CBTTargetingReconciliation = () => void;
export type CBTUnitDispatchResult = CBTUnitCommandResult<CBTUnitRuntimeState>;
export type CBTSelectedWeaponFireResult = Readonly<CBTUnitDispatchResult & { readonly prototypeHeat: readonly PrototypeLaserHeatResult[] }>;
type OwnerResult<F extends CBTUnitFamily> = Readonly<CBTUnitCommandResult<CBTUnitStateFor<F>> & { readonly prototypeHeat?: readonly PrototypeLaserHeatResult[] }>;

/** The single mutable unit owner. Family modules calculate immutable results and own no runtime. */
export class CBTUnit<F extends CBTUnitFamily = CBTUnitFamily> {
    readonly family: F;
    readonly instanceId: string;
    readonly uuid: UnitUuid;
    readonly baselineRef: InstanceBaselineRef;
    readonly #nativeSource: NativeUnitSourceHandle | undefined;
    readonly #customSource: PinnedCustomUnitSource | undefined;
    #runtime: BoundRuntime;
    #queryCache: Readonly<{ state: CBTUnitRuntimeState; query: CBTUnitQueryPort }> | undefined;

    constructor(input: CBTUnitInitialization<F>) {
        const runtime = input.runtime;
        const index = runtime.kind === 'mek' ? runtime.binding.source.index : runtime.binding.index;
        const crewAssignment = canonicalizeCrewAssignment(index.crewPositions,
            runtime.kind === 'mek' ? runtime.binding.source.crewAssignment : runtime.binding.crewAssignment);
        const deploymentCrew = canonicalizeCrewAssignment(index.crewPositions,
            runtime.deployment.values.crewAssignment);
        this.family = runtime.kind as F;
        this.#runtime = runtime.kind === 'mek' ? {
            ...runtime,
            binding: Object.freeze({ ...runtime.binding,
                source: Object.freeze({ ...runtime.binding.source, crewAssignment }) }),
            deployment: captureDeployment(runtime.deployment, deploymentCrew),
        } : {
            ...runtime,
            binding: Object.freeze({ ...runtime.binding, crewAssignment }),
            deployment: captureDeployment(runtime.deployment, deploymentCrew),
        };
        this.instanceId = input.instanceId;
        this.uuid = input.uuid;
        this.baselineRef = Object.freeze({ ...input.baselineRef,
            initialStateProfile: Object.freeze({ ...input.baselineRef.initialStateProfile }) });
        const entity = this.getUnit();
        if (input.uuid !== entity.uuid() || input.baselineRef.entity !== input.uuid
            || input.baselineRef.ruleset !== this.ruleset()
            || (input.runtime.kind === 'mek') !== (entity.entityType === 'Mek')) {
            throw new Error('Unit identity, mechanics and runtime baseline do not match');
        }
        this.installState(runtime.state);
        this.#nativeSource = input.nativeSource === undefined ? undefined : cloneNativeUnitSourceHandle(input.nativeSource);
        // Undo checkpoints must share the unchanged design instead of decoding another source string for every command.
        this.#customSource = pinnedCustomSourceForHandle(this.#nativeSource);
        Object.freeze(this);
    }

    getUnit(): UnitEntityFor<F> {
        const runtime = this.#runtime;
        return (runtime.kind === 'mek' ? runtime.binding.source.entity : runtime.binding.entity) as UnitEntityFor<F>;
    }
    getIndex(): UnitIndexFor<F> {
        const runtime = this.#runtime;
        return (runtime.kind === 'mek' ? runtime.binding.source.index : runtime.binding.index) as UnitIndexFor<F>;
    }
    getDeployment(): UnitDeploymentFor<F> { return this.#runtime.deployment as UnitDeploymentFor<F>; }
    mechanics(): UnitMechanicsFor<F> { return this.#runtime.binding as UnitMechanicsFor<F>; }
    getCrewAssignment(): CrewAssignment {
        const runtime = this.#runtime;
        return runtime.kind === 'mek' ? runtime.binding.source.crewAssignment : runtime.binding.crewAssignment;
    }
    getNativeSource(): NativeUnitSourceHandle | undefined {
        return this.#nativeSource === undefined ? undefined : cloneNativeUnitSourceHandle(this.#nativeSource);
    }
    getCustomSource(): PinnedCustomUnitSource | undefined { return this.#customSource; }
    matchesEntity(entity: BaseEntity): boolean { return entity === this.getUnit(); }
    ruleset(): CBTRuleset {
        const runtime = this.#runtime;
        return runtime.kind === 'mek' ? runtime.binding.source.ruleset : runtime.binding.ruleset;
    }
    revision(): number { return this.#runtime.state.stateRevision; }
    snapshot(): CBTUnitStateFor<F> { return this.#runtime.state as CBTUnitStateFor<F>; }
    hydratePassengerSpaces(resolvePassenger: (id: string) => BaseEntity | undefined, restored: boolean): void {
        const runtime = this.#runtime;
        if (runtime.kind !== 'non-mek' || !runtime.state.internalBayLoads?.length) return;
        const loads = hydrateInternalPassengerSpaces(runtime.binding.entity, runtime.state.internalBayLoads, resolvePassenger);
        if (loads === runtime.state.internalBayLoads) return;
        // During restore the hydrated envelope is built below the same revision. A later admission must dirty the carrier.
        const state: NonMekUnitRuntimeState = { ...runtime.state, internalBayLoads: loads, stateRevision: runtime.state.stateRevision + (restored ? 0 : 1) };
        this.installState(state);
    }
    query(): UnitQueryFor<F> {
        const runtime = this.#runtime;
        if (this.#queryCache?.state === runtime.state) return this.#queryCache.query as UnitQueryFor<F>;
        const query = runtime.kind === 'mek' ? queryMekRuntime(runtime.binding, runtime.state)
            : queryNonMekRuntime(runtime.binding, runtime.state);
        this.#queryCache = Object.freeze({ state: runtime.state, query });
        return query as UnitQueryFor<F>;
    }
    captureRuntime(): CBTUnitRuntimeReadModel {
        return Object.freeze({ index: this.getIndex(), state: this.snapshot(), query: this.query() });
    }
    dispatch(command: CBTUnitCommand): OwnerResult<F> {
        return this.installResult(this.reduceCommand(command));
    }

    /** The force checks all participants before installing any reviewed heat edits or turn resets. */
    prepareTurnCommand(command: ReviewedTurnCommand): (() => OwnerResult<F>) | null {
        const result = this.reduceCommand(command);
        return result.accepted && result.changed ? () => this.installResult(result) : null;
    }

    private reduceCommand(command: CBTUnitCommand) {
        const runtime = this.#runtime;
        const result = runtime.kind === 'mek' ? reduceMekRuntime(runtime.binding, runtime.state, command)
            : reduceNonMekRuntime(runtime.binding, runtime.state, command,
                vehicleHotLoadBlasts(runtime.binding, runtime.state, () => this.query(), command,
                    runtime.binding.ruleset === 'core-2026' ? rollD6 : undefined));
        // A new turn starts with nothing selected to fire and no attack declared.
        if (!result.accepted || !result.changed || result.state.turn.turnCounter === runtime.state.turn.turnCounter) return result;
        const attackerTargeting = clearAttackSelections(result.state.attackerTargeting);
        return attackerTargeting === result.state.attackerTargeting ? result : { ...result, state: { ...result.state, attackerTargeting } };
    }
    endTurn(policy: HeatAutomationPolicy = 'automatic'): OwnerResult<F> {
        return this.dispatch({ type: 'end-turn', policy });
    }
    dispatchAttackerTargeting(command: CBTUnitAttackerTargetingCommand, registry: TargetRegistrySnapshot,
        forceReadOnly: boolean): OwnerResult<F> {
        const runtime = this.#runtime;
        const result = runtime.kind === 'mek'
            ? reduceMekAttackerTargeting(runtime.binding, runtime.state, command, registry, forceReadOnly)
            : reduceNonMekAttackerTargeting(runtime.binding, runtime.state, command, registry, forceReadOnly);
        return this.installResult(result);
    }
    dispatchSelectedWeaponFire(command: CBTUnitSelectedWeaponFireCommand, registry: TargetRegistrySnapshot,
        forceReadOnly: boolean, c3Available: boolean): OwnerResult<F> & { readonly prototypeHeat: readonly PrototypeLaserHeatResult[] } {
        const runtime = this.#runtime;
        const result = runtime.kind === 'mek'
            ? reduceMekSelectedWeaponFire(runtime.binding, runtime.state, command, registry, forceReadOnly, c3Available)
            : reduceNonMekSelectedWeaponFire(runtime.binding, runtime.state, command, registry, forceReadOnly, c3Available);
        return Object.freeze({ ...this.installResult(result), prototypeHeat: result.prototypeHeat ?? Object.freeze([]) });
    }
    planTargetingReconciliation(registry: TargetRegistrySnapshot): CBTTargetingReconciliation | null {
        const runtime = this.#runtime;
        const plan = runtime.kind === 'mek' ? planMekAttackerTargetingReconciliation(runtime.binding, runtime.state, registry)
            : planNonMekAttackerTargetingReconciliation(runtime.binding, runtime.state, registry);
        return plan === null ? null : () => {
            if (this.#runtime.state !== runtime.state) throw new Error('Runtime changed before targeting reconciliation');
            this.installAttackerTargetingSessionState(plan.nextTargeting);
        };
    }
    /** Session targeting deliberately does not advance the durable combat revision. */
    installAttackerTargetingSessionState(targeting: AttackerTargetingState): void {
        this.installState({ ...this.#runtime.state, attackerTargeting: targeting });
    }
    setEquipmentRowOrder(group: EquipmentRowOrderGroup, permutation: readonly number[], rowCount: number,
        forceReadOnly: boolean): OwnerResult<F> {
        const state = this.#runtime.state;
        if (forceReadOnly) return this.installResult({ accepted: false, changed: false, state });
        try {
            const equipmentRowOrder = setEquipmentRowOrder(state.equipmentRowOrder, group, permutation, rowCount);
            if (equipmentRowOrder === state.equipmentRowOrder || state.stateRevision >= Number.MAX_SAFE_INTEGER) {
                return this.installResult({ accepted: true, changed: false, state });
            }
            const { equipmentRowOrder: _previous, ...facts } = state;
            return this.installResult({ accepted: true, changed: true, state: {
                ...facts, stateRevision: state.stateRevision + 1,
                ...(equipmentRowOrder === undefined ? {} : { equipmentRowOrder }),
            } });
        } catch {
            return this.installResult({ accepted: true, changed: false, state });
        }
    }
    serialize(): UnitSerializedFor<F> {
        const runtime = this.#runtime;
        const shared = { instanceId: this.instanceId, sourceHashCanary: this.#nativeSource?.sourceHashCanary,
            baselineRef: this.baselineRef };
        const saved = runtime.kind === 'mek' ? serializeCBTUnitStateV2({ ...shared,
            entity: runtime.binding.source.entity, index: runtime.binding.source.index,
            state: runtime.state, deployment: runtime.deployment,
        }) : serializeNonMekUnit({ ...shared, uuid: this.uuid, entity: runtime.binding.entity,
            index: runtime.binding.index, state: runtime.state, deployment: runtime.deployment });
        const customSource = this.#customSource;
        return (customSource ? { ...saved, customSource } : saved) as UnitSerializedFor<F>;
    }
    private installResult(result: CBTUnitCommandResult<CBTUnitRuntimeState> & { readonly prototypeHeat?: readonly PrototypeLaserHeatResult[] }): OwnerResult<F> {
        if (result.accepted && result.changed) this.installState(result.state);
        return Object.freeze({ ...result, state: this.snapshot() });
    }
    private installState(state: CBTUnitRuntimeState): void {
        const runtime = this.#runtime;
        const crew = assignedCrewRuntimeState(state.crew, this.getCrewAssignment());
        const next = crew === state.crew ? state : { ...state, crew };
        // Every state a unit holds passes here (commands, restore, refit, rules switches), so NEXT is stored where it
        // stands: the value saved, sent and shown is the same everywhere.
        if (runtime.kind === 'mek') {
            if (!('slots' in next)) throw new Error('Slot mechanics returned an incompatible snapshot');
            const state = withUnavailableWeaponsDeselected(freezeRuntimeState(next as MekUnitRuntimeState), this.getIndex(),
                snapshot => queryMekRuntime(runtime.binding, snapshot), freezeRuntimeState);
            const calculated = state.heat.pendingOffset === undefined ? undefined : mekNextHeatBasis(runtime.binding, state);
            this.#runtime = { ...runtime, state: calculated === undefined
                ? state : followNextHeat(state, calculated, freezeRuntimeState) };
        } else {
            if (!('damageTracks' in next)) throw new Error('System mechanics returned an incompatible snapshot');
            const state = withUnavailableWeaponsDeselected(freezeNonMekUnitState(next as NonMekUnitRuntimeState), this.getIndex(),
                snapshot => queryNonMekRuntime(runtime.binding, snapshot), freezeNonMekUnitState);
            const calculated = state.heat.pendingOffset === undefined ? undefined
                : projectNonMekEndTurnHeat(runtime.binding.entity, runtime.binding.index, state, runtime.binding.ruleset)?.calculated;
            this.#runtime = { ...runtime, state: calculated === undefined
                ? state : followNextHeat(state, calculated, freezeNonMekUnitState) };
        }
    }
}

/**
 * A weapon that is destroyed or disabled, itself or with its location, is no longer selected to fire. Damage still
 * pending leaves it selected: it fires this phase.
 */
function withUnavailableWeaponsDeselected<S extends CBTUnitRuntimeState>(
    state: S,
    index: { readonly components: { has(componentId: ComponentId): boolean } },
    queryOf: (state: S) => Pick<CBTUnitQueryPort, 'componentStatus'>,
    freeze: (state: S) => S,
): S {
    let query: Pick<CBTUnitQueryPort, 'componentStatus'> | undefined;
    const attackerTargeting = deselectUnavailableWeapons(state.attackerTargeting, componentId =>
        !index.components.has(componentId) || (query ??= queryOf(state)).componentStatus(componentId, 'committed') === 'available');
    return attackerTargeting === state.attackerTargeting ? state : freeze({ ...state, attackerTargeting });
}

function followNextHeat<S extends CBTUnitRuntimeState>(state: S, calculated: number, freeze: (state: S) => S): S {
    const heat = followCalculatedHeat(state.heat, calculated);
    return heat === state.heat ? state : freeze({ ...state, heat });
}

function captureDeployment<T extends { readonly values: { readonly crewAssignment: CrewAssignment } }>(
    deployment: T, crewAssignment: CrewAssignment,
): T {
    return Object.freeze({ ...deployment, values: Object.freeze({ ...deployment.values, crewAssignment }) });
}

export type CBTMekUnit = CBTUnit<'mek'>;
export type CBTNonMekUnit = CBTUnit<'non-mek'>;
export function isCBTMekUnit(unit: CBTUnit): unit is CBTMekUnit { return unit.getUnit().entityType === 'Mek'; }
export function isCBTNonMekUnit(unit: CBTUnit): unit is CBTNonMekUnit { return unit.getUnit().entityType !== 'Mek'; }
