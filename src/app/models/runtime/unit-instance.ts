// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { acknowledgeArtillery } from '../rules/artillery-flight';

import { isMekConvertedModeCondition, mekChoosesAirborne, mekConversionModes, mekConvertedModeCondition, type MekConversionMode } from '../mek-conversion-mode';
import { withAmmoConfiguration,withAmmoShotsSpent,withComponentJammed,withComponentMode,withComponentStatuses,withPendingComponentStatuses } from './component-state-change';
import { mekBoundRules } from './mek-mechanics-context-v2';
import type { BoundOptionalRules } from './bound-optional-rules';
import { mekCriticalHitApplies, type MekCriticalRollOptions } from './mek-critical-hit-v2';

import type { CBTUnitAttackerTargetingReconciliationPlan } from './attacker-targeting-state';
import type { HeatAutomationPolicy } from './cbt-unit-runtime';
import type { CBTUnitAttackerTargetingCommand,CBTUnitSelectedWeaponFireCommand } from './unit-command';

import { compareText } from '../../utils/string.util';
import { isBoobyTrapEquipment,isMobileHpgEquipment } from '../aerospace-support-equipment.model';
import { MML_INVENTORY_MODES } from '../ammo-weapon-profile.model';
import { C3EM_FRIED_SEQUENCE_VALUE } from '../c3-emergency-master.model';
import type { CBTRuleset } from '../cbt-ruleset.model';
import { ECMMode } from '../common.model';
import { CrewMember,isSparseCrewMemberState,MAX_CREW_WOUNDS,withCrewMemberState,type CrewMemberEffectiveState,type CrewStateEdit } from '../crew-member.model';
import { isDroneOperatingSystemEquipment } from '../drone-operating-system.model';
import { isEcmEquipment } from '../ecm-mode.model';
import type { ArmorFaceId,ComponentId,CrewPositionId,CriticalSlotId,LocationId } from '../entity/entity-identifiers';
import { asComponentId } from '../entity/entity-identifiers';
import type { EntityStateView } from '../entity/entity-state-view';
import { ImmutableIndex,ImmutableSet } from '../entity/immutable-collections';
import { isShieldEquipment,isSpotWelderEquipment } from '../entity/utils/physical-weapon';
import { physicalEquipmentOperatingHeatFromFlags,resolveShieldProfileFromFlags } from '../entity/utils/physical-weapon-kernel';
import type { EquipmentStatus } from '../equipment-status.model';
import { AmmoEquipment,WeaponEquipment } from '../equipment.model';
import { isGaussEquipment } from '../gauss-equipment.model';
import { canChangeAirborneGround,motiveModeFactsForEntity } from '../motiveModes.model';
import type { PrototypeLaserHeatResult } from '../prototype-laser-heat.model';
import { addOutsideHeat, MAX_OUTSIDE_HEAT_PER_TURN, outsideHeatThisTurn } from '../rules/inferno-rules';
import { getVibrobladeProfileFromFlags } from '../rules/vibroblade-rules';
import { compareTurnPositions, isMarkableTurnStep, isStoredTurnStep, TURN_STEPS } from '../rules/turn-sequence';
import { activeStealthHeatComponents,getActiveStealthTnModifiers,hasFunctionalEcmForStealth,isStealthEquipment,isStealthSystemEquipment,isSwitchableStealthEquipment,isVoidSignatureEquipment,nextStealthState,STEALTH_DISABLING_MODE,STEALTH_ENABLING_MODE,stealthStateForMode,unitHasActiveC3DisruptingStealth,unitHasActiveVoidSignature,type StealthEquipmentFacts,type StealthState } from '../stealth-equipment.model';
import type { TnStealthModifiers } from '../target-number-calculator.model';
import { conditionsCarriedIntoNextTurn,isUnitConditionKey,type UnitConditionKey } from '../unit-condition.model';
import { VIBROBLADE_ON_MODE } from '../vibroblade-mode.model';
import { attackerActionSelection,createPristineAttackerTargetingState,expireSpotterTagDesignations,reconcileAttackerTargetingState,reduceAttackerTargetingCommand,type AttackerTargetingValidationContext } from './attacker-targeting-state';
import { BOMBAST_LASER_CHARGED_STATE,BOMBAST_LASER_CHARGING_STATE,isCoreBombastLaserComponent } from './component-bombast-laser';
import { BOOBY_TRAP_ARMED_MODE,BOOBY_TRAP_DETONATED_MODE,isBoobyTrapDetonated } from './component-booby-trap';
import { isC3EmergencyMasterComponent } from './component-c3-emergency-master';
import { COOLANT_POD_ACTIVE_MODE,COOLANT_POD_READY_MODE,isCoolantPodEquipment } from './component-coolant-pod';
import { struckOutsideHeat } from '../rules/armor-damage-rules';
import { isPrototypeDoubleHeatSinkEquipment } from '../heat-equipment.model';
import { powerEffectivelyEnabled,effectiveEcmMode,electronicClaims,isBulkSwitchedPrototypeHeatSink,isEcmRuntimeMode,isNovaCewsEquipment,isPowerControlledEquipment,planElectronicModeRequest,planElectronicSettlement,settlePowerMode,type ElectronicComponentFact } from './component-electronic-suite';
import { componentEscalatingFailureDefinition,editEscalatingFailureComponentState,isBattleArmorMyomerBoosterEquipment,movementBoosterUsableWhile,settleEscalatingFailureComponentState,type ComponentEscalatingFailureDefinition } from './component-escalating-failure';
import { effectiveMachineGunArrayMode,isMachineGunArrayController,isMachineGunArrayEquipment,isMachineGunArrayLifecycleState,isMachineGunArrayTransition,machineGunArrayLifecycleState,MGA_LINKED_MODE,nextMachineGunArrayState,settledMachineGunArrayState } from './component-machine-gun-array';
import { HPG_IDLE_MODE,isMobileHpgMode,mobileHpgBlocksMovement,mobileHpgBlocksWeaponAttacks,mobileHpgMode,mobileHpgModeChangeReason,mobileHpgOperatingHeat,settleMobileHpgMode,type MobileHpgComponentFact } from './component-mobile-hpg';
import { isPpcCapacitorPair,PPC_CAPACITOR_CHARGED_STATE,PPC_CAPACITOR_CHARGING_STATE,ppcCapacitorWeaponId } from './component-ppc-capacitor';
import { rapidFireAutocannonSupportsJamming } from './component-rapid-fire-autocannon';
import { SHIELD_ACTIVE_MODE,SHIELD_INACTIVE_MODE } from './component-shield-mode';
import { assignedCrewRuntimeState,canonicalizeCrewAssignment,commitCrewDeaths,createDefaultCrewAssignment,type CrewAssignment } from './crew-assignment';
import type { TargetRegistrySnapshot } from './encounter-runtime';
import { RuntimeEquipmentStatusKernel,type RuntimeEquipmentCommittedState,type RuntimeEquipmentStatusTopology } from './equipment-status-kernel';
import { buildEquipmentStatusTopology } from './equipment-status-topology';
import { canPerformMekAction, fireConflictsWithPhysicalDeclaration, mekPhysicalAttackGeometry, proneMekCanFire } from './mek-action-availability';
import { physicalRowTargetIssue } from './equipment-panel';
import { ammoSourceFeedsWeapon,mekAmmoCapacity,mekAmmoDefaultMunitionKey,mekAmmoLoadout,mekAmmoLoadouts,weaponAcceptsAmmo,type AmmoLoadout } from './mek-ammo';
import { mekComponentModes } from './mek-component-rules';
import { GAUSS_POWERED_UP,isSparseMekGaussPowerState,nextGaussPowerState,settledGaussPowerState,type MekGaussPowerState } from './mek-gauss-power';
import { isMekLocationPhysicallyDestroyed,isMekLocationPhysicallyDestroyedFromView,mekLocationDestructionParentId } from './mek-location-state-kernel';
import type { MekShieldTrack } from './mek-shield-rules';
import { isUnitBuildingLevel,isUnitWaterDepth,unitWaterDepthNumber } from '../unit-cover.model';
import { canonicalizeMekTurnStateV2,consumeMekCriticalHit,createPristineMekTurnStateV2,MAX_MEK_TURN_NUMBER,mekTurnStatesEqualV2,type MekTurnStateV2 } from './mek-turn-state-v2';
import { applyMekWeaponFirePlanV2,mekWeaponFireRefusal,planMekWeaponFireV2,type MekWeaponFireSelectionV2 } from './mek-weapon-fire-v2';
import { C3_UNAVAILABLE_REFUSAL } from './weapon-fire-refusal';
import { freezeRuntimeState,isMekLocationConditionKey,MAX_MEK_LOCATION_CONDITION_VALUE,type BombastLaserRuntimeState,type C3EmergencyMasterOperatingTurns,type C3EmergencyMasterRuntimeState,type ComponentRuntimeState,type EscalatingFailureRuntimeState,type LocationRuntimeState,type MekLocationConditionKey,type MekShieldDamageRuntimeState,type MekUnitRuntimeState,type PendingCombatOverlay,type PpcCapacitorRuntimeState } from './runtime-state';
import type { CBTUnitCommand } from './unit-command';

import type { MekEntity } from '../entity/entities/mek/mek-entity';
import type { MekSystemType } from '../entity/types';
import { isModularArmorEquipment,MODULAR_ARMOR_POINTS_PER_MOUNT } from '../modular-armor.model';
import { missileDefenseSystems, fireMissileDefense } from './anti-missile-defense';
import { heatSinkSwitchIsImmediate,isHeatValue,sameNextHeat,settleHeatSinkSwitch,withEditedHeat,withHeatSinkSwitch,withFiredWeapons,withNextHeat,withPendingCombatDelta,withPendingHeat,type CBTUnitCommandResult,type CBTUnitQueryPort,type RuntimeStatePerspective } from './cbt-unit-runtime';
import type { MekCombatModifierProjectionResult } from './mek-combat-modifiers';
import { projectMekBlowOffV2,projectMekCriticalChanceV2,projectMekCriticalRollProfileV2,projectMekCriticalRollV2,projectPendingMekCriticalExplosionV2,type MekBlowOffPlanV2,type MekCriticalChanceProfileV2,type MekCriticalRollPlanV2,type MekCriticalRollProfileV2,type MekCriticalRuntimeViewV2,type MekEquipmentExplosionPlanV2 } from './mek-critical-hit-v2';
import { mekCriticalSlotDirectHitThreshold,mekCriticalSlotHittable,mekCriticalSlotMaximumHits } from './mek-critical-slot-rules';
import { createMekTorsoCripplingRuleCheckTokenV2,MEK_TORSO_CRIPPLING_RULE_CHECK_KEY,type MekDamageStateViewV2,type MekRuleCheckKeyV2,type MekRuleCheckStateV2 } from './mek-destruction-state-v2';
import { applyPendingMekHeatContextV2,assertMekHeatContextEntityV2,buildMekHeatKernelInputV2,canonicalizeMekHeatStateV2,createUnboundMekHeatContextV2,disableMekHeatContextV2,MAX_MEK_HEATSINKS_OFF_V2,mekHeatCapabilityV2,projectMekHeatContextV2,resolveEndTurnMekHeatContextV2,validateMekHeatContextStateV2,type MekHeatCapabilityV2,type MekHeatApplicationV2,type MekHeatKernelInputV2,type MekHeatProjectionResultV2,type MekHeatRuntimeContextV2,type MekHeatStateV2 } from './mek-heat-state-v2';
import { weaponFiredLocationIds } from './mek-kicking-leg';
import { adjustMekStandAttemptsContextV2,appendMekPhysicalAttackChecksContextV2,assertMekMechanicsContextEntityV2,createUnboundMekMechanicsContextV2,declareMekActionContextV2,declareMekMovementContextV2,prepareMekStandUpContextV2,projectMekBattleValueMovementContextV2,projectMekC3EndpointCapabilitiesV2,projectMekCombatModifiersContextV2,projectMekDestructionContextV2,projectMekMovementPsrContextV2,projectMekPhysicalAttacksContextV2,projectMekPilotChecksContextV2,projectMekShieldsContextV2,reconcileMekPilotChecksContextV2,reconcileMekRuleChecksContextV2,raiseMekJumpChecksContextV2,dismissMekPilotChecksContextV2,dropMekPilotChecksUnraisedByRulesContextV2,resolveMekPilotCheckContextV2,resolveMekRuleCheckContextV2,resolveMekStandAttemptContextV2,synthesizeCommittedMekDamagePilotChecksContextV2,type MekC3EndpointCapabilitiesResultV2,type MekDestructionProjectionResultV2,type MekMechanicsContextV2,type MekMovementRuntimeContextInputV2,type MekShieldProjectionResultV2 } from './mek-mechanics-context-v2';
import { canonicalizeMekMovementPsrStateV2,clearMekActionV2,clearMekMovementV2,createPristineMekMovementPsrStateV2,dismissMekAutomaticFallsV2,mekMovementPsrStatesEqualV2,resetMekMovementPsrPhaseV2,resetMekMovementPsrTurnV2,type MekCommittedDamageMutationV2,type MekMovementModeV2,type MekMovementPsrProjectionResultV2,type MekMovementPsrStateV2,type MekPilotCheckV2 } from './mek-movement-psr-v2';
import type { MekPhysicalAttackProjectionResultV2 } from './mek-physical-attack-v2';
import { componentLocationIds,equipmentForComponent,type MekIndexedBay,type MekIndexedCriticalSlot,type MekRuntimeIndex } from './mek-runtime-index';
import { mekWeaponCanFire,mekWeaponTargetSubject,resolveMekUnitWaterState } from './mek-targeting-rules';
import { applyWeaponTargetPolicies,reconcileWeaponTargetPolicies,type WeaponTargetSubjectResolver } from './weapon-target-policy';

export type MekHitArcV2 = 'front' | 'rear' | 'left' | 'right';

interface MekRuntimeSource {
    readonly entity: MekEntity;
    readonly index: MekRuntimeIndex;
    readonly ruleset: CBTRuleset;
    readonly statusTopology: RuntimeEquipmentStatusTopology;
    readonly crewAssignment: CrewAssignment;
    readonly rules: BoundOptionalRules;
}

export type MekUnitCommandResult = Readonly<
    CBTUnitCommandResult<MekUnitRuntimeState>
    & { readonly prototypeHeat?: readonly PrototypeLaserHeatResult[] }
>;

export type MekEquipmentRowOrderResult = CBTUnitCommandResult<MekUnitRuntimeState>;

export interface MekUnitQueryPort extends CBTUnitQueryPort {
    /** Preview forced-withdrawal fact; unsupported contexts throw instead of guessing. */
    crippled(): boolean;
    /** Current committed BV, excluding force/C3 and crew-skill adjustments. */
    mekBattleValue(): MekBattleValueProjection;
    /** Current immutable physical-attack effects; availability remains a separate pure query. */
    mekPhysicalAttacks(): MekPhysicalAttackProjectionResultV2;
    /** Current derived shield tracks from entity topology plus sparse runtime facts. */
    mekShields(perspective?: RuntimeStatePerspective): MekShieldProjectionResultV2;
    /** Current entity + sparse-runtime attack modifier breakdowns. */
    mekCombatModifiers(): MekCombatModifierProjectionResult;
    mekCriticalChance(
        locationId: LocationId,
        target: 'committed' | 'pending',
    ): MekCriticalChanceProfileV2;
    mekBlowOff(
        locationId: LocationId,
        target: 'committed' | 'pending',
    ): MekBlowOffPlanV2;
    mekCriticalRollProfile(
        locationId: LocationId,
        target: 'committed' | 'pending',
        destructionCheck?: boolean,
    ): MekCriticalRollProfileV2;
    mekCriticalRoll(
        locationId: LocationId,
        results: readonly number[],
        target: 'committed' | 'pending',
        options?: MekCriticalRollOptions,
    ): MekCriticalRollPlanV2;
    mekDestruction(): MekDestructionProjectionResultV2;
    mekRuleCheck(key: MekRuleCheckKeyV2): MekRuleCheckStateV2 | undefined;
    /** Effective location availability, including inherited torso loss or flooding. */
    locationStatus(locationId: LocationId, perspective?: RuntimeStatePerspective): EquipmentStatus;
    criticalHits(slotId: CriticalSlotId, perspective?: RuntimeStatePerspective): number;
    componentStatusAtLocation(
        componentId: ComponentId,
        locationId: LocationId,
        perspective?: RuntimeStatePerspective,
    ): EquipmentStatus;
    locationCondition(
        locationId: LocationId,
        condition: MekLocationConditionKey,
        perspective?: RuntimeStatePerspective,
    ): number;
    componentStealthState(componentId: ComponentId): StealthState;
    functionalEcmForStealth(perspective?: RuntimeStatePerspective): boolean;
    stealthTnModifiers(
        targetMoveDistance?: number,
        perspective?: RuntimeStatePerspective,
    ): TnStealthModifiers | undefined;
    c3DisruptedByStealth(perspective?: RuntimeStatePerspective): boolean;
    voidSignatureActive(perspective?: RuntimeStatePerspective): boolean;
    componentGaussPower(componentId: ComponentId): MekGaussPowerState;
    componentEscalatingFailure(componentId: ComponentId): EscalatingFailureRuntimeState | undefined;
    componentPpcCapacitor(componentId: ComponentId): PpcCapacitorRuntimeState | undefined;
    componentBombastLaser(componentId: ComponentId): BombastLaserRuntimeState | undefined;
    componentC3EmergencyMaster(componentId: ComponentId): C3EmergencyMasterRuntimeState | undefined;
    shieldDamage(
        componentId: ComponentId,
        track: MekShieldTrack,
        perspective?: RuntimeStatePerspective,
    ): number;
    modularArmorDamage(componentId: ComponentId, perspective?: RuntimeStatePerspective): number;
    modularArmorRemaining(componentId: ComponentId, perspective?: RuntimeStatePerspective): number;
    ammoLoadout(componentId: ComponentId): AmmoLoadout;
    ammoCapacity(componentId: ComponentId): number;
    heatState(): MekHeatStateV2;
    heatCapability(): MekHeatCapabilityV2;
    heatProjection(): MekHeatProjectionResultV2;
    mekMovementPsr(): MekMovementPsrProjectionResultV2;
    mekMovementPsrState(): MekMovementPsrStateV2;
    /** This phase's pilot checks with the targets they roll against (derived for pending checks). */
    mekPilotChecks(): readonly MekPilotCheckV2[];
    /** Pure preview of the exact phase-boundary reduction; never mutates runtime state. */
    previewEndPhase(): MekUnitCommandResult;
    /** The pilot checks that boundary leaves to roll, with their targets once pending damage is committed. */
    previewEndPhasePilotChecks(): readonly MekPilotCheckV2[];
    mekMovementMode():
        | { readonly kind: 'supported'; readonly mode: MekMovementModeV2 | null }
        | { readonly kind: 'unsupported' };
    /** Effective station state, including death from a destroyed cockpit or command console. */
    crewEffectiveState(positionId: CrewPositionId): CrewMemberEffectiveState;
    turnState(): MekTurnStateV2;
    /** A LAM's or QuadVee's current mode; BattleMech mode for every other Mek. */
    conversionMode(): MekConversionMode;
    linkedTarget(componentId: ComponentId): ComponentId | undefined;
    linkedSources(componentId: ComponentId): readonly ComponentId[];
    baysForMember(componentId: ComponentId): readonly MekIndexedBay[];
    baysControlledBy(componentId: ComponentId): readonly MekIndexedBay[];
    /** Entity-bound immutable C3 endpoint identities; no mounted/index projection escapes. */
    mekC3Endpoints(): MekC3EndpointCapabilitiesResultV2;
}

export type MekBattleValueProjection =
    | Readonly<{
        kind: 'complete';
        battleValue: number;
        defensive: number;
        offensive: number;
        manualBattleValue?: number;
        manualOverrideApplied: boolean;
    }>
    | Readonly<{ kind: 'unsupported'; blockers: readonly Readonly<{ reason: string }>[] }>;

export interface MekRuntimeBinding {
    readonly source: MekRuntimeSource;
    readonly heatContext: MekHeatRuntimeContextV2;
    readonly mechanicsContext: MekMechanicsContextV2;
}

/** Binds immutable mechanics and normalizes the initial snapshot once, without owning it. */
export function createMekRuntimeBinding(
    entity: MekEntity, index: MekRuntimeIndex, ruleset: CBTRuleset,
    initialState: MekUnitRuntimeState, crewAssignment?: CrewAssignment,
    heatContext: MekHeatRuntimeContextV2 = createUnboundMekHeatContextV2(),
    mechanicsContext: MekMechanicsContextV2 = createUnboundMekMechanicsContextV2(),
): Readonly<{ binding: MekRuntimeBinding; state: MekUnitRuntimeState }> {
    const assignment = canonicalizeCrewAssignment(index.crewPositions,
        crewAssignment ?? createDefaultCrewAssignment(index.crewPositions));
    const source = Object.freeze({ entity, index, ruleset, rules: mekBoundRules(mechanicsContext),
        statusTopology: buildEquipmentStatusTopology(index), crewAssignment: assignment });
    validateState(initialState, source);
    assertMekHeatContextEntityV2(heatContext, entity);
    assertMekMechanicsContextEntityV2(mechanicsContext, entity);
    const reconciled = reconcileMekDerivedState(source, initialState, mechanicsContext, initialState.stateRevision);
    const heatBlockers = validateMekHeatContextStateV2(heatContext, entity,
        buildHeatKernelInput(source, reconciled, source.statusTopology));
    const binding = Object.freeze({ source, mechanicsContext,
        heatContext: heatContext.kind === 'supported' && heatBlockers.length > 0
            ? disableMekHeatContextV2(heatContext, heatBlockers) : heatContext });
    const state = freezeRuntimeState({ ...reconciled,
        crew: assignedCrewRuntimeState(reconciled.crew, assignment) });
    return Object.freeze({ binding, state });
}

/** Drops the pending pilot checks the rules the unit is bound to raise no roll for (see the PSR ledger). */
export function dropMekPilotChecksUnraisedByRules(
    binding: MekRuntimeBinding,
    state: MekUnitRuntimeState,
    crewAssignment: CrewAssignment,
): MekUnitRuntimeState {
    const input = createMovementRuntimeInput(binding.source, state, binding.source.statusTopology, crewAssignment,
        binding.mechanicsContext);
    if (!input) return state;
    const movementPsr = dropMekPilotChecksUnraisedByRulesContextV2(
        binding.mechanicsContext,
        requireCanonicalMek(binding.source),
        input,
        state.movementPsr,
    );
    return movementPsr === state.movementPsr ? state : freezeRuntimeState({ ...state, movementPsr });
}

export function queryMekRuntime(binding: MekRuntimeBinding, state: MekUnitRuntimeState): MekUnitQueryPort {
    return new MekRuntimeQuery(binding, state).query();
}

export function reduceMekRuntime(binding: MekRuntimeBinding, state: MekUnitRuntimeState,
    command: CBTUnitCommand): MekUnitCommandResult {
    return reduce(binding.source, binding.source.index, state, command, queryMekRuntime(binding, state),
        binding.source.statusTopology, binding.heatContext, binding.mechanicsContext);
}

export function reduceMekAttackerTargeting(binding: MekRuntimeBinding, state: MekUnitRuntimeState,
    command: CBTUnitAttackerTargetingCommand, registry: TargetRegistrySnapshot,
    forceReadOnly: boolean): MekUnitCommandResult {
    return reduceAttackerTargeting(binding.source, binding.source.index, state, command, registry,
        forceReadOnly, queryMekRuntime(binding, state), binding.source.statusTopology);
}

export function reduceMekSelectedWeaponFire(binding: MekRuntimeBinding, state: MekUnitRuntimeState,
    command: CBTUnitSelectedWeaponFireCommand, registry: TargetRegistrySnapshot,
    forceReadOnly: boolean, c3Available: boolean): MekUnitCommandResult {
    return reduceSelectedWeaponFire(binding.source, binding.source.index, state, command, registry,
        forceReadOnly, c3Available, queryMekRuntime(binding, state), binding.source.statusTopology,
        binding.heatContext, binding.mechanicsContext);
}

export function planMekAttackerTargetingReconciliation(binding: MekRuntimeBinding,
    state: MekUnitRuntimeState, registry: TargetRegistrySnapshot): CBTUnitAttackerTargetingReconciliationPlan | null {
    const context = buildAttackerTargetingContext(binding.source, binding.source.index, state, registry, false);
    const planned = reconcileAttackerTargetingState(state.attackerTargeting, context);
    if (!planned.accepted) throw new Error('Attacker targeting reconciliation failed: ' + planned.reason);
    const nextTargeting = reconcileWeaponTargetPolicies(planned.state, registry, binding.source.ruleset,
        mekWeaponTargetSubjects(binding.source, binding.source.index, queryMekRuntime(binding, state)));
    return planned.changed || nextTargeting !== planned.state ? Object.freeze({ nextTargeting }) : null;
}

/** Disposable query projection captured against one immutable snapshot; never a runtime owner. */
class MekRuntimeQuery {
    readonly #source: MekRuntimeSource;
    readonly #heatContext: MekHeatRuntimeContextV2;
    readonly #mechanicsContext: MekMechanicsContextV2;
    readonly #state: MekUnitRuntimeState;
    #queryCache: Readonly<{ state: MekUnitRuntimeState; query: MekUnitQueryPort }> | undefined;

    constructor(binding: MekRuntimeBinding, state: MekUnitRuntimeState) {
        this.#source = binding.source;
        this.#heatContext = binding.heatContext;
        this.#mechanicsContext = binding.mechanicsContext;
        this.#state = state;
    }

