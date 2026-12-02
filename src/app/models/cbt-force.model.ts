// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { HeatAutomationPolicy } from './runtime/cbt-unit-runtime';
import { prepareConstructionRefit, type ConstructionRefit } from './runtime/unit-construction-refit';
import { constructionRuntimeBattleValue, constructionRuntimeSource, prepareConstructionRuntime, type ConstructionRuntimeChanges, type ConstructionRuntimePreview } from './runtime/construction-runtime';
import type { CBTUnitAttackerTargetingCommand,CBTUnitSelectedWeaponFireCommand } from './runtime/unit-command';

import { computed,type Injector } from '@angular/core';
import { CBTUnitService } from '../services/cbt-unit.service';
import { ForceCustomDesignsService } from '../services/force-custom-designs.service';
import { constructionCanUpdateDesign } from '../construction/domain/construction-repairs';
import type { DataService } from '../services/data.service';
import { affectedPersonnelUnitIds,planPersonnelCrewEdits } from './cbt-force-personnel';
import { GameSystem } from './common.model';
import type { CrewMemberRuntimeState } from './crew-member.model';
import { asCrewPositionId } from './entity/entity-identifiers';
import { COCKPIT_CREW_ROLES } from './entity/components/cockpit-data';
import { isMekEntity } from './entity/utils/entity-type-guards';
import { forceMemberAdjustedValue,type CBTForceMember,type ForceMember } from './force-member.model';
import { addForcePerson,assignedForcePerson,assignForcePerson,cloneForcePersonnel,createForcePerson,detachForcePersonnel,EMPTY_FORCE_PERSONNEL,forcePersonnelCrewAssignment,removeUnitPersonnel,restoreForcePersonnelEdit,transferForcePersonnel,updateForcePerson,type ForcePersonnelSnapshot } from './force-personnel';
import type { SerializedCBTForce,SerializedForce } from './force-serialization';
import {
Force,
MAX_UNITS,
resolveSerializedFormation,
UnitGroup,
type CBTForceMutation,
type ForceGroupPatch,
type ForceOwnerRevisionFence,
type RestoredCBTForce,
} from './force.model';
import { cloneMekForOwner } from './runtime/cbt-mek-unit';
import { cloneNonMekForOwner } from './runtime/cbt-non-mek-unit';
import { canonicalizeCrewAssignment } from './runtime/crew-assignment';
import {
decodeCBTEncounterStateV2,
emptyCBTEncounterC3Snapshot,
encodeCBTEncounterStateV2,
freezeCBTEncounterC3Snapshot,
reduceTargetRegistry,
type CBTEncounterSnapshot,
type EncounterNetwork,
type TargetRegistryCommand,
type TargetRegistryCommandResult,
type TargetRegistrySnapshot,
} from './runtime/encounter-runtime';
import {
emptyRuntimeHistory,
validateSerializedCBTForceV2,
type SerializedCBTEncounterStateV2,
type SerializedCBTForceV2,
} from './runtime/persistence-v2';
import { createPristineMekState, createUnitInstanceId, freezeRuntimeState } from './runtime/runtime-state';
import { queryMekRuntime } from './runtime/unit-instance';
import { createPristineNonMekUnitState, freezeNonMekUnitState, nonMekAttackMovementModifier, queryNonMekRuntime } from './runtime/non-mek-unit-instance';
import { canSwitchNonMekAirGroundState } from './runtime/non-mek-airborne-state';
import type { MekMovementModeV2 } from './runtime/mek-movement-psr-v2';
import type { UnitModifierBreakdownEntry } from './combat-modifier';
import { canChangeAirborneGround, getMotiveModeLabel, getMotiveModesByUnit, motiveModeFactsForEntity, type MotiveModes } from './motiveModes.model';
import { ATTACK_MOVEMENT_MODIFIER_BREAKDOWN_PRIORITY } from './rules/game-rules';
import { captureUnitCommand,type CBTUnitCommand } from './runtime/unit-command';
import { isUnitEditContextCurrent,type UnitEditContext } from './runtime/unit-edit-context';
import type { UnitConditionKey } from './unit-condition.model';
import { unitCrewKind,type UnitCrewPolicy } from './unit-crew-policy';

import { jsonValuesEqual } from '../utils/json-value.util';
import type { C3UnitPosition } from './c3-network.model';
import type { ComponentId } from './entity/entity-identifiers';
import { isCBTMekUnit,isCBTNonMekUnit,type CBTUnit } from './runtime/cbt-unit';
import {
prepareCBTForcePersistenceV2 as prepareCurrentCBTForcePersistenceV2,
prepareDirectUnitAdmission,
type PreparedCBTForcePersistenceV2,
} from './runtime/force-persistence-boundary';
import {
scenarioRuleset,
scenarioRulesFromOptions,
type DeploymentConfiguration,
type ScenarioRules,
} from './runtime/unit-state-initializer';

import { DialogsService } from '../services/dialogs.service';
import { EquipmentInteractionRegistry } from '../services/equipment-interaction-registry.service';
import { CBTForceTurnPolicy } from './runtime/cbt-force-turn-policy';
import { endTurnCalculatesHeat, heatAutomationPolicy, OptionsService } from '../services/options.service';
import type { OptionalRules } from './options.model';
import { ToastService } from '../services/toast.service';
import type { UnitUuid } from '../services/unit-catalog/unit-catalog.types';
import { uuidv7 } from '../utils/uuid.util';
import { evaluateCBTMekRuntimeCapability } from './runtime/cbt-unit-validation';
import { type CrewAssignment,type CrewAssignmentPosition } from './runtime/crew-assignment';
import type { EquipmentInteractionQueryContext } from './runtime/equipment-interaction';

import { calculateCBTForceBattleValues,type CBTForceBattleValueBreakdown } from './cbt-force-battle-value';
import { publishC3EmergencyMasterNotices } from './cbt-force-c3';
import { authorizeCBTForceTargetRegistryCommand } from './cbt-force-target-registry';
import { hasMekRuntime,hasNonMekRuntime,type CBTMekUnitSnapshot,type CBTNonMekUnitSnapshot,type CBTUnitSnapshot } from './cbt-unit-snapshot';
import { CBTUnitStore,type CBTUnitStoreSnapshot } from './cbt-unit-store';
import { CBTForceMemberRegistry } from './runtime/cbt-force-member-registry';
import {
nextForceRevision,
pruneRemovedUnitsFromEncounter,
remapCBTForceCloneEnvelope,
} from './runtime/cbt-force-persistence-helpers';
import { CBT_FORCE_UNASSIGNED_GROUP_ID,queryCBTForceRoster } from './runtime/cbt-force-roster';
import {
prepareCBTForceRosterMutationPlan,
type CBTForceRosterCommand,
type CBTForceRosterCommandRejection,
type CBTForceRosterCommandResult,
type CBTForceRosterGroupMetadataPatch,
type CBTForceRosterMutationPlanResult,
type CBTForceRosterQueryResult,
} from './runtime/cbt-force-roster-owner';
import {
captureMekComponentModes,
changedComponentModeHistory,
crewProfileHistory,
endTurnHeatHistory,
forceHistory,
historyCrewLabel,
historyTargetLabel,
mekCommandBoundary,
nonMekCommandBoundary,
selectedWeaponFireHistory,
unitCommandHistory,
unitHistory,
type RuntimeHistoryInput,
} from './runtime/cbt-force-runtime-history';
import { CBTForceSession,type CapturedRuntimeCommandMutation } from './runtime/cbt-force-session';
import { CBTForceUnitCommandDispatcher, type WeaponHits } from './runtime/cbt-force-unit-command-dispatcher';
import { commandMayChangeBaseBattleValue,commandMayChangeOperationalC3 } from './runtime/cbt-force-unit-mutation-impact';
import { readOnlyTargetRegistry } from './runtime/encounter-runtime';
import { projectMekEquipmentPanel,type EquipmentPanelSnapshot,type WeaponAttackContext } from './runtime/equipment-panel';
import type { EquipmentRowOrderGroup } from './runtime/equipment-row-order';
import {
projectMekRecordSheet,
projectMekUnitStatus,
type MekRecordSheetSnapshot,
type MekUnitStatusSnapshot,
} from './runtime/mek-record-sheet';
import { mekAttackMovementModifier,projectMekTurnPanel,type MekTurnPanelSnapshot } from './runtime/mek-turn-panel';
import { projectNonMekEquipmentPanel } from './runtime/non-mek-equipment-panel';
import { projectNonMekRecordSheet,type NonMekRecordSheetSnapshot } from './runtime/non-mek-record-sheet';
import {
RUNTIME_HISTORY_MESSAGE,
runtimeHistoryMessageUnitId,
type RuntimeHistoryTargetKind,
} from './runtime/runtime-history';

import type { AttackerTargetingCommandResult,AttackerTargetingSnapshot,C3State,CBTDirectUnitAdmissionRequest,CBTDirectUnitAdmissionResult,CBTEquipmentChoiceCommand,CBTEquipmentChoiceDispatchResult,CBTEquipmentInteraction,CBTForceEndTurnAllResult,CBTForceTargetRegistryAuthority,CBTForceUnitCommandResult,CBTScenarioRebind,CBTScenarioRebindResult,CBTUnitRepairResult,CBTUnitTransferResult,InventoryControlTargetRosterRow,RuntimeUndoCommandResult,SelectedWeaponFireCommandResult } from './cbt-force.types';

type PreparedCBTForcePersistenceWithFence = PreparedCBTForcePersistenceV2 & Readonly<{
    unitStoreSnapshot: CBTUnitStoreSnapshot;
}>;

function withUnitStoreSnapshot(
    prepared: PreparedCBTForcePersistenceV2,
    unitStoreSnapshot: CBTUnitStoreSnapshot,
): PreparedCBTForcePersistenceWithFence {
    return Object.freeze({ ...prepared, unitStoreSnapshot });
}

export class CBTForce extends Force<never> {
    override gameSystem: GameSystem = GameSystem.CBT;
    public override hasEmptyGroups = computed(() => {
        this.groups();
        return this.getSupportedCBTForceV2Envelope()?.roster.groups.some(
            group => group.members.length === 0,
        ) ?? false;
    });
    public override totalBv = computed(() => {
        return this.getCBTMembers().reduce(
            (total, member) => total + forceMemberAdjustedValue(member, 'damaged'),
            0,
        );
    });
    private readonly unitStore = new CBTUnitStore();
    private readonly session = new CBTForceSession(this.unitStore);
    private c3Encounter = emptyCBTEncounterC3Snapshot();
    /** Reactive invalidation token for force-owned target queries. */
    readonly targetRegistryVersion = this.session.targetRegistryVersion;
    readonly inventoryControlOpforEnabled = this.session.opforEnabled;
    readonly sessionChanged = this.session.changed;
    private readonly memberRegistry = new CBTForceMemberRegistry(
        this,
        instanceId => this.unitStore.cbtUnit(instanceId),
    );
    /** Synchronous publication scope, restored when nested emissions return. */
    private publishingUnitCommand: Readonly<{ instanceId: string; command: CBTUnitCommand }> | undefined;
    private readonly unitCommandDispatcher: CBTForceUnitCommandDispatcher;
    private readonly turnPolicy = new CBTForceTurnPolicy(() => this.injector.get(OptionsService, null, { optional: true }));
    private readonly adjustedBattleValues = computed(() => {
        this.memberRegistry.dependOnBattleValueInputs();
        return this.calculateAdjustedBattleValues(
            this.c3Encounter.networks,
            'damaged',
        );
    });
    private readonly pristineAdjustedBattleValues = computed(() => {
        this.memberRegistry.dependOnBattleValueInputs();
        return this.calculateAdjustedBattleValues(
            this.c3Encounter.networks,
            'pristine',
        );
    });

    private calculateAdjustedBattleValues(
        networks: readonly EncounterNetwork[],
        damageMode: 'damaged' | 'pristine',
    ): ReadonlyMap<string, CBTForceBattleValueBreakdown> {
        const scenario = this.unitStore.scenarioRules();
        if (!scenario) return new Map<string, CBTForceBattleValueBreakdown>();
        const units = this.getCBTMembers().flatMap(member => {
            const unit = this.unitStore.cbtUnit(member.id);
            return unit
                ? [{
                    unit,
                    baseBattleValue: damageMode === 'damaged'
                        ? member.currentBaseBattleValue()
                        : member.pristineBattleValue(),
                }]
                : [];
        });
        return calculateCBTForceBattleValues({
            units,
            scenario,
            networks,
            isC3EndpointIntact: (instanceId, componentId) =>
                this.unitStore.c3.isEndpointIntact(instanceId, componentId),
        });
    }
    constructor(name: string,
        dataService: DataService,
        injector: Injector) {
        super(name, dataService, injector);
        this.unitCommandDispatcher = new CBTForceUnitCommandDispatcher(this, injector, {
            readOnly: () => this.readOnly(),
            instanceIds: () => this.unitStore.instanceIds(),
            snapshot: instanceId => this.getUnitSnapshot(instanceId),
            heatPolicy: () => this.currentHeatPolicy(),
            dispatchCore: (instanceId, command) => this.dispatchUnitCommandCore(instanceId, command),
            endTurnForAllCore: () => this.endTurnForAllUnitsCore(),
        });
    }

    protected override getSupportedCBTForceV2Envelope(): SerializedCBTForceV2 | null {
        return this.unitStore.envelope();
    }

    /** Canonical detached roster membership. */
    public queryCanonicalRoster(): CBTForceRosterQueryResult {
        const envelope = this.getSupportedCBTForceV2Envelope();
        if (!envelope) {
            return Object.freeze({
                kind: 'unavailable',
                reason: 'NO_CANONICAL_ROSTER',
                message: 'The force has no validated canonical roster envelope',
            });
        }
        try {
            const unitIds = new Set(envelope.units.map(entry => entry.instanceId));
            for (const unit of this.unitStore.liveUnits()) {
                if (!unitIds.has(unit.instanceId)) {
                    throw new Error(`Ready runtime ${unit.instanceId} is absent from the canonical roster`);
                }
            }
            const snapshot = queryCBTForceRoster({
                forceId: envelope.forceId,
                forceRevision: envelope.forceRevision,
                roster: envelope.roster,
            });
            return Object.freeze({
                kind: 'available',
                snapshot,
            });
        } catch (error) {
            return Object.freeze({
                kind: 'unavailable',
                reason: 'RUNTIME_TOPOLOGY_DRIFT',
                message: errorMessage(error),
            });
        }
    }