    public query(): MekUnitQueryPort {
        const state = this.#state;
        if (this.#queryCache?.state === state) return this.#queryCache.query;
        const unit = this.#source;
        const statusTopology = this.#source.statusTopology;
        let committedStatus: RuntimeEquipmentStatusKernel | undefined;
        let previewStatus: RuntimeEquipmentStatusKernel | undefined;
        const createStatusKernel = (perspective: RuntimeStatePerspective): RuntimeEquipmentStatusKernel =>
            new RuntimeEquipmentStatusKernel(
                statusTopology,
                statusState(unit, state, perspective),
                { rules: unit.ruleset, family: 'mek' },
            );
        // One query captures one immutable state revision. Build each perspective's
        // shared rules context once instead of rebuilding and revalidating it for
        // every component, slot, and location lookup in the same projection.
        const statusKernel = (perspective: RuntimeStatePerspective): RuntimeEquipmentStatusKernel => {
            if (perspective === 'committed') {
                return committedStatus ??= createStatusKernel(perspective);
            }
            return previewStatus ??= createStatusKernel(perspective);
        };
        let destructionProjection: MekDestructionProjectionResultV2 | undefined;
        const mechanicsProjection = (): MekDestructionProjectionResultV2 =>
            destructionProjection ??= projectRuntimeMekDestruction(
                unit,
                state,
                this.#mechanicsContext,
            );
        let sharedProjectionContext: MekRuntimeProjectionContext | undefined;
        const projectionContext = (): MekRuntimeProjectionContext =>
            sharedProjectionContext ??= Object.freeze({
                committedStatus: statusKernel('committed'),
                destruction: mechanicsProjection(),
            });
        let criticalProjectionView: MekCriticalRuntimeViewV2 | undefined;
        const criticalView = (): MekCriticalRuntimeViewV2 =>
            criticalProjectionView ??= criticalRuntimeView(unit, state, statusTopology);
        let movementResult: MekMovementPsrProjectionResultV2 | undefined;
        const movementProjection = (): MekMovementPsrProjectionResultV2 =>
            movementResult ??= projectRuntimeMekMovementPsr(
                unit,
                state,
                statusTopology,
                this.#source.crewAssignment,
                this.#mechanicsContext,
                projectionContext(),
            );
        const droneOperatingSystemIds = [...unit.index.components.values()]
            .filter(component => component.kind === 'equipment'
                && isDroneOperatingSystemEquipment(component.mount.equipment))
            .map(component => component.id);
        const hasDroneOperatingSystem = droneOperatingSystemIds.length > 0;
        const hasAirGroundSelection = canChangeAirborneGround(motiveModeFactsForEntity(unit.entity))
            && mekChoosesAirborne(state.conversionMode ?? 'mek');
        const storedDisplayConditions = new ImmutableSet<UnitConditionKey>([...state.conditions].filter(condition =>
            condition !== 'airborne' && condition !== 'grounded' && condition !== 'crippled'
            && !isMekConvertedModeCondition(condition)));
        const effectiveCrewState = (positionId: CrewPositionId): CrewMemberEffectiveState => {
            const position = unit.index.crewPositions.get(positionId);
            if (!position) throw new Error(`Unknown crew position ${positionId}`);
            if (!this.#source.crewAssignment.positions.some(assigned => assigned.positionId === positionId)) return 'vacant';
            const crew = CrewMember.from(state.crew.get(positionId));
            let cockpitDestroyed = false;
            const destruction = mechanicsProjection();
            if (destruction.kind === 'supported') {
                const hasCommandConsole = this.#source.entity.mountedCockpit().hasCommandConsoleBonus;
                cockpitDestroyed = !hasCommandConsole
                    ? destruction.facts.committed.mainCockpitUnavailable
                    : position.occurrence === 0
                        ? destruction.facts.committed.mainCockpitUnavailable
                        : position.occurrence === 1
                            ? destruction.facts.committed.commandConsoleUnavailable
                            : false;
            }
            return crew.effectiveState(cockpitDestroyed);
        };
        let projectedDerivedConditions: ReadonlySet<UnitConditionKey> | undefined;
        const derivedConditions = (): ReadonlySet<UnitConditionKey> => {
            if (projectedDerivedConditions) return projectedDerivedConditions;
            const conditions = new Set<UnitConditionKey>();
            if (state.turn.spotting) conditions.add('spotting');
            if (state.conversionMode !== undefined) conditions.add(mekConvertedModeCondition(state.conversionMode));
            if (hasAirGroundSelection) {
                if (state.turn.airborne === true) conditions.add('airborne');
                else if (state.turn.airborne === false) conditions.add('grounded');
            }
            if (hasDroneOperatingSystem && droneOperatingSystemIds.every(componentId =>
                statusKernel('committed').component(componentId).status !== 'available')) {
                conditions.add('disconnected');
            }
            const positions = [...unit.index.crewPositions.values()];
            if (!hasDroneOperatingSystem
                && positions.length > 0
                && positions.every(position => {
                    const crew = effectiveCrewState(position.id);
                    return crew === 'vacant' || crew === 'dead' || crew === 'ejected';
                })) {
                conditions.add('abandoned');
            }
            const movement = movementProjection();
            if (movement.kind === 'supported' && movement.immobile) conditions.add('immobile');
            const destruction = mechanicsProjection();
            if (destruction.kind === 'supported' && destruction.facts.preview.crippled) {
                conditions.add('crippled');
            }
            if (getActiveStealthTnModifiers(
                mekStealthEffectFacts(unit, state, statusTopology, 'preview'),
                0,
                state.destroyed || state.conditions.has('shutdown'),
            ) !== undefined) {
                conditions.add('stealth');
            }
            projectedDerivedConditions = new ImmutableSet(conditions);
            return projectedDerivedConditions;
        };
        let pilotChecksResult: readonly MekPilotCheckV2[] | undefined;
        const pilotChecks = (): readonly MekPilotCheckV2[] => pilotChecksResult ??= projectRuntimeMekPilotChecks(
            unit,
            state,
            statusTopology,
            this.#source.crewAssignment,
            this.#mechanicsContext,
            projectionContext(),
        );
        let endPhaseResult: MekUnitCommandResult | undefined;
        const previewEndPhase = (): MekUnitCommandResult => endPhaseResult ??= this.preview({ type: 'end-phase' });
        const battleValueProjection = () => projectRuntimeMekBattleValue(
            unit,
            this.#source.index,
            state,
            statusTopology,
            this.#source.crewAssignment,
            this.#mechanicsContext,
            projectionContext(),
        );
        let combatModifierResult: MekCombatModifierProjectionResult | undefined;
        const combatModifierProjection = (): MekCombatModifierProjectionResult =>
            combatModifierResult ??= projectRuntimeMekCombatModifiers(
                unit,
                state,
                statusTopology,
                this.#source.crewAssignment,
                this.#mechanicsContext,
                projectionContext(),
            );
        const query: MekUnitQueryPort = Object.freeze({
            stateRevision: state.stateRevision,
            boundRules: () => unit.rules,
            hasPendingPhaseChanges: () => hasPendingMekPhaseChanges(state),
            hasPendingCombat: () => hasPending(state.pendingCombat),
            destroyed: () => {
                const projection = mechanicsProjection();
                if (projection.kind === 'unsupported') {
                    throw new Error('Mek destruction mechanics context is unsupported');
                }
                return projection.facts.committed.destroyed;
            },
            crippled: () => {
                const projection = mechanicsProjection();
                if (projection.kind === 'unsupported') {
                    throw new Error('Mek destruction mechanics context is unsupported');
                }
                return projection.facts.preview.crippled;
            },
            currentBaseBattleValue: () => {
                const projection = battleValueProjection();
                return projection.kind === 'complete' ? projection.battleValue : null;
            },
            mekBattleValue: battleValueProjection,
            mekPhysicalAttacks: () => projectRuntimeMekPhysicalAttacks(
                unit,
                state,
                statusTopology,
                this.#source.crewAssignment,
                this.#mechanicsContext,
                projectionContext(),
            ),
            mekShields: (perspective: RuntimeStatePerspective = 'committed') => projectRuntimeMekShields(
                unit,
                state,
                statusTopology,
                this.#mechanicsContext,
                perspective,
                statusKernel(perspective),
            ),
            mekCombatModifiers: combatModifierProjection,
            mekCriticalChance: (locationId: LocationId, target: 'committed' | 'pending') => projectMekCriticalChanceV2(
                unit.entity,
                unit.index,
                unit.ruleset,
                criticalView(),
                locationId,
                target,
            ),
            mekBlowOff: (locationId: LocationId, target: 'committed' | 'pending') => projectMekBlowOffV2(
                unit.index,
                criticalView(),
                locationId,
                target,
            ),
            mekCriticalRollProfile: (
                locationId: LocationId,
                target: 'committed' | 'pending',
                destructionCheck = false,
            ) => projectMekCriticalRollProfileV2(
                unit.entity,
                unit.index,
                unit.ruleset,
                criticalView(),
                locationId,
                target,
                destructionCheck,
            ),
            mekCriticalRoll: (
                locationId: LocationId,
                results: readonly number[],
                target: 'committed' | 'pending',
                options?: MekCriticalRollOptions,
            ) => projectMekCriticalRollV2(
                unit.entity,
                unit.index,
                unit.ruleset,
                criticalView(),
                locationId,
                results,
                target,
                options,
            ),
            mekDestruction: mechanicsProjection,
            mekRuleCheck: (key: MekRuleCheckKeyV2) => {
                if (key !== MEK_TORSO_CRIPPLING_RULE_CHECK_KEY) {
                    throw new Error(`Unknown Mek rule check ${String(key)}`);
                }
                const check = state.ruleChecks.get(key);
                return check === undefined ? undefined : Object.freeze({ ...check });
            },
            remainingArmor: (faceId: ArmorFaceId, perspective: RuntimeStatePerspective = 'committed') => {
                const face = unit.index.armorFaces.get(faceId);
                if (!face) throw new Error(`Unknown armor face ${faceId}`);
                return Math.max(0, face.maximumPoints - armorDamage(state, faceId, perspective));
            },
            remainingInternal: (locationId: LocationId, perspective: RuntimeStatePerspective = 'committed') => {
                const location = unit.index.locations.get(locationId);
                if (!location) throw new Error(`Unknown location ${locationId}`);
                return Math.max(0, location.internalPoints - internalDamage(state, locationId, perspective));
            },
            locationStatus: (locationId: LocationId, perspective: RuntimeStatePerspective = 'committed') => {
                if (!unit.index.locations.has(locationId)) throw new Error(`Unknown location ${locationId}`);
                return runtimeLocationStatus(unit, state, locationId, perspective);
            },
            criticalHits: (slotId: CriticalSlotId, perspective: RuntimeStatePerspective = 'committed') => {
                if (!unit.index.slots.has(slotId)) throw new Error(`Unknown critical slot ${slotId}`);
                return criticalHits(state, slotId, perspective);
            },
            componentStatus: (componentId: ComponentId, perspective: RuntimeStatePerspective = 'committed') => {
                const kernel = statusKernel(perspective);
                const status = kernel.component(componentId).status;
                return shieldAwareComponentStatus(
                    unit,
                    state,
                    statusTopology,
                    this.#mechanicsContext,
                    componentId,
                    perspective,
                    status,
                    kernel,
                );
            },
            componentStatusAtLocation: (
                componentId: ComponentId,
                locationId: LocationId,
                perspective: RuntimeStatePerspective = 'committed',
            ) => requireComponent(unit, componentId, () => {
                if (!componentLocationIds(unit.index, componentId).includes(locationId)) {
                    throw new Error(`Component ${componentId} is not installed at ${locationId}`);
                }
                const kernel = statusKernel(perspective);
                const status = kernel.componentAtLocation(componentId, locationId).status;
                return shieldAwareComponentStatus(
                    unit,
                    state,
                    statusTopology,
                    this.#mechanicsContext,
                    componentId,
                    perspective,
                    status,
                    kernel,
                );
            }),
            locationCondition: (
                locationId: LocationId,
                condition: MekLocationConditionKey,
                perspective: RuntimeStatePerspective = 'committed',
            ) => {
                if (!unit.index.locations.has(locationId)) throw new Error(`Unknown location ${locationId}`);
                if (!isMekLocationConditionKey(condition)) throw new Error(`Unknown location condition ${condition}`);
                return locationConditionValue(state, locationId, condition, perspective);
            },
            componentMode: (componentId: ComponentId) => {
                return effectiveComponentMode(unit, state, componentId);
            },
            componentStealthState: (componentId: ComponentId) => {
                return componentStealthState(unit, state, componentId);
            },
            functionalEcmForStealth: (perspective: RuntimeStatePerspective = 'preview') => {
                return hasFunctionalEcmForStealth(buildMekStealthFacts(
                    unit,
                    state,
                    statusTopology,
                    perspective,
                ));
            },
            stealthTnModifiers: (
                targetMoveDistance = 0,
                perspective: RuntimeStatePerspective = 'preview',
            ) => getActiveStealthTnModifiers(
                mekStealthEffectFacts(unit, state, statusTopology, perspective),
                targetMoveDistance,
                state.destroyed || state.conditions.has('shutdown'),
            ),
            c3DisruptedByStealth: (perspective: RuntimeStatePerspective = 'preview') => (
                unitHasActiveC3DisruptingStealth(
                    mekStealthEffectFacts(unit, state, statusTopology, perspective),
                    state.destroyed || state.conditions.has('shutdown'),
                )
            ),
            voidSignatureActive: (perspective: RuntimeStatePerspective = 'preview') => (
                unitHasActiveVoidSignature(
                    mekStealthEffectFacts(unit, state, statusTopology, perspective),
                    state.destroyed || state.conditions.has('shutdown'),
                )
            ),
            componentGaussPower: (componentId: ComponentId) => gaussPowerState(unit, state, componentId),
            componentJammed: (componentId: ComponentId) => {
                const component = unit.index.components.get(componentId);
                if (!component) throw new Error(`Unknown component ${componentId}`);
                return state.components.get(componentId)?.jammed ?? false;
            },
            componentEscalatingFailure: (componentId: ComponentId) => {
                const component = unit.index.components.get(componentId);
                if (!component) throw new Error(`Unknown component ${componentId}`);
                const lifecycle = state.components.get(componentId)?.escalatingFailure;
                return lifecycle === undefined ? undefined : Object.freeze({ ...lifecycle });
            },
            componentPpcCapacitor: (componentId: ComponentId) => {
                if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
                const lifecycle = state.components.get(componentId)?.ppcCapacitor;
                return lifecycle === undefined ? undefined : Object.freeze({ ...lifecycle });
            },
            componentBombastLaser: (componentId: ComponentId) => {
                if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
                const lifecycle = state.components.get(componentId)?.bombastLaser;
                return lifecycle === undefined ? undefined : Object.freeze({ ...lifecycle });
            },
            componentC3EmergencyMaster: (componentId: ComponentId) => {
                if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
                const lifecycle = state.components.get(componentId)?.c3EmergencyMaster;
                return lifecycle === undefined ? undefined : Object.freeze({ ...lifecycle });
            },
            shieldDamage: (
                componentId: ComponentId,
                track: MekShieldTrack,
                perspective: RuntimeStatePerspective = 'committed',
            ) => {
                requireShieldProfile(unit, componentId);
                return shieldDamage(state, componentId, track, perspective);
            },
            modularArmorDamage: (
                componentId: ComponentId,
                perspective: RuntimeStatePerspective = 'committed',
            ) => {
                requireModularArmor(unit, componentId);
                return modularArmorDamage(state, componentId, perspective);
            },
            modularArmorRemaining: (
                componentId: ComponentId,
                perspective: RuntimeStatePerspective = 'committed',
            ) => modularArmorRemaining(unit, state, componentId, perspective),
            ammoLoadout: (componentId: ComponentId) => requireAmmoLoadout(
                unit,
                componentId,
                state.ammo.get(componentId)?.munitionOverride,
            ),
            ammoCapacity: (componentId: ComponentId) => requireAmmoCapacity(
                unit,
                componentId,
                state.ammo.get(componentId)?.munitionOverride,
            ),
            remainingAmmo: (componentId: ComponentId) => {
                const ammo = state.ammo.get(componentId);
                const capacity = requireAmmoCapacity(unit, componentId, ammo?.munitionOverride);
                return capacity - (ammo?.shotsSpent ?? 0);
            },
            ammoEquipment: (componentId: ComponentId) => requireAmmoLoadout(
                unit,
                componentId,
                state.ammo.get(componentId)?.munitionOverride,
            ).equipment,
            ammoHotLoaded: (componentId: ComponentId) => unit.rules.hotLoadedAmmo
                && state.ammo.get(componentId)?.hotLoaded === true,
            heatState: () => state.heat,
            heatCapability: () => mekHeatCapabilityV2(
                this.#heatContext,
                this.#source.entity,
            ),
            heatProjection: () => projectMekHeatContextV2(
                this.#heatContext,
                this.#source.entity,
                buildHeatKernelInput(unit, state, statusTopology),
            ),
            mekMovementPsr: movementProjection,
            mekMovementPsrState: () => state.movementPsr,
            mekPilotChecks: pilotChecks,
            mekMovementMode: () => movementProjection().kind === 'unsupported'
                ? Object.freeze({ kind: 'unsupported' as const })
                : Object.freeze({ kind: 'supported' as const, mode: state.movementPsr.movement?.mode ?? null }),
            attackerTargetingState: () => state.attackerTargeting,
            equipmentRowOrder: () => state.equipmentRowOrder,
            hasCondition: (condition: UnitConditionKey) => (
                storedDisplayConditions.has(condition) || derivedConditions().has(condition)
            ),
            conditions: () => Object.freeze([
                ...new Set([
                    ...storedDisplayConditions,
                    ...derivedConditions(),
                ]),
            ].sort(compareText)),
            crewAssignment: () => this.#source.crewAssignment,
            crewEffectiveState: effectiveCrewState,
            crewState: (positionId: CrewPositionId) => {
                if (!unit.index.crewPositions.has(positionId)) {
                    throw new Error(`Unknown crew position ${positionId}`);
                }
                return this.#source.crewAssignment.positions.some(position => position.positionId === positionId)
                    ? CrewMember.from(state.crew.get(positionId))
                    : CrewMember.vacant;
            },
            turnState: () => state.turn,
            conversionMode: () => state.conversionMode ?? 'mek',
            previewEndPhase,
            previewEndPhasePilotChecks: () => {
                const preview = previewEndPhase();
                return preview.accepted && preview.state !== null
                    ? projectRuntimeMekPilotChecks(
                        unit,
                        preview.state,
                        statusTopology,
                        this.#source.crewAssignment,
                        this.#mechanicsContext,
                    )
                    : Object.freeze([]);
            },
            linkedTarget: (componentId: ComponentId) => requireComponent(unit, componentId, () =>
                unit.index.relationships.linkedTargetBySource.get(componentId)),
            linkedSources: (componentId: ComponentId) => requireComponent(unit, componentId, () =>
                unit.index.relationships.linkedSourcesByTarget.get(componentId) ?? Object.freeze([])),
            baysForMember: (componentId: ComponentId) => requireComponent(unit, componentId, () =>
                unit.index.relationships.bays.filter(bay => bay.memberIds.includes(componentId))),
            baysControlledBy: (componentId: ComponentId) => requireComponent(unit, componentId, () =>
                unit.index.relationships.bays.filter(bay => bay.controllerId === componentId)),
            mekC3Endpoints: () => projectMekC3EndpointCapabilitiesV2(
                this.#mechanicsContext,
                this.#source.entity,
            ),
        });
        this.#queryCache = Object.freeze({ state, query });
        return query;
    }

    private preview(command: CBTUnitCommand): MekUnitCommandResult {
        return reduce(
            this.#source,
            this.#source.index,
            this.#state,
            command,
            this.query(),
            this.#source.statusTopology,
            this.#heatContext,
            this.#mechanicsContext,
        );
    }

}

function reduceAttackerTargeting(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    command: CBTUnitAttackerTargetingCommand,
    registry: TargetRegistrySnapshot,
    forceReadOnly: boolean,
    runtime: MekUnitQueryPort,
    statusTopology: RuntimeEquipmentStatusTopology,
): MekUnitCommandResult {
    const selectingComponents = (command.edit.kind === 'set-component-selection'
        || command.edit.kind === 'set-component-selections')
        && command.edit.selection !== null;
    if (command.edit.kind === 'set-action-selection' && command.edit.selection !== null
        && !canPerformMekAction(unit.entity, index, runtime, command.edit.target, 'physical-attack', unit.ruleset)) {
        return unchanged(state);
    }
    const edit = command.edit;
    if (edit.kind === 'set-action-selection' && edit.selection?.kind === 'target') {
        const targetId = edit.selection.targetId;
        const defender = registry.targets.find(row => row.id === targetId);
        const local = state.attackerTargeting.targets.get(targetId);
        const { kind, hitTable, reach } = mekPhysicalAttackGeometry(index, edit.target, runtime.hasCondition('prone'), runtime.hasCondition('swarmed'));
        const movement = runtime.mekMovementPsr();
        // The same facts the panel's physical row carries, so the menu disables exactly what this rejects
        if (!defender || physicalRowTargetIssue({
            kind, hitTable, ...(reach === undefined ? {} : { reach }), ruleset: unit.ruleset,
            jumpMp: movement.kind === 'supported' ? movement.jumpMp : undefined,
            attackerWater: resolveMekUnitWaterState(unit.entity, state.turn.cover, runtime.hasCondition('prone')),
            insideBuilding: isUnitBuildingLevel(state.turn.cover),
            selection: attackerActionSelection(state.attackerTargeting, edit.target),
        }, {
            id: targetId, unitType: defender.unitType, distance: local?.distance ?? 1,
            tnCalculator: { ...defender.tnCalculator, ...local?.calculator },
        }) !== null) return unchanged(state);
    }
    if (selectingComponents && runtime.crewAssignment().positions.length === 0
        && runtime.hasCondition('abandoned')) return unchanged(state);
    if (selectingComponents
        && mobileHpgBlocksWeaponAttacks(
            buildMekMobileHpgFacts(unit, state, statusTopology, 'committed'),
        )) return unchanged(state);
    let context: AttackerTargetingValidationContext;
    try {
        context = buildAttackerTargetingContext(unit, index, state, registry, forceReadOnly);
    } catch {
        return unchanged(state);
    }
    const planned = reduceAttackerTargetingCommand(state.attackerTargeting, context, {
        expectedRegistryRevision: registry.revision,
        ...command.edit,
    });
    if (!planned.accepted) {
        return forceReadOnly ? readOnly(state) : unchanged(state);
    }
    if (!planned.changed) return unchanged(state);
    if (selectingComponents) {
        const selected = [...planned.state.components].flatMap(([id, component]) => component.selection === undefined ? [] : [id]);
        if (!proneMekCanFire(index, runtime, unit.ruleset, selected)
            || fireConflictsWithPhysicalDeclaration(index, runtime, unit.ruleset, selected)) return unchanged(state);
    }
    const nextTargeting = applyWeaponTargetPolicies(planned.state, command.edit, registry, unit.ruleset,
        mekWeaponTargetSubjects(unit, index, runtime));
    if (nextTargeting === null) return unchanged(state);
    const nextState = freezeRuntimeState({
        ...state,
        attackerTargeting: nextTargeting,
    });
    return Object.freeze({
        accepted: true,
        changed: true,
        state: nextState,
    });
}

function reduceSelectedWeaponFire(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    command: CBTUnitSelectedWeaponFireCommand,
    registry: TargetRegistrySnapshot,
    forceReadOnly: boolean,
    c3Available: boolean,
    runtime: MekUnitQueryPort,
    statusTopology: RuntimeEquipmentStatusTopology,
    heatContext: MekHeatRuntimeContextV2,
    mechanicsContext: MekMechanicsContextV2,
): MekUnitCommandResult {
    if (forceReadOnly) return readOnly(state);
    if (mobileHpgBlocksWeaponAttacks(
        buildMekMobileHpgFacts(unit, state, statusTopology, 'committed'),
    )) return unchanged(state);

    let context: AttackerTargetingValidationContext;
    try {
        context = buildAttackerTargetingContext(unit, index, state, registry, false);
    } catch {
        return unchanged(state);
    }
    const reconciled = reconcileAttackerTargetingState(state.attackerTargeting, context);
    if (!reconciled.accepted || reconciled.changed) return unchanged(state);
    const subjects = mekWeaponTargetSubjects(unit, index, runtime);
    if (reconcileWeaponTargetPolicies(state.attackerTargeting, registry, unit.ruleset, subjects)
        !== state.attackerTargeting) return unchanged(state);

    // The volley is what the equipment panel shows as about to fire: a selected weapon that cannot fire now (already
    // fired this turn, jammed) stays selected and is left out, so the player fires in steps. Under the
    // full phase system the weapons fire in their phase and a Spot Welder, a physical attack, in its own.
    const alreadyFired = new Set(state.turn.firedWeapons);
    const selected = command.attacks === 'physical' ? [] : [...state.attackerTargeting.components]
        .filter(([weaponId, component]) => component.selection !== undefined
            && mekWeaponCanFire(unit.entity, index, unit.ruleset, runtime, weaponId, subjects(weaponId, component.ammo)))
        .sort(([left], [right]) => String(left).localeCompare(String(right)));
    const selectedTargetIds = new Set(selected.flatMap(([, component]) =>
        component.selection?.kind === 'target' ? [component.selection.targetId] : []));
    if (!c3Available && [...selectedTargetIds].some(targetId =>
        state.attackerTargeting.targets.get(targetId)?.useC3 === true)) {
        return refused(state, C3_UNAVAILABLE_REFUSAL);
    }

    const noLock = new Set(command.noLock ?? []);
    const selections = selected.map(([weaponId, component]): MekWeaponFireSelectionV2 => {
        // With no ammunition chosen the weapon fires what its row shows.
        const munitionKey = component.ammo?.munitionKey ?? subjects(weaponId, undefined)?.selectedAmmo?.internalName;
        return Object.freeze({
            weaponId,
            ...(noLock.has(weaponId) ? { noLock: true as const } : {}),
            ...(component.ammo?.preferredSourceId === undefined
                ? {}
                : { ammoSourceId: component.ammo.preferredSourceId }),
            ...(munitionKey === undefined ? {} : { expectedMunitionKey: munitionKey }),
        });
    });
    const selectedSpotWelders: ComponentId[] = [];
    for (const action of command.attacks === 'weapons' ? [] : state.attackerTargeting.actions.values()) {
        if (action.target.kind !== 'component' || alreadyFired.has(action.target.componentId)) continue;
        const equipment = equipmentForComponent(index, action.target.componentId);
        if (!isSpotWelderEquipment(equipment)) continue;
        if (!canPerformMekAction(
            unit.entity,
            index,
            runtime,
            action.target,
            'physical-attack',
            unit.ruleset,
        )) return unchanged(state);
        selectedSpotWelders.push(action.target.componentId);
    }
    if (selections.length === 0 && selectedSpotWelders.length === 0) {
        return unchanged(state);
    }

    let fired: MekUnitCommandResult | undefined;
    if (selections.length > 0) {
        const result = reduce(
            unit,
            index,
            state,
            {
                type: 'fire-weapons',
                selections,
                ...(command.prototypeHeatRolls === undefined
                    ? {}
                    : { prototypeHeatRolls: command.prototypeHeatRolls }),
            },
            runtime,
            statusTopology,
            heatContext,
            mechanicsContext,
        );
        if (!result.accepted) return result;
        fired = result;
    }

    let nextState = fired?.state ?? state;
    if (command.artillery?.length) {
        if (!fired?.changed || command.artillery.some(shot => !selected.some(([id, component]) =>
            id === shot.componentId && component.selection?.kind === 'target' && component.selection.targetId === shot.targetId))) return unchanged(state);
        nextState = { ...nextState, turn: { ...nextState.turn, artillery: [...state.turn.artillery ?? [], ...command.artillery] } };
    }
    const spotWelderHeat = selectedSpotWelders.reduce((total, componentId) => {
        const equipment = equipmentForComponent(index, componentId);
        return total + (equipment !== undefined && isSpotWelderEquipment(equipment)
            ? physicalEquipmentOperatingHeatFromFlags(equipment.flags)
            : 0);
    }, 0);
    if (selectedSpotWelders.length > 0) {
        nextState = {
            ...nextState,
            turn: canonicalizeMekTurnStateV2({
                ...nextState.turn,
                weaponsHeat: nextState.turn.weaponsHeat + spotWelderHeat,
                firedWeapons: withFiredWeapons(nextState.turn.firedWeapons, selectedSpotWelders),
            }),
        };
    }

    if (fired === undefined) {
        const revision = state.stateRevision + 1;
        return Object.freeze({
            accepted: true,
            changed: true,
            state: freezeRuntimeState({ ...nextState, stateRevision: revision }),
        });
    }
    return Object.freeze({
        ...fired,
        state: nextState === fired.state ? fired.state : freezeRuntimeState(nextState),
    });
}

function buildAttackerTargetingContext(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    registry: TargetRegistrySnapshot,
    forceReadOnly: boolean,
): AttackerTargetingValidationContext {
    const entity = unit.entity;
    if (entity === undefined) throw new Error('Mek targeting requires the canonical entity');
    const ruleset = unit.ruleset;
    const targets = registry.targets.map(target => Object.freeze({
        id: target.id,
        source: target.source ?? 'manual' as const,
        readOnly: target.readOnly ?? false,
    }));
    const weapons = [...index.components]
        .filter(([, component]) => component.kind === 'equipment'
            && component.mount.equipment instanceof WeaponEquipment)
        .map(([componentId, component]) => {
            const weapon = component.kind === 'equipment' ? component.mount.equipment : undefined;
            if (!(weapon instanceof WeaponEquipment)) throw new Error('Invalid weapon mount');
            const selectedMode = effectiveComponentMode(unit, state, componentId);
            const sources = [...index.components]
                .filter(([sourceId, source]) => source.kind === 'equipment'
                    && ammoSourceFeedsWeapon(sourceId, source.mount, componentId, weapon))
                .map(([sourceId]) => Object.freeze({
                    componentId: sourceId,
                    munitionKeys: Object.freeze(mekAmmoLoadouts(entity, index, sourceId, ruleset)
                        .filter(loadout => weaponAcceptsAmmo(
                            weapon,
                            loadout.equipment,
                            selectedMode,
                        ))
                        .map(loadout => loadout.munitionKey)
                        .sort()),
                }))
                .filter(source => source.munitionKeys.length > 0)
                .sort((left, right) => String(left.componentId).localeCompare(String(right.componentId)));
            return Object.freeze({
                componentId,
                compatibleMunitionKeys: Object.freeze([...new Set(
                    sources.flatMap(source => source.munitionKeys),
                )].sort()),
                sources: Object.freeze(sources),
            });
        })
        .sort((left, right) => String(left.componentId).localeCompare(String(right.componentId)));
    const actions = [
        ...index.intrinsicActions.map(action => Object.freeze({
            kind: 'intrinsic' as const,
            actionId: action.id,
        })),
        ...[...index.components]
            .filter(([, component]) => component.kind === 'equipment' && component.mount.isPhysicalWeapon())
            .map(([componentId]) => Object.freeze({ kind: 'component' as const, componentId })),
    ];
    return Object.freeze({
        registryRevision: registry.revision,
        forceReadOnly,
        targets: Object.freeze(targets),
        weapons: Object.freeze(weapons),
        actions: Object.freeze(actions),
    });
}

function mekWeaponTargetSubjects(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    runtime: MekUnitQueryPort,
): WeaponTargetSubjectResolver {
    return (componentId, ammo) => mekWeaponTargetSubject(unit.entity, index, unit.ruleset, runtime, componentId, ammo);
}

function requireComponent<T>(unit: MekRuntimeSource, componentId: ComponentId, read: () => T): T {
    if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
    return read();
}

function requireCanonicalMek(unit: MekRuntimeSource): MekEntity {
    return unit.entity;
}

function reduce(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    command: CBTUnitCommand,
    runtime: MekUnitQueryPort,
    statusTopology: RuntimeEquipmentStatusTopology,
    heatContext: MekHeatRuntimeContextV2,
    mechanicsContext: MekMechanicsContextV2,
): MekUnitCommandResult {
    const entity = unit.entity;
    const ruleset = unit.ruleset;
    const nextRevision = state.stateRevision + 1;
    let changed: MekUnitRuntimeState | null = null;
    let prototypeHeat: readonly PrototypeLaserHeatResult[] | undefined;
    switch (command.type) {
        case 'damage-armor': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.amount)) return unchanged(state);
            const face = unit.index.armorFaces.get(command.faceId);
            if (!face) return unchanged(state);
            const capacity = armorMutationCapacity(
                unit, state, face.locationId, command.faceId, 'damage', command.target,
            );
            if (command.amount > capacity) {
                return unchanged(state);
            }
            changed = applyArmorMutation(
                unit, state, face.locationId, command.faceId, command.amount, command.target,
            );
            break;
        }
        case 'repair-armor': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.amount)) return unchanged(state);
            const face = unit.index.armorFaces.get(command.faceId);
            if (!face) return unchanged(state);
            const capacity = armorMutationCapacity(
                unit, state, face.locationId, command.faceId, 'repair', command.target,
            );
            if (command.amount > capacity) {
                return unchanged(state);
            }
            changed = applyArmorMutation(
                unit, state, face.locationId, command.faceId, -command.amount, command.target,
            );
            break;
        }
        case 'damage-internal': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.amount)) return unchanged(state);
            if (command.armorDamagedBySameHit !== undefined
                && typeof command.armorDamagedBySameHit !== 'boolean') {
                return unchanged(state);
            }
            const location = unit.index.locations.get(command.locationId);
            if (!location) return unchanged(state);
            if (internalDamage(state, command.locationId, 'preview') + command.amount > location.internalPoints
                || (command.target === 'committed'
                    && internalDamage(state, command.locationId, 'committed') + command.amount
                        > location.internalPoints)) {
                return unchanged(state);
            }
            changed = command.target === 'pending'
                ? withPendingCombatDelta(state, 'locationInternalDamage', command.locationId, command.amount)
                : clearNarcFromCommittedPhysicallyDestroyedLocations(
                    unit,
                    withLocationInternalDamage(state, command.locationId, command.amount),
                );
            if (command.criticalChance || command.breach) {
                const pending = [...changed.turn.pendingCriticalEvents ?? []];
                if (command.criticalChance) pending.push(command.criticalChance);
                if (command.breach) pending.push(command.breach);
                changed = { ...changed, turn: { ...changed.turn, pendingCriticalEvents: pending } };
            }
            break;
        }
        case 'repair-internal': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.amount)) return unchanged(state);
            const location = unit.index.locations.get(command.locationId);
            if (!location) return unchanged(state);
            if (internalDamage(state, command.locationId, 'preview') - command.amount < 0
                || (command.target === 'committed'
                    && internalDamage(state, command.locationId, 'committed') - command.amount < 0)) {
                return unchanged(state);
            }
            changed = command.target === 'pending'
                ? withPendingCombatDelta(state, 'locationInternalDamage', command.locationId, -command.amount)
                : withLocationInternalDamage(state, command.locationId, -command.amount);
            break;
        }
        case 'hit-critical': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.hits)) return unchanged(state);
            const slot = unit.index.slots.get(command.slotId);
            if (!slot || !mekCriticalSlotHittable(unit.index, slot)) return unchanged(state);
            const capacity = mekCriticalSlotMaximumHits(unit.index, unit.ruleset, slot);
            if (criticalHits(state, command.slotId, 'preview') + command.hits > capacity
                || (command.target === 'committed'
                    && criticalHits(state, command.slotId, 'committed') + command.hits > capacity)) {
                return unchanged(state);
            }
            if (command.target === 'pending') {
                changed = withPendingCombatDelta(state, 'criticalHits', command.slotId, command.hits);
            } else {
                const hit = withCriticalHits(state, slot, command.hits);
                const becameDirectHit = criticalHits(hit, command.slotId, 'committed')
                    >= mekCriticalSlotDirectHitThreshold(slot);
                changed = becameDirectHit
                    ? explodeCommittedPpcCapacitorPairs(
                        unit,
                        entity,
                        index,
                        state,
                        hit,
                        new Set(slot.componentIds),
                    )
                    : hit;
            }
            break;
        }
        case 'repair-critical': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!positiveInteger(command.hits)) return unchanged(state);
            const slot = unit.index.slots.get(command.slotId);
            if (!slot) return unchanged(state);
            if (criticalHits(state, command.slotId, 'preview') - command.hits < 0
                || (command.target === 'committed'
                    && criticalHits(state, command.slotId, 'committed') - command.hits < 0)) {
                return unchanged(state);
            }
            changed = command.target === 'pending'
                ? withPendingCombatDelta(state, 'criticalHits', command.slotId, -command.hits)
                : withCriticalHits(state, slot, -command.hits);
            break;
        }
        case 'apply-mek-blow-off': {
            if (!isStateMutationTarget(command.target) || !unit.index.locations.has(command.locationId)) {
                return unchanged(state);
            }
            const plan = projectMekBlowOffV2(
                unit.index,
                criticalRuntimeView(unit, state, statusTopology),
                command.locationId,
                command.target,
            );
            const [chance, ...remaining] = state.turn.pendingCriticalEvents ?? [];
            if (command.chanceId && (chance?.type !== 'critical-chance' || chance.eventId !== command.chanceId
                || chance.locationId !== command.locationId || chance.target !== command.target)) return unchanged(state);
            changed = applyMekBlowOffPlan(unit, state, plan, command.target);
            if (command.chanceId) {
                const current = changed ?? state;
                const { pendingCriticalEvents, ...turn } = current.turn;
                changed = { ...current, turn: remaining.length ? { ...turn, pendingCriticalEvents: remaining } : turn };
            }
            break;
        }
        case 'apply-mek-critical-roll': {
            if (!isStateMutationTarget(command.target) || !unit.index.locations.has(command.locationId)) {
                return unchanged(state);
            }
            const plan = projectMekCriticalRollV2(
                entity,
                unit.index,
                unit.ruleset,
                criticalRuntimeView(unit, state, statusTopology),
                command.locationId,
                command.results,
                command.target,
                command,
            );
            if (plan.kind !== 'applied' || !mekCriticalHitApplies(plan, command.destructionCheck)) return unchanged(state);
            if ((command.applyExplosion !== undefined && typeof command.applyExplosion !== 'boolean')
                || (command.applyPilotHits !== undefined && typeof command.applyPilotHits !== 'boolean')
                || (command.settlePendingExplosion !== undefined
                    && typeof command.settlePendingExplosion !== 'boolean')) {
                return unchanged(state);
            }
            let turn = state.turn;
            if (command.heatAmmoBin) {
                if (turn.heatAmmo?.bin !== command.heatAmmoBin) return unchanged(state);
                const { bin, vent, consciousness, ...lifeSupport } = turn.heatAmmo;
                turn = { ...turn, heatAmmo: lifeSupport };
            }
            if (command.pendingHit) {
                const advanced = consumeMekCriticalHit(turn, {
                    ...command.pendingHit, locationId: command.locationId, target: command.target,
                });
                if (!advanced) return unchanged(state);
                turn = advanced;
            }
            changed = applyMekCriticalRollPlan(
                unit,
                turn === state.turn ? state : { ...state, turn },
                plan,
                command.target,
                command.applyExplosion ?? true,
                command.applyPilotHits ?? true,
                command.settlePendingExplosion ?? false,
                statusTopology,
                command.explosionFollowUp,
            );
            break;
        }
        case 'queue-mek-critical-hits': {
            if (!index.locations.has(command.locationId) || !isStateMutationTarget(command.target)
                || !Number.isInteger(command.count) || command.count < 1 || command.count > 4) return unchanged(state);
            const queue = state.turn.pendingCriticalEvents ?? [];
            if (queue.some(event => event.eventId === command.eventId)) return unchanged(state);
            changed = { ...state, turn: canonicalizeMekTurnStateV2({ ...state.turn, pendingCriticalEvents: [...queue, {
                type: 'critical-hit', eventId: command.eventId, locationId: command.locationId, target: command.target,
                ...(command.destructionCheck ? { locationDestroyed: true } : {}), manual: true,
                remainingHits: command.count, caseIIDiscards: Array.from({ length: command.count }, () => false),
                ...(command.selection ? { ...command.selection, confirmed: true } : {}),
            }] }) };
            break;
        }
        case 'resolve-mek-heat-malfunction': {
            const heatAmmo = state.turn.heatAmmo;
            const roll = heatAmmo?.malfunction;
            if (!roll || roll === true || roll[0] !== command.roll[0] || roll[1] !== command.roll[1]) return unchanged(state);
            changed = state;
            for (const id of command.slots) {
                const slot = index.slots.get(id);
                if (!slot || criticalHits(changed, id, 'preview') >= mekCriticalSlotMaximumHits(index, ruleset, slot)) return unchanged(state);
                changed = withCriticalHits(changed, slot, 1);
            }
            const { malfunction, ...remaining } = heatAmmo;
            changed = { ...changed, turn: { ...changed.turn, heatAmmo: remaining } };
            break;
        }
        case 'settle-mek-crew-hits':
        case 'resolve-mek-explosion': {
            const [explosion, ...remaining] = state.turn.pendingCriticalEvents ?? [];
            if (command.type === 'resolve-mek-explosion' && (explosion?.type !== 'explosion' || explosion.eventId !== command.eventId)) return unchanged(state);
            if (command.type === 'settle-mek-crew-hits') {
                if (command.cause === 'weapon-attack' && (!state.turn.weaponAttack || state.turn.weaponAttack.hits.length)) return unchanged(state);
                if (command.cause === 'heat-ammo' && (!state.turn.heatAmmo || state.turn.heatAmmo.bin)) return unchanged(state);
                if ((command.cause === 'head-hits' || command.cause === 'crew-hits')
                    && state.turn.pendingFallConsequences?.stage !== command.cause) return unchanged(state);
            }
            changed = state;
            for (const edit of command.crew) {
                if (!index.crewPositions.has(edit.positionId)) return unchanged(state);
                changed = withCrewEdit(changed, edit.positionId, edit) ?? changed;
            }
            const { pendingCriticalEvents: _settled, consciousnessRollsDue, ...rest } = changed.turn;
            const crew = changed.crew;
            const due = [...new Set([...(consciousnessRollsDue ?? []), ...command.deferredConsciousness])].filter(id => {
                const member = CrewMember.from(crew.get(id));
                return member.isAliveAboard() && !member.unconscious;
            });
            if (command.type === 'resolve-mek-explosion') {
                remaining.unshift(...command.breaches);
                remaining.push(...command.chances);
            } else {
                if (explosion) remaining.unshift(explosion);
                if (command.cause === 'weapon-attack') delete rest.weaponAttack;
                else if (command.cause === 'heat-ammo') rest.heatAmmo = {};
                else if (command.cause === 'head-hits') rest.pendingFallConsequences = { ...rest.pendingFallConsequences!, stage: 'seatbelts' };
                else delete rest.pendingFallConsequences;
            }
            changed = { ...changed, turn: canonicalizeMekTurnStateV2({ ...rest,
                ...(remaining.length ? { pendingCriticalEvents: remaining } : {}),
                ...(due.length ? { consciousnessRollsDue: due } : {}),
            }) };
            break;
        }
        case 'set-system-critical-level': {
            if (!isStateMutationTarget(command.target)
                || !Number.isSafeInteger(command.level)
                || command.level < 0) {
                return unchanged(state);
            }
            const slots = [...unit.index.slots.values()]
                .filter(slot => slot.componentIds.some(componentId => {
                    const component = unit.index.components.get(componentId);
                    return component?.kind === 'system'
                        && component.systemType === command.system;
                }))
                .sort((left, right) => compareText(left.locationId, right.locationId)
                    || left.slotIndex - right.slotIndex
                    || compareText(left.id, right.id));
            if (slots.length === 0 || command.level > slots.length) {
                return unchanged(state);
            }
            let next = state;
            for (let index = 0; index < slots.length; index++) {
                const slot = slots[index];
                const desired = index < command.level ? mekCriticalSlotDirectHitThreshold(slot) : 0;
                const current = criticalHits(next, slot.id, command.target === 'pending' ? 'preview' : 'committed');
                const delta = desired - current;
                if (delta === 0) continue;
                next = command.target === 'pending'
                    ? withPendingCombatDelta(next, 'criticalHits', slot.id, delta)
                    : withCriticalHits(next, slot, delta);
            }
            changed = next === state ? null : next;
            break;
        }
        case 'set-component-status': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            const component = unit.index.components.get(command.componentId);
            if (!component || component.kind !== 'equipment'
                || !isEquipmentStatus(command.status)) {
                return unchanged(state);
            }
            if (command.target === 'pending') {
                changed = withPendingComponentStatuses(state, [command.componentId], command.status);
            } else {
                const statusChanged = withComponentStatuses(state, [command.componentId], command.status);
                changed = statusChanged && command.status === 'destroyed'
                    ? explodeCommittedPpcCapacitorPairs(
                        unit,
                        entity,
                        index,
                        state,
                        statusChanged,
                        new Set([command.componentId]),
                    )
                    : statusChanged;
            }
            break;
        }
        case 'damage-shield':
        case 'repair-shield': {
            if (!isStateMutationTarget(command.target)
                || !isMekShieldTrack(command.track)
                || !positiveInteger(command.amount)) {
                return unchanged(state);
            }
            const profile = shieldProfile(unit, command.componentId);
            if (!profile) return unchanged(state);
            const perspective = command.target === 'pending' ? 'preview' : 'committed';
            const current = shieldDamage(state, command.componentId, command.track, perspective);
            const maximum = command.track === 'absorption'
                ? profile.damageAbsorption
                : profile.damageCapacity;
            const delta = command.type === 'damage-shield' ? command.amount : -command.amount;
            if (current + delta < 0 || current + delta > maximum) {
                return unchanged(state);
            }
            changed = withShieldDamage(
                state,
                command.componentId,
                command.track,
                delta,
                command.target,
            );
            break;
        }
        case 'detonate-booby-trap': {
            const equipment = equipmentForComponent(index, command.componentId);
            if (!isBoobyTrapEquipment(equipment)
                || runtime.componentStatus(command.componentId, 'committed') !== 'available'
                || isBoobyTrapDetonated(state.components.get(command.componentId)?.mode)) {
                return unchanged(state);
            }
            const detonated = withComponentMode(
                state,
                command.componentId,
                BOOBY_TRAP_DETONATED_MODE,
                BOOBY_TRAP_ARMED_MODE,
            );
            if (!detonated) return unchanged(state);
            changed = detonated;
            break;
        }
        case 'set-component-mode': {
            const equipment = equipmentForComponent(index, command.componentId);
            if (isBoobyTrapEquipment(equipment)) return unchanged(state);
            if (isMobileHpgEquipment(equipment)) {
                const hpg = reduceMobileHpgMode(
                    unit,
                    state,
                    statusTopology,
                    command.componentId,
                    command.mode,
                );
                if (hpg === 'invalid') return unchanged(state);
                changed = hpg;
                break;
            }
            if (equipment) {
                const electronic = reduceElectronicComponentMode(
                    unit,
                    state,
                    statusTopology,
                    command.componentId,
                    command.mode,
                );
                if (electronic.kind === 'invalid') return unchanged(state);
                if (electronic.kind === 'handled') {
                    changed = electronic.state;
                    break;
                }
            }
            if (isCoolantPodEquipment(equipment)) return unchanged(state);
            if (equipment && isStealthSystemEquipment(equipment)
                && isSwitchableStealthEquipment(equipment)) {
                return unchanged(state);
            }
            const modes = mekComponentModes(entity, index, command.componentId, ruleset);
            if (!index.components.has(command.componentId) || !modes.modes.includes(command.mode)) {
                return unchanged(state);
            }
            if (isMachineGunArrayEquipment(equipment)) {
                if (!isMachineGunArrayController(index, command.componentId)
                    || !isMachineGunArrayLifecycleState(command.mode)) {
                    return unchanged(state);
                }
                const current = machineGunArrayLifecycleState(
                    state.components.get(command.componentId)?.mode,
                );
                if (command.mode !== nextMachineGunArrayState(current)) {
                    return unchanged(state);
                }
            }
            changed = withComponentMode(
                state,
                command.componentId,
                command.mode,
                modes.defaultMode,
            );
            if (changed && ruleset === 'core-2026'
                && isShieldEquipment(equipment)
                && command.mode === SHIELD_ACTIVE_MODE) {
                for (const [otherId, other] of index.components) {
                    if (otherId === command.componentId
                        || other.kind !== 'equipment'
                        || !isShieldEquipment(other.mount.equipment)
                        || effectiveComponentMode(unit, changed, otherId) !== SHIELD_ACTIVE_MODE) continue;
                    changed = withComponentMode(
                        changed,
                        otherId,
                        SHIELD_INACTIVE_MODE,
                        SHIELD_INACTIVE_MODE,
                    ) ?? changed;
                }
            }
            if (changed && isMachineGunArrayEquipment(equipment)
                && isMachineGunArrayLifecycleState(command.mode)
                && isMachineGunArrayTransition(command.mode)) {
                changed = {
                    ...changed,
                    turn: canonicalizeMekTurnStateV2({
                        ...changed.turn,
                        phaseStateChanged: true,
                    }),
                };
            }
            break;
        }
        case 'set-stealth-state': {
            const equipment = equipmentForComponent(index, command.componentId);
            if (!equipment
                || !isStealthSystemEquipment(equipment)
                || !isSwitchableStealthEquipment(equipment)) {
                return unchanged(state);
            }
            const current = componentStealthState(unit, state, command.componentId);
            if (nextStealthState(current) !== command.state) {
                return unchanged(state);
            }
            if ((command.state === 'enabling' || command.state === 'enabled')
                && (componentRuntimeStatus(unit, state, command.componentId, 'preview') !== 'available'
                    || ((isStealthEquipment(equipment)
                        || isVoidSignatureEquipment(equipment))
                        && !hasFunctionalEcmForStealth(buildMekStealthFacts(
                            unit,
                            state,
                            statusTopology,
                            'preview',
                        ))))) {
                return unchanged(state);
            }
            changed = withStealthState(
                unit,
                state,
                command.componentId,
                command.state,
                true,
            );
            break;
        }
        case 'toggle-gauss-power': {
            const equipment = equipmentForComponent(index, command.componentId);
            if (!isGaussEquipment(equipment)) {
                return unchanged(state);
            }
            changed = withGaussPowerState(
                state,
                command.componentId,
                nextGaussPowerState(gaussPowerState(unit, state, command.componentId)),
                true,
            );
            break;
        }
        case 'set-component-jammed': {
            if (!rapidFireAutocannonSupportsJamming(equipmentForComponent(index, command.componentId), ruleset)
                || typeof command.jammed !== 'boolean') {
                return unchanged(state);
            }
            changed = withComponentJammed(state, command.componentId, command.jammed);
            break;
        }
        case 'edit-escalating-failure': {
            const definition = escalatingFailureDefinition(unit, command.componentId);
            if (!definition) return unchanged(state);
            const components = editEscalatingFailureComponentState(
                state.components,
                definition,
                command.edit,
                componentRuntimeStatus(unit, state, command.componentId),
                state.turn.airborne,
            );
            changed = components === null ? null : { ...state, components };
            break;
        }
        case 'set-ppc-capacitor-charge': {
            if (!isPpcCapacitorPair(entity, index, command.capacitorId, command.weaponId)) {
                return unchanged(state);
            }
            const pair = Object.freeze({
                capacitorId: command.capacitorId,
                weaponId: command.weaponId,
            });
            const lifecycle = state.components.get(pair.capacitorId)?.ppcCapacitor;
            if (command.state !== null && command.state !== PPC_CAPACITOR_CHARGING_STATE) {
                return unchanged(state);
            }
            if (command.state === PPC_CAPACITOR_CHARGING_STATE
                && (componentRuntimeStatus(unit, state, pair.capacitorId, 'preview') !== 'available'
                    || componentRuntimeStatus(unit, state, pair.weaponId, 'preview') !== 'available'
                    || lifecycle?.firedThisTurn
                    || lifecycle?.chargeState === PPC_CAPACITOR_CHARGED_STATE)) {
                return unchanged(state);
            }
            changed = withPpcCapacitorState(
                state,
                pair,
                command.state ?? undefined,
                lifecycle?.firedThisTurn,
                command.state === PPC_CAPACITOR_CHARGING_STATE,
            );
            break;
        }
        case 'set-bombast-laser-charge': {
            if (!isCoreBombastLaserComponent(index, command.componentId, ruleset)) {
                return unchanged(state);
            }
            const lifecycle = state.components.get(command.componentId)?.bombastLaser;
            if (command.state !== null && command.state !== BOMBAST_LASER_CHARGING_STATE) {
                return unchanged(state);
            }
            if (command.state === BOMBAST_LASER_CHARGING_STATE
                && (componentRuntimeStatus(unit, state, command.componentId, 'preview') !== 'available'
                    || lifecycle?.firedThisTurn === true
                    || lifecycle?.chargeState === BOMBAST_LASER_CHARGED_STATE)) {
                return unchanged(state);
            }
            changed = withBombastLaserState(
                state,
                command.componentId,
                command.state ?? undefined,
                lifecycle?.firedThisTurn,
                command.state === BOMBAST_LASER_CHARGING_STATE,
            );
            break;
        }
        case 'edit-c3-emergency-master': {
            if (!isC3EmergencyMasterComponent(index, command.componentId)
                || componentRuntimeStatus(unit, state, command.componentId, 'preview') !== 'available') {
                return unchanged(state);
            }
            const lifecycle = state.components.get(command.componentId)?.c3EmergencyMaster;
            const operatingTurns = lifecycle?.operatingTurns ?? 0;
            if (command.edit.kind === 'toggle-requested') {
                if (typeof command.edit.turningOn !== 'boolean'
                    || operatingTurns === C3EM_FRIED_SEQUENCE_VALUE) {
                    return unchanged(state);
                }
                changed = withC3EmergencyMasterState(state, command.componentId, {
                    mode: command.edit.turningOn ? 'on' : 'off',
                    ...(command.edit.turningOn && operatingTurns === 0
                        ? { operatingTurns: 1 as const }
                        : lifecycle?.operatingTurns === undefined
                            ? {}
                            : { operatingTurns: lifecycle.operatingTurns }),
                });
            } else if (command.edit.kind === 'select-operating-turns') {
                if (!isC3EmergencyMasterOperatingTurns(command.edit.turns)) {
                    return unchanged(state);
                }
                changed = withC3EmergencyMasterState(state, command.componentId, {
                    ...(command.edit.turns === C3EM_FRIED_SEQUENCE_VALUE
                        ? { mode: 'off' as const }
                        : lifecycle?.mode === undefined ? {} : { mode: lifecycle.mode }),
                    operatingTurns: command.edit.turns,
                });
            } else if (command.edit.kind === 'ensure-active-started') {
                if (command.edit.endpointRole !== 'master'
                    || operatingTurns === C3EM_FRIED_SEQUENCE_VALUE) {
                    return unchanged(state);
                }
                changed = operatingTurns === 0
                    ? withC3EmergencyMasterState(state, command.componentId, {
                        ...(lifecycle?.mode === undefined ? {} : { mode: lifecycle.mode }),
                        operatingTurns: 1,
                    })
                    : null;
            } else {
                if (command.edit.endpointRole !== 'master'
                    || operatingTurns === C3EM_FRIED_SEQUENCE_VALUE) {
                    return unchanged(state);
                }
                const nextTurns = Math.min(
                    C3EM_FRIED_SEQUENCE_VALUE,
                    operatingTurns + 1,
                ) as C3EmergencyMasterOperatingTurns;
                changed = withC3EmergencyMasterState(state, command.componentId, {
                    ...(nextTurns === C3EM_FRIED_SEQUENCE_VALUE
                        ? { mode: 'off' as const }
                        : lifecycle?.mode === undefined ? {} : { mode: lifecycle.mode }),
                    operatingTurns: nextTurns,
                });
            }
            break;
        }
        case 'configure-ammo-source': {
            if (!boundedRuntimeText(command.munitionKey)) return unchanged(state);
            if (!nonnegativeInteger(command.remaining)) return unchanged(state);
            const loadout = mekAmmoLoadout(
                unit.entity,
                unit.index,
                command.componentId,
                unit.ruleset,
                command.munitionKey,
            );
            if (!loadout) return unchanged(state);
            if (command.remaining > loadout.capacity) return unchanged(state);
            if (command.hotLoaded !== undefined && typeof command.hotLoaded !== 'boolean') return unchanged(state);
            if (command.hotLoaded && (!unit.rules.hotLoadedAmmo || !loadout.equipment.hasFlag('F_HOT_LOAD'))) return unchanged(state);
            const defaultMunitionKey = mekAmmoDefaultMunitionKey(unit.entity, unit.index, command.componentId);
            if (defaultMunitionKey === null) return unchanged(state);
            changed = withAmmoConfiguration(state, command.componentId, {
                munitionKey: loadout.munitionKey,
                defaultMunitionKey,
                shotsSpent: loadout.capacity - command.remaining,
                hotLoadable: loadout.equipment.hasFlag('F_HOT_LOAD'),
                hotLoaded: command.hotLoaded,
            });
            break;
        }
        case 'reset-ammo-loadout': {
            if (state.ammo.size === 0) return unchanged(state);
            changed = { ...state, ammo: new Map() };
            break;
        }
        case 'acknowledge-artillery': {
            const turn = acknowledgeArtillery(state.turn, command.ids, command.battlefieldTurn);
            if (!turn) return unchanged(state);
            changed = { ...state, turn };
            break;
        }
        case 'engage-ams': {
            const system = missileDefenseSystems(entity, index, state, runtime, ruleset, command.arc).find(s => s.id === command.componentId);
            if (!system) return unchanged(state);
            changed = fireMissileDefense(state, system, true);
            break;
        }
        case 'spend-ammo': {
            if (!positiveInteger(command.amount)) return unchanged(state);
            const current = state.ammo.get(command.componentId);
            const capacity = mekAmmoCapacity(
                unit.entity,
                unit.index,
                command.componentId,
                unit.ruleset,
                current?.munitionOverride,
            );
            if (capacity === null) return unchanged(state);
            const spent = current?.shotsSpent ?? 0;
            if (spent + command.amount > capacity) return unchanged(state);
            changed = withAmmoShotsSpent(state, [[command.componentId, command.amount]]);
            break;
        }
        case 'activate-coolant-pod': {
            const equipment = equipmentForComponent(index, command.componentId);
            if (!isCoolantPodEquipment(equipment)
                || componentRuntimeStatus(unit, state, command.componentId, 'committed') !== 'available'
                || effectiveComponentMode(unit, state, command.componentId) !== COOLANT_POD_READY_MODE
                || [...index.components].some(([componentId, component]) =>
                    component.kind === 'equipment'
                    && isCoolantPodEquipment(component.mount.equipment)
                    && effectiveComponentMode(unit, state, componentId) === COOLANT_POD_ACTIVE_MODE)) {
                return unchanged(state);
            }
            const ammo = state.ammo.get(command.componentId);
            const capacity = mekAmmoCapacity(
                entity,
                index,
                command.componentId,
                ruleset,
                ammo?.munitionOverride,
            );
            if (capacity === null || (ammo?.shotsSpent ?? 0) >= capacity) {
                return unchanged(state);
            }
            const spent = withAmmoShotsSpent(state, [[command.componentId, 1]]);
            const activated = withComponentMode(
                spent,
                command.componentId,
                COOLANT_POD_ACTIVE_MODE,
                COOLANT_POD_READY_MODE,
            );
            if (activated === null) return unchanged(state);
            changed = {
                ...activated,
                turn: canonicalizeMekTurnStateV2({
                    ...activated.turn,
                    phaseStateChanged: true,
                }),
            };
            break;
        }
        case 'fire-weapons': {
            if (runtime.crewAssignment().positions.length === 0
                && runtime.hasCondition('abandoned')) return unchanged(state);
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            const planned = planMekWeaponFireV2(
                entity,
                index,
                unit.ruleset,
                runtime,
                command.selections,
                command.prototypeHeatRolls,
            );
            if (!planned.accepted) return refused(state, mekWeaponFireRefusal(index, planned));
            changed = applyMekWeaponFirePlanV2(state, planned.plan);
            prototypeHeat = planned.plan.prototypeHeat;
            break;
        }
        case 'set-heat': {
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            if (!isHeatValue(command.heat)) return unchanged(state);
            const heat = withEditedHeat(state.heat, command.heat);
            changed = heat === null ? null : { ...state, heat };
            break;
        }
        case 'set-pending-heat': {
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            if (command.heat !== null && !isHeatValue(command.heat)) {
                return unchanged(state);
            }
            const heat = withNextHeat(state.heat, command.heat ?? undefined,
                command.follow ? nextHeatBasis(heatContext, unit, state, statusTopology) : undefined);
            changed = sameNextHeat(heat, state.heat) ? null : { ...state, heat };
            break;
        }
        case 'add-outside-heat': {
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            if (!positiveInteger(command.amount) || !isStateMutationTarget(command.target)) return unchanged(state);
            const perspective = command.target === 'pending' ? 'preview' : 'committed';
            // The heat meets the armor where it strikes as it is now, past the damage before it and before its own
            // (Core p. 201); the Heat Phase only adds the turn's heat within the cap.
            const heat = struckOutsideHeat(unit, command.amount, command.location ?? null,
                face => face.maximumPoints - armorDamage(state, face.id, perspective),
                locationId => runtimeLocationStatus(unit, state, locationId, perspective) === 'destroyed', command.source);
            if (heat === 0) break;
            // Heat from a pending attack waits with its damage: committed with it, cancelled with it until APPLY HEAT
            // applies it; the player applied and confirmed that heat, so it stays.
            if (command.target === 'pending') {
                const outsideHeat = addOutsideHeat(state.pendingCombat.outsideHeat ?? 0, heat);
                changed = outsideHeat === state.pendingCombat.outsideHeat
                    ? null
                    : { ...state, pendingCombat: Object.freeze({ ...state.pendingCombat, outsideHeat }) };
            } else {
                const outsideHeat = addOutsideHeat(state.turn.outsideHeat ?? 0, heat);
                changed = outsideHeat === state.turn.outsideHeat
                    ? null
                    : { ...state, turn: canonicalizeMekTurnStateV2({ ...state.turn, outsideHeat }) };
            }
            break;
        }
        case 'set-heatsinks-off': {
            const capability = mekHeatCapabilityV2(heatContext, entity);
            if (capability.kind === 'unsupported') return unchanged(state);
            if (!Number.isSafeInteger(command.heatsinksOff)
                || command.heatsinksOff < 0
                || command.heatsinksOff > MAX_MEK_HEATSINKS_OFF_V2) {
                return unchanged(state);
            }
            if (command.heatsinksOff > capability.maxHeatsinksOff) {
                return unchanged(state);
            }
            changed = (state.heat.heatsinksOffNext ?? state.heat.heatsinksOff) === command.heatsinksOff
                ? null
                : { ...state, heat: canonicalizeMekHeatStateV2(withHeatSinkSwitch(state.heat, command.heatsinksOff,
                    heatSinkSwitchIsImmediate(state.turn, state.movementPsr.movement != null))) };
            break;
        }
        case 'apply-heat': {
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            const applied = applyPendingMekHeatContextV2(
                heatContext, entity, buildHeatKernelInput(unit, state, statusTopology),
            );
            if (applied.kind === 'unsupported') return unchanged(state);
            changed = applied.application.changed ? withSettledHeat(state, applied.application) : null;
            break;
        }
        case 'set-condition': {
            if (!isUnitConditionKey(command.condition) || typeof command.active !== 'boolean') {
                return unchanged(state);
            }
            if (command.condition === 'airborne'
                || command.condition === 'grounded'
                || command.condition === 'crippled'
                || isMekConvertedModeCondition(command.condition)) {
                return unchanged(state);
            }
            // Shutdown is owned by typed shutdown/startup actions. Generic
            // condition mutation may never bypass that transition.
            if (command.condition === 'shutdown' && !command.active) {
                return unchanged(state);
            }
            const conditions = new Set(state.conditions);
            const existed = conditions.has(command.condition);
            if (command.shutdownFall) {
                if (command.condition !== 'prone' || !command.active || existed || state.turn.heatAmmo?.shutdown !== 'fall'
                    || state.turn.weaponAttack || state.turn.pendingFallConsequences) return unchanged(state);
                conditions.add('prone');
                const { hits, consequences } = command.shutdownFall;
                changed = { ...state, conditions: new ImmutableSet(conditions), turn: canonicalizeMekTurnStateV2({
                    ...state.turn, heatAmmo: { ...state.turn.heatAmmo, shutdown: true }, pendingFallConsequences: consequences,
                    ...(hits.length && { weaponAttack: { target: 'committed', hits } }),
                }) };
                break;
            }
            if (command.active === existed) changed = null;
            else {
                if (command.active) conditions.add(command.condition);
                else conditions.delete(command.condition);
                changed = { ...state, conditions: new ImmutableSet(conditions) };
            }
            break;
        }
        case 'set-mek-conversion-mode': {
            const mode = command.mode;
            if (!mekConversionModes(entity).includes(mode) || mode === (state.conversionMode ?? 'mek')) {
                return unchanged(state);
            }
            // The declared movement and air/ground state belong to the mode they were declared in. A movement
            // that cannot be withdrawn, because its roll is still pending, holds the unit in its mode.
            const movementPsr = clearMekMovementV2(state.movementPsr);
            if (movementPsr.movement !== null) return unchanged(state);
            const { conversionMode: _previous, ...rest } = state;
            changed = {
                ...rest,
                ...(mode === 'mek' ? {} : { conversionMode: mode }),
                turn: canonicalizeMekTurnStateV2({ ...state.turn, airborne: null, phaseStateChanged: true }),
                movementPsr,
            };
            break;
        }
        case 'set-mek-shutdown-state': {
            if (typeof command.shutdown !== 'boolean') return unchanged(state);
            const conditions = new Set(state.conditions);
            const existed = conditions.has('shutdown');
            if (command.shutdown === existed) changed = null;
            else {
                if (command.shutdown) conditions.add('shutdown');
                else conditions.delete('shutdown');
                changed = { ...state, conditions: new ImmutableSet(conditions) };
            }
            if (command.settleHeat && state.turn.heatAmmo?.shutdown !== undefined) {
                const { shutdown, ...remaining } = state.turn.heatAmmo;
                if ((shutdown !== false) === command.shutdown) {
                    changed = { ...(changed ?? state), turn: { ...state.turn, heatAmmo: remaining } };
                }
            }
            break;
        }
        case 'resolve-mek-rule-check': {
            const resolved = resolveMekRuleCheckContextV2(
                mechanicsContext,
                entity,
                mekDamageStateView(unit, state),
                state.ruleChecks,
                command.key,
                command.token,
                command.outcome,
            );
            if (resolved.kind === 'unsupported') {
                return unchanged(state);
            }
            if (!resolved.resolution.accepted) return unchanged(state);
            changed = { ...state, ruleChecks: resolved.resolution.ruleChecks };
            break;
        }
        case 'set-location-condition': {
            if (!isStateMutationTarget(command.target)) return unchanged(state);
            if (!unit.index.locations.has(command.locationId)
                || !isMekLocationConditionKey(command.condition)) {
                return unchanged(state);
            }
            if (!isMekLocationConditionValue(command.condition, command.value, true)) {
                return unchanged(state);
            }
            changed = command.target === 'pending'
                ? withPendingLocationCondition(
                    state,
                    command.locationId,
                    command.condition,
                    command.value,
                )
                : withLocationCondition(
                    state,
                    command.locationId,
                    command.condition,
                    command.value,
                );
            if (changed && command.target === 'committed') {
                changed = clearNarcFromCommittedPhysicallyDestroyedLocations(unit, changed);
            }
            break;
        }
        case 'set-crew-state': {
            if (!runtime.crewAssignment().positions.some(position => position.positionId === command.positionId)) {
                return unchanged(state);
            }
            changed = withCrewEdit(state, command.positionId, command);
            break;
        }
        case 'declare-mek-movement': {
            if (command.declaration.mode !== 'stationary'
                && mobileHpgBlocksMovement(
                    buildMekMobileHpgFacts(unit, state, statusTopology, 'committed'),
                )) return unchanged(state);
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            const transition = declareMekMovementContextV2(
                mechanicsContext,
                entity,
                input,
                state.movementPsr,
                command.declaration,
                nextRevision,
                raisesImmediatePilotChecks(state, command.realPhases),
            );
            if (!transition.accepted) {
                return unchanged(state);
            }
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, transition.state)
                ? null
                : command.declaration.mode === 'sprint'
                    ? {
                        ...state,
                        movementPsr: transition.state,
                        turn: {
                            ...state.turn,
                            spotting: false,
                            phaseStateChanged: true,
                        },
                        attackerTargeting: createPristineAttackerTargetingState(),
                    }
                    : {
                        ...state,
                        movementPsr: transition.state,
                        turn: { ...state.turn, phaseStateChanged: true },
                    };
            break;
        }
        case 'clear-mek-movement': {
            const movementPsr = clearMekMovementV2(state.movementPsr);
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : {
                    ...state,
                    movementPsr,
                    turn: { ...state.turn, phaseStateChanged: true },
                };
            break;
        }
        case 'declare-mek-action': {
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            const transition = declareMekActionContextV2(
                mechanicsContext,
                entity,
                input,
                state.movementPsr,
                command.action,
                nextRevision,
                raisesImmediatePilotChecks(state, command.realPhases),
            );
            if (!transition.accepted) {
                return unchanged(state);
            }
            const conditions = new Set(state.conditions);
            if (command.action.kind === 'shutdown') conditions.add('shutdown');
            if (command.action.kind === 'startup') conditions.delete('shutdown');
            changed = {
                ...state,
                movementPsr: transition.state,
                conditions: new ImmutableSet(conditions),
                turn: { ...state.turn, phaseStateChanged: true },
            };
            break;
        }
        case 'clear-mek-action': {
            if (state.movementPsr.action !== null && state.movementPsr.checks.some(check =>
                check.status === 'pending'
                && check.source.sourceKind === 'action'
                && check.source.triggerKind === state.movementPsr.action!.kind)) {
                return unchanged(state);
            }
            const movementPsr = clearMekActionV2(state.movementPsr);
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : {
                    ...state,
                    movementPsr,
                    turn: { ...state.turn, phaseStateChanged: true },
                };
            break;
        }
        case 'prepare-mek-stand': {
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            const transition = prepareMekStandUpContextV2(
                mechanicsContext,
                entity,
                input,
                state.movementPsr,
            );
            if (!transition.accepted) {
                return unchanged(state);
            }
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, transition.state)
                ? null
                : { ...state, movementPsr: transition.state };
            break;
        }
        case 'resolve-mek-stand-attempt': {
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            const transition = resolveMekStandAttemptContextV2(
                mechanicsContext,
                entity,
                input,
                state.movementPsr,
                command.carefulStand,
                command.evidence,
                nextRevision,
            );
            if (!transition.accepted) {
                return unchanged(state);
            }
            const conditions = new Set(state.conditions);
            if (transition.failed) conditions.add('prone');
            else conditions.delete('prone');
            changed = {
                ...state,
                movementPsr: transition.state,
                conditions: new ImmutableSet(conditions),
            };
            break;
        }
        case 'adjust-mek-stand-attempts': {
            if (!Number.isSafeInteger(command.delta)) return unchanged(state);
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            let movementPsr: MekMovementPsrStateV2;
            try {
                const adjusted = adjustMekStandAttemptsContextV2(
                    mechanicsContext,
                    entity,
                    input,
                    state.movementPsr,
                    command.delta,
                );
                if ('kind' in adjusted) return unchanged(state);
                movementPsr = adjusted;
            } catch {
                return unchanged(state);
            }
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : { ...state, movementPsr };
            break;
        }
        case 'resolve-mek-pilot-check': {
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            const projectedResolution = resolveMekPilotCheckContextV2(
                mechanicsContext,
                entity,
                input,
                state.movementPsr,
                command.checkId,
                command.evidence,
            );
            if (projectedResolution.kind === 'unsupported') {
                return unchanged(state);
            }
            const resolution = projectedResolution.resolution;
            if (!resolution.accepted) return unchanged(state);
            const conditions = new Set(state.conditions);
            const check = resolution.state.checks.find(candidate => candidate.checkId === command.checkId)!;
            // Failing to shake swarming infantry off with a jump leaves the 'Mech standing (TW p. 222).
            if (resolution.failed && check.source.triggerKind !== 'shake-off-jump') conditions.add('prone');
            else if (check.source.triggerKind === 'get-up') conditions.delete('prone');
            changed = {
                ...state,
                movementPsr: resolution.state,
                conditions: new ImmutableSet(conditions),
            };
            break;
        }
        case 'dismiss-mek-pilot-checks': {
            try {
                const movementPsr = dismissMekPilotChecksContextV2(
                    mechanicsContext,
                    entity,
                    state.movementPsr,
                    command.checkIds,
                );
                changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                    ? null
                    : { ...state, movementPsr };
            } catch {
                return unchanged(state);
            }
            break;
        }
        case 'dismiss-mek-automatic-falls': {
            const movementPsr = dismissMekAutomaticFallsV2(state.movementPsr);
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : { ...state, movementPsr };
            break;
        }
        case 'record-mek-physical-attack-checks': {
            const input = createMovementRuntimeInput(
                unit, state, statusTopology, runtime.crewAssignment(), mechanicsContext,
            );
            if (!input) return unchanged(state);
            let movementPsr: MekMovementPsrStateV2;
            try {
                const appended = appendMekPhysicalAttackChecksContextV2(
                    mechanicsContext,
                    entity,
                    input,
                    state.movementPsr,
                    command.attackId,
                    command.checks,
                    command.missedDeathFromAbove ?? false,
                    nextRevision,
                );
                if ('kind' in appended) return unchanged(state);
                movementPsr = appended;
            } catch {
                return unchanged(state);
            }
            changed = mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : { ...state, movementPsr };
            break;
        }
        case 'complete-turn-step': {
            if (!isMarkableTurnStep(command.step) || command.step !== state.turn.turnStep) return unchanged(state);
            changed = { ...state, turn: canonicalizeMekTurnStateV2({ ...state.turn, turnStep: command.step + 1 }) };
            break;
        }
        case 'rewind-turn-step': {
            if (!isStoredTurnStep(command.step) || command.step >= state.turn.turnStep) return unchanged(state);
            changed = { ...state, turn: canonicalizeMekTurnStateV2({ ...state.turn, turnStep: command.step }) };
            break;
        }
        case 'join-turn': {
            if (!Number.isSafeInteger(command.turn) || !isStoredTurnStep(command.step)
                || compareTurnPositions(command, { turn: state.turn.turnCounter, step: state.turn.turnStep }) <= 0) {
                return unchanged(state);
            }
            const { joinedStep: _previous, ...turn } = state.turn;
            changed = {
                ...state,
                turn: canonicalizeMekTurnStateV2({
                    ...turn,
                    turnCounter: command.turn,
                    turnStep: command.step,
                    ...(command.step === 0 ? {} : { joinedStep: command.step }),
                }),
            };
            break;
        }
        case 'replace-turn-state': {
            let turn: MekTurnStateV2;
            try {
                turn = canonicalizeMekTurnStateV2(command.turn);
            } catch {
                return unchanged(state);
            }
            if (state.movementPsr.movement?.mode === 'sprint' && turn.spotting) {
                return unchanged(state);
            }
            // A LAM is on the ground or in the air only as an AirMech or a fighter; a QuadVee never flies.
            if (turn.airborne !== null && mekConversionModes(entity).length > 0
                && !mekChoosesAirborne(state.conversionMode ?? 'mek')) {
                return unchanged(state);
            }
            const movementPsr = state.turn.airborne === turn.airborne
                ? state.movementPsr
                : clearMekMovementV2(state.movementPsr);
            const explicitEntry = command.enteredWaterHex && isUnitWaterDepth(turn.cover)
                && movementPsr.movement?.mode === (unit.ruleset === 'core-2026' ? 'run' : 'walk')
                && movementPsr.movement.distance > 0 && !runtime.hasCondition('prone');
            changed = !explicitEntry && mekTurnStatesEqualV2(state.turn, turn)
                && mekMovementPsrStatesEqualV2(state.movementPsr, movementPsr)
                ? null
                : { ...state, turn, movementPsr };
            break;
        }
        case 'set-pending-fall-consequences': {
            const { pendingFallConsequences: _discarded, ...baseTurn } = state.turn;
            let turn: MekTurnStateV2;
            try {
                turn = canonicalizeMekTurnStateV2(command.pending === null
                    ? baseTurn
                    : { ...baseTurn, pendingFallConsequences: command.pending });
            } catch {
                return unchanged(state);
            }
            changed = mekTurnStatesEqualV2(state.turn, turn) ? null : { ...state, turn };
            break;
        }
        case 'set-consciousness-rolls-due': {
            const { consciousnessRollsDue: _discarded, ...baseTurn } = state.turn;
            const positionIds = [...new Set(command.positionIds)].sort(compareText);
            if (positionIds.some(positionId => !index.crewPositions.has(positionId))) return unchanged(state);
            const turn = canonicalizeMekTurnStateV2(positionIds.length === 0
                ? baseTurn
                : { ...baseTurn, consciousnessRollsDue: positionIds });
            changed = mekTurnStatesEqualV2(state.turn, turn) ? null : { ...state, turn };
            break;
        }
        case 'reset-turn-state':
            changed = {
                ...state,
                conditions: new ImmutableSet(conditionsCarriedIntoNextTurn(state.conditions)),
                heat: withPendingHeat(state.heat, undefined),
                movementPsr: createPristineMekMovementPsrStateV2(),
                turn: createPristineMekTurnStateV2(),
                pendingCombat: emptyPending(),
            };
            break;
        case 'end-phase':
            changed = endPhase(
                unit,
                entity,
                index,
                state,
                statusTopology,
                command.endTurnBoundary === true,
            );
            break;
        case 'mark-end-turn-heat-staged':
            if (state.turn.endTurnCheckpoint === 'heat-staged') {
                changed = null;
            } else if (state.turn.endTurnCheckpoint !== 'phase-ended') {
                return unchanged(state);
            } else {
                changed = {
                    ...state,
                    turn: canonicalizeMekTurnStateV2({
                        ...state.turn,
                        endTurnCheckpoint: 'heat-staged', heatAmmo: undefined,
                    }),
                };
            }
            break;
        case 'end-turn':
            if (mekHeatCapabilityV2(heatContext, entity).kind === 'unsupported') {
                return unchanged(state);
            }
            if (!isHeatPolicy(command.policy)) return unchanged(state);
            const ended = endTurn(unit, entity, index, state, command.policy, statusTopology, heatContext);
            if (ended === 'unsupported') return unchanged(state);
            changed = ended;
            break;
        case 'commit-pending':
            changed = commitPending(unit, entity, index, state);
            break;
        case 'cancel-pending': {
            const { pendingCriticalEvents, weaponAttack, ...turn } = state.turn;
            const remaining = pendingCriticalEvents?.filter(event => event.target === 'committed');
            if (hasPending(state.pendingCombat) || weaponAttack?.target === 'pending' || remaining?.length !== pendingCriticalEvents?.length) {
                changed = { ...state, pendingCombat: emptyPending(), turn: { ...turn,
                    ...(weaponAttack?.target === 'committed' ? { weaponAttack } : {}),
                    ...(remaining?.length ? { pendingCriticalEvents: remaining } : {}) } };
            }
            break;
        }
    }
    // End Phase is also the history/undo separator, so it remains meaningful
    // without damage to commit. Movement reconciliation still blocks pending
    // checks and settles resolved evidence atomically.
    if (!changed && movementBoundaryNeedsEvaluation(state, command.type)) changed = state;
    if ((command.type === 'set-heat' || command.type === 'apply-heat') && command.heatAmmo) {
        const current = changed ?? state;
        changed = { ...current, turn: { ...current.turn, heatAmmo: command.heatAmmo } };
    }
    if ('attackStep' in command && command.attackStep && state.turn.weaponAttack) {
        const current = changed ?? state;
        const turn = current.turn;
        const breach = command.attackStep.breach;
        changed = { ...current, turn: canonicalizeMekTurnStateV2({ ...turn, weaponAttack: command.attackStep.next,
            ...(breach ? { pendingCriticalEvents: [...turn.pendingCriticalEvents ?? [], breach] } : {}) }) };
    }
    if (!changed) return unchanged(state);
    if (command.type === 'reset-turn-state' || changed.turn.turnCounter !== state.turn.turnCounter) {
        changed = { ...changed, attackerTargeting: expireSpotterTagDesignations(changed.attackerTargeting) };
    }
    const ruleCheckReconciliation = reconcileMekRuleChecksContextV2(
        mechanicsContext,
        entity,
        mekDamageStateView(unit, changed),
        changed.ruleChecks,
        nextRevision,
    );
    if (ruleCheckReconciliation.kind === 'supported'
        && ruleCheckReconciliation.triggerConflict) {
        return unchanged(state);
    }
    changed = reconcileMekDerivedState(unit, changed, mechanicsContext, nextRevision);
    const movementReconciliation = reconcileMovementAfterCommand(
        unit,
        state,
        changed,
        command,
        statusTopology,
        runtime.crewAssignment(),
        mechanicsContext,
        nextRevision,
    );
    if (movementReconciliation === null) return unchanged(state);
    changed = movementReconciliation;
    const nextState = freezeRuntimeState({ ...changed, stateRevision: nextRevision });
    return Object.freeze({
        accepted: true,
        changed: true,
        state: nextState,
        ...(prototypeHeat === undefined ? {} : { prototypeHeat }),
    });
}