    private refreshForceMemberDependencies(
        changedUnitIds: readonly string[] | null = null,
        baseBattleValueChangedUnitIds: readonly string[] | null = changedUnitIds,
        runtimeForceInputsChanged = true,
        runtimeOperationalC3InputsChanged = true,
    ): void {
        this.memberRegistry.refresh(
            this.getSupportedCBTForceV2Envelope(),
            this.c3Encounter.networks,
            this.unitStore.scenarioRules(),
            changedUnitIds,
            baseBattleValueChangedUnitIds,
            runtimeForceInputsChanged,
            runtimeOperationalC3InputsChanged,
        );
    }

    /** Publishes a presentation change, first invalidating member projections that carry session state. */
    private publishSession(changedUnitIds: readonly string[] | null): void {
        this.memberRegistry.bindSessionEdit(changedUnitIds);
        this.session.publish(changedUnitIds);
    }

    /** One force-owned presentation handle for each currently resolvable roster member. */
    public getCBTMembers(): readonly CBTForceMember[] {
        return this.memberRegistry.members();
    }

    protected override projectMembers(): ForceMember[] {
        this.groups();
        return [...this.getCBTMembers()];
    }

    protected override projectMembersInGroup(group: UnitGroup): ForceMember[] {
        if (group.force !== this || !this.groups().includes(group as UnitGroup<never>)) return [];
        return this.getCBTMembers().filter(member => member.rosterGroupId === group.id);
    }

    public getCBTMember(instanceId: string): CBTForceMember | null {
        return this.memberRegistry.member(instanceId);
    }

    public getRosterGroupId(instanceId: string): string | null {
        const envelope = this.getSupportedCBTForceV2Envelope();
        if (!envelope) return null;
        for (const group of envelope.roster.groups) {
            if (group.members.some(member => member.instanceId === instanceId)) return group.groupId;
        }
        return null;
    }

    public override getFormationUnitsForGroup(group: UnitGroup): readonly CBTForceMember[] {
        if (group.force !== this || !this.groups().includes(group as UnitGroup<never>)) return Object.freeze([]);
        return Object.freeze(this.getCBTMembers().filter(member => member.rosterGroupId === group.id));
    }

    /** Creates a real roster group; the returned UnitGroup is only its UI handle. */
    public override async addGroup(name?: string): Promise<UnitGroup<never>> {
        if (!this.getSupportedCBTForceV2Envelope()) await this.serializeForPersistence();
        const envelope = this.getSupportedCBTForceV2Envelope();
        if (!envelope) throw new Error('The canonical CBT force owner could not be initialized');
        const groupId = uuidv7();
        const result = await this.dispatchCanonicalRosterCommand({
            kind: 'create-group',
            groupId,
            atIndex: envelope.roster.groups.filter(
                group => group.groupId !== CBT_FORCE_UNASSIGNED_GROUP_ID,
            ).length,
            ...(name?.trim() ? { metadata: { name } } : {}),
        });
        if (!result.accepted) throw new Error(`CBT roster group creation failed: ${result.reason}`);
        const group = this.groups().find(candidate => candidate.id === groupId);
        if (!group) throw new Error(`Created CBT roster group ${groupId} has no UI projection`);
        return group;
    }

    public updateRosterGroup(
        group: UnitGroup,
        patch: CBTForceRosterGroupMetadataPatch,
    ): Promise<CBTForceRosterCommandResult> {
        if (group.force !== this || !this.groups().includes(group as UnitGroup<never>)) {
            return Promise.resolve(rejectedRosterCommand('UNKNOWN_GROUP'));
        }
        return this.dispatchCanonicalRosterCommand({ kind: 'update-group', groupId: group.id, patch });
    }