/**
 * The calculated heat a NEXT that follows the calculation keeps its offset from (`followCalculatedHeat`). Heat reads
 * only saved facts: the session's weapon selection is neither saved nor sent.
 */
export function mekNextHeatBasis(binding: MekRuntimeBinding, state: MekUnitRuntimeState): number | undefined {
    return nextHeatBasis(binding.heatContext, binding.source, state, binding.source.statusTopology);
}

function nextHeatBasis(heatContext: MekHeatRuntimeContextV2, unit: MekRuntimeSource, state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology): number | undefined {
    const projection = projectMekHeatContextV2(heatContext, unit.entity,
        buildHeatKernelInput(unit, state, statusTopology));
    return projection.kind === 'supported' ? projection.projection.projected : undefined;
}

/** Under the full phase system the checks a unit raises in its Movement step are rolled at once (TW p.59; Core p.113). */
function raisesImmediatePilotChecks(state: MekUnitRuntimeState, realPhases: true | undefined): boolean {
    return realPhases === true && TURN_STEPS[state.turn.turnStep]?.phase === 'movement';
}

function movementBoundaryNeedsEvaluation(
    state: MekUnitRuntimeState,
    commandType: CBTUnitCommand['type'],
): boolean {
    const phaseBoundary = commandType === 'end-phase';
    const turnBoundary = commandType === 'end-turn';
    if (phaseBoundary) return true;
    if (!turnBoundary) return false;

    return !mekMovementPsrStatesEqualV2(
        state.movementPsr,
        createPristineMekMovementPsrStateV2(),
    );
}

function reconcileMovementAfterCommand(
    unit: MekRuntimeSource,
    before: MekUnitRuntimeState,
    candidate: MekUnitRuntimeState,
    command: CBTUnitCommand,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    nextRevision: number,
): MekUnitRuntimeState | null {
    const mutations = committedMekDamageMutations(unit, before, candidate, statusTopology);
    let changed = candidate;
    const input = createMovementRuntimeInput(
        unit,
        changed,
        statusTopology,
        crewAssignment,
        mechanicsContext,
    );
    if (!input) return changed;

    if (mutations.length > 0) {
        const synthesis = synthesizeCommittedMekDamagePilotChecksContextV2(
            mechanicsContext,
            requireCanonicalMek(unit),
            input,
            changed.movementPsr,
            mutations,
            nextRevision,
        );
        if (synthesis.kind === 'supported') {
            changed = {
                ...changed,
                movementPsr: synthesis.synthesis.state,
            };
        }
    }

    const reconciledInput = createMovementRuntimeInput(
        unit,
        changed,
        statusTopology,
        crewAssignment,
        mechanicsContext,
    );
    if (reconciledInput) {
        const movementPsr = reconcileMekPilotChecksContextV2(
            mechanicsContext,
            requireCanonicalMek(unit),
            reconciledInput,
            changed.movementPsr,
        );
        if (!('kind' in movementPsr)) changed = { ...changed, movementPsr };
        // A jump raises its landing rolls as the player declares it (a new declaration drops the movement's unrolled
        // rolls), and a jump into water also as the 'Mech enters the water; only then, so a roll already settled is not
        // raised again by later edits.
        const enteredWater = isUnitWaterDepth(changed.turn.cover) && (before.turn.cover !== changed.turn.cover
            || command.type === 'replace-turn-state' && command.enteredWaterHex === true);
        if (enteredWater || command.type === 'declare-mek-movement') {
            const raised = raiseMekJumpChecksContextV2(
                mechanicsContext,
                requireCanonicalMek(unit),
                reconciledInput,
                changed.movementPsr,
                nextRevision,
                raisesImmediatePilotChecks(changed, 'realPhases' in command ? command.realPhases : undefined),
                command.type === 'declare-mek-movement' && command.swarmerMagneticClaws === true,
                enteredWater,
            );
            if (!('kind' in raised)) changed = { ...changed, movementPsr: raised };
        }
    }

    const automaticFallPending = changed.movementPsr.automaticFalls.length > 0;
    const committedDamageRequiresPilotChecks = command.type === 'end-phase'
        && mutations.length > 0
        && changed.movementPsr.checks.some(check => check.status === 'pending');
    const boundaryNeedsAutomaticFallResolution = command.type === 'end-phase'
        && automaticFallPending;
    if (!committedDamageRequiresPilotChecks && !boundaryNeedsAutomaticFallResolution) {
        try {
            if (command.type === 'end-phase') {
                changed = { ...changed, movementPsr: resetMekMovementPsrPhaseV2(changed.movementPsr) };
            } else if (command.type === 'end-turn') {
                changed = {
                    ...changed,
                    movementPsr: resetMekMovementPsrTurnV2(changed.movementPsr),
                };
            }
        } catch {
            return null;
        }
    }
    if (command.type === 'end-phase' || command.type === 'end-turn') {
        if (automaticFallPending) {
            const conditions = new Set(changed.conditions);
            conditions.add('prone');
            changed = { ...changed, conditions: new ImmutableSet(conditions) };
        }
    }
    return changed;
}