    public override async updateGroup(
        group: UnitGroup<never>,
        patch: ForceGroupPatch,
    ): Promise<boolean> {
        const canonical: {
            name?: string | null;
            color?: string | null;
            formationId?: string | null;
            formationTargetGroupId?: string | null;
            formationLock?: boolean;
        } = {};
        if (Object.prototype.hasOwnProperty.call(patch, 'name')) canonical.name = patch.name ?? null;
        if (Object.prototype.hasOwnProperty.call(patch, 'color')) canonical.color = patch.color ?? null;
        if (Object.prototype.hasOwnProperty.call(patch, 'formation')) {
            canonical.formationId = patch.formation?.id ?? null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'formationTargetGroupId')) {
            canonical.formationTargetGroupId = patch.formationTargetGroupId ?? null;
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'formationLock')) {
            canonical.formationLock = patch.formationLock === true;
        }
        return (await this.updateRosterGroup(group, canonical)).accepted;
    }

    public reorderRosterGroup(fromIndex: number, toIndex: number): Promise<CBTForceRosterCommandResult> {
        const group = this.groups()[fromIndex];
        if (!group || toIndex < 0 || toIndex >= this.groups().length) {
            return Promise.resolve(rejectedRosterCommand('INVALID_POSITION'));
        }
        return this.dispatchCanonicalRosterCommand({
            kind: 'reorder-group',
            groupId: group.id,
            atIndex: toIndex,
        });
    }

    public removeRosterGroup(
        group: UnitGroup,
        relocateMembersToGroupId?: string,
        removeMembers = false,
    ): Promise<CBTForceRosterCommandResult> {
        if (group.force !== this || !this.groups().includes(group as UnitGroup<never>)) {
            return Promise.resolve(rejectedRosterCommand('UNKNOWN_GROUP'));
        }
        return this.dispatchCanonicalRosterCommand({
            kind: 'delete-group',
            groupId: group.id,
            ...(relocateMembersToGroupId === undefined ? {} : { relocateMembersToGroupId }),
            ...(removeMembers ? { removeMembers: true } : {}),
        });
    }

    public override async reorderGroup(fromIndex: number, toIndex: number): Promise<boolean> {
        return (await this.reorderRosterGroup(fromIndex, toIndex)).accepted;
    }

    public override async removeGroup(
        group: UnitGroup<never>,
        relocateUnits = false,
    ): Promise<boolean> {
        let relocateMembersToGroupId: string | undefined;
        if (relocateUnits) {
            const groups = this.groups().filter(candidate => candidate !== group);
            relocateMembersToGroupId = groups.at(-1)?.id;
            if (relocateMembersToGroupId === undefined) return false;
        }
        return (await this.removeRosterGroup(group, relocateMembersToGroupId, !relocateUnits)).accepted;
    }

    public moveMember(
        instanceId: string,
        targetGroupId: string,
        atIndex: number,
    ): Promise<CBTForceRosterCommandResult> {
        return this.dispatchCanonicalRosterCommand({
            kind: 'move-member',
            instanceId,
            targetGroupId,
            atIndex,
        });
    }

    public removeCBTMember(instanceId: string): Promise<CBTForceRosterCommandResult> {
        return this.dispatchCanonicalRosterCommand({ kind: 'remove-member', instanceId });
    }

    public repairMember(instanceId: string): Promise<CBTUnitRepairResult> {
        return this.repairMembers([instanceId]);
    }

    public repairAllMembers(): Promise<CBTUnitRepairResult> {
        return this.repairMembers(null);
    }

    /** Uses the same damage mapping for a draft's effective BV as the eventual save. */
    public async previewConstructionBattleValue(
        member: CBTForceMember, draft: ConstructionRefit['entity'], origins: ConstructionRefit['origins'], changes?: ConstructionRuntimeChanges,
    ): Promise<{ beforeRepairs: number | null; effective: number | null }> {
        const current = this.unitStore.cbtUnit(member.id), source = this.getUnitSnapshot(member.id);
        const scenario = this.unitStore.scenarioRules();
        if (member.force !== this || this.getCBTMember(member.id) !== member || !current || !source || !scenario
            || (changes && !isUnitEditContextCurrent(changes.context, source.editContext))) {
            throw new Error('The force unit changed. Reopen construction to preview its Battle Value.');
        }
        return constructionRuntimeBattleValue(current, draft, origins, changes?.commands ?? [], scenario);
    }

    /** Previews runtime edits without publishing or saving any force changes. */
    public async previewConstructionRuntime(member: CBTForceMember, changes: ConstructionRuntimeChanges): Promise<ConstructionRuntimePreview> {
        const current = this.unitStore.cbtUnit(member.id);
        const source = this.getUnitSnapshot(member.id);
        const scenario = this.unitStore.scenarioRules();
        if (this.readOnly() || member.force !== this || this.getCBTMember(member.id) !== member
            || !current || !source || !scenario || !isUnitEditContextCurrent(changes.context, source.editContext)) {
            throw new Error('The force unit changed. Reopen construction before editing its runtime.');
        }
        const candidate = await prepareConstructionRuntime(current, changes.commands, scenario);
        return { changes, snapshot: { ...source, ...candidate.captureRuntime() },
            changed: constructionRuntimeSource(candidate) !== constructionRuntimeSource(current) };
    }

    /** Atomically saves runtime edits and/or switches one instance to a saved custom design. */
    public applyConstruction(
        member: CBTForceMember, refit?: ConstructionRefit, runtime?: ConstructionRuntimeChanges,
        requireRepaired = false,
    ): Promise<CBTForceMember> {
        const capturedOrigins = new Map(refit?.origins);
        const commands = runtime?.commands.map(command => command.type === 'repair-all' ? command : captureUnitCommand(command));
        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) throw new Error('This force is read-only');
            const current = this.unitStore.cbtUnit(member.id);
            if (member.force !== this || this.getCBTMember(member.id) !== member || !current) {
                throw new Error('The force unit changed or was removed while construction was open');
            }
            if (runtime && !isUnitEditContextCurrent(runtime.context, this.getUnitSnapshot(member.id)!.editContext)) {
                throw new Error('The force unit changed. Reopen construction before saving its runtime edits.');
            }
            if (!refit && !commands?.length) return member;
            if (refit && isMekEntity(refit.entity)) {
                const [issue] = refit.entity.frankenMekDonorSizeIssues();
                if (issue) throw new Error(issue.message);
            }
            if (refit && !await this.injector.get(ForceCustomDesignsService).checkNative(this, refit.entity.uuid(), refit.source, member.id)) throw new Error('Refit cancelled.');
            if (requireRepaired && !constructionCanUpdateDesign(this.getUnitSnapshot(member.id)!)) throw new Error('Fully repair this unit and finish pending changes before updating its design.');
            const context = this.beginCBTForceMutation();
            const envelope = context.previous;
            const scenario = this.unitStore.scenarioRules();
            if (!envelope || !scenario) throw new Error('The force runtime is not ready');
            const fence = this.unitStore.snapshot();
            const generation = this.captureForceOwnerGeneration();
            const edited = commands?.length ? await prepareConstructionRuntime(current, commands, scenario) : current;
            const prepared = refit
                ? await prepareConstructionRefit(edited, refit.entity, refit.source, capturedOrigins, scenario)
                : { unit: edited, componentIds: new Map([...current.getIndex().components.keys()].map(id => [id, id])) };
            const capture = refit ? undefined : this.captureRuntimeCommandMutation([member.id]);
            const serialized = prepared.unit.serialize();
            const encounter = context.typedEncounterState ?? envelope.encounter;
            const networks = encounter.networks.flatMap(network => {
                const endpoints = network.endpoints.flatMap(endpoint => {
                    if (endpoint.instanceId !== member.id) return [endpoint];
                    const componentId = prepared.componentIds.get(endpoint.componentId);
                    return componentId ? [{ ...endpoint, componentId }] : [];
                });
                if (endpoints.length < 2 || (network.networkType === 'c3'
                    && !endpoints.some(endpoint => endpoint.role === 'master'))) return [];
                return [{ ...network, endpoints }];
            });
            const updated = await validateSerializedCBTForceV2({ ...envelope,
                forceRevision: nextForceRevision(envelope.forceRevision),
                units: envelope.units.map(entry => entry.instanceId === member.id
                    ? { ...entry, unit: serialized, stateRevision: serialized.stateRevision } : entry),
                encounter: { ...encounter, networks },
            });
            if (this.readOnly() || !this.isForceOwnerGenerationCurrent(generation)
                || !this.unitStore.isSnapshotCurrent(fence) || this.getCBTMember(member.id) !== member) {
                throw new Error('The force changed while the refit was being prepared; save again to retry');
            }
            let personnel = this.prepareCBTForcePersonnel(envelope, updated);
            const retainedCrew = prepared.unit.getIndex().crewPositions;
            for (const assignment of this.personnel().assignments) {
                if (assignment.unitId !== member.id || retainedCrew.has(asCrewPositionId(assignment.positionId))) continue;
                const health = current.snapshot().crew.get(asCrewPositionId(assignment.positionId));
                if (health) personnel = updateForcePerson(personnel, assignment.personId, { health });
            }
            this.commitCBTForceMutation(context, { envelope: updated, reused: false },
                () => this.unitStore.replace(updated, new Map([[member.id, prepared.unit]])), personnel);
            // Combat checkpoints refer to the old topology after a design change.
            if (refit) this.session.prune(new Set([member.id]));
            else if (capture) this.recordRuntimeCommandMutation(capture, unitHistory(RUNTIME_HISTORY_MESSAGE.EQUIPMENT_CHANGED, member.id));
            this.emitChangedFromReservedIntent([member.id]);
            return this.getCBTMember(member.id)!;
        });
    }

    /**
     * Binds every unit to `scenario` now: `prepareScenarioRebind`, then its install, preparing again
     * when the force changed in between.
     */
    public async rebindScenarioRules(scenario: ScenarioRules): Promise<CBTScenarioRebindResult> {
        for (;;) {
            const prepared = await this.prepareScenarioRebind(scenario);
            if (!prepared.bound) return Object.freeze({ bound: false, dropped: Object.freeze([]) });
            if (await prepared.install()) return Object.freeze({ bound: true, dropped: prepared.dropped });
        }
    }

    /**
     * Prepares binding every unit to `scenario` (its CBT ruleset and optional rules) without
     * installing anything: the rebuilt units, the validated envelope and what the new rules drop.
     * Nothing changes until `install`, so callers can bind several forces all or nothing.
     *
     * The install is one commit, so no unit observes mixed rules. It installs nothing and resolves
     * false when the force changed since it was prepared. An owned force persists the rebuilt units;
     * a force this client does not own is rebound in memory only, because its owner saves it under
     * its own rules. Any change of rules starts a new undo session, because undo checkpoints hold
     * states made under the old rules; the log keeps every applied entry.
     */
    public prepareScenarioRebind(scenario: ScenarioRules): Promise<CBTScenarioRebind> {
        const requested: ScenarioRules = structuredClone(scenario);
        return this.enqueueCBTMutation(async (): Promise<CBTScenarioRebind> => {
            const previous = this.unitStore.scenarioRules();
            const current = this.unitStore.envelope();
            // A force without bound units takes the rules from the options when it binds.
            if (!previous || !current || jsonValuesEqual(previous, requested)) {
                return Object.freeze({ bound: true, dropped: Object.freeze([]), install: () => Promise.resolve(true) });
            }
            let rebound: readonly ReboundUnit[];
            try {
                const registry = this.queryInventoryControlTargetRegistry();
                rebound = await Promise.all(this.unitStore.liveUnits().map(unit => rebindUnit(unit, requested)));
                for (const { candidate } of rebound) candidate.planTargetingReconciliation(registry)?.();
            } catch {
                return Object.freeze({ bound: false });
            }
            const replacements = new Map(rebound.map(({ candidate }) => [candidate.instanceId, candidate] as const));
            const dropped = Object.freeze(rebound.flatMap(({ candidate, dropped: items }) => items.length === 0
                ? []
                : [Object.freeze({ unit: this.runtimeHistoryUnitLabel(candidate.instanceId), items })]));
            let envelope = current;
            if (!this.readOnly()) {
                try {
                    envelope = await validateSerializedCBTForceV2({
                        ...current,
                        forceRevision: nextForceRevision(current.forceRevision),
                        units: current.units.map(entry => {
                            const unit = replacements.get(entry.instanceId)!.serialize();
                            return jsonValuesEqual(unit, entry.unit)
                                ? entry
                                : Object.freeze({ instanceId: entry.instanceId, stateRevision: unit.stateRevision, unit });
                        }),
                        // Undo restarts on install, so the log takes over every entry the session applied.
                        history: this.session.serializeHistory(current.history),
                    });
                } catch {
                    return Object.freeze({ bound: false });
                }
            }
            const install = () => this.enqueueCBTMutation(() => {
                if (this.unitStore.envelope() !== current || !jsonValuesEqual(this.unitStore.scenarioRules(), previous)) {
                    return false;
                }
                this.installScenarioRebind(current, envelope, replacements, requested);
                return true;
            });
            return Object.freeze({ bound: true, dropped, install });
        });
    }

    /** The one commit of a prepared rebind; see `prepareScenarioRebind`. */
    private installScenarioRebind(
        current: SerializedCBTForceV2,
        envelope: SerializedCBTForceV2,
        replacements: ReadonlyMap<string, CBTUnit>,
        scenario: ScenarioRules,
    ): void {
        const changedUnitIds = Object.freeze([...replacements.keys()]);
        if (this.readOnly()) {
            this.unitStore.replace(current, replacements, { scenarioRules: scenario });
            this.session.resetRuntime();
            this.refreshForceMemberDependencies(changedUnitIds);
            this.publishSession(changedUnitIds);
            return;
        }
        this.commitCBTForceMutation(
            this.beginCBTForceMutation(),
            Object.freeze({ envelope, reused: false }),
            () => this.unitStore.replace(envelope, replacements, { scenarioRules: scenario }),
        );
        this.session.resetRuntime();
        this.emitChangedFromReservedIntent(changedUnitIds);
    }

    private repairMembers(
        requestedInstanceIds: readonly string[] | null,
    ): Promise<CBTUnitRepairResult> {
        const capturedIds = requestedInstanceIds === null
            ? null
            : Object.freeze([...requestedInstanceIds]);
        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) return rejectedUnitRepair('READ_ONLY');
            const context = this.beginCBTForceMutation();
            const current = context.previous;
            if (!current) return rejectedUnitRepair('NOT_READY');
            const readyIds = current.units.map(entry => entry.instanceId);
            const readyIdSet = new Set(readyIds);
            const instanceIds = capturedIds ?? readyIds;
            if (instanceIds.some(instanceId => !readyIdSet.has(instanceId))) {
                return rejectedUnitRepair('NOT_READY');
            }
            if (instanceIds.length === 0) {
                return Object.freeze({
                    accepted: true as const,
                    changed: false,
                    forceRevision: current.forceRevision,
                });
            }

            let replacements: ReadonlyMap<string, CBTUnit>;
            try {
                replacements = await this.unitStore.buildRepairCandidates(instanceIds);
            } catch {
                return rejectedUnitRepair('REPAIR_FAILED');
            }
            if (replacements.size === 0) {
                return Object.freeze({
                    accepted: true as const,
                    changed: false,
                    forceRevision: current.forceRevision,
                });
            }
            const capture = this.captureRuntimeCommandMutation(instanceIds);

            let envelope: SerializedCBTForceV2;
            try {
                const repaired = new Map([...replacements].map(([instanceId, unit]) => [
                    instanceId,
                    unit.serialize(),
                ] as const));
                envelope = await validateSerializedCBTForceV2({
                    ...current,
                    forceRevision: nextForceRevision(current.forceRevision),
                    units: current.units.map(entry => {
                        const unit = repaired.get(entry.instanceId);
                        return unit
                            ? { ...entry, stateRevision: unit.stateRevision, unit }
                            : entry;
                    }),
                });
            } catch {
                return rejectedUnitRepair('PERSISTENCE_REJECTED');
            }

            const prepared: PreparedCBTForcePersistenceV2 = Object.freeze({ envelope, reused: false });
            this.commitCBTForceMutation(
                context,
                prepared,
                () => this.unitStore.replace(envelope, replacements),
            );
            const changedUnitIds = this.recordRuntimeCommandMutation(capture, instanceIds.length === 1
                ? unitHistory(RUNTIME_HISTORY_MESSAGE.UNIT_REPAIRED, instanceIds[0]!)
                : forceHistory(RUNTIME_HISTORY_MESSAGE.FORCE_ACTION, 'repair-units'));
            this.emitChangedFromReservedIntent(changedUnitIds.length > 0 ? changedUnitIds : instanceIds);
            return Object.freeze({
                accepted: true as const,
                changed: true,
                forceRevision: envelope.forceRevision,
            });
        });
    }

    /** Moves one ready runtime between two force owners in one paired commit. */
    public transferMemberTo(
        target: CBTForce,
        instanceId: string,
        targetGroupId: string,
        atIndex: number,
    ): Promise<CBTUnitTransferResult> {
        if (target === this) return Promise.resolve(rejectedUnitTransfer('SAME_FORCE'));
        const sourceId = this.getSupportedCBTForceV2Envelope()?.forceId;
        const targetId = target.getSupportedCBTForceV2Envelope()?.forceId;
        if (!sourceId || !targetId) return Promise.resolve(rejectedUnitTransfer('NOT_READY'));
        if (sourceId === targetId) return Promise.resolve(rejectedUnitTransfer('INSTANCE_ID_COLLISION'));

        const run = () => this.transferMemberToNow(target, instanceId, targetGroupId, atIndex);
        return sourceId < targetId
            ? this.enqueueCBTMutation(() => target.enqueueCBTMutation(run))
            : target.enqueueCBTMutation(() => this.enqueueCBTMutation(run));
    }

    private async transferMemberToNow(
        target: CBTForce,
        instanceId: string,
        targetGroupId: string,
        atIndex: number,
    ): Promise<CBTUnitTransferResult> {
        if (this.readOnly() || target.readOnly()) return rejectedUnitTransfer('READ_ONLY');
        const sourceContext = this.beginCBTForceMutation();
        const targetContext = target.beginCBTForceMutation();
        const source = sourceContext.previous;
        const destination = targetContext.previous;
        if (!source || !destination) return rejectedUnitTransfer('NOT_READY');
        if (!target.groups().some(group => group.id === targetGroupId)) {
            return rejectedUnitTransfer('UNKNOWN_GROUP');
        }
        if (destination.units.length >= MAX_UNITS) return rejectedUnitTransfer('FORCE_FULL');
        if (destination.units.some(entry => entry.instanceId === instanceId)) {
            return rejectedUnitTransfer('INSTANCE_ID_COLLISION');
        }
        const sourceRosterMember = source.roster.groups
            .flatMap(group => group.members)
            .find(member => member.instanceId === instanceId);
        const sourceUnit = this.unitStore.cbtUnit(instanceId);
        if (!sourceRosterMember || !sourceUnit) {
            return rejectedUnitTransfer('NOT_READY');
        }

        const destinationScenario = target.unitStore.scenarioRules();
        if (!destinationScenario) return rejectedUnitTransfer('NOT_READY');
        let candidate: CBTUnit;
        try {
            candidate = isCBTMekUnit(sourceUnit)
                ? await cloneMekForOwner(sourceUnit, destinationScenario)
                : isCBTNonMekUnit(sourceUnit)
                    ? cloneNonMekForOwner(sourceUnit, destinationScenario)
                    : sourceUnit;
            if (candidate.getNativeSource()?.isCustom && !await this.injector.get(ForceCustomDesignsService).checkNative(target, candidate.uuid, candidate.getNativeSource())) return rejectedUnitTransfer('PERSISTENCE_REJECTED');
            const targeting = candidate.planTargetingReconciliation(
                target.queryInventoryControlTargetRegistry(),
            );
            targeting?.();
        } catch {
            return rejectedUnitTransfer('PERSISTENCE_REJECTED');
        }

        const removal = this.prepareCanonicalRosterMutation({ kind: 'remove-member', instanceId });
        if (removal?.kind !== 'ready') return rejectedUnitTransfer('FORCE_CHANGED');
        let sourceEnvelope: SerializedCBTForceV2;
        let targetEnvelope: SerializedCBTForceV2;
        try {
            const removed = new Set<string>(removal.plan.removedInstanceIds ?? [instanceId]);
            sourceEnvelope = await validateSerializedCBTForceV2({
                ...source,
                forceRevision: nextForceRevision(source.forceRevision),
                units: source.units.filter(entry => !removed.has(entry.instanceId)),
                roster: removal.plan.nextRoster,
                encounter: pruneRemovedUnitsFromEncounter(source.encounter, removed),
            });
            const admitted = await prepareDirectUnitAdmission({
                forceId: destination.forceId,
                previous: destination,
                liveUnits: target.unitStore.liveUnits(),
                candidate,
                ...(targetContext.typedEncounterState === undefined
                    ? {}
                    : { typedEncounterState: targetContext.typedEncounterState }),
                targetRosterGroupId: targetGroupId,
                targetRosterMemberIndex: atIndex,
                ...(sourceRosterMember.commander === true ? { commander: true } : {}),
            });
            if (admitted.kind === 'read-only') {
                return rejectedUnitTransfer(
                    admitted.code === 'INSTANCE_ID_COLLISION'
                        ? 'INSTANCE_ID_COLLISION'
                        : 'PERSISTENCE_REJECTED',
                );
            }
            targetEnvelope = admitted.envelope;
            const targetEntry = targetEnvelope.units.find(entry => entry.instanceId === instanceId);
            if (!targetEntry || !jsonValuesEqual(targetEntry.unit, candidate.serialize())) {
                return rejectedUnitTransfer('PERSISTENCE_REJECTED');
            }
        } catch {
            return rejectedUnitTransfer('PERSISTENCE_REJECTED');
        }

        let transferredPersonnel: ReturnType<typeof transferForcePersonnel>;
        try {
            transferredPersonnel = transferForcePersonnel(this.personnel(), target.personnel(), new Map([[instanceId, instanceId]]));
        } catch {
            return rejectedUnitTransfer('PERSISTENCE_REJECTED');
        }
        this.commitPairedCBTForceMutations(
            target,
            {
                mutation: sourceContext,
                prepared: Object.freeze({ envelope: sourceEnvelope, reused: false }),
                install: () => this.unitStore.remove(sourceEnvelope, [instanceId]),
                personnel: transferredPersonnel.source,
            },
            {
                mutation: targetContext,
                prepared: Object.freeze({ envelope: targetEnvelope, reused: false }),
                install: () => target.unitStore.add(targetEnvelope, candidate, destinationScenario),
                personnel: target.personnelFromProfiles(transferredPersonnel.target, targetEnvelope),
            },
        );
        this.session.prune(new Set(removal.plan.removedInstanceIds ?? [instanceId]));
        this.reconcileCBTForceV2Projection();
        target.reconcileCBTForceV2Projection();
        this.emitChangedFromReservedIntent();
        target.emitChangedFromReservedIntent();
        return Object.freeze({ accepted: true, changed: true, instanceId });
    }

    protected prepareCanonicalRosterMutation(
        command: CBTForceRosterCommand,
    ): CBTForceRosterMutationPlanResult | null {
        const envelope = this.getSupportedCBTForceV2Envelope();
        return envelope
            ? prepareCBTForceRosterMutationPlan({
                roster: envelope.roster,
                command,
            })
            : null;
    }

    /** Installs one structural roster edit in the same force/runtime owner transaction. */
    public dispatchCanonicalRosterCommand(
        command: CBTForceRosterCommand,
    ): Promise<CBTForceRosterCommandResult> {
        let captured: CBTForceRosterCommand | null = null;
        try {
            captured = structuredClone(command);
        } catch {
            return Promise.resolve(rejectedRosterCommand('INVALID_COMMAND'));
        }
        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) return rejectedRosterCommand('READ_ONLY');
            const context = this.beginCBTForceMutation();
            const current = context.previous;
            if (!current) return rejectedRosterCommand('NO_CANONICAL_ROSTER');
            const planned = this.prepareCanonicalRosterMutation(captured!);
            if (planned === null) return rejectedRosterCommand('NO_CANONICAL_ROSTER');
            if (planned.kind === 'rejected') return rejectedRosterCommand(planned.reason);

            let envelope: SerializedCBTForceV2;
            try {
                const removedInstanceIds = planned.plan.removedInstanceIds ?? Object.freeze([]);
                const removed = new Set(removedInstanceIds);
                const units = removed.size === 0
                    ? current.units
                    : Object.freeze(current.units.filter(entry => !removed.has(entry.instanceId)));
                if (removed.size > 0 && current.units.length - units.length !== removed.size) {
                    return rejectedRosterCommand('FORCE_CHANGED');
                }
                const encounter = removed.size === 0
                    ? current.encounter
                    : pruneRemovedUnitsFromEncounter(current.encounter, removed);
                envelope = await validateSerializedCBTForceV2({
                    ...current,
                    forceRevision: nextForceRevision(current.forceRevision),
                    units,
                    roster: planned.plan.nextRoster,
                    encounter,
                });
            } catch {
                return rejectedRosterCommand('PERSISTENCE_REJECTED');
            }

            const removedInstanceIds = planned.plan.removedInstanceIds ?? Object.freeze([]);
            const removedReadyIds = removedInstanceIds.filter(instanceId =>
                current.units.some(entry => entry.instanceId === instanceId));
            const prepared: PreparedCBTForcePersistenceV2 = Object.freeze({ envelope, reused: false });
            this.commitCBTForceMutation(
                context,
                prepared,
                removedReadyIds.length > 0
                    ? () => this.unitStore.remove(envelope, removedReadyIds)
                    : () => this.unitStore.commit(envelope),
            );
            if (removedInstanceIds.length > 0) {
                this.session.prune(new Set(removedInstanceIds));
            }
            this.reconcileCBTForceV2Projection();
            this.emitChangedFromReservedIntent();
            return Object.freeze({
                accepted: true as const,
                changed: true as const,
                forceRevision: envelope.forceRevision,
            });
        });
    }

    protected override shouldPersistEmptyGroup(_group: UnitGroup<never>): boolean {
        return true;
    }

    protected override ownedMemberCountForCapacity(): number {
        return this.cbtForceV2MemberInstanceIds().length;
    }

    /** Resolves one exact native Entity and atomically admits its sparse runtime. */
    public async admitRetainedUnit(
        request: CBTDirectUnitAdmissionRequest,
    ): Promise<CBTDirectUnitAdmissionResult> {
        if (!this.isWholeOwnerActive()) {
            return directAdmissionFailure('READ_ONLY', 'The force is being replaced');
        }
        let uuid: CBTDirectUnitAdmissionRequest['uuid'];
        let deployment: DeploymentConfiguration;
        let crewSkills: CBTDirectUnitAdmissionRequest['crewSkills'];
        const customSource = request.customSource ? { ...request.customSource } : undefined;
        let initialStateProfileId: string | undefined;
        let instanceId: string;
        let targetRosterGroupId: string | undefined;
        let targetRosterMemberIndex: number | undefined;
        let commander = false;
        try {
            uuid = request.uuid;
            deployment = structuredClone(request.deployment);
            crewSkills = request.crewSkills === undefined
                ? undefined
                : Object.freeze({
                    gunnery: request.crewSkills.gunnery,
                    piloting: request.crewSkills.piloting,
                });
            initialStateProfileId = request.initialStateProfileId;
            instanceId = request.instanceId === undefined
                ? createUnitInstanceId()
                : request.instanceId;
            targetRosterGroupId = request.targetRosterGroupId?.trim() || undefined;
            targetRosterMemberIndex = request.targetRosterMemberIndex;
            if (targetRosterMemberIndex !== undefined
                && (!Number.isSafeInteger(targetRosterMemberIndex) || targetRosterMemberIndex < 0)) {
                throw new Error('The target roster member index is invalid');
            }
            if (targetRosterMemberIndex !== undefined && targetRosterGroupId === undefined) {
                throw new Error('A target roster group is required for an exact member index');
            }
            commander = request.commander === true;
        } catch (error) {
            return directAdmissionFailure(
                'CANDIDATE_PREPARATION_FAILED',
                `Admission inputs could not be captured: ${errorMessage(error)}`,
            );
        }

        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) {
                return directAdmissionFailure('READ_ONLY', 'The force is read-only');
            }
            if (this.hasOwnedInstanceId(instanceId)) {
                return directAdmissionFailure(
                    'INSTANCE_ID_COLLISION',
                    `Force instance ${instanceId} is already owned`,
                );
            }

            const installed = this.unitStore.envelope();
            if ((installed?.units.length ?? 0) >= MAX_UNITS) {
                return directAdmissionFailure(
                    'FORCE_FULL',
                    `Cannot add more than ${MAX_UNITS} units to a single force`,
                );
            }
            let scenario: ScenarioRules;
            try {
                scenario = await this.loadedScenarioRules();
            } catch (error) {
                return directAdmissionFailure('CANDIDATE_PREPARATION_FAILED', errorMessage(error));
            }
            let candidate: CBTUnit;
            try {
                candidate = await this.injector.get(CBTUnitService).create({
                    uuid,
                    ...(customSource ? { customSource } : {}),
                    instanceId,
                    deployment,
                    scenario,
                    ...(crewSkills === undefined ? {} : { crewSkills }),
                    ...(initialStateProfileId === undefined
                        ? {}
                        : { initialStateProfileId }),
                });
                if (candidate.getNativeSource()?.isCustom && !await this.injector.get(ForceCustomDesignsService).checkNative(this, uuid, candidate.getNativeSource())) return directAdmissionFailure('CANDIDATE_PREPARATION_FAILED', 'The custom design cannot be added to this force.');
                if (isCBTMekUnit(candidate)) {
                    const decision = evaluateCBTMekRuntimeCapability(candidate);
                    if (decision.readiness === 'deferred') {
                        return Object.freeze({ kind: 'deferred' as const, decision });
                    }
                }
            } catch (error) {
                return directAdmissionFailure(
                    'CANDIDATE_PREPARATION_FAILED',
                    `The ready V2 candidate could not be constructed: ${errorMessage(error)}`,
                );
            }

            let context: CBTForceMutation;
            try {
                context = this.beginCBTForceMutation();
            } catch (error) {
                return directAdmissionFailure('READ_ONLY', errorMessage(error));
            }

            let liveUnits: readonly CBTUnit[];
            try {
                liveUnits = context.previous
                    ? this.unitStore.liveUnits()
                    : Object.freeze([]);
            } catch (error) {
                return directAdmissionFailure('FORCE_CHANGED', errorMessage(error));
            }
            const materialized = await prepareDirectUnitAdmission({
                forceId: context.metadata.instanceId,
                previous: context.previous,
                liveUnits,
                candidate,
                ...(context.typedEncounterState === undefined
                    ? {}
                    : { typedEncounterState: context.typedEncounterState }),
                ...(targetRosterGroupId === undefined ? {} : { targetRosterGroupId }),
                ...(targetRosterMemberIndex === undefined ? {} : { targetRosterMemberIndex }),
                ...(commander ? { commander: true } : {}),
            });
            if (materialized.kind === 'read-only') {
                return directAdmissionFailure(
                    materialized.code === 'INSTANCE_ID_COLLISION'
                        ? 'INSTANCE_ID_COLLISION'
                        : 'PERSISTENCE_REJECTED',
                    `${materialized.code}: ${materialized.error}`,
                );
            }

            try {
                const durableMemberCount = this.durableOwnedUnitCount(context);
                if (durableMemberCount >= MAX_UNITS) {
                    return directAdmissionFailure(
                        'FORCE_FULL',
                        `Cannot add more than ${MAX_UNITS} units to a single force`,
                    );
                }
            } catch (error) {
                return directAdmissionFailure('PERSISTENCE_REJECTED', errorMessage(error));
            }
            if (this.readOnly()
                || this.hasOwnedInstanceId(instanceId)) {
                return directAdmissionFailure(
                    'FORCE_CHANGED',
                    'The force changed while direct V2 admission was prepared',
                );
            }
            this.commitCBTForceMutation(
                context,
                materialized,
                () => this.unitStore.add(materialized.envelope, candidate, scenario),
            );
            this.emitChangedFromReservedIntent();
            return Object.freeze({ kind: 'admitted' as const, instanceId });
        });
    }

    private durableOwnedUnitCount(context: CBTForceMutation): number {
        return context.previous?.units.length ?? 0;
    }

    private hasOwnedInstanceId(instanceId: string): boolean {
        return this.unitStore.instanceIds().some(id => id === instanceId)
            || this.cbtForceV2MemberInstanceIds().some(id => id === instanceId);
    }

    protected override getCBTEncounterStateForPersistence(): SerializedCBTEncounterStateV2 {
        if (!this.unitStore.c3.validateConfiguredNetworks(this.c3Encounter.networks)) {
            throw new Error('Cannot persist non-canonical C3 networks');
        }
        return encodeCBTEncounterStateV2(this.c3Encounter);
    }

    /** Read-only evidence; no runtime object or mutation API escapes this owner. */
    public getRuntimeInstanceIds(): readonly string[] {
        return this.unitStore.instanceIds();
    }

    public getUnitDestroyed(instanceId: string): boolean | null {
        return this.unitStore.unitDestroyed(instanceId);
    }

    public getUnitCrewAssignment(instanceId: string): CrewAssignment | null {
        return this.unitStore.unitCrewAssignment(instanceId);
    }

    public getUnitConditions(instanceId: string): readonly UnitConditionKey[] | null {
        return this.unitStore.unitConditions(instanceId);
    }

    public getUnitAdjustedBattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.adjusted ?? null;
    }

    public getUnitPristineAdjustedBattleValue(instanceId: string): number | null {
        return this.pristineAdjustedBattleValues().get(instanceId)?.adjusted ?? null;
    }

    public getUnitAdjustedPreSkillBattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.adjustedPreSkill ?? null;
    }

    public getUnitPristineAdjustedPreSkillBattleValue(instanceId: string): number | null {
        return this.pristineAdjustedBattleValues().get(instanceId)?.adjustedPreSkill ?? null;
    }

    /** Canonical formula projected against a prospective C3 graph; no state is retained. */
    public previewAdjustedBattleValues(
        networks: readonly EncounterNetwork[],
    ): ReadonlyMap<string, CBTForceBattleValueBreakdown> {
        return this.calculateAdjustedBattleValues(networks, 'damaged');
    }

    public getUnitCurrentBaseBattleValue(instanceId: string): number | null {
        return this.unitStore.unitCurrentBaseBattleValue(instanceId);
    }

    public getUnitTagBattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.tag ?? null;
    }

    public getUnitC3BattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.c3 ?? null;
    }

    public getUnitExternalStoresBattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.externalStores ?? null;
    }

    public getUnitSkillBattleValue(instanceId: string): number | null {
        return this.adjustedBattleValues().get(instanceId)?.skills ?? null;
    }

    public getUnitPristineBattleValue(instanceId: string): number | null {
        return this.unitStore.unitPristineBattleValue(instanceId);
    }

    public isUnitCommander(instanceId: string): boolean {
        const roster = this.queryCanonicalRoster();
        return roster.kind === 'available'
            && roster.snapshot.members.some(member =>
                member.instanceId === instanceId && member.commander === true);
    }

    public getUnitSnapshot(instanceId: string): CBTUnitSnapshot | null {
        return this.unitStore.unitSnapshot(instanceId);
    }

    /** Immutable custom source metadata; does not copy native bytes or capture runtime state. */
    public getUnitCustomSource(instanceId: string) {
        return this.unitStore.cbtUnit(instanceId)?.getCustomSource();
    }

    public getUnitUuid(instanceId: string): UnitUuid | null {
        return this.unitStore.cbtUnit(instanceId)?.uuid ?? null;
    }

    /** Total entity + runtime record-sheet projection; no SVG participates. */
    public getMekRecordSheetSnapshot(instanceId: string, pristine = false): MekRecordSheetSnapshot | null {
        const unit = this.getUnitSnapshot(instanceId);
        if (!unit || !hasMekRuntime(unit)) return null;
        const runtime = this.mekRuntime(unit, pristine);
        if (!runtime) return null;
        const { state, query } = runtime;
        const registry = this.queryInventoryControlTargetRegistry();
        const adjustedBattleValue = pristine
            ? this.getUnitPristineAdjustedBattleValue(instanceId)
            : this.getUnitAdjustedBattleValue(instanceId);
        const member = this.memberRegistry.member(instanceId);
        const pristineBattleValue = member?.pristineBattleValue() ?? this.getUnitPristineBattleValue(instanceId);
        const battleValue = Object.freeze({
            pristine: pristineBattleValue,
            current: pristine ? pristineBattleValue
                : member?.currentBaseBattleValue() ?? this.getUnitCurrentBaseBattleValue(instanceId),
            adjusted: adjustedBattleValue,
        });
        return Object.freeze({ ...projectMekRecordSheet(
            unit.entity,
            unit.index,
            unit.ruleset,
            state,
            query,
            registry,
            battleValue,
            this.currentEndTurnCalculatesHeat(),
            this.optionalRules(),
        ), editContext: pristine ? Object.freeze({ ...unit.editContext, state }) : unit.editContext });
    }

    /** Small Entity + runtime projection for force-card condition badges. */
    public getMekUnitStatusSnapshot(instanceId: string): MekUnitStatusSnapshot | null {
        const unit = this.getUnitSnapshot(instanceId);
        return unit && hasMekRuntime(unit)
            ? projectMekUnitStatus(unit.index, unit.state, unit.query)
            : null;
    }

    /** Total non-Mek Entity + sparse-runtime record-sheet projection; no SVG participates. */
    public getNonMekRecordSheetSnapshot(instanceId: string, pristine = false): NonMekRecordSheetSnapshot | null {
        const unit = this.getUnitSnapshot(instanceId);
        if (!unit || !hasNonMekRuntime(unit)) return null;
        const runtime = this.nonMekRuntime(unit, pristine);
        if (!runtime) return null;
        const { state, query } = runtime;
        const adjustedBattleValue = pristine
            ? this.getUnitPristineAdjustedBattleValue(instanceId)
            : this.getUnitAdjustedBattleValue(instanceId);
        const pristineBattleValue = this.getUnitPristineBattleValue(instanceId);
        if (adjustedBattleValue === null || pristineBattleValue === null) {
            throw new Error(`Non-Mek runtime ${instanceId} has no battle-value projection`);
        }
        return Object.freeze({ ...projectNonMekRecordSheet(
            unit.entity,
            unit.index,
            state,
            unit.ruleset,
            query,
            adjustedBattleValue,
            pristineBattleValue,
            this.currentEndTurnCalculatesHeat(),
            this.currentTurnTracked(),
        ), editContext: pristine ? Object.freeze({ ...unit.editContext, state }) : unit.editContext });
    }

    /**
     * Entity + runtime equipment projection; no summary, SVG, mount, or runtime owner escapes. `pristine` projects the
     * unit as a clean record sheet shows it.
     */
    public getEquipmentPanelSnapshot(
        instanceId: string,
        pristine = false,
    ): EquipmentPanelSnapshot | null {
        const registry = this.queryInventoryControlTargetRegistry();
        const unit = this.getUnitSnapshot(instanceId);
        if (!unit) return null;
        if (hasMekRuntime(unit)) {
            const runtime = this.mekRuntime(unit, pristine);
            return runtime && projectMekEquipmentPanel(
                unit.entity,
                unit.index,
                unit.ruleset,
                runtime.query,
                registry,
                this.optionalRules(),
            );
        }
        if (!hasNonMekRuntime(unit)) return null;
        const runtime = this.nonMekRuntime(unit, pristine);
        return runtime && projectNonMekEquipmentPanel(
            unit.entity,
            unit.index,
            unit.ruleset,
            runtime.state,
            runtime.query,
            registry,
            this.optionalRules(),
        );
    }

    /**
     * A Mek's state and query; `pristine` gives the Mek as built, for clean sheets and their equipment panel: intact
     * mechanics reprojected (resetting sheet fields leaves damage-derived values behind), full ammo bins, rows in order.
     */
    private mekRuntime(unit: CBTMekUnitSnapshot, pristine: boolean) {
        const owned = this.unitStore.mekUnit(unit.instanceId);
        if (!owned) return null;
        if (!pristine) return { state: unit.state, query: unit.query };
        const state = freezeRuntimeState({
            ...createPristineMekState(),
            ammo: new Map([...unit.state.ammo].map(([id, ammo]) => [id, { ...ammo, shotsSpent: 0 }])),
            equipmentRowOrder: unit.state.equipmentRowOrder,
        });
        return { state, query: queryMekRuntime(owned.mechanics(), state) };
    }

    /** A non-Mek's state and query; `pristine` gives it as built, as `mekRuntime` does a Mek. */
    private nonMekRuntime(unit: CBTNonMekUnitSnapshot, pristine: boolean) {
        const owned = this.unitStore.nonMekUnit(unit.instanceId);
        if (!owned) return null;
        if (!pristine) return { state: unit.state, query: owned.query() };
        const state = freezeNonMekUnitState({
            ...createPristineNonMekUnitState(unit.entity),
            ammo: new Map([...unit.state.ammo].map(([id, ammo]) => [id, { ...ammo, shotsSpent: 0 }])),
            equipmentRowOrder: unit.state.equipmentRowOrder,
        });
        return { state, query: queryNonMekRuntime(owned.mechanics(), state) };
    }

    /** Entity + runtime turn projection; the legacy TurnState and sheet DOM are not inputs. */
    public getMekTurnPanelSnapshot(instanceId: string): MekTurnPanelSnapshot | null {
        const unit = this.getUnitSnapshot(instanceId);
        return unit && hasMekRuntime(unit) ? projectMekTurnPanel(
            unit.entity,
            unit.index,
            unit.ruleset,
            unit.query,
        ) : null;
    }

    public getRuntimeUndoState(): Readonly<{ readonly canUndo: boolean; readonly canRedo: boolean }> {
        return this.session.undoState();
    }

    public getRuntimeHistory() {
        return this.session.history();
    }

    public hasRuntimeHistoryForUnitTurn(instanceId: string, turn: number): boolean {
        return this.getRuntimeHistory().some(row => row.event.turn === turn
            && runtimeHistoryMessageUnitId(row.event.message) === instanceId);
    }

    public runtimeHistoryUnitLabel(instanceId: string): string {
        const unit = this.unitStore.cbtUnit(instanceId);
        return unit ? unit.getUnit().displayName() || unit.instanceId : instanceId;
    }

    public runtimeHistoryTargetLabel(
        instanceId: string,
        kind: RuntimeHistoryTargetKind,
        targetId: string,
    ): string {
        const unit = this.unitStore.cbtUnit(instanceId);
        return unit ? historyTargetLabel(unit, kind, targetId) : targetId;
    }

    public runtimeHistoryCrewLabel(instanceId: string, occurrence: number): string {
        const unit = this.unitStore.cbtUnit(instanceId);
        return unit ? historyCrewLabel(unit, occurrence) : `Crew ${occurrence + 1}`;
    }

    public runtimeHistoryAmmoLabel(instanceId: string, munitionKey: string): string {
        const unit = this.unitStore.cbtUnit(instanceId);
        return unit?.getUnit().getEquipmentRegistry().findEquipment(munitionKey)?.name ?? munitionKey;
    }

    public undoRuntimeCommand(): Promise<RuntimeUndoCommandResult> {
        return this.restoreRuntimeCommand('undo');
    }

    public redoRuntimeCommand(): Promise<RuntimeUndoCommandResult> {
        return this.restoreRuntimeCommand('redo');
    }

    /**
     * Starts the game over: every unit returns to turn 1 Movement (`reset-turn-state`) and the log,
     * undo and redo start empty, so nothing before the restart can be undone. Committed damage stays.
     */
    public restartGame(): Promise<boolean> {
        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) return false;
            const context = this.beginCBTForceMutation();
            const current = context.previous;
            if (!current) return false;
            // Live units serialize on the next save; the envelope carries the cleared durable log.
            const envelope = await validateSerializedCBTForceV2({
                ...current,
                forceRevision: nextForceRevision(current.forceRevision),
                history: emptyRuntimeHistory(),
                ...(context.typedEncounterState === undefined ? {} : { encounter: context.typedEncounterState }),
            });
            const instanceIds = current.units.map(entry => entry.instanceId);
            for (const instanceId of instanceIds) {
                this.unitStore.dispatchUnitCommand(instanceId, { type: 'reset-turn-state' }, false);
            }
            this.commitCBTForceMutation(
                context,
                Object.freeze({ envelope, reused: false }),
                () => this.unitStore.replace(envelope, new Map()),
            );
            this.session.resetRuntime();
            this.emitChangedFromReservedIntent(instanceIds);
            return true;
        });
    }

    private restoreRuntimeCommand(
        direction: 'undo' | 'redo',
    ): Promise<RuntimeUndoCommandResult> {
        return this.enqueueCBTMutation(async () => {
            if (this.readOnly()) return rejectedRuntimeUndoCommand('READ_ONLY');
            const context = this.beginCBTForceMutation();
            const current = context.previous;
            if (!current) return rejectedRuntimeUndoCommand('EMPTY');
            const move = this.session.prepare(direction);
            if (!move) return rejectedRuntimeUndoCommand('EMPTY');
            const checkpoint = this.session.preserveCurrentOperationalState(move.checkpoint);
            const personnel = checkpoint.personnel && move.entry.before.personnel && move.entry.after.personnel
                ? restoreForcePersonnelEdit(this.personnel(), move.entry.before.personnel, move.entry.after.personnel, checkpoint.personnel)
                : undefined;

            let replacements: ReadonlyMap<string, CBTUnit>;
            try {
                replacements = await this.unitStore.buildRuntimeCommandCandidates(checkpoint);
            } catch {
                return rejectedRuntimeUndoCommand('RESTORE_FAILED');
            }

            let envelope: SerializedCBTForceV2;
            try {
                const units = current.units.map(entry => {
                    const ready = replacements.get(entry.instanceId)
                        ?? this.unitStore.cbtUnit(entry.instanceId);
                    if (!ready) throw new Error(`Undo restore lost runtime ${entry.instanceId}`);
                    const unit = ready.serialize();
                    return Object.freeze({
                        instanceId: entry.instanceId,
                        stateRevision: unit.stateRevision,
                        unit,
                    });
                });
                envelope = await validateSerializedCBTForceV2({
                    ...current,
                    forceRevision: nextForceRevision(current.forceRevision),
                    units,
                    ...(personnel === undefined ? {} : { roster: this.rosterWithPersonnelCommanders(current.roster, personnel) }),
                    ...(context.typedEncounterState === undefined
                        ? {}
                        : {
                            // C3 topology and layout are outside gameplay undo.
                            // Carry the live durable encounter state through while restoring units.
                            encounter: context.typedEncounterState,
                        }),
                });
            } catch {
                return rejectedRuntimeUndoCommand('RESTORE_FAILED');
            }

            const prepared: PreparedCBTForcePersistenceV2 = Object.freeze({ envelope, reused: false });
            this.commitCBTForceMutation(
                context,
                prepared,
                () => this.unitStore.replace(envelope, replacements, { preserveC3Session: personnel !== undefined }),
                personnel,
            );
            this.session.commit(move);
            this.emitChangedFromReservedIntent(Object.freeze([...replacements.keys()]));
            return Object.freeze({
                accepted: true,
                changed: true,
                entry: move.entry,
            });
        });
    }

    private captureRuntimeCommandMutation(
        instanceIds: readonly string[],
    ): CapturedRuntimeCommandMutation {
        return this.session.capture(instanceIds);
    }

    /** Primary runtime plus the only peers C3 reconciliation is allowed to mutate. */
    private c3RuntimeMutationScope(
        instanceId: string,
        emergencyMasterUnitIds = this.unitStore.c3.emergencyMasterUnitIds(),
    ): readonly string[] {
        return Object.freeze([
            ...new Set([instanceId, ...emergencyMasterUnitIds]),
        ]);
    }

    private recordRuntimeCommandMutation(
        captured: CapturedRuntimeCommandMutation,
        history: RuntimeHistoryInput,
        boundary?: 'phase',
    ): readonly string[] {
        return this.session.record(captured, history, boundary);
    }

    public dispatchUnitCommand(
        instanceId: string,
        command: CBTUnitCommand,
        context?: UnitEditContext,
    ): Promise<CBTForceUnitCommandResult> {
        return this.unitCommandDispatcher.dispatch(instanceId, this.turnPolicy.prepare(command), context);
    }

    private dispatchUnitCommandCore(
        instanceId: string,
        command: CBTUnitCommand,
    ): Promise<CBTForceUnitCommandResult> {
        const requested = this.getUnitSnapshot(instanceId)?.editContext;
        const captured = captureUnitCommand(command);
        return this.enqueueCBTMutation(() => {
            const ready = this.unitStore.cbtUnit(instanceId);
            const before = this.getUnitSnapshot(instanceId);
            if (!ready || !before) return Object.freeze({ accepted: true, changed: false, state: null });
            if (!requested || !isUnitEditContextCurrent(requested, before.editContext)) {
                return Object.freeze({ accepted: false, changed: false, state: ready.snapshot() });
            }
            const lock = this.turnPolicy.firingModeLockReason(before, captured);
            if (lock) return Object.freeze({ accepted: false, changed: false, state: ready.snapshot(), message: lock });
            const beforeMode = captured.type === 'set-component-mode'
                ? before.query.componentMode(captured.componentId) : undefined;
            const emergencyMasterUnitIds = this.unitStore.c3.emergencyMasterUnitIds();
            const capture = this.captureRuntimeCommandMutation(
                this.c3RuntimeMutationScope(instanceId, emergencyMasterUnitIds),
            );
            const networks = this.c3Encounter.networks;
            const c3EndTurn = captured.type === 'end-turn'
                ? this.unitStore.c3.planEmergencyMasterEndTurn(instanceId, networks) : null;
            const reduction = this.unitStore.dispatchUnitCommand(instanceId, captured, this.readOnly());
            if (!reduction.accepted) return reduction;
            const settled = this.unitStore.c3.settleEmergencyMasterEndTurn(c3EndTurn);
            const reconciled = this.unitStore.c3.reconcileEmergencyMasters(networks, emergencyMasterUnitIds);
            const toast = this.injector.get(ToastService);
            publishC3EmergencyMasterNotices(settled.notices, toast);
            publishC3EmergencyMasterNotices(reconciled.notices, toast);
            const changed = reduction.changed || settled.changedUnitIds.length > 0 || reconciled.changedUnitIds.length > 0;
            const after = this.getUnitSnapshot(instanceId)!;
            if (changed) {
                const modeChange = captured.type === 'set-component-mode'
                    ? { before: beforeMode, after: after.query.componentMode(captured.componentId) } : undefined;
                const history = unitCommandHistory(instanceId, ready, captured, before, after, modeChange);
                const boundary = hasMekRuntime(after)
                    ? mekCommandBoundary(captured, after.state) : nonMekCommandBoundary(captured);
                const changedUnitIds = this.recordRuntimeCommandMutation(capture, history, boundary);
                this.reserveForceOwnerMutationIntent();
                const previous = this.publishingUnitCommand;
                this.publishingUnitCommand = { instanceId, command: captured };
                try { this.emitChangedFromReservedIntent(changedUnitIds.length ? changedUnitIds : [instanceId]); }
                finally { this.publishingUnitCommand = previous; }
            }
            return Object.freeze({ ...reduction, changed, state: ready.snapshot() });
        });
    }

    protected override captureWholeOwnerSubclassAuthorityFence(): unknown {
        return this.unitStore.snapshot();
    }

    protected override isWholeOwnerSubclassAuthorityFenceCurrent(fence: unknown): boolean {
        return fence !== null
            && typeof fence === 'object'
            && this.unitStore.isSnapshotCurrent(
                fence as CBTUnitStoreSnapshot,
            );
    }

    public getUnitCrewProfile(instanceId: string): CrewAssignment | null {
        return this.unitStore.crewProfile(instanceId);
    }

    public override getUnitCrewPolicy(instanceId: string): UnitCrewPolicy {
        const unit = this.unitStore.cbtUnit(instanceId);
        if (!unit) return super.getUnitCrewPolicy(instanceId);
        const entity = unit.getUnit();
        const kind = unitCrewKind(entity.unitType(), entity.unitSubtype(), unit.getIndex().crewPositions.size);
        const canEdit = this.canEditPersonnel();
        const positions = kind === 'none' ? [] : [...unit.getIndex().crewPositions.values()]
            .sort((left, right) => left.occurrence - right.occurrence)
            .map(position => ({ positionId: position.id as string,
                label: kind === 'integrated' ? 'Squad' : isMekEntity(entity)
                    ? COCKPIT_CREW_ROLES[entity.mountedCockpit().crewType][position.occurrence]
                    : 'Crew ' + (position.occurrence + 1) }));
        return { kind, positions, canEdit, ...(!canEdit ? { reason: 'This force is read-only or no longer active.' } : {}) };
    }

    /** Existing profile editors use the same atomic personnel transaction as assignment commands. */
    public async replaceUnitCrewProfile(
        instanceId: string,
        positions: readonly CrewAssignmentPosition[],
        context = this.getUnitSnapshot(instanceId)?.editContext,
    ): Promise<CrewAssignment | null> {
        const captured = structuredClone(positions);
        const accepted = await this.applyPersonnelEdit(before => {
            const unit = this.unitStore.cbtUnit(instanceId);
            const current = this.getUnitSnapshot(instanceId)?.editContext;
            if (!unit || !context || !current || !isUnitEditContextCurrent(context, current)) return null;
            const policy = this.getUnitCrewPolicy(instanceId);
            const profile = canonicalizeCrewAssignment(unit.getIndex().crewPositions, { positions: captured });
            const previous = unit.getCrewAssignment();
            if (jsonValuesEqual(previous, profile)) return before;
            if (policy.kind === 'none' || (policy.kind === 'integrated'
                && !jsonValuesEqual(profile.positions.map(position => position.positionId), previous.positions.map(position => position.positionId)))) return null;
            const retained = new Set(profile.positions.map(position => position.positionId as string));
            let next: ForcePersonnelSnapshot = { people: before.people, assignments: before.assignments.filter(assignment =>
                assignment.unitId !== instanceId || retained.has(assignment.positionId)) };
            for (const position of profile.positions) {
                const assigned = assignedForcePerson(next, instanceId, position.positionId);
                const patch = { name: position.name, gunnery: position.gunnery, piloting: position.piloting,
                    aeroGunnery: position.aeroGunnery, aeroPiloting: position.aeroPiloting };
                if (assigned) next = updateForcePerson(next, assigned.id, patch);
                else {
                    const person = createForcePerson(patch);
                    next = assignForcePerson(addForcePerson(next, person), instanceId, position.positionId, person.id);
                }
            }
            return next;
        });
        return accepted ? this.getUnitCrewProfile(instanceId) : null;
    }

    /** Every affected runtime is prepared first; the roster, people, health, and undo checkpoint commit together. */
    protected override applyPersonnelEdit(edit: (before: ForcePersonnelSnapshot) => ForcePersonnelSnapshot | null): Promise<boolean> {
        return this.enqueueCBTMutation(async () => {
            if (!this.canEditPersonnel()) return false;
            const before = this.personnel();
            let next: ForcePersonnelSnapshot | null;
            try { next = edit(before); } catch { return false; }
            if (next === null) return false;
            if (next === before || jsonValuesEqual(next, before)) return true;
            next = this.reconcilePersonnelCommanders(before, next);
            const affected = affectedPersonnelUnitIds(before, next);
            if (!affected.size) {
                this.reserveForceOwnerMutationIntent();
                this.commitUnassignedPersonnelEdit(next);
                this.emitChangedFromReservedIntent();
                return true;
            }
            const instanceIds = [...affected];
            const fence = this.unitStore.snapshot();
            const generation = this.captureForceOwnerGeneration();
            const capture = this.session.capture(instanceIds, before);
            const healthByPerson = new Map<string, CrewMemberRuntimeState>();
            for (const assignment of before.assignments) {
                if (!affected.has(assignment.unitId)) continue;
                const unit = this.unitStore.cbtUnit(assignment.unitId);
                if (!unit) return false;
                const health = unit.captureRuntime().query.crewState(asCrewPositionId(assignment.positionId)).toRuntimeState();
                healthByPerson.set(assignment.personId, health);
            }
            const plan = planPersonnelCrewEdits(next, instanceIds, healthByPerson);
            try {
                const candidates = await this.unitStore.buildCrewCandidates(plan.edits);
                if (!this.canEditPersonnel() || !this.isForceOwnerGenerationCurrent(generation)
                    || !this.unitStore.isSnapshotCurrent(fence) || this.personnel() !== before) return false;
                const envelope = this.unitStore.envelope()!;
                const serialized = new Map([...candidates].map(([id, unit]) => [id, unit.serialize()]));
                const updated: SerializedCBTForceV2 = Object.freeze({ ...envelope,
                    forceRevision: nextForceRevision(envelope.forceRevision),
                    roster: this.rosterWithPersonnelCommanders(envelope.roster, plan.personnel),
                    units: Object.freeze(envelope.units.map(entry => {
                        const unit = serialized.get(entry.instanceId);
                        return unit ? Object.freeze({ ...entry, unit, stateRevision: unit.stateRevision }) : entry;
                    })),
                });
                const history = instanceIds.flatMap(id => crewProfileHistory(id, candidates.get(id)!,
                    this.unitStore.crewProfile(id)!, candidates.get(id)!.getCrewAssignment()));
                this.reserveForceOwnerMutationIntent();
                this.unitStore.replace(updated, candidates, { preserveC3Session: true });
                this.installPersonnel(plan.personnel);
                const changed = this.session.record(capture, history, undefined, this.personnel());
                this.emitChangedFromReservedIntent(changed.length ? changed : instanceIds);
                return true;
            } catch { return false; }
        });
    }

    public getAttackerTargeting(
        instanceId: string,
    ): AttackerTargetingSnapshot | null {
        return this.unitStore.attackerTargetingSnapshot(
            instanceId,
            this.queryInventoryControlTargetRegistry(),
        );
    }

    public getC3State(instanceId: string): C3State {
        this.memberRegistry.dependOnOperationalC3Inputs();
        return this.unitStore.c3.state(instanceId, this.c3Encounter.networks);
    }

    /** The attacker facts every target number for this unit's weapons shares; pass the unit's panel when at hand. */
    public getWeaponAttackContext(
        instanceId: string,
        panel = this.getEquipmentPanelSnapshot(instanceId),
    ): WeaponAttackContext | null {
        const unit = this.getUnitSnapshot(instanceId);
        if (!unit || !panel) return null;
        const mek = hasMekRuntime(unit) ? unit : null;
        const nonMek = hasNonMekRuntime(unit) ? unit : null;
        const movementMode: MotiveModes | null = mek
            ? mek.query.mekMovementPsrState().movement?.mode ?? null
            : nonMek?.state.turn.movement?.mode ?? null;
        const airborne = mek ? mek.query.turnState().airborne === true : nonMek?.state.turn.airborne === true;
        const modifier = (mode: MotiveModes, isAirborne: boolean): number => mek
            ? mekAttackMovementModifier(mode as MekMovementModeV2, isAirborne, mek.query.conversionMode())
            : nonMekAttackMovementModifier(unit.entity, mode);
        const facts = motiveModeFactsForEntity(unit.entity);
        const movementModifier = movementMode === null ? 0 : modifier(movementMode, airborne);
        const attackModifierBreakdown: readonly UnitModifierBreakdownEntry[] = Object.freeze(movementModifier === 0
            ? []
            : [Object.freeze({
                label: getMotiveModeLabel(movementMode!, facts, airborne),
                modifier: movementModifier,
                priority: ATTACK_MOVEMENT_MODIFIER_BREAKDOWN_PRIORITY,
            })]);
        // Without declared movement the shown numbers miss a modifier whenever the unit could have moved with one.
        const airborneStates = (mek ? canChangeAirborneGround(facts) : canSwitchNonMekAirGroundState(unit.entity))
            ? [false, true]
            : [airborne];
        const c3 = this.getC3State(instanceId);
        return Object.freeze({
            gunnery: panel.crew.gunnery,
            pilotingSkill: panel.crew.piloting,
            movementMode,
            attackModifierBreakdown,
            missingMovementModifier: movementMode === null && airborneStates.some(isAirborne =>
                getMotiveModesByUnit(facts, isAirborne).some(mode => modifier(mode, isAirborne) !== 0)),
            allowExtremeRange: this.optionalRules().extremeRange === true,
            c3Available: c3 !== 'none',
            c3DegradationSource: c3 === 'degraded' ? 'unit' : 'none',
        });
    }

    public isC3EndpointOperational(instanceId: string, componentId: ComponentId): boolean {
        return this.unitStore.c3.isEndpointOperational(instanceId, componentId);
    }

    public async dispatchAttackerTargeting(
        instanceId: string,
        command: CBTUnitAttackerTargetingCommand,
        context = this.getUnitSnapshot(instanceId)?.editContext,
        registryRevision = this.queryInventoryControlTargetRegistry().revision,
    ): Promise<AttackerTargetingCommandResult> {
        const capturedCommand = structuredClone(command);
        const capturedInstanceId = instanceId;
        return this.enqueueCBTMutation(() => {
            const current = this.getUnitSnapshot(capturedInstanceId);
            const reject = (message: string) => Object.freeze({ accepted: false, changed: false, state: current?.state ?? null, message });
            if (this.readOnly()) return reject('This force is read-only.');
            if (!current) return reject('This unit is no longer in the force.');
            const lock = this.turnPolicy.targetEditLockReason(current, capturedCommand.edit);
            if (lock) return reject(lock);
            if (!context || !isUnitEditContextCurrent(context, current.editContext)) return reject('The unit changed. Select the weapon or target again.');
            if (registryRevision !== this.queryInventoryControlTargetRegistry().revision) return reject('The target list changed. Select the target again.');
            const result = this.unitStore.dispatchAttackerTargeting(
                capturedInstanceId,
                capturedCommand,
                this.queryInventoryControlTargetRegistry(),
                this.c3Encounter.networks,
                this.readOnly(),
            );
            if (result.accepted && result.changed) this.publishSession([capturedInstanceId]);
            return result;
        });
    }

    /** Presentation-only row order; intentionally excluded from gameplay undo/history. */
    public async dispatchEquipmentRowOrder(
        instanceId: string,
        command: Readonly<{
            readonly group: EquipmentRowOrderGroup;
            readonly permutation: readonly number[];
        }>,
    ): Promise<AttackerTargetingCommandResult> {
        const capturedInstanceId = instanceId;
        const captured = Object.freeze({
            group: command.group,
            permutation: Object.freeze([...command.permutation]),
        });
        return this.enqueueCBTMutation(() => {
            const snapshot = this.getEquipmentPanelSnapshot(capturedInstanceId);
            if (!snapshot) {
                return Object.freeze({
                    accepted: true,
                    changed: false,
                    state: null,
                });
            }
            const rowCount = captured.group === 'ranged'
                ? snapshot.components.filter(row => row.weapon !== undefined).length
                : snapshot.physicalAttacks.length;
            const result = this.unitStore.dispatchEquipmentRowOrder(
                capturedInstanceId,
                captured.group,
                captured.permutation,
                rowCount,
                this.readOnly(),
            );
            if (result.accepted && result.changed) {
                this.reserveForceOwnerMutationIntent();
                this.emitChangedFromReservedIntent([capturedInstanceId]);
            }
            return result;
        });
    }

    public async fireSelectedWeapons(
        instanceId: string,
        command: CBTUnitSelectedWeaponFireCommand,
        context = this.getUnitSnapshot(instanceId)?.editContext,
    ): Promise<SelectedWeaponFireCommandResult> {
        const capturedCommand = structuredClone(command);
        const capturedInstanceId = instanceId;
        const registryRevision = this.queryInventoryControlTargetRegistry().revision;
        const networks = this.c3Encounter.networks;
        return this.enqueueCBTMutation(() => {
            const current = this.getUnitSnapshot(capturedInstanceId);
            if (!current || !context || !isUnitEditContextCurrent(context, current.editContext)
                || registryRevision !== this.queryInventoryControlTargetRegistry().revision
                || networks !== this.c3Encounter.networks) {
                return Object.freeze({ accepted: false, changed: false, state: current?.state ?? null, prototypeHeat: Object.freeze([]) });
            }
            const ready = this.unitStore.cbtUnit(capturedInstanceId);
            const capture = ready === null
                ? null
                : this.captureRuntimeCommandMutation([capturedInstanceId]);
            const history = ready === null
                ? Object.freeze([])
                : selectedWeaponFireHistory(capturedInstanceId, ready);
            const result = this.unitStore.dispatchSelectedWeaponFire(
                capturedInstanceId,
                capturedCommand,
                this.queryInventoryControlTargetRegistry(),
                this.c3Encounter.networks,
                this.readOnly(),
            );
            if (result.accepted && result.changed) {
                if (capture === null) throw new Error('Accepted fire command has no captured state');
                const changedUnitIds = this.recordRuntimeCommandMutation(
                    capture,
                    history,
                );
                this.reserveForceOwnerMutationIntent();
                this.emitChangedFromReservedIntent(changedUnitIds.length > 0 ? changedUnitIds : [capturedInstanceId]);
            }
            return result;
        });
    }

    /** Detached equipment rows; no runtime, facade or handler escapes. */
    public getEquipmentInteractions(
        instanceId: string,
        choiceSurface?: EquipmentInteractionQueryContext['choiceSurface'],
    ): readonly CBTEquipmentInteraction[] {
        const registry = this.injector.get(EquipmentInteractionRegistry);
        return this.unitStore.equipmentInteractions(
            instanceId,
            registry,
            this.equipmentQueryContext(choiceSurface),
            () => this.encounterSnapshot(),
            this.readOnly(),
        );
    }

    /** What equipment choices are offered under: the view asking, and the optional rules in play. */
    private equipmentQueryContext(
        choiceSurface?: EquipmentInteractionQueryContext['choiceSurface'],
    ): EquipmentInteractionQueryContext {
        return Object.freeze({
            ...(choiceSurface === undefined ? {} : { choiceSurface }),
            optionalRules: this.optionalRules(),
        });
    }

    /** The optional rules in play; none without the options service. */
    private optionalRules(): OptionalRules {
        return this.injector.get(OptionsService, null, { optional: true })?.options().CBTOptionalRules ?? {};
    }

    public async dispatchEquipmentChoice(
        command: CBTEquipmentChoiceCommand,
        context = this.getUnitSnapshot(command.instanceId)?.editContext,
    ): Promise<CBTEquipmentChoiceDispatchResult> {
        const capturedCommand = Object.freeze({ ...command });
        return this.enqueueCBTMutation(async () => {
            const selectedId = capturedCommand.instanceId;
            const current = this.getUnitSnapshot(selectedId);
            if (!current || !context || !isUnitEditContextCurrent(context, current.editContext)) {
                return Object.freeze({ accepted: false, changed: false, reason: 'OWNER_CHANGED' });
            }
            const selectedUnit = this.unitStore.cbtUnit(selectedId);
            const mutationScope = selectedUnit && isCBTMekUnit(selectedUnit)
                ? this.c3RuntimeMutationScope(selectedId)
                : Object.freeze([selectedId]);
            const capture = this.captureRuntimeCommandMutation(mutationScope);
            const beforeModes = captureMekComponentModes(this.unitStore, mutationScope);
            const executionGeneration = this.captureForceOwnerGeneration();
            const registry = this.injector.get(EquipmentInteractionRegistry);
            return this.unitStore.dispatchEquipmentChoice(
                capturedCommand,
                registry,
                this.equipmentQueryContext(),
                {
                    toastService: this.injector.get(ToastService),
                    dialogsService: this.injector.get(DialogsService),
                    configureC3Network: () => {
                        void import('../services/force-dialogs.service').then(({ ForceDialogsService }) =>
                            this.injector.get(ForceDialogsService).openC3Network(this, this.readOnly()))
                            .catch(() => this.injector.get(ToastService).showToast(
                                'Unable to open C3 network configuration',
                                'error',
                            ));
                    },
                },
                () => this.encounterSnapshot(),
                () => this.readOnly(),
                () => this.isForceOwnerGenerationCurrent(executionGeneration),
                () => {
                    const modeChanges = changedComponentModeHistory(this.unitStore, beforeModes);
                    const changedUnitIds = this.recordRuntimeCommandMutation(
                        capture,
                        modeChanges.length === 0
                            ? forceHistory(RUNTIME_HISTORY_MESSAGE.EQUIPMENT_CHANGED)
                            : modeChanges,
                    );
                    this.reserveForceOwnerMutationIntent();
                    this.emitChangedFromReservedIntent(changedUnitIds);
                },
                command => this.turnPolicy.firingModeLockReason(current, command) === undefined,
            );
        });
    }

    /** Commits the current phase for every canonical V2 unit after shared preflight. */
    /** Ends the phase of every unit, or of the listed ones, with one combined review. */
    public endPhaseForAllUnits(instanceIds?: readonly string[]): Promise<CBTForceEndTurnAllResult> {
        return this.unitCommandDispatcher.endPhaseForAll(instanceIds);
    }

    public hasPendingEndTurnForUnit(instanceId: string): boolean {
        return this.unitCommandDispatcher.hasPendingEndTurn(instanceId);
    }

    /** Runs `work` so that everything it changes on one unit is undone in a single step. */
    public async runAsOneUndoStep<T>(work: () => Promise<T>): Promise<T> {
        const mark = this.session.undoMark();
        try {
            return await work();
        } finally {
            this.session.foldSince(mark);
        }
    }

    /** Applies accepted weapon hits with the unit family's transfer, critical and crew automation. */
    public applyWeaponHits(instanceId: string, hits: WeaponHits, target: 'committed' | 'pending'): Promise<boolean> {
        return this.unitCommandDispatcher.applyWeaponHits(instanceId, hits, target);
    }

    /** Resolves badge-advertised work without committing the phase or resetting the turn. */
    public resolvePendingUnitAutomation(instanceId: string): Promise<boolean> {
        return this.unitCommandDispatcher.resolvePendingAutomation(instanceId);
    }

    /** Ends every canonical V2 turn through one owner boundary. */
    /** Ends the turn of every unit, or of the listed ones, with one combined review. */
    public endTurnForAllUnits(instanceIds?: readonly string[]): Promise<CBTForceEndTurnAllResult> {
        return this.unitCommandDispatcher.endTurnForAll(instanceIds);
    }

    private endTurnForAllUnitsCore(): Promise<CBTForceEndTurnAllResult> {
        return this.enqueueCBTMutation(() => {
            const capture = this.captureRuntimeCommandMutation(
                this.unitStore.instanceIds(),
            );
            const heatBefore = this.unitStore.instanceIds().flatMap(instanceId => {
                const heat = this.getUnitSnapshot(instanceId)?.state.heat;
                return heat ? [[instanceId, heat] as const] : [];
            });
            return this.unitStore.endTurnForAll(
                () => this.readOnly(),
                () => this.currentHeatPolicy(),
                this.c3Encounter.networks,
                this.injector.get(ToastService),
                () => {
                    // Each unit's settled heat, as one unit's End Turn logs it, then the turn ending for all.
                    const heat = heatBefore.flatMap(([instanceId, before]) => {
                        const after = this.getUnitSnapshot(instanceId)?.state.heat;
                        const event = after && endTurnHeatHistory(instanceId, before, after);
                        return event ? [event] : [];
                    });
                    const changedUnitIds = this.recordRuntimeCommandMutation(
                        capture,
                        [...heat, forceHistory(RUNTIME_HISTORY_MESSAGE.TURN_ENDED)],
                    );
                    this.reserveForceOwnerMutationIntent();
                    this.emitChangedFromReservedIntent(changedUnitIds);
                },
            );
        });
    }

    /** Without an options service (headless use), heat resolves automatically. */
    private currentHeatPolicy(): HeatAutomationPolicy {
        const options = this.injector.get(OptionsService, null, { optional: true });
        return options ? heatAutomationPolicy(options) : 'automatic';
    }

    private currentEndTurnCalculatesHeat(): boolean {
        const options = this.injector.get(OptionsService, null, { optional: true });
        return options ? endTurnCalculatesHeat(options) : true;
    }

    /** Whether phase/turn tracking is on; without an options service (headless use), turns are not tracked. */
    private currentTurnTracked(): boolean {
        return this.injector.get(OptionsService, null, { optional: true })?.options().trackPhaseAndTurn ?? false;
    }

    protected override reconcileCBTForceV2Projection(): void {
        const envelope = this.getSupportedCBTForceV2Envelope();
        if (!envelope) {
            this.groups.set([]);
            this.refreshForceMemberDependencies();
            return;
        }
        const current = new Map(this.groups().map(group => [group.id, group] as const));
        const groups = envelope.roster.groups.map(serialized => {
            const group = current.get(serialized.groupId) ?? new UnitGroup<never>(this);
            group.id = serialized.groupId;
            group.name.set(serialized.groupId === CBT_FORCE_UNASSIGNED_GROUP_ID
                ? 'Unassigned'
                : serialized.name);
            group.color = serialized.color;
            group.formationLock = serialized.formationLock;
            group.formation.set(resolveSerializedFormation(
                serialized.formationId,
                serialized.formationLock,
                this.gameSystem,
            ));
            group.formationTargetGroupId.set(serialized.formationTargetGroupId ?? null);
            group.units.set([]);
            return group;
        });
        this.groups.set(groups);
        this.refreshForceMemberDependencies();
    }

    protected override onForceChanged(changedUnitIds: readonly string[] | null): void {
        // Runtime edits publish only the changed members and the dependency domains
        // their command can affect. Unrelated base BV and C3 projections stay cold.
        const publication = this.publishingUnitCommand;
        const baseChanged = publication ? commandMayChangeBaseBattleValue(publication.command) : true;
        this.refreshForceMemberDependencies(
            changedUnitIds,
            publication ? (baseChanged ? [publication.instanceId] : []) : changedUnitIds,
            baseChanged,
            publication ? commandMayChangeOperationalC3(publication.command) : true,
        );
    }

    protected override commitUnassignedPersonnelEdit(snapshot: ForcePersonnelSnapshot): void {
        const envelope = this.unitStore.envelope();
        if (envelope) {
            this.unitStore.commit(Object.freeze({ ...envelope, forceRevision: nextForceRevision(envelope.forceRevision) }));
        }
        this.advanceForceOwnerGeneration();
        this.installPersonnel(snapshot);
    }

    protected override prepareCBTForcePersonnel(
        previous: SerializedCBTForceV2 | undefined, next: SerializedCBTForceV2,
    ): ForcePersonnelSnapshot {
        const remaining = new Set(next.units.map(entry => entry.instanceId));
        let personnel = this.personnel();
        const removed = new Set((previous?.units ?? []).filter(entry => !remaining.has(entry.instanceId)).map(entry => entry.instanceId));
        personnel = removeUnitPersonnel(personnel, removed);
        const previousEntries = new Map((previous?.units ?? []).map(entry => [entry.instanceId, entry.unit] as const));
        const profiles = new Map<string, CrewAssignment>();
        for (const entry of next.units) {
            if (previousEntries.get(entry.instanceId) !== entry.unit) continue;
            const live = this.unitStore.unitCrewAssignment(entry.instanceId);
            if (live) profiles.set(entry.instanceId, live);
        }
        return this.personnelFromProfiles(personnel, next, profiles);
    }

    private personnelFromProfiles(snapshot: ForcePersonnelSnapshot, envelope: SerializedCBTForceV2, liveProfiles?: ReadonlyMap<string, CrewAssignment>, synchronizeCommanders = true): ForcePersonnelSnapshot {
        let personnel = snapshot;
        const commanderUnits = new Set(envelope.roster.groups.flatMap(group => group.members.filter(member => member.commander).map(member => member.instanceId)));
        for (const entry of envelope.units) {
            const profiles = (liveProfiles?.get(entry.instanceId) ?? entry.unit.deployment.values.crewAssignment).positions;
            const retained = new Set(profiles.map(position => position.positionId as string));
            const assignments = personnel.assignments.filter(assignment => assignment.unitId !== entry.instanceId || retained.has(assignment.positionId));
            if (assignments.length !== personnel.assignments.length) personnel = Object.freeze({ people: personnel.people, assignments: Object.freeze(assignments) });
            for (const profile of profiles) {
                const previous = assignedForcePerson(personnel, entry.instanceId, profile.positionId);
                const patch = { name: profile.name, gunnery: profile.gunnery, piloting: profile.piloting,
                    aeroGunnery: profile.aeroGunnery, aeroPiloting: profile.aeroPiloting, health: undefined };
                if (previous) {
                    const same = (previous.name ?? '') === profile.name
                        && (previous.gunnery ?? 4) === profile.gunnery && (previous.piloting ?? 5) === profile.piloting
                        && (previous.aeroGunnery ?? 4) === (profile.aeroGunnery ?? 4)
                        && (previous.aeroPiloting ?? 5) === (profile.aeroPiloting ?? 5) && previous.health === undefined;
                    if (!same) personnel = updateForcePerson(personnel, previous.id, patch);
                } else {
                    const person = createForcePerson(patch);
                    personnel = assignForcePerson(addForcePerson(personnel, person), entry.instanceId, profile.positionId, person.id);
                }
            }
            if (!synchronizeCommanders) continue;
            const occupants = personnel.assignments.filter(assignment => assignment.unitId === entry.instanceId)
                .map(assignment => personnel.people.find(person => person.id === assignment.personId)!);
            const commander = commanderUnits.has(entry.instanceId);
            if (!commander) {
                for (const person of occupants) if (person.commander) personnel = updateForcePerson(personnel, person.id, { commander: undefined });
            } else if (!occupants.some(person => person.commander) && occupants[0]) {
                personnel = updateForcePerson(personnel, occupants[0].id, { commander: true });
            }
        }
        return personnel;
    }

    private rosterWithPersonnelCommanders(roster: SerializedCBTForceV2['roster'], personnel: ForcePersonnelSnapshot): SerializedCBTForceV2['roster'] {
        const commanders = new Set(personnel.people.filter(person => person.commander).map(person => person.id));
        const commanderUnits = new Set(personnel.assignments.filter(assignment => commanders.has(assignment.personId)).map(assignment => assignment.unitId));
        return Object.freeze({ ...roster, groups: Object.freeze(roster.groups.map(group => Object.freeze({
            ...group, members: Object.freeze(group.members.map(member => {
                const { commander: _commander, ...identity } = member;
                return Object.freeze({ ...identity, ...(commanderUnits.has(member.instanceId) ? { commander: true as const } : {}) });
            })),
        }))) });
    }

    protected override async restoreCBTForce(
        envelope: SerializedCBTForceV2,
        suppliedPersonnel?: ForcePersonnelSnapshot,
    ): Promise<RestoredCBTForce> {
        if (suppliedPersonnel !== undefined) {
            envelope = Object.freeze({ ...envelope,
                units: Object.freeze(envelope.units.map(entry => {
                    const unit = entry.unit;
                    return Object.freeze({ ...entry, unit: Object.freeze({ ...unit, deployment: Object.freeze({ ...unit.deployment,
                        values: Object.freeze({ ...unit.deployment.values, crewAssignment: forcePersonnelCrewAssignment(suppliedPersonnel, entry.instanceId) }),
                    }) }) as typeof unit });
                })),
                roster: this.rosterWithPersonnelCommanders(envelope.roster, suppliedPersonnel),
            });
        }
        const restored = await this.unitStore.restore(
            envelope,
            this.injector.get(CBTUnitService),
            await this.loadedScenarioRules(),
        );
        const unitIds = new Set(restored.envelope.units.map(entry => entry.instanceId));
        const basePersonnel = suppliedPersonnel ?? EMPTY_FORCE_PERSONNEL;
        const removed = new Set(basePersonnel.assignments.filter(assignment => !unitIds.has(assignment.unitId)).map(assignment => assignment.unitId));
        const personnel = this.personnelFromProfiles(detachForcePersonnel(basePersonnel, removed), restored.envelope, undefined, suppliedPersonnel === undefined);
        return Object.freeze({
            replacement: restored.envelope,
            install: () => {
                this.unitStore.install(restored);
                this.installPersonnel(personnel);
                this.resetRuntimeCommandSession();
            },
            ...(restored.warnings.length === 0
                ? {}
                : {
                    afterInstall: () => this.injector.get(DialogsService).showNotice(
                        restored.warnings.map(warning => `• ${warning}`).join('\n\n'),
                        'Save Loaded with Warnings',
                    ),
                }),
        });
    }

    protected override clearLoadedCBTForceV2Authority(): boolean {
        const changed = this.unitStore.instanceIds().length > 0
            || this.c3Encounter.networks.length > 0
            || this.c3Encounter.c3Positions.length > 0;
        this.unitStore.clear();
        this.session.resetRuntime();
        this.session.resetTargets();
        this.c3Encounter = emptyCBTEncounterC3Snapshot();
        return changed;
    }

    private resetRuntimeCommandSession(): void {
        this.session.resetRuntime();
    }

    protected override async prepareCBTForcePersistenceV2(input: {
        readonly forceId: string;
        readonly previous?: SerializedCBTForceV2;
        readonly typedEncounterState?: SerializedCBTEncounterStateV2;
    }): Promise<PreparedCBTForcePersistenceV2> {
        const previous = input.previous;
        let persistenceFence: CBTUnitStoreSnapshot;
        try {
            const installed = this.unitStore.envelope();
            persistenceFence = this.unitStore.snapshot();
            if (installed !== (previous ?? null)) {
                // The caller deliberately rechecks its owner pointer after this
                // asynchronous seam. Return a harmless stale candidate so that
                // it can retry with the newer runtime owner.
                const staleEnvelope = installed ?? previous;
                if (!staleEnvelope) throw new Error('The CBT authority disappeared during persistence');
                return withUnitStoreSnapshot(
                    Object.freeze({ envelope: staleEnvelope, reused: true }),
                    persistenceFence,
                );
            }
        } catch (error) {
            throw new Error(`V2_RUNTIME_SERIALIZATION_FAILED: ${errorMessage(error)}`);
        }
        if (!previous) {
            const prepared = await super.prepareCBTForcePersistenceV2(input);
            return withUnitStoreSnapshot(prepared, persistenceFence);
        }
        const liveUnits = this.unitStore.liveUnits();
        const prepared = await prepareCurrentCBTForcePersistenceV2({
            previous,
            liveUnits,
            ...(input.typedEncounterState === undefined
                ? {}
                : { encounterState: input.typedEncounterState }),
        });
        if (prepared.kind === 'read-only') {
            throw new Error(`CBT persistence remains read-only: ${prepared.code}: ${prepared.error}`);
        }
        return withUnitStoreSnapshot(prepared, persistenceFence);
    }

    protected override isPreparedCBTForcePersistenceCurrent(
        prepared: PreparedCBTForcePersistenceV2,
    ): boolean {
        const fence = (prepared as Partial<PreparedCBTForcePersistenceWithFence>).unitStoreSnapshot;
        return fence !== undefined && this.unitStore.isSnapshotCurrent(fence);
    }

    protected override commitPreparedCBTForcePersistenceV2(
        prepared: PreparedCBTForcePersistenceV2,
    ): void {
        this.unitStore.commit(prepared.envelope, this.currentScenarioRules());
    }

    private currentScenarioRules(): ScenarioRules {
        return this.unitStore.scenarioRules()
            ?? scenarioRulesFromOptions(this.injector.get(OptionsService).options());
    }

    /** `currentScenarioRules` once the saved options have loaded, so units restored early are not bound to their defaults. */
    private async loadedScenarioRules(): Promise<ScenarioRules> {
        await this.injector.get(OptionsService).ready;
        return this.currentScenarioRules();
    }

    protected override restoreCBTEncounterPersistence(state: SerializedCBTEncounterStateV2): void {
        this.c3Encounter = decodeCBTEncounterStateV2(state);
        this.session.resetTargets();
    }

    protected override installCBTEncounterPersistence(state: SerializedCBTEncounterStateV2): void {
        this.c3Encounter = decodeCBTEncounterStateV2(state);
    }

    /** Encounter-owned C3 graph; component-index arrays are never mechanics authority. */
    public c3EncounterNetworks(): readonly EncounterNetwork[] {
        return this.c3Encounter.networks;
    }

    public c3EncounterPosition(instanceId: string): Readonly<{ x: number; y: number }> | null {
        return this.c3Encounter.c3Positions
            .find(position => position.unitId === instanceId) ?? null;
    }

    /** Atomically replaces the complete encounter-owned C3 graph and visual layout. */
    public replaceC3EncounterConfigurationIfOwnerRevisionCurrent(
        revisionFence: ForceOwnerRevisionFence,
        networks: readonly EncounterNetwork[],
        positions: readonly C3UnitPosition[],
    ): boolean {
        if (this.readOnly()
            || !this.isForceOwnerRevisionFenceCurrent(revisionFence)
            || this.c3Networks().length > 0) return false;
        let detached: readonly EncounterNetwork[];
        let detachedPositions: C3UnitPosition[];
        try {
            detached = structuredClone(networks);
            detachedPositions = structuredClone(positions)
                .map(position => Object.freeze({
                    unitId: position.unitId,
                    x: Object.is(position.x, -0) ? 0 : position.x,
                    y: Object.is(position.y, -0) ? 0 : position.y,
                }))
                .sort((left, right) => left.unitId < right.unitId ? -1 : left.unitId > right.unitId ? 1 : 0);
        } catch {
            return false;
        }
        const unitIds = new Set(this.unitStore.instanceIds());
        const positionedUnitIds = new Set(detachedPositions.map(position => position.unitId));
        if (positionedUnitIds.size !== detachedPositions.length
            || detachedPositions.some(position => !unitIds.has(position.unitId)
                || !Number.isFinite(position.x)
                || !Number.isFinite(position.y))) return false;
        const current = this.c3Encounter;
        if ((jsonValuesEqual(current.networks, detached)
            && jsonValuesEqual(current.c3Positions, detachedPositions))
            || !this.unitStore.c3.validateConfiguredNetworks(detached)) return false;
        const affectedUnitIds = new Set<string>();
        for (const network of [...current.networks, ...detached]) {
            for (const endpoint of network.endpoints) affectedUnitIds.add(endpoint.instanceId);
        }
        for (const position of [...current.c3Positions, ...detachedPositions]) {
            affectedUnitIds.add(position.unitId);
        }
        const c3UnitIds = this.unitStore.c3.emergencyMasterUnitIds();
        const c3Revisions = new Map(c3UnitIds.map(instanceId => [
            instanceId,
            this.unitStore.cbtUnit(instanceId)?.revision() ?? null,
        ] as const));
        this.reserveForceOwnerMutationIntent();
        this.c3Encounter = freezeCBTEncounterC3Snapshot({ networks: detached, c3Positions: detachedPositions });
        const c3 = this.unitStore.c3.reconcileEmergencyMasters(
            this.c3Encounter.networks,
            c3UnitIds,
        );
        publishC3EmergencyMasterNotices(c3.notices, this.injector.get(ToastService));
        for (const instanceId of c3UnitIds) {
            if (this.unitStore.cbtUnit(instanceId)?.revision() !== c3Revisions.get(instanceId)) {
                affectedUnitIds.add(instanceId);
            }
        }
        this.emitChangedFromReservedIntent(Object.freeze([...affectedUnitIds]));
        return true;
    }

    /** Detached, deeply frozen compare-and-swap query. */
    public queryInventoryControlTargetRegistry(): TargetRegistrySnapshot {
        this.targetRegistryVersion();
        return this.session.targetRegistry();
    }

    /**
     * The only production target-registry write boundary. User replacement/reset
     * owns manual facts; OPFOR synchronization owns OPFOR facts. Neither authority
     * can replace facts owned by the other.
     */
    public dispatchInventoryControlTargetRegistry(
        command: TargetRegistryCommand,
        authority: CBTForceTargetRegistryAuthority = 'user',
    ): TargetRegistryCommandResult {
        const current = this.queryInventoryControlTargetRegistry();
        if (this.readOnly()) return readOnlyTargetRegistry(current);

        const authorized = authorizeCBTForceTargetRegistryCommand(current, command, authority);
        if ('accepted' in authorized) return authorized;
        const planned = reduceTargetRegistry(current, authorized);
        if (!planned.accepted || !planned.changed) return planned;
        const targetingReconciliation = this.unitStore.prepareTargetingReconciliation(planned.snapshot);
        const result = this.session.dispatchTargetRegistry(authorized);
        if (result.accepted && result.changed) {
            this.unitStore.installTargetingReconciliation(targetingReconciliation);
            this.publishSession(null);
        }
        return result;
    }

    /** Detached opponent roster across canonical V2 ownership. */
    public getInventoryControlTargetRoster(): readonly InventoryControlTargetRosterRow[] {
        const forceInstanceId = this.instanceId();
        if (!forceInstanceId) {
            throw new Error('A stable force instance ID is required to query the opponent target roster');
        }
        const mekRows = this.unitStore.targetRoster(forceInstanceId);
        const instanceIds = new Set<string>();
        const rows = [...mekRows];
        for (const row of rows) {
            if (instanceIds.has(row.instanceId)) {
                throw new Error(`Duplicate opponent target-roster instance ${row.instanceId}`);
            }
            instanceIds.add(row.instanceId);
        }
        return Object.freeze(rows);
    }

    private encounterSnapshot(): CBTEncounterSnapshot {
        const registry = this.session.targetRegistry();
        const c3 = this.c3Encounter;
        return Object.freeze({
            revision: registry.revision,
            targets: registry.targets,
            networks: c3.networks,
            c3Positions: c3.c3Positions,
        });
    }

    protected override buildCBTForcePersistenceRecord(
        metadata: SerializedForce,
        cbt: SerializedCBTForceV2,
    ): SerializedCBTForce {
        const history = this.unitStore.envelope()?.forceId === cbt.forceId
            ? this.session.serializeHistory(cbt.history)
            : cbt.history;
        return super.buildCBTForcePersistenceRecord(
            metadata,
            history === cbt.history ? cbt : Object.freeze({ ...cbt, history }),
        );
    }

    public override serialize(): SerializedForce {
        const envelope = this.getSupportedCBTForceV2Envelope();
        if (!envelope) throw new Error('Use serializeForPersistence() to initialize a new CBT V2 force');
        return this.buildCBTForcePersistenceRecord(
            this.buildCBTForceMetadataRecord(
                this.instanceId() ?? uuidv7(),
                this.timestamp ?? new Date().toISOString(),
            ),
            envelope,
        );
    }

    /** Creates an independent V2 owner while preserving the complete sparse runtime state. */
    public override async cloneForPersistence(): Promise<CBTForce> {
        let serialized: SerializedForce;
        if (this.readOnly()) {
            const previous = this.getSupportedCBTForceV2Envelope();
            if (!previous) throw new Error('CBT force clone requires a validated V2 envelope');
            const prepared = await this.prepareCBTForcePersistenceV2({
                forceId: previous.forceId,
                previous,
                typedEncounterState: this.getCBTEncounterStateForPersistence(),
            });
            serialized = Object.freeze({ ...this.serialize(), cbt: prepared.envelope });
        } else {
            serialized = await this.serializeForPersistence();
        }
        if (!serialized.cbt) throw new Error('CBT force clone requires a validated V2 envelope');

        const cbt = await remapCBTForceCloneEnvelope(serialized.cbt);
        const unitIdMap = new Map(serialized.cbt.units.map((entry, index) => [entry.instanceId, cbt.units[index]!.instanceId] as const));
        const personnel = cloneForcePersonnel(this.personnel(), unitIdMap);
        const record = this.buildCBTForcePersistenceRecord(
            Object.freeze({
                ...this.buildCBTForceMetadataRecord(cbt.forceId, new Date().toISOString()),
                personnel,
                owned: true,
            }),
            cbt,
        );
        const cloned = await CBTForce.deserialize(record, this.dataService, this.injector);
        if (!cloned.hasCBTForceV2()) {
            throw new Error('Cloned CBT V2 authority could not be installed');
        }
        return cloned;
    }

    public static async deserialize(
        data: SerializedCBTForce,
        dataService: DataService,
        injector: Injector,
    ): Promise<CBTForce> {
        const force = new CBTForce(data.name, dataService, injector);
        force.populateFromCBTForceV2(data);
        if (!await force.loadCBTForceV2Persistence(data)) {
            throw new Error('CBT force changed while it was loading');
        }
        return force;
    }

    protected override deserializeFrom(serialized: SerializedForce): Promise<CBTForce> {
        return CBTForce.deserialize(
            serialized as SerializedCBTForce,
            this.dataService, this.injector
        );
    }
}