function reconcileMekDerivedState(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    context: MekMechanicsContextV2,
    openingRevision: number,
): MekUnitRuntimeState {
    const reconciled = reconcileMekRuleChecksContextV2(
        context,
        requireCanonicalMek(unit),
        mekDamageStateView(unit, state),
        state.ruleChecks,
        openingRevision,
    );
    if (reconciled.kind === 'unsupported') return state;
    if (reconciled.triggerConflict) {
        throw new Error('Mek rule-check trigger conflict in runtime state');
    }
    const withChecks = reconciled.ruleChecks === state.ruleChecks
        ? state
        : { ...state, ruleChecks: reconciled.ruleChecks };
    const projection = projectRuntimeMekDestruction(unit, withChecks, context);
    if (projection.kind === 'unsupported') return withChecks;
    return withChecks.destroyed === projection.facts.committed.destroyed
        ? withChecks
        : { ...withChecks, destroyed: projection.facts.committed.destroyed };
}

function mekDamageStateView(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekDamageStateViewV2 {
    return Object.freeze({
        remainingInternal: (locationId: LocationId, perspective: RuntimeStatePerspective) => {
            const location = unit.index.locations.get(locationId);
            if (!location) throw new Error(`Unknown location ${locationId}`);
            return Math.max(0, location.internalPoints - internalDamage(state, locationId, perspective));
        },
        remainingArmor: (faceId: ArmorFaceId, perspective: RuntimeStatePerspective) => {
            const face = unit.index.armorFaces.get(faceId);
            if (!face) throw new Error(`Unknown armor face ${faceId}`);
            return Math.max(0, face.maximumPoints - armorDamage(state, faceId, perspective));
        },
        criticalHits: (slotId: CriticalSlotId, perspective: RuntimeStatePerspective) => {
            if (!unit.index.slots.has(slotId)) throw new Error(`Unknown critical slot ${slotId}`);
            return criticalHits(state, slotId, perspective);
        },
        crewState: (positionId: CrewPositionId) => {
            if (!unit.index.crewPositions.has(positionId)) throw new Error(`Unknown crew position ${positionId}`);
            return unit.crewAssignment.positions.some(position => position.positionId === positionId)
                ? CrewMember.from(state.crew.get(positionId))
                : CrewMember.vacant;
        },
        locationCondition: (
            locationId: LocationId,
            condition: 'blown-off' | 'flooded',
            perspective: RuntimeStatePerspective,
        ) => {
            if (!unit.index.locations.has(locationId)) throw new Error(`Unknown location ${locationId}`);
            return locationConditionValue(state, locationId, condition, perspective);
        },
    });
}

function projectRuntimeMekDestruction(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    context: MekMechanicsContextV2,
): MekDestructionProjectionResultV2 {
    const projection = projectMekDestructionContextV2(
        context,
        requireCanonicalMek(unit),
        mekDamageStateView(unit, state),
        state.ruleChecks,
    );
    if (projection.kind === 'unsupported'
        || projection.facts.committed.destroyed
        || (!state.explicitlyDestroyed && !hasDetonatedBoobyTrap(unit, state))) return projection;
    return Object.freeze({
        ...projection,
        destroyed: true,
        facts: Object.freeze({
            ...projection.facts,
            committed: Object.freeze({ ...projection.facts.committed, destroyed: true }),
            preview: Object.freeze({ ...projection.facts.preview, destroyed: true }),
        }),
    });
}

function hasDetonatedBoobyTrap(unit: MekRuntimeSource, state: MekUnitRuntimeState): boolean {
    return [...unit.index.components].some(([componentId, component]) =>
        component.kind === 'equipment'
        && isBoobyTrapEquipment(component.mount.equipment)
        && isBoobyTrapDetonated(state.components.get(componentId)?.mode));
}

interface MekRuntimeProjectionContext {
    readonly committedStatus: RuntimeEquipmentStatusKernel;
    readonly destruction: MekDestructionProjectionResultV2;
}

/** The phase's pilot checks with their derived targets; none when the Mek's movement rules are unsupported. */
function projectRuntimeMekPilotChecks(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): readonly MekPilotCheckV2[] {
    const input = createMovementRuntimeInput(unit, state, statusTopology, crewAssignment, mechanicsContext, context);
    const projection = input === null
        ? null
        : projectMekPilotChecksContextV2(mechanicsContext, requireCanonicalMek(unit), input, state.movementPsr);
    return projection?.kind === 'supported' ? projection.checks : Object.freeze([]);
}

function projectRuntimeMekMovementPsr(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): MekMovementPsrProjectionResultV2 {
    const input = createMovementRuntimeInput(
        unit,
        state,
        statusTopology,
        crewAssignment,
        mechanicsContext,
        context,
    );
    return input === null
        ? Object.freeze({
            kind: 'unsupported',
            blockers: Object.freeze(['Mek mechanics context is unsupported']),
        })
        : projectMekMovementPsrContextV2(
            mechanicsContext,
            requireCanonicalMek(unit),
            input,
            state.movementPsr,
        );
}

function projectRuntimeMekBattleValue(
    unit: MekRuntimeSource,
    runtimeIndex: MekRuntimeIndex | null,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): MekBattleValueProjection {
    const input = createMovementRuntimeInput(
        unit,
        state,
        statusTopology,
        crewAssignment,
        mechanicsContext,
        context,
    );
    if (input === null) throw new Error('Mek current BV mechanics context is unsupported');
    const movement = projectMekBattleValueMovementContextV2(
        mechanicsContext,
        requireCanonicalMek(unit),
        input,
    );
    if (movement.kind === 'unsupported') {
        throw new Error(`Mek current BV movement is unsupported: ${movement.blockers.join('; ')}`);
    }
    const entity = unit.entity;
    if (entity === undefined || runtimeIndex === null) {
        throw new Error('Mek current BV requires the canonical entity');
    }
    const status = context?.committedStatus ?? new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, 'committed'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const armorRemaining = new Map<ArmorFaceId, number>();
    for (const face of runtimeIndex.armorFaces.values()) {
        const damagePerPoint = runtimeIndex.locations.get(face.locationId)!.armor.damagePerPoint;
        armorRemaining.set(face.id, Math.ceil(Math.max(0,
            face.maximumPoints - armorDamage(state, face.id, 'committed')) / damagePerPoint));
    }
    const internalRemaining = new Map<LocationId, number>();
    for (const location of runtimeIndex.locations.values()) {
        internalRemaining.set(location.id, Math.ceil(Math.max(
            0,
            location.internalPoints - internalDamage(state, location.id, 'committed'),
        ) / location.structure.damagePerPoint));
    }
    const locationIdByCode = new Map<string, LocationId>(
        [...runtimeIndex.locations.values()].map(location => [location.code, location.id] as const),
    );
    const armorFaceIdByLocation = new Map<string, ArmorFaceId>();
    for (const face of runtimeIndex.armorFaces.values()) {
        armorFaceIdByLocation.set(`${face.locationId}\0${face.face}`, face.id);
    }
    const view: EntityStateView = Object.freeze({
        destroyed: state.destroyed,
        movement: Object.freeze({
            walk: movement.walkMp,
            run: movement.runMp,
            jump: movement.jumpMp,
            umu: movement.umuMp,
        }),
        engineHits: Math.min(3, countCommittedSystemHits(unit, state, 'Engine')),
        equipmentStatus: (mountId: string) => {
            const componentId = asComponentId(mountId);
            if (runtimeIndex.components.get(componentId)?.kind !== 'equipment') {
                throw new Error(`Runtime has no component for mount ${mountId}`);
            }
            return status.component(componentId).status;
        },
        armorRemaining: (location: string, face: 'front' | 'rear') => {
            const locationId = locationIdByCode.get(location);
            if (locationId === undefined) throw new Error(`Runtime has no location ${location}`);
            const faceId = armorFaceIdByLocation.get(`${locationId}\0${face}`);
            return faceId === undefined ? 0 : armorRemaining.get(faceId) ?? 0;
        },
        structureRemaining: (location: string) => {
            const locationId = locationIdByCode.get(location);
            if (locationId === undefined) throw new Error(`Runtime has no location ${location}`);
            return internalRemaining.get(locationId) ?? 0;
        },
        ammoRemaining: (mountId: string) => {
            const componentId = asComponentId(mountId);
            if (runtimeIndex.components.get(componentId)?.kind !== 'equipment') {
                throw new Error(`Runtime has no component for mount ${mountId}`);
            }
            if (mekAmmoCapacity(unit.entity, unit.index, componentId, unit.ruleset) === null) return 0;
            const ammo = state.ammo.get(componentId);
            const capacity = requireAmmoCapacity(unit, componentId, ammo?.munitionOverride);
            return capacity - (ammo?.shotsSpent ?? 0);
        },
        ammoEquipment: (mountId: string) => {
            const componentId = asComponentId(mountId);
            if (runtimeIndex.components.get(componentId)?.kind !== 'equipment') {
                throw new Error(`Runtime has no component for mount ${mountId}`);
            }
            return mekAmmoLoadout(
                unit.entity,
                unit.index,
                componentId,
                unit.ruleset,
                state.ammo.get(componentId)?.munitionOverride,
            )?.equipment ?? null;
        },
    });
    const result = entity.battleValueBreakdownFor(view, unit.ruleset);
    const manualBattleValue = entity.manualBV();
    return Object.freeze({
        kind: 'complete',
        battleValue: result.base,
        defensive: result.defensive,
        offensive: result.offensive,
        ...(manualBattleValue > 0 ? { manualBattleValue } : {}),
        manualOverrideApplied: manualBattleValue > 0,
    });
}

function projectRuntimeMekPhysicalAttacks(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): MekPhysicalAttackProjectionResultV2 {
    const input = createMovementRuntimeInput(
        unit,
        state,
        statusTopology,
        crewAssignment,
        mechanicsContext,
        context,
    );
    if (input === null) {
        return Object.freeze({
            kind: 'unsupported',
            blockers: Object.freeze(['Mek mechanics context is unsupported']),
        });
    }
    return projectMekPhysicalAttacksContextV2(mechanicsContext, requireCanonicalMek(unit), Object.freeze({
        ...input,
        movementMode: state.movementPsr.movement?.mode ?? null,
        movementDistance: state.movementPsr.movement?.distance ?? 0,
        water: resolveMekUnitWaterState(requireCanonicalMek(unit), state.turn.cover, state.conditions.has('prone')),
        componentMode: (componentId: ComponentId) => {
            return effectiveComponentMode(unit, state, componentId);
        },
    }));
}

function projectRuntimeMekShields(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    mechanicsContext: MekMechanicsContextV2,
    perspective: RuntimeStatePerspective,
    sharedStatus?: RuntimeEquipmentStatusKernel,
): MekShieldProjectionResultV2 {
    const committed = statusState(unit, state, perspective);
    const status = sharedStatus ?? new RuntimeEquipmentStatusKernel(
        statusTopology,
        committed,
        { rules: unit.ruleset, family: 'mek' },
    );
    return projectMekShieldsContextV2(
        mechanicsContext,
        requireCanonicalMek(unit),
        Object.freeze({
            componentDestroyed: (componentId: ComponentId) =>
                committed.components.get(componentId) === 'destroyed',
            criticalSlotUnavailable: (slotId: CriticalSlotId) =>
                status.criticalSlot(slotId).status !== 'available',
            locationDestroyed: (locationId: LocationId) =>
                isRuntimeLocationPhysicallyDestroyed(unit, state, locationId, perspective),
            shieldDamage: (componentId: ComponentId, track: MekShieldTrack) =>
                shieldDamage(state, componentId, track, perspective),
        }),
    );
}

function shieldAwareComponentStatus(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    mechanicsContext: MekMechanicsContextV2,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective,
    status: EquipmentStatus,
    sharedStatus?: RuntimeEquipmentStatusKernel,
): EquipmentStatus {
    if (status !== 'available') return status;
    const component = unit.index.components.get(componentId);
    if (component?.kind !== 'equipment' || !isShieldEquipment(component.mount.equipment)) {
        return status;
    }
    const projection = projectRuntimeMekShields(
        unit,
        state,
        statusTopology,
        mechanicsContext,
        perspective,
        sharedStatus,
    );
    if (projection.kind === 'unsupported') return status;
    return projection.shields.find(shield => shield.componentId === componentId)?.operational === false
        ? 'destroyed'
        : status;
}

function projectRuntimeMekCombatModifiers(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): MekCombatModifierProjectionResult {
    const input = createMovementRuntimeInput(
        unit,
        state,
        statusTopology,
        crewAssignment,
        mechanicsContext,
        context,
    );
    if (input === null) {
        return Object.freeze({
            kind: 'unsupported',
            blockers: Object.freeze(['Mek mechanics context is unsupported']),
        });
    }
    return projectMekCombatModifiersContextV2(
        mechanicsContext,
        requireCanonicalMek(unit),
        input,
    );
}

function countCommittedSystemHits(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    system: MekSystemType,
): number {
    return [...unit.index.slots.values()].reduce((total, slot) => {
        if (!slot.componentIds.some(componentId => {
            const component = unit.index.components.get(componentId);
            return component?.kind === 'system' && component.systemType === system;
        })) return total;
        return total + criticalHits(state, slot.id, 'committed');
    }, 0);
}

function createMovementRuntimeInput(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    crewAssignment: CrewAssignment,
    mechanicsContext: MekMechanicsContextV2,
    context?: MekRuntimeProjectionContext,
): MekMovementRuntimeContextInputV2 | null {
    const destruction = context?.destruction
        ?? projectRuntimeMekDestruction(unit, state, mechanicsContext);
    if (destruction.kind === 'unsupported') return null;
    const status = context?.committedStatus ?? new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, 'committed'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const conditions = new Set<'shutdown' | 'prone' | 'disconnected' | 'swarmed'>();
    for (const condition of ['shutdown', 'prone', 'disconnected', 'swarmed'] as const) {
        if (state.conditions.has(condition)) conditions.add(condition);
    }
    const weaponFired = weaponFiredLocationIds(unit.index, state.attackerTargeting, state.turn.firedWeapons, unit.ruleset);
    return Object.freeze({
        currentHeat: state.heat.current,
        airborne: state.turn.airborne === true,
        waterDepth: isUnitWaterDepth(state.turn.cover) ? unitWaterDepthNumber(state.turn.cover) : 0,
        conversionMode: state.conversionMode ?? 'mek',
        crewAssignment,
        crewState: (positionId: CrewPositionId) => CrewMember.from(state.crew.get(positionId)),
        conditions: new ImmutableSet(conditions),
        destruction: destruction.facts,
        componentAvailable: (componentId: ComponentId) =>
            status.component(componentId).status === 'available',
        componentDisabled: (componentId: ComponentId) =>
            status.component(componentId).status === 'disabled',
        componentDestroyed: (componentId: ComponentId) =>
            state.components.get(componentId)?.statusOverride === 'destroyed',
        componentBoosterActive: (componentId: ComponentId) => {
            const component = unit.index.components.get(componentId);
            return state.components.get(componentId)?.escalatingFailure?.active === true
                && (component?.kind !== 'equipment'
                    || movementBoosterUsableWhile(component.mount.equipment, state.turn.airborne));
        },
        modularArmorRemaining: (componentId: ComponentId) =>
            modularArmorRemaining(unit, state, componentId, 'committed'),
        criticalSlotUnavailable: (slotId: CriticalSlotId) =>
            status.criticalSlot(slotId).status !== 'available',
        criticalSlotDestroyedTurn: (slotId: CriticalSlotId) => {
            const slot = unit.index.slots.get(slotId);
            const runtime = state.slots.get(slotId);
            if (!slot || !runtime
                || runtime.hits < mekCriticalSlotDirectHitThreshold(slot)) return undefined;
            return runtime.destroyedTurn ?? 0;
        },
        locationDestroyed: (locationId: LocationId) => isMekLocationPhysicallyDestroyed(
            unit.index,
            state.locations,
            locationId,
        ),
        componentAvailableAt: (componentId: ComponentId, locationId: LocationId) =>
            status.componentAtLocation(componentId, locationId).status === 'available',
        weaponFiredAt: (locationId: LocationId) => weaponFired.has(locationId),
        shieldDamage: (componentId: ComponentId, track: MekShieldTrack) =>
            shieldDamage(state, componentId, track, 'committed'),
    });
}

function committedMekDamageMutations(
    unit: MekRuntimeSource,
    before: MekUnitRuntimeState,
    after: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
): readonly MekCommittedDamageMutationV2[] {
    const beforeStatus = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, before, 'committed'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const afterStatus = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, after, 'committed'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const mutations: MekCommittedDamageMutationV2[] = [];
    for (const face of unit.index.armorFaces.values()) {
        const beforeRemaining = face.maximumPoints - armorDamage(before, face.id, 'committed');
        const afterRemaining = face.maximumPoints - armorDamage(after, face.id, 'committed');
        if (afterRemaining >= beforeRemaining) continue;
        const damagePerPoint = unit.index.locations.get(face.locationId)!.armor.damagePerPoint;
        mutations.push(Object.freeze({
            kind: 'armor',
            faceId: face.id,
            beforeRemaining: Math.ceil(beforeRemaining / damagePerPoint),
            afterRemaining: Math.ceil(afterRemaining / damagePerPoint),
            receivedDamage: Math.ceil(beforeRemaining / damagePerPoint) - Math.ceil(afterRemaining / damagePerPoint),
        }));
    }
    for (const location of unit.index.locations.values()) {
        const beforeRemaining = location.internalPoints - internalDamage(before, location.id, 'committed');
        const afterRemaining = location.internalPoints - internalDamage(after, location.id, 'committed');
        const beforeDestroyed = isMekLocationPhysicallyDestroyed(unit.index, before.locations, location.id);
        const afterDestroyed = isMekLocationPhysicallyDestroyed(unit.index, after.locations, location.id);
        // This stream feeds damage-triggered PSRs. Reattaching or repairing a
        // location is a valid committed change, but it is not damage.
        if (beforeDestroyed && !afterDestroyed) continue;
        if (afterRemaining >= beforeRemaining && beforeDestroyed === afterDestroyed) continue;
        mutations.push(Object.freeze({
            kind: 'internal',
            locationId: location.id,
            beforeRemaining: Math.ceil(beforeRemaining / location.structure.damagePerPoint),
            afterRemaining: Math.ceil(afterRemaining / location.structure.damagePerPoint),
            beforeDestroyed,
            afterDestroyed,
            receivedDamage: Math.ceil(beforeRemaining / location.structure.damagePerPoint)
                - Math.ceil(afterRemaining / location.structure.damagePerPoint),
        }));
    }
    for (const slot of unit.index.slots.values()) {
        const beforeHits = criticalHits(before, slot.id, 'committed');
        const afterHits = criticalHits(after, slot.id, 'committed');
        if (afterHits <= beforeHits) continue;
        mutations.push(Object.freeze({
            kind: 'critical',
            slotId: slot.id,
            beforeHits,
            afterHits,
            beforeUnavailable: beforeStatus.criticalSlot(slot.id).status !== 'available',
            afterUnavailable: afterStatus.criticalSlot(slot.id).status !== 'available',
            receivedDamage: 0,
        }));
    }
    mutations.sort((left, right) => compareText(
        JSON.stringify(left),
        JSON.stringify(right),
    ));
    return Object.freeze(mutations);
}

function endPhase(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    endTurnBoundary: boolean,
): MekUnitRuntimeState | null {
    const committed = commitPending(unit, entity, index, state) ?? state;
    const deathsSettled = commitCrewDeaths(committed);
    const arraysSettled = settleMachineGunArrays(unit, deathsSettled);
    const shieldsSettled = lowerCoreShields(unit, arraysSettled);
    const stealthSettled = settleStealthSystems(unit, shieldsSettled, statusTopology, false);
    const phaseTurn = canonicalizeMekTurnStateV2({
        ...stealthSettled.turn,
        phaseStateChanged: false,
        ...(endTurnBoundary && stealthSettled.turn.endTurnCheckpoint === undefined
            ? { endTurnCheckpoint: 'phase-ended' as const }
            : {}),
    });
    if (stealthSettled === state && mekTurnStatesEqualV2(state.turn, phaseTurn)) return null;
    return { ...stealthSettled, turn: phaseTurn };
}

function buildMekStealthFacts(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    perspective: RuntimeStatePerspective,
): readonly StealthEquipmentFacts[] {
    const status = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, perspective),
        { rules: unit.ruleset, family: 'mek' },
    );
    const electronics = buildMekElectronicFacts(unit, state, statusTopology, perspective);
    return Object.freeze([...unit.index.components].flatMap(([componentId, component]) => {
        if (component.kind !== 'equipment' || !component.mount.equipment) return [];
        const equipment = component.mount.equipment;
        if (!isStealthSystemEquipment(equipment)
            && !isEcmEquipment(equipment)
            && !isBattleArmorMyomerBoosterEquipment(equipment)) return [];
        return [Object.freeze({
            componentId,
            equipment,
            mode: electronicClaims(equipment).ecm
                ? effectiveEcmMode(electronics, componentId, perspective === 'preview')
                : effectiveComponentMode(unit, state, componentId),
            ...(isStealthSystemEquipment(equipment)
                ? { state: componentStealthState(unit, state, componentId) }
                : {}),
            operational: status.component(componentId).status === 'available',
        })];
    }));
}

/** Stealth armor and signature systems have no effect on a superheavy Mek; its ECM still works (IO:AE p. 157). */
function mekStealthEffectFacts(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    perspective: RuntimeStatePerspective,
): readonly StealthEquipmentFacts[] {
    const facts = buildMekStealthFacts(unit, state, statusTopology, perspective);
    return unit.entity.isSuperHeavy() ? facts.filter(entry => !isStealthSystemEquipment(entry.equipment)) : facts;
}

function settleStealthSystems(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    completeTransitions: boolean,
): MekUnitRuntimeState {
    let settled = state;
    const facts = buildMekStealthFacts(unit, state, statusTopology, 'preview');
    const functionalEcm = hasFunctionalEcmForStealth(facts);
    for (const fact of facts) {
        if (!isStealthSystemEquipment(fact.equipment)
            || !isSwitchableStealthEquipment(fact.equipment)) continue;
        const current = fact.state ?? 'disabled';
        const next = (isStealthEquipment(fact.equipment)
            || isVoidSignatureEquipment(fact.equipment)) && !functionalEcm
            ? 'disabled'
            : !completeTransitions ? current
                : current === 'enabling' ? 'enabled'
                    : current === 'disabling' ? 'disabled' : current;
        if (next !== current) {
            settled = withStealthState(unit, settled, fact.componentId, next) ?? settled;
        }
    }
    return settled;
}

function endTurn(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    policy: HeatAutomationPolicy,
    statusTopology: RuntimeEquipmentStatusTopology,
    heatContext: MekHeatRuntimeContextV2,
): MekUnitRuntimeState | null | 'unsupported' {
    // Heat is deliberately evaluated before pending equipment/damage commit. Pending engine hits
    // generate heat now, while only committed sink loss changes this turn's cooling capacity.
    const heatResult = resolveEndTurnMekHeatContextV2(
        heatContext,
        entity,
        buildHeatKernelInput(unit, state, statusTopology),
        policy,
    );
    if (heatResult.kind === 'unsupported') return 'unsupported';
    const heatApplied = heatResult.application;
    const preCommit = heatApplied?.changed ? withSettledHeat(state, heatApplied) : state;
    // Charged-component explosions resolve against preview damage before the pending facts commit.
    const criticalExploded = applyPendingMekCriticalExplosions(unit, entity, index, preCommit) ?? preCommit;
    const expanded = expandPendingPpcCapacitorExplosions(unit, entity, index, criticalExploded)
        ?? criticalExploded;
    const escalatingSettled = settleEscalatingFailures(unit, expanded);
    const ppcSettled = settlePpcCapacitors(unit, entity, index, escalatingSettled);
    const gaussSettled = settleGaussPower(unit, ppcSettled);
    const equipmentSettled = settleBombastLasers(
        unit,
        index,
        unit.ruleset,
        gaussSettled,
    );
    const arraysSettled = settleMachineGunArrays(unit, equipmentSettled);
    const shieldsSettled = lowerCoreShields(unit, arraysSettled);
    const coolantSettled = settleCoolantPods(unit, shieldsSettled);
    const hpgSettled = settleMobileHpgs(unit, coolantSettled);
    const suitesSettled = settleElectronicSuites(unit, hpgSettled, statusTopology);
    const electronicSettled = suitesSettled.heat.heatsinksOffNext === undefined ? suitesSettled
        : { ...suitesSettled, heat: canonicalizeMekHeatStateV2(settleHeatSinkSwitch(suitesSettled.heat)) };
    const stealthSettled = settleStealthSystems(unit, electronicSettled, statusTopology, true);
    const committed = commitPending(unit, entity, index, stealthSettled) ?? stealthSettled;
    // Core p. 188: a newly attached pod guides missiles from the following turn.
    let podsActivated = committed;
    for (const [locationId, location] of committed.locations) {
        const fresh = location.conditions.get('new-narc') ?? 0;
        if (!fresh) continue;
        podsActivated = withLocationCondition(podsActivated, locationId, 'new-narc', 0) ?? podsActivated;
        const active = location.conditions.get('narc') ?? 0;
        podsActivated = withLocationCondition(podsActivated, locationId, 'narc', active + fresh) ?? podsActivated;
    }
    const deathsSettled = commitCrewDeaths(podsActivated);
    const conditions = conditionsCarriedIntoNextTurn(deathsSettled.conditions);
    const turn = createPristineMekTurnStateV2(Math.min(
        deathsSettled.turn.turnCounter + 1,
        MAX_MEK_TURN_NUMBER,
    ));
    if (deathsSettled === state
        && conditions.size === state.conditions.size
        && mekTurnStatesEqualV2(state.turn, turn)) return null;
    return {
        ...deathsSettled,
        conditions: new ImmutableSet(conditions),
        turn: deathsSettled.turn.artillery ? { ...turn, artillery: deathsSettled.turn.artillery } : turn,
    };
}

function withLocationArmorDamage(
    state: MekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
    amount: number,
): MekUnitRuntimeState {
    const locations = new Map(state.locations);
    const current = locations.get(locationId) ?? emptyLocationRuntimeState();
    const armor = new Map(current.armorDamage.map(item => [item.faceId, item.damage]));
    const nextDamage = (armor.get(faceId) ?? 0) + amount;
    if (nextDamage === 0) armor.delete(faceId);
    else armor.set(faceId, nextDamage);
    const armorDamage = Object.freeze([...armor]
        .sort(([left], [right]) => compareText(left, right))
        .map(([id, damage]) => Object.freeze({ faceId: id, damage })));
    if (current.internalDamage === 0 && armorDamage.length === 0 && current.conditions.size === 0) {
        locations.delete(locationId);
    }
    else locations.set(locationId, Object.freeze({ ...current, armorDamage }));
    return { ...state, locations: new ImmutableIndex(locations) };
}

function withLocationInternalDamage(
    state: MekUnitRuntimeState,
    locationId: LocationId,
    amount: number,
): MekUnitRuntimeState {
    const locations = new Map(state.locations);
    const current = locations.get(locationId) ?? emptyLocationRuntimeState();
    const internalDamage = current.internalDamage + amount;
    if (internalDamage === 0 && current.armorDamage.length === 0 && current.conditions.size === 0) {
        locations.delete(locationId);
    }
    else locations.set(locationId, Object.freeze({ ...current, internalDamage }));
    return { ...state, locations: new ImmutableIndex(locations) };
}

function withLocationCondition(
    state: MekUnitRuntimeState,
    locationId: LocationId,
    condition: MekLocationConditionKey,
    value: number,
): MekUnitRuntimeState | null {
    const locations = new Map(state.locations);
    const current = locations.get(locationId) ?? emptyLocationRuntimeState();
    const existing = current.conditions.get(condition) ?? 0;
    const pendingByLocation = new Map(state.pendingCombat.locationConditions);
    const pending = new Map(pendingByLocation.get(locationId) ?? []);
    const clearedPending = pending.delete(condition);
    if (clearedPending) {
        if (pending.size === 0) pendingByLocation.delete(locationId);
        else pendingByLocation.set(locationId, new ImmutableIndex(pending));
    }
    if (existing === value && !clearedPending) return null;
    if (existing !== value) {
        const conditions = new Map(current.conditions);
        if (value === 0) conditions.delete(condition);
        else conditions.set(condition, value);
        if (current.internalDamage === 0 && current.armorDamage.length === 0 && conditions.size === 0) {
            locations.delete(locationId);
        } else {
            locations.set(locationId, Object.freeze({
                ...current,
                conditions: new ImmutableIndex(conditions),
            }));
        }
    }
    return {
        ...state,
        locations: new ImmutableIndex(locations),
        pendingCombat: clearedPending
            ? Object.freeze({
                ...state.pendingCombat,
                locationConditions: new ImmutableIndex(pendingByLocation),
            })
            : state.pendingCombat,
    };
}

function withPendingLocationCondition(
    state: MekUnitRuntimeState,
    locationId: LocationId,
    condition: MekLocationConditionKey,
    value: number,
): MekUnitRuntimeState | null {
    const pendingByLocation = new Map(state.pendingCombat.locationConditions);
    const pending = new Map(pendingByLocation.get(locationId) ?? []);
    const committed = state.locations.get(locationId)?.conditions.get(condition) ?? 0;
    const existing = pending.has(condition) ? pending.get(condition)! : committed;
    if (existing === value) return null;
    if (value === committed) pending.delete(condition);
    else pending.set(condition, value);
    if (pending.size === 0) pendingByLocation.delete(locationId);
    else pendingByLocation.set(locationId, new ImmutableIndex(pending));
    return {
        ...state,
        pendingCombat: Object.freeze({
            ...state.pendingCombat,
            locationConditions: new ImmutableIndex(pendingByLocation),
        }),
    };
}

function criticalRuntimeView(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
): MekCriticalRuntimeViewV2 {
    let committedStatus: RuntimeEquipmentStatusKernel | undefined;
    let previewStatus: RuntimeEquipmentStatusKernel | undefined;
    const createStatus = (perspective: RuntimeStatePerspective) => new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, perspective),
        { rules: unit.ruleset, family: 'mek' },
    );
    const status = (perspective: RuntimeStatePerspective) => perspective === 'committed'
        ? committedStatus ??= createStatus(perspective)
        : previewStatus ??= createStatus(perspective);
    return Object.freeze({
        remainingArmor: (faceId: ArmorFaceId, perspective: RuntimeStatePerspective) => {
            const face = unit.index.armorFaces.get(faceId);
            if (!face) throw new Error(`Unknown armor face ${faceId}`);
            return Math.max(0, face.maximumPoints - armorDamage(state, faceId, perspective));
        },
        remainingInternal: (locationId: LocationId, perspective: RuntimeStatePerspective) => {
            const location = unit.index.locations.get(locationId);
            if (!location) throw new Error(`Unknown location ${locationId}`);
            return Math.max(0, location.internalPoints - internalDamage(state, locationId, perspective));
        },
        criticalHits: (slotId: CriticalSlotId, perspective: RuntimeStatePerspective) => {
            if (!unit.index.slots.has(slotId)) throw new Error(`Unknown critical slot ${slotId}`);
            return criticalHits(state, slotId, perspective);
        },
        componentStatus: (componentId: ComponentId, perspective: RuntimeStatePerspective = 'committed') => {
            if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
            return status(perspective).component(componentId).status;
        },
        componentMode: (componentId: ComponentId) => {
            return effectiveComponentMode(unit, state, componentId);
        },
        componentGaussPower: (componentId: ComponentId) => gaussPowerState(unit, state, componentId),
        componentEscalatingFailure: (componentId: ComponentId) => {
            if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
            return state.components.get(componentId)?.escalatingFailure;
        },
        componentPpcCapacitor: (componentId: ComponentId) => {
            if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
            return state.components.get(componentId)?.ppcCapacitor;
        },
        componentBombastLaser: (componentId: ComponentId) => {
            if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
            return state.components.get(componentId)?.bombastLaser;
        },
        ammoLoadout: (componentId: ComponentId) => requireAmmoLoadout(
            unit,
            componentId,
            state.ammo.get(componentId)?.munitionOverride,
        ),
        ammoEquipment: (componentId: ComponentId) => requireAmmoLoadout(
            unit, componentId, state.ammo.get(componentId)?.munitionOverride,
        ).equipment,
        ammoHotLoaded: (componentId: ComponentId) => unit.rules.hotLoadedAmmo && state.ammo.get(componentId)?.hotLoaded === true,
        remainingAmmo: (componentId: ComponentId) => {
            const ammo = state.ammo.get(componentId);
            return requireAmmoCapacity(unit, componentId, ammo?.munitionOverride) - (ammo?.shotsSpent ?? 0);
        },
    });
}

function applyMekBlowOffPlan(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    plan: MekBlowOffPlanV2,
    target: 'committed' | 'pending',
): MekUnitRuntimeState | null {
    if (plan.kind === 'absorbed') {
        const slot = unit.index.slots.get(plan.slotId);
        if (!slot) throw new Error(`Unknown critical slot ${plan.slotId}`);
        return target === 'pending'
            ? withPendingCombatDelta(state, 'criticalHits', plan.slotId, 1)
            : withCriticalHits(state, slot, 1);
    }
    return target === 'pending'
        ? withPendingLocationCondition(state, plan.locationId, 'blown-off', 1)
        : withLocationCondition(state, plan.locationId, 'blown-off', 1);
}

function applyMekCriticalRollPlan(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    plan: Extract<MekCriticalRollPlanV2, { readonly kind: 'applied' }>,
    target: 'committed' | 'pending',
    applyExplosion: boolean,
    applyPilotHits: boolean,
    settlePendingExplosion: boolean,
    statusTopology: RuntimeEquipmentStatusTopology,
    followUp?: Extract<CBTUnitCommand, { type: 'apply-mek-critical-roll' }>['explosionFollowUp'],
): MekUnitRuntimeState {
    const slot = unit.index.slots.get(plan.slotId);
    if (!slot) throw new Error(`Unknown critical slot ${plan.slotId}`);
    let next = target === 'pending'
        ? withPendingCombatDelta(state, 'criticalHits', plan.slotId, 1)
        : withCriticalHits(state, slot, 1);
    if (!applyExplosion) {
        if (plan.explosion || plan.pendingExplosion) {
            for (const componentId of slot.componentIds) {
                next = clearDestroyedComponentLifecycle(next, componentId);
            }
        }
        return next;
    }
    const event = followUp && { ...followUp, locationId: plan.targetLocationId };
    if (plan.explosion) {
        return applyMekEquipmentExplosionPlan(unit, next, plan.explosion, target, applyPilotHits, event);
    }
    if (plan.pendingExplosion && settlePendingExplosion) {
        const pending = projectPendingMekCriticalExplosionV2(
            unit.entity,
            unit.index,
            unit.ruleset,
            criticalRuntimeView(unit, next, statusTopology),
            new Set<string>(),
        );
        return pending
            ? applyMekEquipmentExplosionPlan(unit, next, pending.explosion, target, applyPilotHits, event)
            : next;
    }
    return next;
}

function applyMekEquipmentExplosionPlan(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    explosion: MekEquipmentExplosionPlanV2,
    target: 'committed' | 'pending',
    applyPilotHits = true,
    event?: Readonly<{ eventId: string; locationId: LocationId; checkCriticals: boolean;
        consciousness?: import('./mek-turn-state-v2').ExplosionConsciousnessProgress }>,
): MekUnitRuntimeState {
    let next = state;
    for (const componentId of explosion.destroyComponentIds) {
        next = destroyComponentForCriticalExplosion(unit, next, componentId, target);
    }
    for (const damage of explosion.locations) {
        if (damage.armorFaceId !== undefined && damage.armorDamage > 0) {
            next = target === 'pending'
                ? withPendingCombatDelta(next, 'armorDamage', damage.armorFaceId, damage.armorDamage)
                : withLocationArmorDamage(next, damage.locationId, damage.armorFaceId, damage.armorDamage);
        }
        if (damage.internalDamage > 0) {
            next = target === 'pending'
                ? withPendingCombatDelta(next, 'locationInternalDamage', damage.locationId, damage.internalDamage)
                : withLocationInternalDamage(next, damage.locationId, damage.internalDamage);
        }
    }
    if (event) {
        const perspective = target === 'pending' ? 'preview' : 'committed';
        const locations = explosion.locations.filter(row => row.internalDamage > 0 || row.armorDamage > 0).map(row => {
            const destroyed = internalDamage(next, row.locationId, perspective) >= unit.index.locations.get(row.locationId)!.internalPoints;
            return { locationId: row.locationId,
                ...(event.checkCriticals && row.internalDamage ? { critical: destroyed ? 'destroyed' as const : 'damaged' as const } : {}),
                ...(event.checkCriticals && row.internalDamage && row.protection === 'case-ii' ? { caseII: true as const } : {}),
            };
        });
        next = { ...next, turn: { ...next.turn, pendingCriticalEvents: [
            { type: 'explosion', eventId: event.eventId, locationId: event.locationId, target, pilotHits: explosion.pilotHits, locations,
                ...(event.consciousness ? { consciousness: event.consciousness } : {}) },
            ...(next.turn.pendingCriticalEvents ?? []),
        ] } };
    } else if (applyPilotHits && explosion.pilotHits > 0) {
        const pilot = [...unit.index.crewPositions.values()]
            .sort((left, right) => left.occurrence - right.occurrence)[0];
        if (pilot) {
            const current = CrewMember.from(next.crew.get(pilot.id));
            next = withCrewEdit(next, pilot.id, {
                wounds: Math.min(MAX_CREW_WOUNDS, current.wounds + explosion.pilotHits),
                unconscious: current.unconscious,
                ejected: current.ejected,
            }) ?? next;
        }
    }
    if (explosion.automaticCritical) {
        const slot = unit.index.slots.get(explosion.automaticCritical.slotId);
        if (!slot) throw new Error(`Unknown critical slot ${explosion.automaticCritical.slotId}`);
        next = target === 'pending'
            ? withPendingCombatDelta(
                next,
                'criticalHits',
                explosion.automaticCritical.slotId,
                explosion.automaticCritical.hits,
            )
            : withCriticalHits(
                next,
                slot,
                explosion.automaticCritical.hits,
            );
    }
    return target === 'committed'
        ? clearNarcFromCommittedPhysicallyDestroyedLocations(unit, next)
        : next;
}

function destroyComponentForCriticalExplosion(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    target: 'committed' | 'pending',
): MekUnitRuntimeState {
    const slots = [...unit.index.slots.values()].filter(slot => slot.componentIds.includes(componentId));
    let next = state;
    if (slots.length === 0) {
        return target === 'pending'
            ? withPendingComponentStatuses(next, [componentId], 'destroyed') ?? next
            : withComponentStatuses(next, [componentId], 'destroyed') ?? next;
    }
    for (const slot of slots) {
        const perspective = target === 'pending' ? 'preview' : 'committed';
        const remaining = mekCriticalSlotDirectHitThreshold(slot) - criticalHits(next, slot.id, perspective);
        if (remaining <= 0) continue;
        next = target === 'pending'
            ? withPendingCombatDelta(next, 'criticalHits', slot.id, remaining)
            : withCriticalHits(next, slot, remaining);
    }
    return clearDestroyedComponentLifecycle(next, componentId);
}

function clearDestroyedComponentLifecycle(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
): MekUnitRuntimeState {
    const current = state.components.get(componentId);
    if (!current?.ppcCapacitor && !current?.bombastLaser) return state;
    const { ppcCapacitor: _ppc, bombastLaser: _bombast, ...remaining } = current;
    const components = new Map(state.components);
    if (componentStateEmpty(remaining)) components.delete(componentId);
    else components.set(componentId, Object.freeze(remaining));
    return { ...state, components: new ImmutableIndex(components) };
}

function emptyLocationRuntimeState(): LocationRuntimeState {
    return Object.freeze({
        internalDamage: 0,
        armorDamage: Object.freeze([]),
        conditions: new ImmutableIndex<MekLocationConditionKey, number>([]),
    });
}

function withCriticalHits(
    state: MekUnitRuntimeState,
    slot: MekIndexedCriticalSlot,
    hits: number,
): MekUnitRuntimeState {
    const slots = new Map(state.slots);
    const current = slots.get(slot.id);
    const threshold = mekCriticalSlotDirectHitThreshold(slot);
    const nextHits = (current?.hits ?? 0) + hits;
    if (nextHits === 0) slots.delete(slot.id);
    else {
        const wasUnavailable = (current?.hits ?? 0) >= threshold;
        const destroyedTurn = nextHits < threshold
            ? undefined
            : wasUnavailable
                ? current?.destroyedTurn
                : state.turn.turnCounter || undefined;
        slots.set(slot.id, Object.freeze({
            hits: nextHits,
            ...(destroyedTurn === undefined ? {} : { destroyedTurn }),
        }));
    }
    return { ...state, slots: new ImmutableIndex(slots) };
}

type ElectronicModeReduction =
    | Readonly<{ readonly kind: 'not-electronic' }>
    | Readonly<{ readonly kind: 'invalid' }>
    | Readonly<{ readonly kind: 'handled'; readonly state: MekUnitRuntimeState | null }>;

function reduceMobileHpgMode(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    componentId: ComponentId,
    requestedMode: string,
): MekUnitRuntimeState | null | 'invalid' {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!isMobileHpgEquipment(equipment) || !isMobileHpgMode(requestedMode)) return 'invalid';
    const fact = buildMekMobileHpgFacts(unit, state, statusTopology, 'committed')
        .find(candidate => candidate.componentId === componentId);
    if (!fact?.operational) return 'invalid';
    const movement = state.movementPsr.movement;
    const reason = mobileHpgModeChangeReason(equipment, fact.mode, requestedMode, {
        fusionEngine: unit.entity.mountedEngine().isFusion,
        selectedWeaponAttack: [...state.attackerTargeting.components.values()]
            .some(component => component.selection !== undefined),
        movementMode: movement?.mode ?? 'stationary',
        movementDistance: movement?.distance ?? 0,
    });
    if (reason !== null) return 'invalid';
    const changed = withComponentMode(state, componentId, requestedMode, HPG_IDLE_MODE);
    return changed === null ? null : {
        ...changed,
        turn: canonicalizeMekTurnStateV2({ ...changed.turn, phaseStateChanged: true }),
    };
}

function buildMekMobileHpgFacts(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    perspective: RuntimeStatePerspective,
): readonly MobileHpgComponentFact[] {
    const status = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, perspective),
        { rules: unit.ruleset, family: 'mek' },
    );
    const unavailable = state.destroyed || state.conditions.has('shutdown');
    return Object.freeze([...unit.index.components].flatMap(([componentId, component]) => {
        const equipment = component.kind === 'equipment' ? component.mount.equipment : undefined;
        if (!equipment || !isMobileHpgEquipment(equipment)) return [];
        return [Object.freeze({
            componentId,
            equipment,
            mode: state.components.get(componentId)?.mode,
            operational: !unavailable && status.component(componentId).status === 'available',
        })];
    }));
}

function settleMobileHpgs(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const [componentId, component] of unit.index.components) {
        if (component.kind !== 'equipment' || !isMobileHpgEquipment(component.mount.equipment)) continue;
        const current = settled.components.get(componentId)?.mode;
        const mode = settleMobileHpgMode(
            component.mount.equipment,
            current,
            unit.entity.weightClass() === 'Large Support',
        );
        if (mode === mobileHpgMode(current)) continue;
        settled = withComponentMode(settled, componentId, mode, HPG_IDLE_MODE) ?? settled;
    }
    return settled;
}

function reduceElectronicComponentMode(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    componentId: ComponentId,
    requestedMode: string,
): ElectronicModeReduction {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!equipment) return Object.freeze({ kind: 'not-electronic' });
    const plan = planElectronicModeRequest(
        buildMekElectronicFacts(unit, state, statusTopology, 'committed'),
        componentId,
        requestedMode,
    );
    if (plan.kind === 'not-electronic') return Object.freeze({ kind: 'not-electronic' });
    if (plan.kind === 'invalid') return Object.freeze({ kind: 'invalid' });
    if (plan.kind === 'unchanged') return Object.freeze({ kind: 'handled', state: null });
    // A heat sink switches as the bulk heat-sink switch does: at once until the unit's first move of the game, otherwise
    // in the End Phase (Core p. 103; TW p. 160; `heatSinkSwitchIsImmediate`).
    const atOnce = isPrototypeDoubleHeatSinkEquipment(equipment)
        && heatSinkSwitchIsImmediate(state.turn, state.movementPsr.movement != null);
    let next = state;
    for (const update of plan.updates) {
        const defaultMode = mekComponentModes(
            unit.entity,
            unit.index,
            update.componentId,
            unit.ruleset,
        ).defaultMode;
        const mode = atOnce ? settlePowerMode(update.mode) : update.mode;
        next = withComponentMode(next, update.componentId, mode, defaultMode) ?? next;
    }
    if (next === state) return Object.freeze({ kind: 'handled', state: null });
    return Object.freeze({
        kind: 'handled',
        state: {
            ...next,
            turn: canonicalizeMekTurnStateV2({ ...next.turn, phaseStateChanged: true }),
        },
    });
}

function buildMekElectronicFacts(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
    perspective: RuntimeStatePerspective,
): readonly ElectronicComponentFact[] {
    const status = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, perspective),
        { rules: unit.ruleset, family: 'mek' },
    );
    const unavailable = state.destroyed || state.conditions.has('shutdown');
    return Object.freeze([...unit.index.components].flatMap(([componentId, component]) => {
        if (component.kind !== 'equipment' || !component.mount.equipment) return [];
        const equipment = component.mount.equipment;
        const claims = electronicClaims(equipment);
        if ((!claims.ecm && !claims.probe && !isPowerControlledEquipment(equipment))
            || isBulkSwitchedPrototypeHeatSink(unit.entity, equipment)) return [];
        return [Object.freeze({
            componentId,
            equipment,
            mode: state.components.get(componentId)?.mode,
            operational: (!unavailable || !state.destroyed && isPrototypeDoubleHeatSinkEquipment(equipment))
                && status.component(componentId).status === 'available',
        })];
    }));
}



function settleElectronicSuites(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
): MekUnitRuntimeState {
    let settled = state;
    const updates = planElectronicSettlement(
        buildMekElectronicFacts(unit, state, statusTopology, 'committed'),
    );
    for (const update of updates) {
        const defaultMode = mekComponentModes(
            unit.entity,
            unit.index,
            update.componentId,
            unit.ruleset,
        ).defaultMode;
        settled = withComponentMode(
            settled,
            update.componentId,
            update.mode,
            defaultMode,
        ) ?? settled;
    }
    return settled;
}

function componentStealthState(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
): StealthState {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!equipment || !isStealthSystemEquipment(equipment)) {
        throw new Error(`Component ${componentId} is not a stealth system`);
    }
    const rawMode = state.components.get(componentId)?.mode
        ?? mekComponentModes(unit.entity, unit.index, componentId, unit.ruleset).defaultMode;
    return stealthStateForMode(equipment, rawMode);
}

function withStealthState(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    stealth: StealthState,
    markEquipmentStateChanged = false,
): MekUnitRuntimeState | null {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!equipment || !isSwitchableStealthEquipment(equipment)) return null;
    const modes = mekComponentModes(unit.entity, unit.index, componentId, unit.ruleset);
    const enabled = modes.modes.find(mode => mode.toLowerCase() === 'on');
    const disabled = modes.modes.find(mode => mode.toLowerCase() === 'off');
    if (!enabled || !disabled) return null;
    const mode = stealth === 'enabling' ? STEALTH_ENABLING_MODE
        : stealth === 'disabling' ? STEALTH_DISABLING_MODE
            : stealth === 'enabled' ? enabled : disabled;
    const changed = withComponentMode(state, componentId, mode, modes.defaultMode);
    if (!changed || !markEquipmentStateChanged) return changed;
    return {
        ...changed,
        turn: canonicalizeMekTurnStateV2({ ...changed.turn, phaseStateChanged: true }),
    };
}

function gaussPowerState(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
): MekGaussPowerState {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!unit.index.components.has(componentId)) throw new Error(`Unknown component ${componentId}`);
    if (!isGaussEquipment(equipment)) return GAUSS_POWERED_UP;
    return state.components.get(componentId)?.gaussPower ?? GAUSS_POWERED_UP;
}

function withGaussPowerState(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    gaussPower: MekGaussPowerState,
    markEquipmentStateChanged = false,
): MekUnitRuntimeState | null {
    const components = new Map(state.components);
    const current = components.get(componentId) ?? {};
    const existing = current.gaussPower ?? GAUSS_POWERED_UP;
    if (existing === gaussPower) return null;
    const { gaussPower: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(gaussPower === GAUSS_POWERED_UP ? {} : { gaussPower }),
    });
    if (componentStateEmpty(next)) components.delete(componentId);
    else components.set(componentId, next);
    return {
        ...state,
        components: new ImmutableIndex(components),
        turn: markEquipmentStateChanged
            ? canonicalizeMekTurnStateV2({ ...state.turn, phaseStateChanged: true })
            : state.turn,
    };
}

function settleGaussPower(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const [componentId, definition] of unit.index.components) {
        if (definition.kind !== 'equipment'
            || !isGaussEquipment(definition.mount.equipment)) continue;
        const current = gaussPowerState(unit, settled, componentId);
        const next = settledGaussPowerState(current);
        if (next !== current) settled = withGaussPowerState(settled, componentId, next) ?? settled;
    }
    return settled;
}

function settleEscalatingFailures(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const [componentId, definition] of unit.index.components) {
        if (definition.kind !== 'equipment') continue;
        const failure = escalatingFailureDefinition(unit, componentId);
        if (!failure) continue;
        const components = settleEscalatingFailureComponentState(settled.components, failure);
        if (components !== null) settled = { ...settled, components };
    }
    return settled;
}

interface PpcCapacitorPair {
    readonly capacitorId: ComponentId;
    readonly weaponId: ComponentId;
}

function withPpcCapacitorState(
    state: MekUnitRuntimeState,
    pair: PpcCapacitorPair,
    chargeState?: PpcCapacitorRuntimeState['chargeState'],
    firedThisTurn?: true,
    markEquipmentStateChanged = false,
): MekUnitRuntimeState | null {
    const components = new Map(state.components);
    const current = components.get(pair.capacitorId) ?? {};
    const currentPpc = current.ppcCapacitor;
    const nextPpc = chargeState === undefined && firedThisTurn === undefined
        ? undefined
        : Object.freeze({
            weaponId: pair.weaponId,
            ...(chargeState === undefined ? {} : { chargeState }),
            ...(firedThisTurn === undefined ? {} : { firedThisTurn }),
        });
    if (currentPpc?.weaponId === nextPpc?.weaponId
        && currentPpc?.chargeState === nextPpc?.chargeState
        && currentPpc?.firedThisTurn === nextPpc?.firedThisTurn) return null;

    const { ppcCapacitor: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(nextPpc === undefined ? {} : { ppcCapacitor: nextPpc }),
    });
    if (componentStateEmpty(next)) components.delete(pair.capacitorId);
    else components.set(pair.capacitorId, next);
    return {
        ...state,
        components: new ImmutableIndex(components),
        turn: markEquipmentStateChanged
            ? canonicalizeMekTurnStateV2({ ...state.turn, phaseStateChanged: true })
            : state.turn,
    };
}

function settlePpcCapacitorPair(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    pair: PpcCapacitorPair,
): MekUnitRuntimeState | null {
    const lifecycle = state.components.get(pair.capacitorId)?.ppcCapacitor;
    if (!lifecycle || lifecycle.weaponId !== pair.weaponId) return null;
    const usable = componentRuntimeStatus(unit, state, pair.capacitorId, 'preview') === 'available'
        && componentRuntimeStatus(unit, state, pair.weaponId, 'preview') === 'available';
    const chargeState = usable && lifecycle.chargeState === PPC_CAPACITOR_CHARGING_STATE
        ? PPC_CAPACITOR_CHARGED_STATE
        : usable ? lifecycle.chargeState : undefined;
    return withPpcCapacitorState(state, pair, chargeState);
}