type ReboundUnit = Readonly<{ candidate: CBTUnit; dropped: readonly string[] }>;

/**
 * Rebuilds one unit under `scenario` and names the saved state its rules could not keep: the
 * restore skips equipment state the rules lack and drops the pending piloting rolls they do not
 * raise (the others derive their targets under the new rules), and a new ruleset ends a fall paused
 * after its head hits, because the rulesets apply those pilot hits at different stages.
 */
async function rebindUnit(unit: CBTUnit, scenario: ScenarioRules): Promise<ReboundUnit> {
    if (isCBTNonMekUnit(unit)) {
        const candidate = cloneNonMekForOwner(unit, scenario);
        return Object.freeze({ candidate, dropped: droppedState(unit, candidate) });
    }
    if (!isCBTMekUnit(unit)) throw new Error(`Unknown CBT runtime family ${unit.instanceId}`);
    const candidate = await cloneMekForOwner(unit, scenario);
    const movement = candidate.query().mekMovementPsr();
    if (movement.kind === 'unsupported') throw new Error('Scenario rebinding made Mek movement unsupported');
    if (candidate.snapshot().movementPsr.movement?.mode === 'sprint') {
        if (movement.declaration?.legal !== true) {
            if (!candidate.dispatch({ type: 'clear-mek-movement' }).accepted) {
                throw new Error('Invalid restored Sprint could not be cleared');
            }
        } else if (candidate.query().turnState().spotting) {
            const turn = candidate.query().turnState();
            if (!candidate.dispatch({ type: 'replace-turn-state', turn: { ...turn, spotting: false } }).accepted) {
                throw new Error('Restored Sprint spotting could not be cleared');
            }
        }
    }
    const dropped = droppedState(unit, candidate);
    const fall = candidate.snapshot().turn.pendingFallConsequences;
    if (fall && fall.stage !== 'head-hits' && candidate.ruleset() !== unit.ruleset()) {
        if (!candidate.dispatch({ type: 'set-pending-fall-consequences', pending: null }).accepted) {
            throw new Error('An unfinished fall could not be ended');
        }
        dropped.push('the rest of an unfinished fall');
    }
    return Object.freeze({ candidate, dropped: Object.freeze(dropped) });
}