function settlePpcCapacitors(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const pair of ppcCapacitorPairs(entity, index)) {
        settled = settlePpcCapacitorPair(unit, settled, pair) ?? settled;
    }
    return settled;
}

function expandPendingPpcCapacitorExplosions(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
    only?: PpcCapacitorPair,
): MekUnitRuntimeState | null {
    let expanded = state;
    let changed = false;
    const pairs = only ? [only] : ppcCapacitorPairs(entity, index);
    for (const pair of pairs) {
        const lifecycle = expanded.components.get(pair.capacitorId)?.ppcCapacitor;
        if (!lifecycle?.chargeState || lifecycle.weaponId !== pair.weaponId
            || componentRuntimeStatus(unit, expanded, pair.capacitorId) === 'destroyed'
            || componentRuntimeStatus(unit, expanded, pair.weaponId) === 'destroyed'
            || !hasPendingDirectPpcHit(unit, expanded, pair)) continue;

        const pendingCritical = new Map(expanded.pendingCombat.criticalHits);
        const pendingComponents = new Map(expanded.pendingCombat.componentStatus);
        for (const componentId of [pair.weaponId, pair.capacitorId]) {
            const slots = componentSlots(unit, componentId);
            if (slots.length === 0) pendingComponents.set(componentId, 'destroyed');
            for (const slot of slots) {
                const committed = expanded.slots.get(slot.id)?.hits ?? 0;
                const remaining = mekCriticalSlotDirectHitThreshold(slot) - committed;
                if (remaining > 0) pendingCritical.set(slot.id, remaining);
                else pendingCritical.delete(slot.id);
            }
        }
        expanded = {
            ...expanded,
            pendingCombat: Object.freeze({
                ...expanded.pendingCombat,
                criticalHits: new ImmutableIndex(pendingCritical),
                componentStatus: new ImmutableIndex(pendingComponents),
            }),
        };
        expanded = withPpcCapacitorState(expanded, pair) ?? expanded;
        changed = true;
    }
    return changed ? expanded : null;
}

function explodeCommittedPpcCapacitorPairs(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    before: MekUnitRuntimeState,
    after: MekUnitRuntimeState,
    directHitComponentIds: ReadonlySet<ComponentId>,
): MekUnitRuntimeState {
    let exploded = after;
    const pendingCritical = new Map(after.pendingCombat.criticalHits);
    const pendingComponents = new Map(after.pendingCombat.componentStatus);
    let pendingRebased = false;
    for (const pair of ppcCapacitorPairs(entity, index)) {
        if (!directHitComponentIds.has(pair.capacitorId) && !directHitComponentIds.has(pair.weaponId)) continue;
        const lifecycle = before.components.get(pair.capacitorId)?.ppcCapacitor;
        if (!lifecycle?.chargeState || lifecycle.weaponId !== pair.weaponId
            || componentRuntimeStatus(unit, before, pair.capacitorId) === 'destroyed'
            || componentRuntimeStatus(unit, before, pair.weaponId) === 'destroyed') continue;
        for (const componentId of [pair.weaponId, pair.capacitorId]) {
            const slots = componentSlots(unit, componentId);
            if (slots.length === 0) {
                exploded = withComponentStatuses(exploded, [componentId], 'destroyed') ?? exploded;
                if (pendingComponents.get(componentId) === 'destroyed') {
                    pendingComponents.delete(componentId);
                    pendingRebased = true;
                }
            }
            for (const slot of slots) {
                const capacity = mekCriticalSlotDirectHitThreshold(slot);
                const current = exploded.slots.get(slot.id)?.hits ?? 0;
                if (current < capacity) exploded = withCriticalHits(exploded, slot, capacity - current);
                const pending = pendingCritical.get(slot.id);
                if (pending !== undefined && pending > 0) {
                    pendingCritical.delete(slot.id);
                    pendingRebased = true;
                }
            }
        }
        exploded = withPpcCapacitorState(exploded, pair) ?? exploded;
    }
    return !pendingRebased ? exploded : {
        ...exploded,
        pendingCombat: Object.freeze({
            ...exploded.pendingCombat,
            criticalHits: new ImmutableIndex(pendingCritical),
            componentStatus: new ImmutableIndex(pendingComponents),
        }),
    };
}

function hasPendingDirectPpcHit(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    pair: PpcCapacitorPair,
): boolean {
    if ([pair.capacitorId, pair.weaponId].some(componentId =>
        state.pendingCombat.componentStatus.get(componentId) === 'destroyed')) return true;
    return [pair.capacitorId, pair.weaponId].some(componentId =>
        componentSlots(unit, componentId).some(slot => {
            const delta = state.pendingCombat.criticalHits.get(slot.id) ?? 0;
            const committed = state.slots.get(slot.id)?.hits ?? 0;
            return delta > 0 && committed + delta >= mekCriticalSlotDirectHitThreshold(slot);
        }));
}

function ppcCapacitorPairs(entity: MekEntity, index: MekRuntimeIndex): readonly PpcCapacitorPair[] {
    return [...index.relationships.linkedTargetBySource.keys()].flatMap(capacitorId => {
        const weaponId = ppcCapacitorWeaponId(entity, index, capacitorId);
        return weaponId === undefined ? [] : [Object.freeze({ capacitorId, weaponId })];
    });
}

function componentSlots(unit: MekRuntimeSource, componentId: ComponentId) {
    return [...unit.index.slots.values()].filter(slot => slot.componentIds.includes(componentId));
}

function withBombastLaserState(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    chargeState?: BombastLaserRuntimeState['chargeState'],
    firedThisTurn?: true,
    markEquipmentStateChanged = false,
): MekUnitRuntimeState | null {
    const components = new Map(state.components);
    const current = components.get(componentId) ?? {};
    const currentBombast = current.bombastLaser;
    const nextBombast = chargeState === undefined && firedThisTurn === undefined
        ? undefined
        : Object.freeze({
            ...(chargeState === undefined ? {} : { chargeState }),
            ...(firedThisTurn === undefined ? {} : { firedThisTurn }),
        });
    if (currentBombast?.chargeState === nextBombast?.chargeState
        && currentBombast?.firedThisTurn === nextBombast?.firedThisTurn) return null;
    const { bombastLaser: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(nextBombast === undefined ? {} : { bombastLaser: nextBombast }),
    });
    if (componentStateEmpty(next)) components.delete(componentId);
    else components.set(componentId, next);
    return {
        ...state,
        components: new ImmutableIndex(components),
        turn: markEquipmentStateChanged
            ? canonicalizeMekTurnStateV2({ ...state.turn, phaseStateChanged: true })
            : state.turn,
    };
}

function settleBombastLaser(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
): MekUnitRuntimeState | null {
    const lifecycle = state.components.get(componentId)?.bombastLaser;
    if (!lifecycle) return null;
    if (lifecycle.firedThisTurn === true
        || componentRuntimeStatus(unit, state, componentId, 'preview') !== 'available') {
        return withBombastLaserState(state, componentId);
    }
    return withBombastLaserState(
        state,
        componentId,
        lifecycle.chargeState === BOMBAST_LASER_CHARGING_STATE
            ? BOMBAST_LASER_CHARGED_STATE
            : lifecycle.chargeState,
    );
}

function settleBombastLasers(
    unit: MekRuntimeSource,
    index: MekRuntimeIndex,
    ruleset: CBTRuleset,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const componentId of index.components.keys()) {
        if (!isCoreBombastLaserComponent(index, componentId, ruleset)) continue;
        settled = settleBombastLaser(unit, settled, componentId) ?? settled;
    }
    return settled;
}

function withC3EmergencyMasterState(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    lifecycle?: C3EmergencyMasterRuntimeState,
): MekUnitRuntimeState | null {
    const components = new Map(state.components);
    const current = components.get(componentId) ?? {};
    const nextLifecycle = lifecycle?.mode === undefined && lifecycle?.operatingTurns === undefined
        ? undefined
        : Object.freeze({ ...lifecycle });
    const { c3EmergencyMaster: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(nextLifecycle === undefined ? {} : { c3EmergencyMaster: nextLifecycle }),
    });
    if (componentStatesEqual(current, next)) return null;
    if (componentStateEmpty(next)) components.delete(componentId);
    else components.set(componentId, next);
    return { ...state, components: new ImmutableIndex(components) };
}

function componentStateEmpty(state: ComponentRuntimeState): boolean {
    return state.statusOverride === undefined
        && state.mode === undefined
        && state.jammed === undefined
        && state.escalatingFailure === undefined
        && state.ppcCapacitor === undefined
        && state.bombastLaser === undefined
        && state.c3EmergencyMaster === undefined
        && state.gaussPower === undefined
        && state.shieldDamage === undefined
        && state.modularArmorDamage === undefined;
}

function componentStatesEqual(left: ComponentRuntimeState, right: ComponentRuntimeState): boolean {
    return left.statusOverride === right.statusOverride
        && left.mode === right.mode
        && left.jammed === right.jammed
        && left.escalatingFailure?.sequence === right.escalatingFailure?.sequence
        && left.escalatingFailure?.active === right.escalatingFailure?.active
        && left.ppcCapacitor?.weaponId === right.ppcCapacitor?.weaponId
        && left.ppcCapacitor?.chargeState === right.ppcCapacitor?.chargeState
        && left.ppcCapacitor?.firedThisTurn === right.ppcCapacitor?.firedThisTurn
        && left.bombastLaser?.chargeState === right.bombastLaser?.chargeState
        && left.bombastLaser?.firedThisTurn === right.bombastLaser?.firedThisTurn
        && left.c3EmergencyMaster?.mode === right.c3EmergencyMaster?.mode
        && left.c3EmergencyMaster?.operatingTurns === right.c3EmergencyMaster?.operatingTurns
        && left.gaussPower === right.gaussPower
        && left.shieldDamage?.absorptionDamage === right.shieldDamage?.absorptionDamage
        && left.shieldDamage?.capacityDamage === right.shieldDamage?.capacityDamage
        && left.modularArmorDamage === right.modularArmorDamage;
}

function withCrewEdit(
    state: MekUnitRuntimeState,
    positionId: CrewPositionId,
    edit: CrewStateEdit,
): MekUnitRuntimeState | null {
    const crew = withCrewMemberState(state.crew, positionId, edit);
    return crew === null ? null : {
        ...state,
        crew,
        turn: canonicalizeMekTurnStateV2({ ...state.turn, phaseStateChanged: true }),
    };
}