/** The equipment state, conditions and pending rolls the rebuilt unit no longer holds; equipment is named as the log names it. */
function droppedState(before: CBTUnit, after: CBTUnit): string[] {
    const was = before.snapshot();
    const now = after.snapshot();
    const componentIds = new Set<ComponentId>();
    for (const [componentId, state] of was.components) {
        if (!jsonValuesEqual(state, now.components.get(componentId))) componentIds.add(componentId);
    }
    for (const [componentId, state] of was.ammo) {
        if (!jsonValuesEqual(state, now.ammo.get(componentId))) componentIds.add(componentId);
    }
    const dropped = [...componentIds].map(componentId => historyTargetLabel(before, 'component', componentId));
    for (const condition of was.conditions) {
        if (!now.conditions.has(condition)) dropped.push(`${condition} condition`);
    }
    if (isCBTMekUnit(before) && isCBTMekUnit(after)) {
        const kept = new Set(after.snapshot().movementPsr.checks.map(check => check.checkId));
        for (const check of before.snapshot().movementPsr.checks) {
            if (check.status === 'pending' && !kept.has(check.checkId)) dropped.push(`${check.reason} piloting roll`);
        }
    }
    return dropped;
}

function directAdmissionFailure(
    reason: Extract<CBTDirectUnitAdmissionResult, { readonly kind: 'failed' }>['reason'],
    message: string,
): Extract<CBTDirectUnitAdmissionResult, { readonly kind: 'failed' }> {
    return Object.freeze({ kind: 'failed', reason, message });
}

function rejectedRosterCommand(
    reason: CBTForceRosterCommandRejection['reason'],
): CBTForceRosterCommandRejection {
    return Object.freeze({ accepted: false, changed: false, reason });
}

function rejectedUnitRepair(
    reason: Extract<CBTUnitRepairResult, { readonly accepted: false }>['reason'],
): Extract<CBTUnitRepairResult, { readonly accepted: false }> {
    return Object.freeze({ accepted: false, changed: false, reason });
}

function rejectedUnitTransfer(
    reason: Extract<CBTUnitTransferResult, { readonly accepted: false }>['reason'],
): Extract<CBTUnitTransferResult, { readonly accepted: false }> {
    return Object.freeze({ accepted: false, changed: false, reason });
}

function rejectedRuntimeUndoCommand(
    reason: NonNullable<RuntimeUndoCommandResult['reason']>,
): RuntimeUndoCommandResult {
    return Object.freeze({ accepted: false, changed: false, reason });
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