function commitPending(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState | null {
    if (!hasPending(state.pendingCombat)) return null;
    const exploded = applyPendingMekCriticalExplosions(unit, entity, index, state) ?? state;
    const expanded = expandPendingPpcCapacitorExplosions(unit, entity, index, exploded) ?? exploded;
    let result = expanded;
    for (const [faceId, amount] of expanded.pendingCombat.armorDamage) {
        const locationId = unit.index.armorFaces.get(faceId)?.locationId;
        if (!locationId) throw new Error(`Pending armor face disappeared from the baseline: ${faceId}`);
        result = withLocationArmorDamage(result, locationId, faceId, amount);
    }
    for (const [locationId, amount] of expanded.pendingCombat.locationInternalDamage) {
        result = withLocationInternalDamage(result, locationId, amount);
    }
    for (const [slotId, hits] of expanded.pendingCombat.criticalHits) {
        const slot = unit.index.slots.get(slotId);
        if (!slot) throw new Error(`Pending critical slot disappeared from the baseline: ${slotId}`);
        result = withCriticalHits(result, slot, hits);
    }
    for (const [componentId, status] of expanded.pendingCombat.componentStatus) {
        result = withComponentStatuses(result, [componentId], status) ?? result;
    }
    for (const [componentId, damage] of expanded.pendingCombat.shieldDamage) {
        if (damage.absorptionDamage !== 0) {
            result = withShieldDamage(
                result,
                componentId,
                'absorption',
                damage.absorptionDamage,
                'committed',
            );
        }
        if (damage.capacityDamage !== 0) {
            result = withShieldDamage(
                result,
                componentId,
                'capacity',
                damage.capacityDamage,
                'committed',
            );
        }
    }
    for (const [componentId, damage] of expanded.pendingCombat.modularArmorDamage) {
        result = withModularArmorDamage(result, componentId, damage, 'committed');
    }
    for (const [locationId, conditions] of expanded.pendingCombat.locationConditions) {
        for (const [condition, value] of conditions) {
            result = withLocationCondition(result, locationId, condition, value) ?? result;
        }
    }
    result = clearNarcFromCommittedPhysicallyDestroyedLocations(unit, result);
    const outsideHeat = expanded.pendingCombat.outsideHeat ?? 0;
    if (outsideHeat > 0) {
        result = { ...result, turn: canonicalizeMekTurnStateV2({
            ...result.turn, outsideHeat: addOutsideHeat(result.turn.outsideHeat ?? 0, outsideHeat),
        }) };
    }
    return { ...result, pendingCombat: emptyPending() };
}

function applyPendingMekCriticalExplosions(
    unit: MekRuntimeSource,
    entity: MekEntity,
    index: MekRuntimeIndex,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState | null {
    let next = state;
    const resolved = new Set<string>();
    const topology = unit.statusTopology;
    while (true) {
        const pending = projectPendingMekCriticalExplosionV2(
            entity,
            index,
            unit.ruleset,
            criticalRuntimeView(unit, next, topology),
            resolved,
        );
        if (!pending) break;
        resolved.add(pending.key);
        next = applyMekEquipmentExplosionPlan(unit, next, pending.explosion, 'pending');
    }
    return next === state ? null : next;
}

function armorDamage(state: MekUnitRuntimeState, faceId: ArmorFaceId, perspective: RuntimeStatePerspective): number {
    const pending = perspective === 'preview' ? state.pendingCombat.armorDamage.get(faceId) ?? 0 : 0;
    for (const location of state.locations.values()) {
        const face = location.armorDamage.find(item => item.faceId === faceId);
        if (face) return face.damage + pending;
    }
    return pending;
}

function modularArmorDamage(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective,
): number {
    const committed = state.components.get(componentId)?.modularArmorDamage ?? 0;
    return committed + (perspective === 'preview'
        ? state.pendingCombat.modularArmorDamage.get(componentId) ?? 0
        : 0);
}

function modularArmorRemaining(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective,
): number {
    requireModularArmor(unit, componentId);
    if (componentRuntimeStatus(unit, state, componentId, 'committed') !== 'available') return 0;
    return MODULAR_ARMOR_POINTS_PER_MOUNT - modularArmorDamage(state, componentId, perspective);
}

function requireModularArmor(unit: MekRuntimeSource, componentId: ComponentId): void {
    const equipment = equipmentForComponent(unit.index, componentId);
    if (!isModularArmorEquipment(equipment)) {
        throw new Error(`Unknown Modular Armor component ${componentId}`);
    }
}

function modularArmorComponentsAt(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    locationId: LocationId,
): readonly ComponentId[] {
    const ids = [...unit.index.components]
        .filter(([, component]) => component.kind === 'equipment'
            && isModularArmorEquipment(component.mount.equipment))
        .filter(([componentId]) => [...unit.index.slots.values()].some(slot =>
            slot.locationId === locationId && slot.componentIds.includes(componentId)))
        .map(([componentId]) => componentId)
        .filter(componentId => componentRuntimeStatus(unit, state, componentId, 'committed') === 'available')
        .sort(compareText);
    return Object.freeze(ids);
}

function armorMutationCapacity(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
    operation: 'damage' | 'repair',
    target: 'committed' | 'pending',
): number {
    const ordinary = ordinaryArmorMutationCapacity(unit, state, faceId, operation, target);
    const modular = modularArmorComponentsAt(unit, state, locationId).reduce((sum, componentId) => {
        const committed = modularArmorDamage(state, componentId, 'committed');
        const preview = modularArmorDamage(state, componentId, 'preview');
        const capacity = operation === 'damage'
            ? target === 'pending'
                ? MODULAR_ARMOR_POINTS_PER_MOUNT - preview
                : Math.min(
                    MODULAR_ARMOR_POINTS_PER_MOUNT - committed,
                    MODULAR_ARMOR_POINTS_PER_MOUNT - preview,
                )
            : target === 'pending' ? preview : Math.min(committed, preview);
        return sum + capacity;
    }, 0);
    return ordinary + modular;
}

function ordinaryArmorMutationCapacity(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    faceId: ArmorFaceId,
    operation: 'damage' | 'repair',
    target: 'committed' | 'pending',
): number {
    const face = unit.index.armorFaces.get(faceId);
    if (!face) return 0;
    const committed = armorDamage(state, faceId, 'committed');
    const preview = armorDamage(state, faceId, 'preview');
    if (operation === 'repair') {
        return target === 'pending' ? preview : Math.min(committed, preview);
    }
    return target === 'pending'
        ? face.maximumPoints - preview
        : Math.min(face.maximumPoints - committed, face.maximumPoints - preview);
}

function applyArmorMutation(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
    delta: number,
    target: 'committed' | 'pending',
): MekUnitRuntimeState {
    let next = state;
    let remaining = Math.abs(delta);
    const applyOrdinary = (): void => {
        const capacity = ordinaryArmorMutationCapacity(
            unit, next, faceId, delta > 0 ? 'damage' : 'repair', target,
        );
        const amount = Math.min(remaining, capacity);
        if (amount === 0) return;
        next = target === 'pending'
            ? withPendingCombatDelta(next, 'armorDamage', faceId, delta > 0 ? amount : -amount)
            : withLocationArmorDamage(next, locationId, faceId, delta > 0 ? amount : -amount);
        remaining -= amount;
    };
    const applyModular = (): void => {
        for (const componentId of modularArmorComponentsAt(unit, next, locationId)) {
            if (remaining === 0) break;
            const committed = modularArmorDamage(next, componentId, 'committed');
            const preview = modularArmorDamage(next, componentId, 'preview');
            const capacity = delta > 0
                ? target === 'pending'
                    ? MODULAR_ARMOR_POINTS_PER_MOUNT - preview
                    : Math.min(
                        MODULAR_ARMOR_POINTS_PER_MOUNT - committed,
                        MODULAR_ARMOR_POINTS_PER_MOUNT - preview,
                    )
                : target === 'pending' ? preview : Math.min(committed, preview);
            const amount = Math.min(remaining, capacity);
            if (amount === 0) continue;
            next = withModularArmorDamage(next, componentId, delta > 0 ? amount : -amount, target);
            remaining -= amount;
        }
    };
    if (delta > 0) {
        applyModular();
        applyOrdinary();
    } else {
        applyOrdinary();
        applyModular();
    }
    if (remaining !== 0) throw new Error('Armor mutation capacity changed during reduction');
    return next;
}

function withModularArmorDamage(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    delta: number,
    target: 'committed' | 'pending',
): MekUnitRuntimeState {
    if (target === 'pending') {
        const values = new Map(state.pendingCombat.modularArmorDamage);
        const next = (values.get(componentId) ?? 0) + delta;
        if (next === 0) values.delete(componentId);
        else values.set(componentId, next);
        return {
            ...state,
            pendingCombat: Object.freeze({
                ...state.pendingCombat,
                modularArmorDamage: new ImmutableIndex(values),
            }),
        };
    }
    const components = new Map(state.components);
    const current = components.get(componentId) ?? {};
    const nextDamage = (current.modularArmorDamage ?? 0) + delta;
    const { modularArmorDamage: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(nextDamage === 0 ? {} : { modularArmorDamage: nextDamage }),
    });
    if (componentStateEmpty(next)) components.delete(componentId);
    else components.set(componentId, next);
    return { ...state, components: new ImmutableIndex(components) };
}

function internalDamage(state: MekUnitRuntimeState, locationId: LocationId, perspective: RuntimeStatePerspective): number {
    return (state.locations.get(locationId)?.internalDamage ?? 0)
        + (perspective === 'preview' ? state.pendingCombat.locationInternalDamage.get(locationId) ?? 0 : 0);
}

function criticalHits(state: MekUnitRuntimeState, slotId: CriticalSlotId, perspective: RuntimeStatePerspective): number {
    return (state.slots.get(slotId)?.hits ?? 0)
        + (perspective === 'preview' ? state.pendingCombat.criticalHits.get(slotId) ?? 0 : 0);
}

function shieldDamage(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    track: MekShieldTrack,
    perspective: RuntimeStatePerspective,
): number {
    const field = track === 'absorption' ? 'absorptionDamage' : 'capacityDamage';
    const committed = state.components.get(componentId)?.shieldDamage?.[field] ?? 0;
    return committed + (perspective === 'preview'
        ? state.pendingCombat.shieldDamage.get(componentId)?.[field] ?? 0
        : 0);
}

function withShieldDamage(
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    track: MekShieldTrack,
    delta: number,
    target: 'committed' | 'pending',
): MekUnitRuntimeState {
    const field = track === 'absorption' ? 'absorptionDamage' : 'capacityDamage';
    if (target === 'pending') {
        const values = new Map(state.pendingCombat.shieldDamage);
        const current = values.get(componentId) ?? { absorptionDamage: 0, capacityDamage: 0 };
        const next = Object.freeze({ ...current, [field]: current[field] + delta });
        if (next.absorptionDamage === 0 && next.capacityDamage === 0) values.delete(componentId);
        else values.set(componentId, next);
        return {
            ...state,
            pendingCombat: Object.freeze({
                ...state.pendingCombat,
                shieldDamage: new ImmutableIndex(values),
            }),
        };
    }

    const components = new Map(state.components);
    const current = components.get(componentId) ?? {};
    const damage = current.shieldDamage ?? { absorptionDamage: 0, capacityDamage: 0 };
    const nextDamage = Object.freeze({ ...damage, [field]: damage[field] + delta });
    const { shieldDamage: _removed, ...remaining } = current;
    const next: ComponentRuntimeState = Object.freeze({
        ...remaining,
        ...(nextDamage.absorptionDamage === 0 && nextDamage.capacityDamage === 0
            ? {}
            : { shieldDamage: nextDamage }),
    });
    if (componentStateEmpty(next)) components.delete(componentId);
    else components.set(componentId, next);
    return { ...state, components: new ImmutableIndex(components) };
}

function shieldProfile(unit: MekRuntimeSource, componentId: ComponentId) {
    const equipment = equipmentForComponent(unit.index, componentId);
    return equipment && isShieldEquipment(equipment)
        ? resolveShieldProfileFromFlags(equipment.flags)
        : undefined;
}

function requireShieldProfile(unit: MekRuntimeSource, componentId: ComponentId) {
    const profile = shieldProfile(unit, componentId);
    if (!profile) throw new Error(`Unknown shield component ${componentId}`);
    return profile;
}

function isMekShieldTrack(value: unknown): value is MekShieldTrack {
    return value === 'absorption' || value === 'capacity';
}

function locationConditionValue(
    state: MekUnitRuntimeState,
    locationId: LocationId,
    condition: MekLocationConditionKey,
    perspective: RuntimeStatePerspective,
): number {
    if (perspective === 'preview') {
        const pending = state.pendingCombat.locationConditions.get(locationId);
        if (pending?.has(condition)) return pending.get(condition)!;
    }
    return state.locations.get(locationId)?.conditions.get(condition) ?? 0;
}

function componentRuntimeStatus(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective = 'committed',
): EquipmentStatus {
    return new RuntimeEquipmentStatusKernel(
        unit.statusTopology,
        statusState(unit, state, perspective),
        { rules: unit.ruleset, family: 'mek' },
    ).component(componentId).status;
}

function statusState(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    perspective: RuntimeStatePerspective,
): RuntimeEquipmentCommittedState {
    const components = new Map<ComponentId, EquipmentStatus>();
    for (const [id, value] of state.components) {
        if (value.statusOverride !== undefined) {
            components.set(id, value.statusOverride);
        }
    }
    if (perspective === 'preview') {
        for (const [id, status] of state.pendingCombat.componentStatus) {
            if (status === 'available') components.delete(id);
            else components.set(id, status);
        }
    }
    const slots = new Map<CriticalSlotId, { status: EquipmentStatus; hits: number; armored: boolean }>();
    for (const [id, definition] of unit.index.slots) {
        const hits = criticalHits(state, id, perspective);
        if (hits > 0) slots.set(id, {
            status: hits >= mekCriticalSlotDirectHitThreshold(definition) ? 'destroyed' : 'available',
            hits,
            armored: definition.armored,
        });
    }
    const locations = new Map<LocationId, EquipmentStatus>();
    for (const id of unit.index.locations.keys()) {
        const status = runtimeLocationStatus(unit, state, id, perspective);
        if (status !== 'available') locations.set(id, status);
    }
    // Engine-hit status disables vehicle energy weapons only. Mek engine
    // consequences belong to the destruction/heat rules, never this input.
    return { components, criticalSlots: slots, locations, engineHit: false };
}

function runtimeLocationStatus(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    locationId: LocationId,
    perspective: RuntimeStatePerspective,
): EquipmentStatus {
    if (isRuntimeLocationPhysicallyDestroyed(unit, state, locationId, perspective)) return 'destroyed';
    if (locationConditionValue(state, locationId, 'flooded', perspective) > 0) return 'disabled';
    const parentId = mekLocationDestructionParentId(unit.index, locationId);
    return parentId === null ? 'available' : runtimeLocationStatus(unit, state, parentId, perspective);
}

function isRuntimeLocationPhysicallyDestroyed(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    locationId: LocationId,
    perspective: RuntimeStatePerspective,
): boolean {
    return isMekLocationPhysicallyDestroyedFromView(unit.index, locationId, {
        internalDamage: id => internalDamage(state, id, perspective),
        blownOff: id => locationConditionValue(state, id, 'blown-off', perspective) > 0,
    });
}

function clearNarcFromCommittedPhysicallyDestroyedLocations(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let result = state;
    for (const [locationId, locationState] of state.locations) {
        if (!locationState.conditions.has('narc') && !locationState.conditions.has('new-narc')) continue;
        if (!isMekLocationPhysicallyDestroyed(unit.index, state.locations, locationId)) continue;
        result = withLocationCondition(result, locationId, 'narc', 0) ?? result;
        result = withLocationCondition(result, locationId, 'new-narc', 0) ?? result;
    }
    return result;
}

function emptyPending(): PendingCombatOverlay {
    return Object.freeze({
        locationInternalDamage: new ImmutableIndex<LocationId, number>([]),
        armorDamage: new ImmutableIndex<ArmorFaceId, number>([]),
        criticalHits: new ImmutableIndex<CriticalSlotId, number>([]),
        componentStatus: new ImmutableIndex<ComponentId, EquipmentStatus>([]),
        shieldDamage: new ImmutableIndex<ComponentId, MekShieldDamageRuntimeState>([]),
        modularArmorDamage: new ImmutableIndex<ComponentId, number>([]),
        locationConditions: new ImmutableIndex<
            LocationId,
            ReadonlyMap<MekLocationConditionKey, number>
        >([]),
    });
}

function hasPending(pending: PendingCombatOverlay): boolean {
    return pending.locationInternalDamage.size > 0 || pending.armorDamage.size > 0
        || pending.criticalHits.size > 0 || pending.componentStatus.size > 0
        || pending.shieldDamage.size > 0 || pending.modularArmorDamage.size > 0
        || pending.locationConditions.size > 0 || (pending.outsideHeat ?? 0) > 0;
}

/** All runtime facts that require the current phase to be closed. */
function hasPendingMekPhaseChanges(state: MekUnitRuntimeState): boolean {
    return hasPending(state.pendingCombat)
        || state.movementPsr.damageThisPhase > 0
        || state.movementPsr.checks.some(check => check.status === 'pending')
        || state.movementPsr.automaticFalls.length > 0
        || state.ruleChecks.size > 0
        || state.turn.phaseStateChanged;
}

function validateState(
    state: MekUnitRuntimeState,
    unit: MekRuntimeSource,
): void {
    const entity = unit.entity;
    const index = unit.index;
    const ruleset = unit.ruleset;
    state.stateRevision;
    if (typeof state.explicitlyDestroyed !== 'boolean'
        || typeof state.destroyed !== 'boolean') throw new Error('Invalid runtime destroyed state');
    try {
        canonicalizeMekHeatStateV2(state.heat);
    } catch {
        throw new Error('Invalid runtime heat');
    }
    try {
        canonicalizeMekMovementPsrStateV2(state.movementPsr);
    } catch {
        throw new Error('Invalid runtime movement/PSR state');
    }
    const pendingOutsideHeat = state.pendingCombat.outsideHeat;
    if (pendingOutsideHeat !== undefined && (!Number.isSafeInteger(pendingOutsideHeat) || pendingOutsideHeat <= 0
        || pendingOutsideHeat > MAX_OUTSIDE_HEAT_PER_TURN)) {
        throw new Error('Invalid pending outside heat');
    }
    try {
        canonicalizeMekTurnStateV2(state.turn);
    } catch (error) {
        throw new Error(`Invalid Mek turn state: ${error instanceof Error ? error.message : String(error)}`);
    }
    for (const condition of state.conditions) {
        if (!isUnitConditionKey(condition)) throw new Error(`Invalid runtime condition ${String(condition)}`);
    }
    for (const [id, locationState] of state.locations) {
        const location = unit.index.locations.get(id);
        if (!location) throw new Error(`Unknown state location ${id}`);
        if (!nonnegativeInteger(locationState.internalDamage)
            || locationState.internalDamage > location.internalPoints) {
            throw new Error(`Invalid internal damage for ${id}`);
        }
        const faces = new Set<ArmorFaceId>();
        for (const armor of locationState.armorDamage) {
            const face = unit.index.armorFaces.get(armor.faceId);
            if (!face || face.locationId !== id || faces.has(armor.faceId)
                || !nonnegativeInteger(armor.damage) || armor.damage > face.maximumPoints) {
                throw new Error(`Invalid armor damage for ${id}`);
            }
            faces.add(armor.faceId);
        }
        for (const [condition, value] of locationState.conditions) {
            if (!isMekLocationConditionValue(condition, value, false)) {
                throw new Error(`Invalid location condition ${condition} for ${id}`);
            }
        }
        if (locationState.internalDamage === 0
            && locationState.armorDamage.length === 0
            && locationState.conditions.size === 0) {
            throw new Error(`Empty sparse location state for ${id}`);
        }
    }
    for (const [id, slot] of state.slots) {
        const definition = unit.index.slots.get(id);
        if (!definition) throw new Error(`Unknown state slot ${id}`);
        const capacity = mekCriticalSlotMaximumHits(unit.index, unit.ruleset, definition);
        if (!nonnegativeInteger(slot.hits) || slot.hits > capacity) {
            throw new Error(`Invalid critical hits for ${id}`);
        }
        if (slot.destroyedTurn !== undefined && (
            !positiveInteger(slot.destroyedTurn)
            || slot.hits < mekCriticalSlotDirectHitThreshold(definition)
        )) {
            throw new Error(`Invalid critical destruction turn for ${id}`);
        }
    }
    for (const [id, component] of state.components) {
        const definition = unit.index.components.get(id);
        if (!definition) throw new Error(`Unknown state component ${id}`);
        if (component.statusOverride !== undefined
            && (definition.kind !== 'equipment'
                || (component.statusOverride !== 'disabled'
                    && component.statusOverride !== 'destroyed'))) {
            throw new Error(`Invalid component status for ${id}`);
        }
        const modes = mekComponentModes(entity, index, id, ruleset);
        if (component.mode !== undefined) {
            const equipment = equipmentForComponent(index, id);
            const stealthTransition = equipment !== undefined
                && isStealthSystemEquipment(equipment)
                && isSwitchableStealthEquipment(equipment)
                && (component.mode === STEALTH_ENABLING_MODE
                    || component.mode === STEALTH_DISABLING_MODE);
            const electronicTransition = equipment !== undefined
                && isEcmRuntimeMode(equipment, component.mode);
            if ((!modes.modes.includes(component.mode)
                    && !stealthTransition
                    && !electronicTransition)
                || component.mode === modes.defaultMode) {
                throw new Error(`Invalid component mode for ${id}`);
            }
        }
        if (component.jammed !== undefined && (
            component.jammed !== true
            || !rapidFireAutocannonSupportsJamming(equipmentForComponent(index, id), ruleset)
        )) {
            throw new Error(`Invalid component jam state for ${id}`);
        }
        if (component.escalatingFailure !== undefined) {
            const failure = escalatingFailureDefinition(unit, id);
            if (!failure
                || !isEscalatingFailureSequence(
                    component.escalatingFailure.sequence,
                    failure.targets.length,
                )
                || (component.escalatingFailure.active !== undefined
                    && component.escalatingFailure.active !== true)) {
                throw new Error(`Invalid escalating-failure state for ${id}`);
            }
        }
        if (component.ppcCapacitor !== undefined && (
            !isPpcCapacitorPair(entity, index, id, component.ppcCapacitor.weaponId)
            || (component.ppcCapacitor.chargeState !== undefined
                && component.ppcCapacitor.chargeState !== PPC_CAPACITOR_CHARGING_STATE
                && component.ppcCapacitor.chargeState !== PPC_CAPACITOR_CHARGED_STATE)
            || (component.ppcCapacitor.firedThisTurn !== undefined
                && component.ppcCapacitor.firedThisTurn !== true)
            || (component.ppcCapacitor.chargeState === undefined
                && component.ppcCapacitor.firedThisTurn === undefined)
            || (component.ppcCapacitor.chargeState !== undefined
                && component.ppcCapacitor.firedThisTurn !== undefined)
        )) {
            throw new Error(`Invalid PPC capacitor state for ${id}`);
        }
        if (component.bombastLaser !== undefined && (
            !isCoreBombastLaserComponent(index, id, ruleset)
            || (component.bombastLaser.chargeState !== undefined
                && component.bombastLaser.chargeState !== BOMBAST_LASER_CHARGING_STATE
                && component.bombastLaser.chargeState !== BOMBAST_LASER_CHARGED_STATE)
            || (component.bombastLaser.firedThisTurn !== undefined
                && component.bombastLaser.firedThisTurn !== true)
            || (component.bombastLaser.chargeState === undefined
                && component.bombastLaser.firedThisTurn === undefined)
            || (component.bombastLaser.chargeState !== undefined
                && component.bombastLaser.firedThisTurn !== undefined)
        )) {
            throw new Error(`Invalid Bombast Laser state for ${id}`);
        }
        if (component.c3EmergencyMaster !== undefined && (
            !isC3EmergencyMasterComponent(index, id)
            || (component.c3EmergencyMaster.mode !== undefined
                && component.c3EmergencyMaster.mode !== 'on'
                && component.c3EmergencyMaster.mode !== 'off')
            || (component.c3EmergencyMaster.operatingTurns !== undefined
                && !isC3EmergencyMasterOperatingTurns(
                    component.c3EmergencyMaster.operatingTurns,
                ))
            || (component.c3EmergencyMaster.mode === undefined
                && component.c3EmergencyMaster.operatingTurns === undefined)
        )) {
            throw new Error(`Invalid C3 Emergency Master state for ${id}`);
        }
        if (component.gaussPower !== undefined && (
            definition.kind !== 'equipment'
            || !isGaussEquipment(definition.mount.equipment)
            || !isSparseMekGaussPowerState(component.gaussPower)
        )) {
            throw new Error(`Invalid Gauss power state for ${id}`);
        }
        if (component.shieldDamage !== undefined) {
            const profile = shieldProfile(unit, id);
            const damage = component.shieldDamage;
            if (!profile
                || !nonnegativeInteger(damage.absorptionDamage)
                || damage.absorptionDamage > profile.damageAbsorption
                || !nonnegativeInteger(damage.capacityDamage)
                || damage.capacityDamage > profile.damageCapacity
                || (damage.absorptionDamage === 0 && damage.capacityDamage === 0)) {
                throw new Error(`Invalid shield damage state for ${id}`);
            }
        }
        if (component.modularArmorDamage !== undefined && (
            definition.kind !== 'equipment'
            || !isModularArmorEquipment(definition.mount.equipment)
            || !Number.isSafeInteger(component.modularArmorDamage)
            || component.modularArmorDamage < 1
            || component.modularArmorDamage > MODULAR_ARMOR_POINTS_PER_MOUNT
        )) {
            throw new Error(`Invalid Modular Armor damage state for ${id}`);
        }
        if (componentStateEmpty(component)) {
            throw new Error(`Empty sparse component state for ${id}`);
        }
    }
    for (const [id, ammo] of state.ammo) {
        const baseCapacity = mekAmmoCapacity(entity, index, id, ruleset);
        const defaultMunitionKey = mekAmmoDefaultMunitionKey(entity, index, id);
        if (baseCapacity === null || defaultMunitionKey === null) throw new Error(`Unknown state ammo source ${id}`);
        if (ammo.munitionOverride !== undefined && (
            ammo.munitionOverride === defaultMunitionKey
            || mekAmmoLoadout(entity, index, id, ruleset, ammo.munitionOverride) === null
        )) {
            throw new Error(`Unsupported munition override for ammo source ${id}`);
        }
        const capacity = mekAmmoCapacity(entity, index, id, ruleset, ammo.munitionOverride)!;
        if (!Number.isSafeInteger(ammo.shotsSpent) || ammo.shotsSpent < 0 || ammo.shotsSpent > capacity) {
            throw new Error(`Invalid spent shots for ammo source ${id}`);
        }
        if (ammo.hotLoaded !== undefined && (ammo.hotLoaded !== true
            || !mekAmmoLoadout(entity, index, id, ruleset, ammo.munitionOverride)?.equipment.hasFlag('F_HOT_LOAD'))) {
            throw new Error(`Invalid hot-loaded ammo source ${id}`);
        }
        if (ammo.shotsSpent === 0 && ammo.munitionOverride === undefined && !ammo.hotLoaded) {
            throw new Error(`Empty sparse ammo state for ${id}`);
        }
    }
    for (const [id, crew] of state.crew) {
        if (!unit.index.crewPositions.has(id)) throw new Error(`Unknown crew position ${id}`);
        if (!isSparseCrewMemberState(crew)) throw new Error(`Invalid sparse crew state for ${id}`);
    }
    const pendingFall = state.turn.pendingFallConsequences;
    if (pendingFall && [...pendingFall.seatbeltPositionIds, ...(pendingFall.seatbeltFailures ?? [])]
        .some(positionId => !unit.index.crewPositions.has(positionId))) {
        throw new Error('Pending fall consequences reference an unknown crew position');
    }
    if (state.ruleChecks.size > 1) throw new Error('Invalid Mek rule-check state');
    for (const [key, check] of state.ruleChecks) {
        if (key !== MEK_TORSO_CRIPPLING_RULE_CHECK_KEY
            || !unit.index.locations.has(check.triggerLocationId)
            || !Number.isSafeInteger(check.openedRevision)
            || check.openedRevision < 0
            || check.openedRevision > state.stateRevision
            || (check.status !== 'pending' && check.status !== 'success' && check.status !== 'failed')
            || check.token !== createMekTorsoCripplingRuleCheckTokenV2(
                check.openedRevision,
                check.triggerLocationId,
            )) {
            throw new Error(`Invalid Mek rule check ${String(key)}`);
        }
    }
    validatePendingState(state.pendingCombat, state, unit);
}

function validatePendingState(
    pending: PendingCombatOverlay,
    state: MekUnitRuntimeState,
    unit: MekRuntimeSource,
): void {
    for (const [id, delta] of pending.locationInternalDamage) {
        const maximum = unit.index.locations.get(id)?.internalPoints;
        const committed = state.locations.get(id)?.internalDamage ?? 0;
        if (maximum === undefined || !signedNonzeroInteger(delta)
            || committed + delta < 0 || committed + delta > maximum) {
            throw new Error(`Invalid pending internal damage for ${id}`);
        }
    }
    for (const [id, delta] of pending.armorDamage) {
        const face = unit.index.armorFaces.get(id);
        const committed = face === undefined ? 0 : state.locations.get(face.locationId)?.armorDamage
            .find(entry => entry.faceId === id)?.damage ?? 0;
        if (!face || !signedNonzeroInteger(delta)
            || committed + delta < 0 || committed + delta > face.maximumPoints) {
            throw new Error(`Invalid pending armor damage for ${id}`);
        }
    }
    for (const [id, delta] of pending.criticalHits) {
        const definition = unit.index.slots.get(id);
        const committed = state.slots.get(id)?.hits ?? 0;
        const capacity = definition === undefined
            ? 1
            : mekCriticalSlotMaximumHits(unit.index, unit.ruleset, definition);
        if (!definition || !signedNonzeroInteger(delta)
            || committed + delta < 0 || committed + delta > capacity) {
            throw new Error(`Invalid pending critical hits for ${id}`);
        }
    }
    for (const [id, status] of pending.componentStatus) {
        const definition = unit.index.components.get(id);
        if (!definition || definition.kind !== 'equipment' || !isEquipmentStatus(status)) {
            throw new Error(`Invalid pending component status for ${id}`);
        }
    }
    for (const [id, delta] of pending.shieldDamage) {
        const profile = shieldProfile(unit, id);
        const committed = state.components.get(id)?.shieldDamage
            ?? { absorptionDamage: 0, capacityDamage: 0 };
        if (!profile
            || !Number.isSafeInteger(delta.absorptionDamage)
            || !Number.isSafeInteger(delta.capacityDamage)
            || (delta.absorptionDamage === 0 && delta.capacityDamage === 0)
            || committed.absorptionDamage + delta.absorptionDamage < 0
            || committed.absorptionDamage + delta.absorptionDamage > profile.damageAbsorption
            || committed.capacityDamage + delta.capacityDamage < 0
            || committed.capacityDamage + delta.capacityDamage > profile.damageCapacity) {
            throw new Error(`Invalid pending shield damage for ${id}`);
        }
    }
    for (const [id, delta] of pending.modularArmorDamage) {
        const definition = unit.index.components.get(id);
        const committed = state.components.get(id)?.modularArmorDamage ?? 0;
        if (definition?.kind !== 'equipment'
            || !isModularArmorEquipment(definition.mount.equipment)
            || !signedNonzeroInteger(delta)
            || committed + delta < 0
            || committed + delta > MODULAR_ARMOR_POINTS_PER_MOUNT) {
            throw new Error(`Invalid pending Modular Armor damage for ${id}`);
        }
    }
    for (const [locationId, conditions] of pending.locationConditions) {
        if (!unit.index.locations.has(locationId) || conditions.size === 0) {
            throw new Error(`Invalid pending location conditions for ${locationId}`);
        }
        for (const [condition, value] of conditions) {
            const committed = state.locations.get(locationId)?.conditions.get(condition) ?? 0;
            if (!isMekLocationConditionValue(condition, value, true) || value === committed) {
                throw new Error(`Invalid pending location condition ${condition} for ${locationId}`);
            }
        }
    }
}

function effectiveComponentMode(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    componentId: ComponentId,
): string | undefined {
    const component = unit.index.components.get(componentId);
    if (!component) throw new Error(`Unknown component ${componentId}`);
    const persisted = state.components.get(componentId)?.mode;
    if (persisted !== undefined) {
        const equipment = equipmentForComponent(unit.index, componentId);
        if (isMachineGunArrayEquipment(equipment)
            && isMachineGunArrayLifecycleState(persisted)) {
            return effectiveMachineGunArrayMode(persisted);
        }
        if (equipment && isSwitchableStealthEquipment(equipment)
            && (persisted === STEALTH_ENABLING_MODE || persisted === STEALTH_DISABLING_MODE)) {
            const modes = mekComponentModes(unit.entity, unit.index, componentId, unit.ruleset).modes;
            return modes.find(mode => mode.toLowerCase() === (
                persisted === STEALTH_DISABLING_MODE ? 'on' : 'off'
            ));
        }
        return persisted;
    }

    const equipment = component.kind === 'equipment' ? component.mount.equipment : undefined;
    if (equipment instanceof WeaponEquipment && equipment.ammoType === 'MML') {
        for (const [ammoId, ammoComponent] of unit.index.components) {
            if (ammoComponent.kind !== 'equipment'
                || !(ammoComponent.mount.equipment instanceof AmmoEquipment)) continue;
            const loadout = mekAmmoLoadout(
                unit.entity,
                unit.index,
                ammoId,
                unit.ruleset,
                state.ammo.get(ammoId)?.munitionOverride,
            );
            if (loadout && weaponAcceptsAmmo(equipment, loadout.equipment, MML_INVENTORY_MODES[0])) {
                return MML_INVENTORY_MODES[0];
            }
        }
        return MML_INVENTORY_MODES[1];
    }
    return mekComponentModes(unit.entity, unit.index, componentId, unit.ruleset).defaultMode;
}

function settleMachineGunArrays(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const bay of unit.index.relationships.bays) {
        if (bay.kind !== 'machine-gun-array' || bay.controllerId === undefined) continue;
        const current = machineGunArrayLifecycleState(
            settled.components.get(bay.controllerId)?.mode,
        );
        const next = settledMachineGunArrayState(current);
        if (next === current) continue;
        settled = withComponentMode(
            settled,
            bay.controllerId,
            next,
            MGA_LINKED_MODE,
        ) ?? settled;
    }
    return settled;
}

function lowerCoreShields(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    if (unit.ruleset !== 'core-2026') return state;
    let lowered = state;
    for (const [componentId, component] of unit.index.components) {
        if (component.kind !== 'equipment'
            || !isShieldEquipment(component.mount.equipment)
            || effectiveComponentMode(unit, lowered, componentId) !== SHIELD_ACTIVE_MODE) continue;
        lowered = withComponentMode(
            lowered,
            componentId,
            SHIELD_INACTIVE_MODE,
            SHIELD_INACTIVE_MODE,
        ) ?? lowered;
    }
    return lowered;
}

function settleCoolantPods(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
): MekUnitRuntimeState {
    let settled = state;
    for (const [componentId, component] of unit.index.components) {
        if (component.kind !== 'equipment'
            || !isCoolantPodEquipment(component.mount.equipment)
            || effectiveComponentMode(unit, settled, componentId) !== COOLANT_POD_ACTIVE_MODE) continue;
        settled = withComponentMode(
            settled,
            componentId,
            COOLANT_POD_READY_MODE,
            COOLANT_POD_READY_MODE,
        ) ?? settled;
    }
    return settled;
}

function requireAmmoLoadout(
    unit: MekRuntimeSource,
    componentId: ComponentId,
    munitionOverride?: string,
): AmmoLoadout {
    const loadout = mekAmmoLoadout(
        unit.entity,
        unit.index,
        componentId,
        unit.ruleset,
        munitionOverride,
    );
    if (!loadout) throw new Error(`Unknown ammo source or munition ${componentId}`);
    return loadout;
}

function requireAmmoCapacity(
    unit: MekRuntimeSource,
    componentId: ComponentId,
    munitionOverride?: string,
): number {
    const capacity = mekAmmoCapacity(
        unit.entity,
        unit.index,
        componentId,
        unit.ruleset,
        munitionOverride,
    );
    if (capacity === null) throw new Error(`Unknown ammo source ${componentId}`);
    return capacity;
}

function buildHeatKernelInput(
    unit: MekRuntimeSource,
    state: MekUnitRuntimeState,
    statusTopology: RuntimeEquipmentStatusTopology,
): MekHeatKernelInputV2 {
    const status = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, 'committed'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const previewStatus = new RuntimeEquipmentStatusKernel(
        statusTopology,
        statusState(unit, state, 'preview'),
        { rules: unit.ruleset, family: 'mek' },
    );
    const committedUnavailableComponents = new Set<ComponentId>();
    for (const componentId of unit.index.components.keys()) {
        if (status.component(componentId).status !== 'available') {
            committedUnavailableComponents.add(componentId);
        }
    }
    const committedUnavailableCriticalSlots = new Set<CriticalSlotId>();

    const previewUnavailableCriticalSlots = new Set<CriticalSlotId>();
    for (const slotId of unit.index.slots.keys()) {
        const committedStatus = status.criticalSlot(slotId).status;
        const committedUnavailable = committedStatus !== 'available';
        if (committedUnavailable) committedUnavailableCriticalSlots.add(slotId);

        // A pending repair does not erase a committed engine hit before commit. Preview
        // destruction (including pending critical/location loss) does contribute immediately.
        if (committedUnavailable || previewStatus.criticalSlot(slotId).status !== 'available') {
            previewUnavailableCriticalSlots.add(slotId);
        }
    }
    const ppcCapacitors = [...state.components].flatMap(([componentId, componentState]) => {
        const lifecycle = componentState.ppcCapacitor;
        if (lifecycle === undefined) return [];
        return [Object.freeze({
            capacitorId: componentId,
            weaponId: lifecycle.weaponId,
            chargeState: lifecycle?.chargeState ?? null,
        })];
    });
    const activeEscalatingFailureComponents = new Set([...state.components]
        .filter(([, componentState]) => componentState.escalatingFailure?.active === true)
        .map(([componentId]) => componentId));
    const activeVibrobladeComponents = new Set<ComponentId>();
    for (const [componentId, component] of unit.index.components) {
        if (component.kind !== 'equipment'
            || !component.mount.equipment
            || getVibrobladeProfileFromFlags(component.mount.equipment.flags) === null) continue;
        const mode = effectiveComponentMode(unit, state, componentId);
        if (mode === VIBROBLADE_ON_MODE) activeVibrobladeComponents.add(componentId);
    }
    const activeStealthComponents = activeStealthHeatComponents(
        buildMekStealthFacts(unit, state, statusTopology, 'preview'),
        state.destroyed || state.conditions.has('shutdown'),
    );
    const electronicFacts = buildMekElectronicFacts(unit, state, statusTopology, 'committed');
    const activeElectronicComponents = new Set<ComponentId>(electronicFacts.flatMap(fact =>
        isNovaCewsEquipment(fact.equipment)
            && effectiveEcmMode(electronicFacts, fact.componentId) !== ECMMode.OFF
            ? [fact.componentId]
            : []));
    const activeMobileHpgComponents = new Set<ComponentId>(
        buildMekMobileHpgFacts(unit, state, statusTopology, 'committed').flatMap(fact =>
            mobileHpgOperatingHeat(
                fact.equipment,
                fact.mode,
                fact.operational,
                unit.entity.mountedEngine().isFusion,
            ) > 0 ? [fact.componentId] : []),
    );
    const activeCoolantPodComponents = new Set<ComponentId>();
    for (const [componentId, component] of unit.index.components) {
        if (component.kind === 'equipment'
            && isCoolantPodEquipment(component.mount.equipment)
            && effectiveComponentMode(unit, state, componentId) === COOLANT_POD_ACTIVE_MODE) {
            activeCoolantPodComponents.add(componentId);
        }
    }
    const movement = state.movementPsr.movement;
    return buildMekHeatKernelInputV2({
        heat: state.heat,
        turn: state.turn,
        // Pending attacks' outside heat counts now, as their pending engine hits do.
        outsideHeat: outsideHeatThisTurn(state),
        movement: movement === undefined || movement === null
            ? null
            : Object.freeze({ mode: movement.mode, distance: movement.distance,
                ...(movement.jumpJetsFired === undefined ? {} : { jumpJetsFired: movement.jumpJetsFired }) }),
        standAttempts: state.movementPsr.standAttempts,
        ...(state.conversionMode === undefined ? {} : { conversionMode: state.conversionMode }),
        destroyed: state.destroyed,
        shutdown: state.conditions.has('shutdown'),
        water: resolveMekUnitWaterState(
            unit.entity,
            state.turn.cover,
            state.conditions.has('prone'),
        ),
        committedUnavailableCriticalSlots,
        previewUnavailableCriticalSlots,
        committedUnavailableComponents,
        activeEscalatingFailureComponents,
        activeVibrobladeComponents,
        activeStealthComponents,
        activeElectronicComponents,
        activeMobileHpgComponents,
        activeCoolantPodComponents,
        disabledPrototypeHeatSinks: new Set(electronicFacts.filter(fact =>
            isPrototypeDoubleHeatSinkEquipment(fact.equipment) && !powerEffectivelyEnabled(fact.mode))
            .map(fact => fact.componentId)),
        ppcCapacitors,
    });
}

/** The heat and turn a heat step settled. */
function withSettledHeat(state: MekUnitRuntimeState, settled: MekHeatApplicationV2): MekUnitRuntimeState {
    return { ...state, heat: settled.heat, turn: settled.turn };
}

function isStateMutationTarget(value: unknown): value is 'pending' | 'committed' {
    return value === 'pending' || value === 'committed';
}

function positiveInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value > 0;
}

function nonnegativeInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 0;
}

function signedNonzeroInteger(value: number): boolean {
    return Number.isSafeInteger(value) && value !== 0;
}

function isMekLocationConditionValue(
    condition: MekLocationConditionKey,
    value: unknown,
    allowZero: boolean,
): value is number {
    if (!Number.isSafeInteger(value)
        || Number(value) < (allowZero ? 0 : 1)
        || Number(value) > MAX_MEK_LOCATION_CONDITION_VALUE) return false;
    return condition === 'narc' || condition === 'new-narc' || value === 0 || value === 1;
}

function escalatingFailureDefinition(
    unit: MekRuntimeSource,
    componentId: ComponentId,
): ComponentEscalatingFailureDefinition | null {
    try {
        return componentEscalatingFailureDefinition(unit.index, componentId, unit.ruleset);
    } catch {
        return null;
    }
}

function isEscalatingFailureSequence(
    value: unknown,
    maximum: number,
): value is number {
    return Number.isSafeInteger(value) && Number(value) >= 1 && Number(value) <= maximum;
}

function isC3EmergencyMasterOperatingTurns(
    value: unknown,
): value is C3EmergencyMasterOperatingTurns {
    return Number.isSafeInteger(value)
        && Number(value) >= 1
        && Number(value) <= C3EM_FRIED_SEQUENCE_VALUE;
}

function isHeatPolicy(value: unknown): value is HeatAutomationPolicy {
    return value === 'automatic' || value === 'manual';
}

function boundedRuntimeText(value: string): boolean {
    return typeof value === 'string' && value.trim().length > 0 && value === value.trim()
        && value.length <= 512 && !value.includes('\0');
}

function isEquipmentStatus(value: unknown): value is EquipmentStatus {
    return value === 'available' || value === 'disabled' || value === 'destroyed';
}

function unchanged(state: MekUnitRuntimeState): MekUnitCommandResult {
    return Object.freeze({ accepted: true, changed: false, state });
}

function readOnly(state: MekUnitRuntimeState): MekUnitCommandResult {
    return Object.freeze({ accepted: false, changed: false, state });
}

/** A command the rules refuse, with the reason for the player. */
function refused(state: MekUnitRuntimeState, message: string): MekUnitCommandResult {
    return Object.freeze({ accepted: false, changed: false, state, message });
}
