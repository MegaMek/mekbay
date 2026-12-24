// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { acknowledgeArtillery, type ArtilleryLaunch } from '../rules/artillery-flight';

import { accumulateBayLosses, usedBayCapacity, internalCargoBays, readInternalBayLoads, remainingInternalBayLoads, type InternalBayLoad } from './internal-bay-loads';
import { TURRET_CLEAR_ACTIONS } from '../rules/vehicle-runtime-rules';

import { missileDefenseSystems, fireMissileDefense } from './anti-missile-defense';
import { componentAutocannonHit,withAmmoConfiguration,withAmmoShotsSpent,withAmmoSourcesUsed,withComponentAutocannonHit,withComponentJammed,withComponentMode,withComponentStatuses,withPendingComponentStatuses } from './component-state-change';
import { hotLoadedAmmoForWeapon } from './mek-ammo';
import { ammoExplosionDamagePerShot } from './mek-critical-hit-v2';
import { prototypeCaseFails } from '../case-equipment.model';

import type { CBTUnitAttackerTargetingReconciliationPlan } from './attacker-targeting-state';
import type { CBTUnitAttackerTargetingCommand,CBTUnitSelectedWeaponFireCommand } from './unit-command';

import { heatSinkSwitchIsImmediate,freezeCommonUnitRuntimeState,isHeatOffset,isHeatValue,readFiredWeapons,withFiredWeapons,settleHeat,settleHeatSinkSwitch,withEditedHeat,withHeatSinkSwitch,withPendingCombatDelta,withPendingHeat,type CBTUnitHeatState,type CBTUnitPendingCombatState } from './cbt-unit-runtime';
import { assignedCrewRuntimeState,canonicalizeCrewAssignment,commitCrewDeaths,createDefaultCrewAssignment,type CrewAssignment } from './crew-assignment';
import type { CBTUnitCommand } from './unit-command';

import { compareText } from '../../utils/string.util';
import { MML_INVENTORY_MODES } from '../ammo-weapon-profile.model';
import type { CBTRuleset } from '../cbt-ruleset.model';
import type { UnitModifierBreakdownEntry } from '../combat-modifier';
import { CrewMember,isSparseCrewMemberState,withCrewMemberState,type CrewMemberRuntimeState } from '../crew-member.model';
import { isDroneOperatingSystemEquipment } from '../drone-operating-system.model';
import type { BaseEntity } from '../entity/base-entity';
import type { ArmorFaceId,ComponentId,CrewPositionId,LocationId,SystemDamageTrackId } from '../entity/entity-identifiers';
import type { EntityStateView } from '../entity/entity-state-view';
import { ImmutableIndex, ImmutableSet } from '../entity/immutable-collections';
import { canRecordAutocannonHit, criticalHitsDestroyEquipment } from '../rules/equipment-critical-hit-rules';
import {
    MAX_HEAT_VALUE,
    HEAT_DISSIPATION_DEFICIT_ID,
    projectTurnHeat,
    settleTurnHeatLedger,
    canonicalTurnHeatLedger,
    type TurnHeatBasis,
    type TurnHeatLedger,
} from './turn-heat-ledger';
import type { EntityType } from '../entity/types';
import { BV_MOVEMENT_CALCULATION,STANDARD_MOVEMENT_CALCULATION,type MovementCalculationOptions } from '../entity/types';
import { isAeroEntity,isBattleArmorEntity,isInfantryEntity,isInfantryFamilyEntity,isProtoMekEntity,isVehicleEntity } from '../entity/utils/entity-type-guards';
import { resolveAmmoWeaponProfile } from '../ammo-weapon-profile.model';
import { heatOrDamageComponentModes } from '../flamer-mode.model';
import { conventionalInfantryRangeWeapon, isDisposableWeaponMount, platoonHeatOrDamageWeapon, scubaPlatoon } from '../rules/conventional-infantry-combat-rules';
import type { EquipmentStatus } from '../equipment-status.model';
import { AmmoEquipment,WeaponEquipment,type Equipment } from '../equipment.model';
import { locksOnTarget } from '../rules/weapon-attack-resolution';
import { battleArmorVtolMoveMode, type MotiveModes } from '../motiveModes.model';
import { projectAeroRuntimeRules,type AeroRuntimeRulesProjection } from '../rules/aero-runtime-rules';
import { gameRulesFor, resolveCoreExplosionDamage, type MekExplosionProtection } from '../rules/game-rules';
import { addOutsideHeat, MAX_OUTSIDE_HEAT_PER_TURN, outsideHeatThisTurn } from '../rules/inferno-rules';
import { compareTurnPositions, HEAT_TURN_STEP, isMarkableTurnStep, isStoredTurnStep } from '../rules/turn-sequence';
import { projectInfantryRuntimeRules,type InfantryRuntimeRulesProjection } from '../rules/infantry-runtime-rules';
import { projectProtoMekRuntimeRules,protoMekMovement,type ProtoMekRuntimeRulesProjection } from '../rules/protomek-runtime-rules';
import { isCumulativeSystemDamage,type SystemDamageKind } from '../rules/system-damage-rules';
import { projectVehicleRuntimeRules,type VehicleRuntimeRulesProjection } from '../rules/vehicle-runtime-rules';
import { type SpottingMode,getDefaultAttackerMovementModifier,getTargetMovementBracketForDistance,getTargetUnitTypeModifier,TN_AIRBORNE_MOVE_TYPE_MODIFIER,TN_IMMOBILE,TN_SKIDDING_MODIFIER } from '../target-number-calculator.model';
import { conditionsCarriedIntoNextTurn,isUnitConditionKey,type UnitConditionKey } from '../unit-condition.model';
import { isUnitCover,isUnitWaterDepth,type UnitCover } from '../unit-cover.model';
import { createPristineAttackerTargetingState,expireSpotterTagDesignations,freezeAttackerTargetingState,MAX_ATTACKER_TARGETING_COMPONENTS,reconcileAttackerTargetingState,reduceAttackerTargetingCommand,type AttackerAmmoSelection,type AttackerTargetingValidationContext } from './attacker-targeting-state';
import { projectComponentLocationStatuses,type ComponentStatusProjection } from './component-status-projection';
import type { TargetRegistrySnapshot } from './encounter-runtime';
import { ammoSourceFeedsWeapon,entityAmmoDefaultMunitionKey,entityAmmoLoadout,entityAmmoLoadouts,firingAmmoSource,weaponAcceptsAmmo,type AmmoLoadout } from './mek-ammo';
import { C3_UNAVAILABLE_REFUSAL,noAmmunitionRefusal } from './weapon-fire-refusal';
import { buildNonMekRuntimeIndex,type NonMekRuntimeIndex } from './non-mek-runtime-index';

import { isBoobyTrapEquipment,isMobileHpgEquipment } from '../aerospace-support-equipment.model';
import { bombLoadoutIssue,carriedBombPoints,compareBombLoads } from '../aerospace-bomb.model';
import {
compareVelocityRecordEntries,
velocityRecordEntryIssue,
velocityRecordValue,
withVelocityRecordValue,
type VelocityRecordEntry,
} from '../aerospace-velocity-record.model';
import { bombastLaserEquipmentModes,bombastLaserEquipmentProfile } from '../bombast-laser-mode.model';
import { ECMMode } from '../common.model';
import { isJumpJetEquipment,isUmuEquipment } from '../jump-equipment.model';
import {
    APOLLO_MODES, APOLLO_SATURATION_MODE, APOLLO_STANDARD_MODE, isApolloCompatibleWeapon, isApolloLink,
    supportsApolloSaturationModeForRuleset,
} from '../apollo-mode.model';
import { isRiscLaserPulseModule, RISC_LASER_MODES, RISC_LASER_STANDARD_MODE, RISC_LASER_PULSE_MODE, RISC_LASER_PULSE_HEAT_BONUS } from '../risc-laser-mode.model';
import type { EntityMountedEquipment } from '../entity/types/equipment';
import { laserInsulatorWeakened, laserInsulatorAdjustedHeat } from '../laser-insulator.model';
import { prototypeLaserHeatForRoll,prototypeLaserHeatRollMap,prototypeLaserMaximumExtraHeat,type PrototypeLaserHeatResult } from '../prototype-laser-heat.model';
import { rapidFireAutocannonComponentModes } from '../rapid-fire-autocannon-mode.model';
import { type CBTRuntimeLocation,type CBTUnitCommandResult,type CBTUnitQueryPort,type CBTUnitRuntimeState,type HeatAutomationPolicy,type RuntimeStatePerspective } from './cbt-unit-runtime';
import { BOOBY_TRAP_ARMED_MODE,BOOBY_TRAP_DETONATED_MODE,boobyTrapComponentModes,isBoobyTrapDetonated } from './component-booby-trap';
import { effectiveEcmMode,electronicClaims,electronicComponentModes,electronicRuntimeModes,isNovaCewsEquipment,isPowerControlledEquipment,planElectronicModeRequest,planElectronicSettlement,type ElectronicComponentFact } from './component-electronic-suite';
import { componentEscalatingFailureChoices,componentEscalatingFailureProfile,createComponentEscalatingFailureDefinition,isMascEquipment,movementBoosterUsableWhile,editEscalatingFailureComponentState,settleEscalatingFailureComponentState,type ComponentEscalatingFailureDefinition } from './component-escalating-failure';
import { inventoryEquipmentModes } from './component-inventory-mode';
import { HPG_IDLE_MODE,isMobileHpgMode,mobileHpgBlocksMovement,mobileHpgBlocksWeaponAttacks,mobileHpgComponentModes,mobileHpgMode,mobileHpgModeChangeReason,mobileHpgOperatingHeat,settleMobileHpgMode,type MobileHpgComponentFact } from './component-mobile-hpg';
import { aerospaceRapidFireShots,rapidFireAutocannonShotCount,rapidFireAutocannonSupportsJamming } from './component-rapid-fire-autocannon';
import { usesAerospaceFiringRates } from './non-mek-weapon-attack-groups';
import type { EndTurnCheckpoint } from './end-turn-checkpoint';
import type { EquipmentChoiceSurface,EquipmentInteractionChoice } from './equipment-interaction';
import { elevationAt,elevationRecordEntryIssue,withElevationRecordValue,type ElevationRecordEntry } from '../elevation-record.model';
import { canonicalNonMekAirborneState,canSpotWithoutTag,canSwitchNonMekAirGroundState,nonMekFliesAtElevation,projectedNonMekAirGroundCondition } from './non-mek-airborne-state';
import { ADA_LAUNCHER_REASON,applyWeaponTargetPolicies,reconcileWeaponTargetPolicies,type WeaponTargetSubject,type WeaponTargetSubjectResolver } from './weapon-target-policy';
import { componentIdForMount } from './unit-runtime-index';
import type { BoundOptionalRules } from './bound-optional-rules';

export type NonMekEntityType = Exclude<EntityType, 'Mek'>;
export interface NonMekComponentModeDefinition {
    readonly modes: readonly string[];
    readonly defaultMode?: string;
}

/** Explicit non-Mek behavior registry; raw catalog mode arrays are never a fallback. */
export function nonMekComponentModes(
    entity: BaseEntity,
    mount: EntityMountedEquipment | undefined,
    ruleset: CBTRuleset,
): NonMekComponentModeDefinition {
    const equipment = mount?.equipment;
    const base = nonMekMountedModes(entity, mount, equipment, ruleset);
    if (mount && isBattleArmorEntity(entity) && entity.carriesBodyMissileLauncher(mount)) {
        return { defaultMode: base.defaultMode ?? 'Mounted', modes: [...(base.modes.length ? base.modes : ['Mounted']), 'Jettisoned'] };
    }
    return base;
}

export function nonMekApolloSource(entity: BaseEntity, mount: EntityMountedEquipment) {
    return entity.getLinkingMounts(mount).find(source => isApolloLink(source.equipment, mount.equipment));
}

function nonMekMountedModes(entity: BaseEntity, mount: EntityMountedEquipment | undefined,
    equipment: Equipment | undefined, ruleset: CBTRuleset): NonMekComponentModeDefinition {
    const boobyTrap = boobyTrapComponentModes(equipment);
    if (boobyTrap !== null) return boobyTrap;
    const hpg = mobileHpgComponentModes(equipment);
    if (hpg !== null) return hpg;
    const electronic = electronicComponentModes(equipment, entity.entityType);
    if (electronic !== null) return electronic;
    if (mount && equipment instanceof WeaponEquipment && isApolloCompatibleWeapon(equipment)
        && supportsApolloSaturationModeForRuleset(ruleset) && nonMekApolloSource(entity, mount)) {
        return { modes: APOLLO_MODES, defaultMode: APOLLO_STANDARD_MODE };
    }
    if (mount && entity.getLinkingMounts(mount).some(source => isRiscLaserPulseModule(source.equipment))) {
        return { modes: RISC_LASER_MODES, defaultMode: RISC_LASER_STANDARD_MODE };
    }
    const inventory = inventoryEquipmentModes(equipment);
    if (inventory !== null) return inventory;
    const rapidFire = rapidFireAutocannonComponentModes(equipment);
    if (rapidFire !== null) return rapidFire;
    const bombast = bombastLaserEquipmentModes(equipment, ruleset);
    if (bombast !== null) return bombast;
    const heatOrDamage = heatOrDamageComponentModes(nonMekHeatOrDamageWeapon(entity, equipment), ruleset);
    if (heatOrDamage !== null) return heatOrDamage;
    return Object.freeze({ modes: Object.freeze([]) });
}

/**
 * The weapon a component's heat-or-damage declaration is for: its own, except that a platoon declares for its one
 * attack, which its primary weapon carries.
 */
export function nonMekHeatOrDamageWeapon(entity: BaseEntity, equipment: Equipment | undefined): Equipment | null | undefined {
    if (!isInfantryEntity(entity)) return equipment;
    return equipment === entity.primaryWeapon() ? platoonHeatOrDamageWeapon(entity) : null;
}

/** Persistable modes include tagged in-flight ECM transitions not shown as choices. */
export function nonMekComponentStateModes(
    entity: BaseEntity,
    mount: EntityMountedEquipment | undefined,
    ruleset: CBTRuleset,
): NonMekComponentModeDefinition {
    const equipment = mount?.equipment;
    const electronic = electronicComponentModes(equipment, entity.entityType);
    if (electronic === null) return nonMekComponentModes(entity, mount, ruleset);
    return Object.freeze({
        modes: electronicRuntimeModes(equipment, entity.entityType),
        defaultMode: electronic.defaultMode,
    });
}

/** Sparse state wins; an unedited MML follows the compatible installed ammunition. */
export function effectiveNonMekComponentMode(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    componentId: ComponentId,
): string | undefined {
    const component = index.components.get(componentId);
    if (!component) throw new Error(`Unknown entity component ${componentId}`);
    const persisted = state.components.get(componentId)?.mode;
    if (persisted !== undefined) return persisted;
    const equipment = component.mount.equipment;
    if (equipment instanceof WeaponEquipment && equipment.ammoType === 'MML') {
        const lrmMode = MML_INVENTORY_MODES[0];
        for (const ammoComponent of index.components.values()) {
            if (!(ammoComponent.mount.equipment instanceof AmmoEquipment)) continue;
            const runtime = state.ammo.get(ammoComponent.id);
            const loadout = entityAmmoLoadout(
                entity,
                ammoComponent.mount,
                ruleset,
                runtime?.munitionOverride,
            );
            if (loadout && weaponAcceptsAmmo(equipment, loadout.equipment, lrmMode)) {
                return lrmMode;
            }
        }
        return MML_INVENTORY_MODES[1];
    }
    return nonMekComponentModes(entity, component.mount, ruleset).defaultMode;
}

export interface NonMekDamageTrackRuntimeState {
    readonly hits: number;
    readonly hitTimestamps: readonly number[];
}

export interface NonMekPendingDamageTrackState {
    readonly hitDelta: number;
    readonly hitTimestamps: readonly number[];
}

export interface NonMekPendingCombatState extends CBTUnitPendingCombatState {
    readonly destroyed?: true;
    readonly crewStuns?: number;
    readonly lostCargo?: readonly InternalBayLoad[];
    readonly narcPods?: readonly LocationId[];
    readonly damageTrackHits: ReadonlyMap<SystemDamageTrackId, NonMekPendingDamageTrackState>;
    /** Autocannons whose survived first critical hit commits with the phase's damage; absent when none. */
    readonly autocannonHits?: ReadonlySet<ComponentId>;
    /** Inferno missiles the phase's attacks add to the turn's total once their damage commits; absent when none. */
    readonly infernoMissiles?: number;
}

export interface NonMekMovementDeclaration {
    readonly mode: MotiveModes;
    readonly distance: number;
    readonly boosterComponentIds: readonly ComponentId[];
    /**
     * A swarmed vehicle's erratic manoeuvres: at flank speed but spending only its Cruising MP, every Driving Skill
     * Roll 1 harder (TW p. 222).
     */
    readonly erratic?: true;
}

/** Durable heat track for non-Mek families that use heat. */
export type NonMekHeatRuntimeState = CBTUnitHeatState;

export interface NonMekEndTurnHeatProjection {
    readonly current: number;
    /** The heat this turn's generation and dissipation leave from the current heat; `endTurnHeat` weighs the arrow. */
    readonly calculated: number;
    readonly generated: number;
    readonly dissipated: number;
    /** Dissipation left after what Resolve used; negative by the heat sinks lost since give back. */
    readonly dissipationBalance: number;
    readonly sources: readonly Readonly<{ readonly id: string; readonly label: string; readonly value: number }>[];
}

export type NonMekControlRecoveryCause = 'heat-random-movement' | 'controller-loss';

/** Deferred aerospace Control Roll created by a rules event, never by manual conditions. */
export interface NonMekControlRecoveryWorkflow {
    readonly readyTurn: number;
    readonly cause: NonMekControlRecoveryCause;
}

/** Per-unit turn facts that are not part of the immutable BaseEntity blueprint. */
export interface NonMekTurnRuntimeState extends TurnHeatLedger {
    readonly turnCounter: number;
    readonly airborne: boolean | null;
    readonly movement: NonMekMovementDeclaration | null;
    readonly weaponsHeat: number;
    /** The weapons that fired this turn, each once (`withFiredWeapons`); absent when none. */
    readonly firedWeapons?: readonly ComponentId[];
    readonly amsEngagements?: readonly ComponentId[];
    readonly artillery?: readonly ArtilleryLaunch[];
    /** Heat from outside sources such as inferno missiles, capped per turn; absent at 0. */
    readonly outsideHeat?: number;
    /** Inferno missiles that struck the unit this turn, for the every-three effects (TW pp. 141-142); absent at 0. */
    readonly infernoMissiles?: number;
    readonly cover: UnitCover | null;
    readonly spotting: SpottingMode;
    /** Durable origin/next phase-dirty marker, cleared only by a phase boundary. */
    readonly phaseStateChanged: boolean;
    readonly endTurnCheckpoint?: EndTurnCheckpoint;
    /** Real-phase steps of this turn the unit has completed (see turn-sequence). */
    readonly turnStep: number;
    /**
     * The real-phase step this unit joined the turn at, when it was added after the turn's Movement: it acts
     * after the Initiative order. Absent otherwise.
     */
    readonly joinedStep?: number;
    readonly controlRecovery?: NonMekControlRecoveryWorkflow;
}

/** Sparse state shared by non-Mek entity families. Family mechanics extend this state directly. */
export interface NonMekUnitRuntimeState extends CBTUnitRuntimeState {
    readonly narcPods?: readonly LocationId[];
    /** Explicit user/import override; use query.destroyed() for effective destruction. */
    readonly explicitlyDestroyed: boolean;
    readonly damageTracks: ReadonlyMap<SystemDamageTrackId, NonMekDamageTrackRuntimeState>;
    readonly crew: ReadonlyMap<CrewPositionId, CrewMemberRuntimeState>;
    readonly heat: NonMekHeatRuntimeState;
    readonly turn: NonMekTurnRuntimeState;
    readonly pendingCombat: NonMekPendingCombatState;
    /** Aerospace velocity record values in canonical order; absent while the record is blank. */
    readonly velocityRecord?: readonly VelocityRecordEntry[];
    /**
     * The target (its encounter target id) an infantry unit swarmed and still clings to (TW p. 220). The swarm holds
     * while that unit is still swarmed (`effectiveSwarming`); the swarmed unit's owner may have shaken it off.
     */
    readonly swarming?: string;
    /** First and last zero-based turn on which a vehicle crew is restricted to cruising. */
    readonly vehicleCrewStun?: readonly [number, number];
    readonly internalBayLoads?: readonly InternalBayLoad[];
    readonly towedBy?: string;
    /**
     * The Elevations recorded turn by turn on the Elevation Track of a unit that flies at one
     * (`nonMekFliesAtElevation`), in turn order; absent while blank. The unit stays at the last one recorded
     * (`elevationAt`), airborne while above the ground.
     */
    readonly elevationRecord?: readonly ElevationRecordEntry[];
}

/** True when the sparse Non-Mek runtime has edits waiting for the phase commit. */
export function hasPendingNonMekChanges(state: NonMekUnitRuntimeState): boolean {
    return !pendingCombatEmpty(state.pendingCombat);
}

function hasPendingNonMekPhaseChanges(state: NonMekUnitRuntimeState): boolean {
    return hasPendingNonMekChanges(state) || state.turn.phaseStateChanged;
}

export interface NonMekMovementCapabilities {
    readonly destroyed: boolean;
    readonly immobile: boolean;
    readonly canTakeActiveActions: boolean;
    readonly minimum: Readonly<Record<MotiveModes, number>>;
    readonly maximum: Readonly<Record<MotiveModes, number>>;
    readonly ordinaryRun: number;
    readonly boosterComponentIds: readonly ComponentId[];
}

export interface NonMekControlRollProjection {
    readonly shortLabel: 'PSR' | 'DSR';
    readonly fullLabel: 'Piloting Skill Rolls' | 'Driving Skill Rolls';
    readonly modifiers: readonly Readonly<{
        readonly modifier: number;
        readonly reason: string;
    }>[];
}

export interface NonMekEscalatingFailureInteraction {
    readonly componentId: ComponentId;
    readonly componentLabel: string;
    readonly status: EquipmentStatus;
    readonly active: boolean;
    readonly choices: readonly EquipmentInteractionChoice[];
}

const ZERO_NON_MEK_MOVEMENT: Readonly<Record<MotiveModes, number>> = Object.freeze({
    stationary: 0,
    walk: 0,
    run: 0,
    sprint: 0,
    jump: 0,
    UMU: 0,
    VTOL: 0,
    tracked: 0,
});

/** One direct non-Mek BaseEntity + rules + sparse-state projection shared by validation and UI. */
export function projectNonMekMovementCapabilities(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    crewAssignment?: CrewAssignment,
): NonMekMovementCapabilities {
    const projection = projectNonMekRuntime(entity, index, state, ruleset, true, crewAssignment);
    const { vehicle, protoMek, infantry } = projection;
    const destroyed = projectedRuntimeDestroyed(index, state, projection);
    const immobile = destroyed
        || state.conditions.has('immobile')
        || vehicle?.computedConditions.includes('immobile') === true
        || protoMek?.computedConditions.includes('immobile') === true;
    const canTakeActiveActions = canNonMekTakeActiveActions(entity, index, state, ruleset, crewAssignment);
    const hpgMovementBlocked = mobileHpgBlocksMovement(nonMekMobileHpgFacts(index, state, projection));
    const statuses = projection.componentStatuses().committed;
    const boosterComponentIds = Object.freeze([...index.components.values()].flatMap(component => {
        const equipment = component.mount.equipment;
        return movementBoosterUsableWhile(equipment, state.turn.airborne)
            && statuses.get(component.id) === 'available'
            && state.components.get(component.id)?.escalatingFailure?.active === true
            ? [component.id]
            : [];
    }));
    const mayCruise = canTakeActiveActions || vehicle?.systems.crewStunned === true && !destroyed;
    const ordinaryRun = hpgMovementBlocked || !canTakeActiveActions
        ? 0
        : entityMovementMaximum('run', false, state, entity, vehicle, protoMek, immobile);
    return Object.freeze({
        destroyed,
        immobile,
        canTakeActiveActions,
        minimum: infantry?.movementMinimums ?? ZERO_NON_MEK_MOVEMENT,
        maximum: Object.freeze({
            stationary: 0,
            walk: hpgMovementBlocked || !mayCruise
                ? 0
                : entityMovementMaximum('walk', false, state, entity, vehicle, protoMek, immobile),
            run: boosterComponentIds.length > 0
                ? hpgMovementBlocked || !canTakeActiveActions
                    ? 0
                    : entityMovementMaximum('run', true, state, entity, vehicle, protoMek, immobile)
                : ordinaryRun,
            sprint: 0,
            jump: hpgMovementBlocked || !canTakeActiveActions
                ? 0
                : entityMovementMaximum('jump', false, state, entity, vehicle, protoMek, immobile),
            UMU: hpgMovementBlocked || !canTakeActiveActions
                ? 0
                : entityMovementMaximum('UMU', false, state, entity, vehicle, protoMek, immobile),
            VTOL: hpgMovementBlocked || !canTakeActiveActions
                ? 0
                : entityMovementMaximum('VTOL', false, state, entity, vehicle, protoMek, immobile),
            tracked: 0,
        }),
        ordinaryRun,
        boosterComponentIds,
    });
}

/** Empty assignments disable crewed units; autonomous drones retain their controller. */
export function hasVacantNonMekCrew(index: NonMekRuntimeIndex, assignment?: CrewAssignment): boolean {
    return index.crewPositions.size > 0 && assignment?.positions.length === 0
        && ![...index.components.values()].some(component =>
            isDroneOperatingSystemEquipment(component.mount.equipment));
}

/** Whether this Entity-backed unit has a live controller for active turn actions. */
export function canNonMekTakeActiveActions(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    crewAssignment?: CrewAssignment,
): boolean {
    if (entityRuntimeDestroyed(entity, index, state, ruleset)
        || state.conditions.has('shutdown')) return false;
    if (isVehicleEntity(entity) && projectVehicleRuntimeRules(entity, index, state, ruleset, crewAssignment).systems.crewStunned) return false;
    if ([...index.components.values()].some(component =>
        isDroneOperatingSystemEquipment(component.mount.equipment))) return true;
    if (index.crewPositions.size === 0) return true;
    return (crewAssignment?.positions.map(position => position.positionId) ?? [...index.crewPositions.keys()])
        .some(positionId => CrewMember.from(state.crew.get(positionId)).isAvailable());
}

/** Origin/next attacker badges, derived from the loaded Entity family. */
export function nonMekAttackMovementModifier(
    entity: BaseEntity,
    mode: MotiveModes | null | undefined,
): number {
    return isVehicleEntity(entity) || isProtoMekEntity(entity)
        ? getDefaultAttackerMovementModifier(mode)
        : 0;
}

/** Origin/next control-roll presentation derived from the admitted Entity and its sparse runtime. */
export function projectNonMekControlRoll(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    crewAssignment?: CrewAssignment,
): NonMekControlRollProjection {
    return nonMekControlRoll(isVehicleEntity(entity)
        ? projectVehicleRuntimeRules(entity, index, state, ruleset, crewAssignment)
        : null);
}

/**
 * Vehicles use DSR terminology and expose their permanent damage/armor modifiers; other non-Mek families retain the
 * empty base PSR projection.
 */
export function nonMekControlRoll(vehicle: VehicleRuntimeRulesProjection | null): NonMekControlRollProjection {
    if (!vehicle) return Object.freeze({
        shortLabel: 'PSR',
        fullLabel: 'Piloting Skill Rolls',
        modifiers: Object.freeze([]),
    });
    const modifiers = vehicle.modifiers.psr
        .filter(entry => entry.modifier !== 0)
        .map(entry => Object.freeze({ modifier: entry.modifier, reason: entry.label }))
        .sort((left, right) => {
            const leftNegative = left.modifier < 0;
            const rightNegative = right.modifier < 0;
            if (leftNegative !== rightNegative) return leftNegative ? -1 : 1;
            return left.reason.localeCompare(right.reason);
        });
    return Object.freeze({
        shortLabel: 'DSR',
        fullLabel: 'Driving Skill Rolls',
        modifiers: Object.freeze(modifiers),
    });
}

/** Mutable escalating-equipment controls for one admitted non-Mek Entity. */
export function projectNonMekEscalatingFailureInteractions(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    choiceSurface?: EquipmentChoiceSurface,
): readonly NonMekEscalatingFailureInteraction[] {
    const interactions = [...index.components.values()].flatMap(component => {
        const definition = nonMekEscalatingFailureDefinition(component.id, component.mount.equipment, ruleset);
        if (!definition || !canUseNonMekEscalatingFailure(entity, definition)) return [];
        const status = entityComponentStatus(
            entity,
            index,
            state,
            ruleset,
            component.id,
            'committed',
        );
        const lifecycle = state.components.get(component.id)?.escalatingFailure;
        const choices = componentEscalatingFailureChoices(definition, Object.freeze({
            sequence: lifecycle?.sequence ?? 0,
            active: lifecycle?.active === true,
            status,
            airborne: state.turn.airborne,
        }), choiceSurface);
        if (choices.length === 0) return [];
        return [Object.freeze({
            componentId: component.id,
            componentLabel: definition.displayName,
            status,
            active: lifecycle?.active === true,
            choices,
        })];
    });
    return Object.freeze(interactions);
}

/** Origin/next defense summary rules projected directly from Entity + sparse runtime state. */
export function projectNonMekDefenseModifierBreakdown(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    crewAssignment?: CrewAssignment,
): readonly UnitModifierBreakdownEntry[] {
    const entries: UnitModifierBreakdownEntry[] = [];
    if (hasVacantNonMekCrew(index, crewAssignment)
        || entityHasCondition(entity, index, state, ruleset, 'immobile', crewAssignment)) {
        entries.push({ label: 'Immobile', modifier: TN_IMMOBILE });
    }
    if (gameRulesFor(ruleset).supportsSkidding
        && entityHasCondition(entity, index, state, ruleset, 'skidding')) {
        entries.push({ label: 'Skidding', modifier: TN_SKIDDING_MODIFIER });
    }
    const movement = state.turn.movement;
    if (movement?.mode === 'jump') {
        entries.push({ label: 'Jumped', modifier: TN_AIRBORNE_MOVE_TYPE_MODIFIER });
    } else if (state.turn.airborne === true) {
        entries.push({ label: 'Airborne', modifier: TN_AIRBORNE_MOVE_TYPE_MODIFIER });
    }
    if (movement !== null && movement.mode !== 'stationary') {
        const bracket = getTargetMovementBracketForDistance(movement.distance);
        entries.push({
            label: `Moved ${bracket?.label ?? movement.distance} hexes`,
            modifier: bracket?.modifier ?? 0,
        });
    }
    if (entity.entityType === 'BattleArmor') {
        entries.push({
            label: 'Battle Armor',
            modifier: getTargetUnitTypeModifier('battle-armor'),
        });
    }
    return Object.freeze(entries.map(entry => Object.freeze(entry)));
}

/** A permanent space-only airborne invariant is not a user-authored turn choice. */
export function hasNonMekAirborneTurnSelection(
    entity: BaseEntity,
    state: Readonly<{ readonly turn: Readonly<{ readonly airborne: boolean | null }> }>,
): boolean {
    return canSwitchNonMekAirGroundState(entity) && state.turn.airborne !== null;
}

export type NonMekSelectedWeaponFireResult = Readonly<
    CBTUnitCommandResult<NonMekUnitRuntimeState>
    & { readonly prototypeHeat: readonly PrototypeLaserHeatResult[] }
>;

export type NonMekUnitCommandResult = CBTUnitCommandResult<NonMekUnitRuntimeState>;

export function createPristineNonMekUnitState(entity: BaseEntity): NonMekUnitRuntimeState {
    if (entity.entityType === 'Mek') throw new Error('Meks require slot mechanics');
    return freezeNonMekUnitState({
        stateRevision: 0,
        explicitlyDestroyed: false,
        locations: new Map(),
        components: new Map(),
        damageTracks: new Map(),
        ammo: new Map(),
        crew: new Map(),
        conditions: new Set(),
        heat: Object.freeze({ current: 0, previous: 0, heatsinksOff: 0 }),
        turn: pristineNonMekTurn(entity),
        attackerTargeting: createPristineAttackerTargetingState(),
        pendingCombat: emptyPendingCombat(),
    });
}

/** The state with `turn`'s Elevation set, or cleared with null; the record absent while blank. */
function withElevationRecord<T extends NonMekUnitRuntimeState>(state: T, turn: number, elevation: number | null): T {
    const { elevationRecord, ...rest } = state;
    const record = withElevationRecordValue(elevationRecord, turn, elevation);
    return (record.length > 0 ? { ...rest, elevationRecord: record } : rest) as T;
}

/** The turn facts a unit starts a turn with (the counter starts at 0 for turn 1). */
function pristineNonMekTurn(entity: BaseEntity, turnCounter = 0): NonMekTurnRuntimeState {
    return Object.freeze({
        turnCounter,
        airborne: canonicalNonMekAirborneState(entity, null),
        movement: null,
        weaponsHeat: 0,
        settledHeat: new ImmutableIndex<string, number>([]),
        cover: null,
        spotting: false,
        phaseStateChanged: false,
        turnStep: 0,
    });
}

export function freezeNonMekUnitState(raw: NonMekUnitRuntimeState): NonMekUnitRuntimeState {
    const { velocityRecord, ...state } = freezeCommonUnitRuntimeState(raw);
    return Object.freeze({
        ...state,
        ...(state.narcPods?.length ? { narcPods: Object.freeze([...state.narcPods]) } : {}),
        ...(velocityRecord?.length ? {
            velocityRecord: Object.freeze([...velocityRecord].sort(compareVelocityRecordEntries)
                .map(entry => Object.freeze({ ...entry }))),
        } : {}),
        damageTracks: new ImmutableIndex([...state.damageTracks].map(([id, value]) => [
            id,
            Object.freeze({
                hits: value.hits,
                hitTimestamps: Object.freeze([...value.hitTimestamps]),
            }),
        ] as const)),
        turn: Object.freeze({
            turnCounter: state.turn.turnCounter,
            airborne: state.turn.airborne,
            weaponsHeat: state.turn.weaponsHeat,
            ...(state.turn.firedWeapons === undefined ? {} : {
                firedWeapons: readFiredWeapons(state.turn.firedWeapons, 'turn.firedWeapons',
                    (message, path) => { throw new Error(`Runtime has invalid non-Mek ${path}: ${message}`); }),
            }),
            ...(state.turn.artillery ? { artillery: Object.freeze(state.turn.artillery.map(shot => Object.freeze({ ...shot }))) } : {}),
            ...(state.turn.amsEngagements ? { amsEngagements: readFiredWeapons(state.turn.amsEngagements, 'turn.amsEngagements',
                (message, path) => { throw new Error(`Runtime has invalid non-Mek ${path}: ${message}`); }) } : {}),
            ...(state.turn.outsideHeat ? { outsideHeat: state.turn.outsideHeat } : {}),
            ...(state.turn.infernoMissiles ? { infernoMissiles: state.turn.infernoMissiles } : {}),
            ...canonicalTurnHeatLedger(state.turn.settledHeat, state.turn.heatDissipationConsumed, 'turn',
                (message, path) => { throw new Error(`Runtime has invalid non-Mek ${path}: ${message}`); }),
            cover: state.turn.cover,
            spotting: state.turn.spotting,
            phaseStateChanged: state.turn.phaseStateChanged,
            ...(state.turn.endTurnCheckpoint === undefined
                ? {}
                : { endTurnCheckpoint: state.turn.endTurnCheckpoint }),
            turnStep: state.turn.turnStep,
            ...(state.turn.joinedStep === undefined ? {} : { joinedStep: state.turn.joinedStep }),
            ...(state.turn.controlRecovery === undefined
                ? {}
                : { controlRecovery: Object.freeze({ ...state.turn.controlRecovery }) }),
            movement: state.turn.movement === null
                ? null
                : Object.freeze({
                    ...state.turn.movement,
                    boosterComponentIds: Object.freeze([...state.turn.movement.boosterComponentIds]),
                }),
        }),
        pendingCombat: Object.freeze({
            ...(state.pendingCombat.destroyed ? { destroyed: true as const } : {}),
            ...(state.pendingCombat.crewStuns ? { crewStuns: state.pendingCombat.crewStuns } : {}),
            ...(state.pendingCombat.lostCargo?.length ? { lostCargo: Object.freeze([...state.pendingCombat.lostCargo]) } : {}),
            ...freezePendingAutocannonHits(state.pendingCombat),
            ...(state.pendingCombat.narcPods?.length ? { narcPods: Object.freeze([...state.pendingCombat.narcPods]) } : {}),
            damageTrackHits: new ImmutableIndex([...state.pendingCombat.damageTrackHits].map(([id, value]) => [
                id,
                Object.freeze({
                    hitDelta: value.hitDelta,
                    hitTimestamps: Object.freeze([...value.hitTimestamps]),
                }),
            ] as const)),
        }),
    });
}

/** Immutable entity/rules binding for system-track mechanics. */
export interface NonMekRuntimeBinding {
    readonly entity: BaseEntity;
    readonly index: NonMekRuntimeIndex;
    readonly ruleset: CBTRuleset;
    readonly rules: BoundOptionalRules;
    readonly crewAssignment: CrewAssignment;
}

/** Prepares immutable non-slot mechanics and one initial snapshot without owning it. */
export function createNonMekRuntimeBinding(
    entity: BaseEntity, ruleset: CBTRuleset,
    initialState: NonMekUnitRuntimeState,
    rules: BoundOptionalRules,
    crewAssignment?: CrewAssignment,
): Readonly<{ binding: NonMekRuntimeBinding; state: NonMekUnitRuntimeState }> {
    if (entity.entityType === 'Mek') throw new Error('Meks require slot mechanics');
    const index = buildNonMekRuntimeIndex(entity);
    const assignment = canonicalizeCrewAssignment(index.crewPositions,
        crewAssignment ?? createDefaultCrewAssignment(index.crewPositions));
    const binding = Object.freeze({ entity, index, ruleset, rules, crewAssignment: assignment });
    const state = validateState({ ...initialState, crew: assignedCrewRuntimeState(initialState.crew, assignment) },
        index, entity, ruleset);
    return Object.freeze({ binding, state });
}

/** The non-Mek query adds the family rule projection its presentations read beside the shared port. */
export interface NonMekUnitQueryPort extends CBTUnitQueryPort {
    projection(): NonMekRuntimeProjection;
}

export function queryNonMekRuntime(binding: NonMekRuntimeBinding, state: NonMekUnitRuntimeState): NonMekUnitQueryPort {
    return createNonMekUnitQuery(binding.entity, binding.index, state,
        binding.ruleset, binding.rules, binding.crewAssignment);
}

export function vehicleExplosionProtection(
    entity: BaseEntity, query: CBTUnitQueryPort, location: CBTRuntimeLocation, perspective: RuntimeStatePerspective,
    rollPrototypeCase?: () => number,
) {
    const installed = entity.ammoCaseProtection(location.code, mount =>
        query.componentStatus(componentIdForMount(mount), perspective) === 'available');
    if (installed !== 'prototype') return { protection: installed ?? 'none' } as const;
    const roll = rollPrototypeCase?.();
    return { protection: prototypeCaseFails(roll) ? 'none' : 'case', roll } as const;
}

/** Damage in the vehicle location where a blast occurs, after any TW rear-venting CASE has been handled. */
export function vehicleInternalExplosionDamage(
    ruleset: CBTRuleset, query: CBTUnitQueryPort, location: CBTRuntimeLocation,
    perspective: RuntimeStatePerspective, damage: number, protection: MekExplosionProtection,
) {
    const remainingInternal = query.remainingInternal(location.id, perspective);
    if (ruleset === 'total-warfare') return { internalDamage: Math.min(remainingInternal, damage), armorDamage: 0 };
    const faceId = location.armorFaceIds[0];
    const result = resolveCoreExplosionDamage({
        damage, protection,
        remainingInternal, remainingArmor: faceId === undefined ? 0 : query.remainingArmor(faceId, perspective),
    });
    return { internalDamage: Math.min(remainingInternal, result.internalDamage), armorDamage: result.armorDamage };
}

/** A non-slot mount records a surviving hit directly on the component. */
export function nonMekHitDestroysComponent(index: NonMekRuntimeIndex, state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset, componentId: ComponentId, perspective: RuntimeStatePerspective, incomingHits = 1): boolean {
    const equipment = index.components.get(componentId)?.mount.equipment;
    const previousHits = Number(componentAutocannonHit(state, componentId, perspective));
    return criticalHitsDestroyEquipment(ruleset, 'non-mek', equipment, previousHits + incomingHits);
}

export type ComponentDestructionCommand =
    | Extract<CBTUnitCommand, { type: 'hit-components' }>
    | (Extract<CBTUnitCommand, { type: 'set-component-status' | 'set-component-statuses' }> & { status: 'destroyed' });

export function canDestroyComponents(command: CBTUnitCommand): command is ComponentDestructionCommand {
    return command.type === 'hit-components'
        || ((command.type === 'set-component-status' || command.type === 'set-component-statuses')
            && command.status === 'destroyed');
}

/** Resolve each hot-loaded launcher's CASE-P roll once when the command is issued. Pending damage keeps that outcome. */
export function vehicleHotLoadBlasts({ entity, index, ruleset }: Pick<NonMekRuntimeBinding, 'entity' | 'index' | 'ruleset'>,
    state: NonMekUnitRuntimeState, getQuery: () => CBTUnitQueryPort,
    command: CBTUnitCommand, rollPrototypeCase?: () => number) {
    if (!isVehicleEntity(entity) || !canDestroyComponents(command) || command.applyExplosion === false) return [];
    const query = getQuery();
    if (!query.boundRules().hotLoadedAmmo) return [];
    const ids = command.type === 'set-component-status' ? [command.componentId] : command.componentIds;
    const perspective = command.target === 'pending' ? 'preview' : 'committed';
    return ids.flatMap(id => {
        const mount = index.components.get(id)?.mount;
        if (!mount || query.componentStatus(id, perspective) === 'destroyed') return [];
        if (command.type === 'hit-components' && !nonMekHitDestroysComponent(index, state, ruleset, id, perspective)) return [];
        const ammo = hotLoadedAmmoForWeapon(index, query, id, perspective);
        if (ammo.length === 0) return [];
        const location = [...index.locations.values()].find(location => location.code === mount.location);
        if (!location) return [];
        const damage = (mount.equipment as WeaponEquipment).rackSize * Math.max(...ammo.map(ammoExplosionDamagePerShot));
        const { protection } = vehicleExplosionProtection(entity, query, location, perspective, rollPrototypeCase);
        return [{ location, damage, protection, name: mount.displayName() }];
    });
}

export function reduceNonMekRuntime(binding: NonMekRuntimeBinding, state: NonMekUnitRuntimeState,
    command: CBTUnitCommand, hotLoadBlasts = vehicleHotLoadBlasts(binding, state,
        () => queryNonMekRuntime(binding, state), command)): NonMekUnitCommandResult {
    if (command.type === 'configure-ammo-source' && command.hotLoaded && !binding.rules.hotLoadedAmmo) {
        return Object.freeze({ accepted: true, changed: false, state });
    }
    try {
        let next = reduceNonMekUnitState(state, binding.index, binding.entity, binding.ruleset,
            command, binding.crewAssignment, binding.rules);
        if (next && hotLoadBlasts.length > 0 && canDestroyComponents(command)) {
            const perspective = command.target === 'pending' ? 'preview' : 'committed';
            for (const { location, damage, protection } of hotLoadBlasts) {
                const blast = vehicleInternalExplosionDamage(binding.ruleset, queryNonMekRuntime(binding, next),
                    location, perspective, damage, protection);
                if (blast.internalDamage > 0) {
                    next = changeInternalDamage(next, location.id, location.internalPoints, blast.internalDamage, command.target);
                }
                if (blast.armorDamage > 0) {
                    const face = binding.index.armorFaces.get(location.armorFaceIds[0]!)!;
                    next = changeArmorDamage(next, location.id, face.id, face.maximumPoints, blast.armorDamage, command.target);
                }
            }
            next = validateState(next, binding.index, binding.entity, binding.ruleset);
        }
        return Object.freeze({ accepted: true, changed: next !== null, state: next ?? state });
    } catch {
        return Object.freeze({ accepted: true, changed: false, state });
    }
}

export function reduceNonMekAttackerTargeting(binding: NonMekRuntimeBinding, state: NonMekUnitRuntimeState,
    command: CBTUnitAttackerTargetingCommand, registry: TargetRegistrySnapshot,
    forceReadOnly: boolean): NonMekUnitCommandResult {
    const query = queryNonMekRuntime(binding, state);
    if (forceReadOnly) {
        return Object.freeze({
            accepted: false,
            changed: false,
            state: state,
        });
    }
    const selectedComponentIds = command.edit.kind === 'set-component-selection'
        ? command.edit.selection === null ? [] : [command.edit.componentId]
        : command.edit.kind === 'set-component-selections' && command.edit.selection !== null
            ? command.edit.componentIds
            : [];
    if (selectedComponentIds.length > 0
        && (hasVacantNonMekCrew(binding.index, binding.crewAssignment)
            || query.destroyed() || query.projection().aero?.fireControlDestroyed
            || selectedComponentIds.some(id => query.projection().protoMek?.fireBlockedComponentIds.has(id))
            || selectedComponentIds.some(id => query.projection().vehicle?.fireBlockedComponentIds.has(id))
            || selectedComponentIds.some(componentId =>
                state.components.get(componentId)?.jammed === true
                || query.componentStatus(componentId, 'committed') !== 'available')
            || mobileHpgBlocksWeaponAttacks(nonMekMobileHpgFacts(binding.index, state, query.projection())))) {
        return Object.freeze({
            accepted: true,
            changed: false,
            state: state,
        });
    }
    const context = buildNonMekAttackerTargetingContext(
        binding.entity,
        binding.index,
        binding.ruleset,
        state,
        registry,
        false,
    );
    const reduced = reduceAttackerTargetingCommand(state.attackerTargeting, context, {
        expectedRegistryRevision: registry.revision,
        ...command.edit,
    });
    if (!reduced.accepted) {
        return Object.freeze({
            accepted: forceReadOnly ? false : true,
            changed: false,
            state: state,
        });
    }
    if (!reduced.changed) {
        return Object.freeze({ accepted: true, changed: false, state: state });
    }
    if (selectedComponentIds.length && isProtoMekEntity(binding.entity)) {
        const next = projectProtoMekRuntimeRules(binding.entity, binding.index, { ...state, attackerTargeting: reduced.state }, binding.ruleset);
        if (selectedComponentIds.some(id => next.fireBlockedComponentIds.has(id))) {
            return Object.freeze({ accepted: true, changed: false, state });
        }
    }
    const attackerTargeting = applyWeaponTargetPolicies(reduced.state, command.edit, registry, binding.ruleset,
        nonMekWeaponTargetSubjects(binding, state));
    if (attackerTargeting === null) return Object.freeze({ accepted: true, changed: false, state: state });
    const next = freezeNonMekUnitState({
        ...state,
        attackerTargeting,
    });
    return Object.freeze({ accepted: true, changed: true, state: next });
}

export function reduceNonMekSelectedWeaponFire(binding: NonMekRuntimeBinding, state: NonMekUnitRuntimeState,
    command: CBTUnitSelectedWeaponFireCommand, registry: TargetRegistrySnapshot,
    forceReadOnly: boolean, c3Available: boolean): NonMekSelectedWeaponFireResult {
    const query = queryNonMekRuntime(binding, state);
    const unchanged = (): NonMekSelectedWeaponFireResult => Object.freeze({
        accepted: true,
        changed: false,
        state: state,
        prototypeHeat: Object.freeze([]),
    });
    /** The rules refuse the volley; the player is told why. */
    const refused = (message: string): NonMekSelectedWeaponFireResult => Object.freeze({
        accepted: false,
        changed: false,
        state: state,
        message,
        prototypeHeat: Object.freeze([]),
    });
    if (forceReadOnly) return Object.freeze({
        accepted: false,
        changed: false,
        state: state,
        prototypeHeat: Object.freeze([]),
    });
    if (mobileHpgBlocksWeaponAttacks(nonMekMobileHpgFacts(binding.index, state, query.projection()))) return unchanged();
    const heatRollEvidence = prototypeLaserHeatRollMap(command.prototypeHeatRolls);
    if (!heatRollEvidence.accepted) return unchanged();

    let context: AttackerTargetingValidationContext;
    try {
        context = buildNonMekAttackerTargetingContext(
            binding.entity,
            binding.index,
            binding.ruleset,
            state,
            registry,
            false,
        );
    } catch {
        return unchanged();
    }
    const reconciled = reconcileAttackerTargetingState(state.attackerTargeting, context);
    if (!reconciled.accepted || reconciled.changed) return unchanged();
    if (reconcileWeaponTargetPolicies(state.attackerTargeting, registry, binding.ruleset,
        nonMekWeaponTargetSubjects(binding, state)) !== state.attackerTargeting) return unchanged();

    const vehicle = isVehicleEntity(binding.entity) ? projectVehicleRuntimeRules(binding.entity, binding.index, state, binding.ruleset, binding.crewAssignment) : null;
    const infantry = isInfantryFamilyEntity(binding.entity) ? projectInfantryRuntimeRules(binding.entity, binding.index, state) : null;
    const protoMek = query.projection().protoMek;
    // The volley is what the equipment panel shows as about to fire: a selected weapon that cannot fire now (already
    // fired this turn, jammed, blocked) stays selected and is left out, so the player fires in steps.
    const alreadyFired = new Set(state.turn.firedWeapons);
    const selected = [...state.attackerTargeting.components]
        .filter(([weaponId, component]) => component.selection !== undefined && !alreadyFired.has(weaponId)
            && query.componentStatus(weaponId, 'committed') === 'available'
            && state.components.get(weaponId)?.jammed !== true
            && vehicle?.fireBlockedComponentIds.has(weaponId) !== true
            && infantry?.fireBlockedComponentIds.has(weaponId) !== true
            && protoMek?.fireBlockedComponentIds.has(weaponId) !== true)
        .sort(([left], [right]) => compareText(left, right));
    if (selected.length === 0 || selected.length > MAX_ATTACKER_TARGETING_COMPONENTS) {
        return unchanged();
    }
    // The secondary weapon fires only as part of the platoon attack. Weapons that can't fire together, such as a
    // disposable weapon and the platoon attack, are blocked by the infantry rules below.
    if (selected.some(([weaponId]) => binding.index.components.get(weaponId)?.mount.platoonWeapon === 'secondary')) {
        return unchanged();
    }
    if (!c3Available && selected.some(([, component]) => component.selection?.kind === 'target'
        && state.attackerTargeting.targets.get(component.selection.targetId)?.useC3 === true)) {
        return refused(C3_UNAVAILABLE_REFUSAL);
    }

    const ammoSpends = new Map<ComponentId, number>();
    const ammoSourcesUsed = new Map<ComponentId, ComponentId>();
    const ammoSourceLoads = nonMekAmmoSourceLoads(binding.entity, binding.index, binding.ruleset, state);
    const prototypeHeat: PrototypeLaserHeatResult[] = [];
    const noLock = new Set(command.noLock ?? []);
    let heat = 0;
    if (query.projection().aero?.fireControlDestroyed || query.destroyed()) return unchanged();
    if (hasVacantNonMekCrew(binding.index, binding.crewAssignment)) return refused('This unit has no crew to fire its weapons.');
    if (query.hasCondition('shutdown')) return refused('A shut down unit cannot fire its weapons.');
    for (const [weaponId, targeting] of selected) {
        const component = binding.index.components.get(weaponId);
        const weapon = component?.mount.equipment;
        if (!component || !(weapon instanceof WeaponEquipment) || component.mount.isPhysicalWeapon()) {
            return unchanged();
        }
        // A weapon that failed to lock on still counts as fired, but spends no ammo and makes no heat (TW p. 138).
        if (noLock.has(weaponId)) {
            if (!locksOnTarget(weapon)) return unchanged();
            continue;
        }
        const mode = query.componentMode(weaponId);
        const maximumRate = usesAerospaceFiringRates(binding.entity, state);
        const shots = maximumRate ? aerospaceRapidFireShots(weapon) : rapidFireAutocannonShotCount(weapon, mode);
        const bombast = bombastLaserEquipmentProfile(weapon, binding.ruleset, mode);
        const attachments = binding.entity.getLinkingMounts(component.mount);
        const available = (mount: EntityMountedEquipment) =>
            query.componentStatus(componentIdForMount(mount), 'committed') === 'available';
        const pulsed = mode === RISC_LASER_PULSE_MODE
            && attachments.some(source => isRiscLaserPulseModule(source.equipment) && available(source));
        heat += laserInsulatorAdjustedHeat(
            (bombast?.heat ?? weapon.heat) + (pulsed ? RISC_LASER_PULSE_HEAT_BONUS : 0),
            laserInsulatorWeakened(attachments, available) === false,
        ) * shots;
        const maximumPrototypeHeat = prototypeLaserMaximumExtraHeat(weapon.internalName);
        if (binding.entity.tracksHeat() && maximumPrototypeHeat > 0) {
            if (binding.entity.unitType() === 'Aero') {
                heat += maximumPrototypeHeat * shots;
            } else {
                const rolled = prototypeLaserHeatForRoll(
                    weapon.internalName,
                    weaponId,
                    heatRollEvidence.rolls.get(weaponId) ?? 0,
                );
                if (rolled === null) return unchanged();
                const result = shots === 1
                    ? rolled
                    : Object.freeze({
                        ...rolled,
                        additionalHeat: rolled.additionalHeat * shots,
                        detail: `${rolled.detail} × ${shots}`,
                    });
                prototypeHeat.push(result);
                heat += result.additionalHeat;
            }
        }
        if (!isHeatValue(heat)) {
            return unchanged();
        }
        // Infantry and battle armor carry their infantry weapons' ammunition; no bin feeds them (TW p. 218). A support
        // vehicle's infantry weapons do draw on bins.
        if (weapon.ammoType === 'NA' || (infantry !== null && weapon.isInfantryWeapon())) {
            if (targeting.ammo !== undefined) return unchanged();
            continue;
        }
        // The selected bin, or another loaded with the same munition once that one cannot supply the shots. With no
        // ammunition chosen the weapon fires what its row shows.
        const ammoSelection = targeting.ammo;
        const munitionKey = ammoSelection?.munitionKey ?? nonMekWeaponTargetSubject(binding.entity, binding.index,
            binding.ruleset, state, ammoSourceLoads, weaponId)?.selectedAmmo?.internalName;
        const bins = ammoSourceLoads
            .filter(source => source.current.munitionKey === munitionKey
                && ammoSourceFeedsWeapon(source.componentId, binding.index.components.get(source.componentId)?.mount, weaponId, weapon)
                && query.componentStatus(source.componentId, 'committed') === 'available'
                && weaponAcceptsAmmo(weapon, source.current.equipment, mode))
            .map(source => ({
                sourceId: source.componentId,
                remaining: source.current.capacity - (state.ammo.get(source.componentId)?.shotsSpent ?? 0)
                    - (ammoSpends.get(source.componentId) ?? 0),
            }));
        const sourceId = firingAmmoSource(ammoSelection?.preferredSourceId, bins, shots);
        if (sourceId === undefined) return refused(noAmmunitionRefusal(weapon.name));
        ammoSpends.set(sourceId, (ammoSpends.get(sourceId) ?? 0) + shots);
        ammoSourcesUsed.set(weaponId, sourceId);
    }

    const weaponsHeat = state.turn.weaponsHeat + (binding.entity.tracksHeat() ? heat : 0);
    if (!isHeatValue(weaponsHeat)) {
        return unchanged();
    }
    // A disposable weapon is used once per scenario (TO:AuE p. 116): once fired it is gone.
    const disposableIds = selected.flatMap(([weaponId]) => {
        const mount = binding.index.components.get(weaponId)?.mount;
        return mount !== undefined && isDisposableWeaponMount(binding.entity, mount) ? [weaponId] : [];
    });
    if (command.artillery?.some(shot => !selected.some(([id, component]) => id === shot.componentId
        && component.selection?.kind === 'target' && component.selection.targetId === shot.targetId))) return unchanged();
    const fired = withAmmoSourcesUsed(withAmmoShotsSpent(state, ammoSpends), ammoSourcesUsed);
    const next = freezeNonMekUnitState({
        ...(disposableIds.length === 0 ? fired : withComponentStatuses(fired, disposableIds, 'destroyed') ?? fired),
        stateRevision: nextRevision(state.stateRevision),
        turn: Object.freeze({
            ...state.turn,
            weaponsHeat,
            firedWeapons: withFiredWeapons(state.turn.firedWeapons, selected.map(([weaponId]) => weaponId)),
            ...(command.artillery?.length ? { artillery: [...state.turn.artillery ?? [], ...command.artillery] } : {}),
        }),
    });
    return Object.freeze({
        accepted: true,
        changed: true,
        state: next,
        prototypeHeat: Object.freeze(prototypeHeat.sort((left, right) =>
            left.weaponId.localeCompare(right.weaponId))),
    });
}

export function planNonMekAttackerTargetingReconciliation(binding: NonMekRuntimeBinding,
    state: NonMekUnitRuntimeState, registry: TargetRegistrySnapshot): CBTUnitAttackerTargetingReconciliationPlan | null {
    const context = buildNonMekAttackerTargetingContext(
        binding.entity,
        binding.index,
        binding.ruleset,
        state,
        registry,
        false,
    );
    const reduced = reconcileAttackerTargetingState(state.attackerTargeting, context);
    if (!reduced.accepted) {
        throw new Error(`Non-Mek attacker targeting reconciliation failed: ${reduced.reason}`);
    }
    const nextTargeting = reconcileWeaponTargetPolicies(reduced.state, registry, binding.ruleset,
        nonMekWeaponTargetSubjects(binding, state));
    return reduced.changed || nextTargeting !== reduced.state
        ? Object.freeze({ nextTargeting })
        : null;
}

/** One installed ammunition source: every load it permits and the load it holds. */
export interface NonMekAmmoSourceLoads {
    readonly componentId: ComponentId;
    readonly current: AmmoLoadout;
    readonly loadouts: readonly AmmoLoadout[];
}

/** Resolved once per projection; large craft otherwise repeat the registry work for every weapon. */
export function nonMekAmmoSourceLoads(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    ruleset: CBTRuleset,
    state: NonMekUnitRuntimeState,
): readonly NonMekAmmoSourceLoads[] {
    return Object.freeze([...index.components.values()].flatMap(component => {
        const loadouts = entityAmmoLoadouts(entity, component.mount, ruleset);
        if (loadouts.length === 0) return [];
        const current = entityAmmoLoadout(entity, component.mount, ruleset,
            state.ammo.get(component.id)?.munitionOverride);
        return current === null ? [] : [Object.freeze({ componentId: component.id, current, loadouts })];
    }).sort((left, right) => compareText(left.componentId, right.componentId)));
}

/**
 * Target-policy inputs for one non-Mek weapon, shared by the equipment panel
 * and the reducers. The selected munition applies, else the first compatible
 * source's current load. A non-Mek in water of any depth is submerged (one level
 * tall), so its weapons fire from underwater; a naval vessel on the surface is in water too.
 */
export function nonMekWeaponTargetSubject(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    ruleset: CBTRuleset,
    state: NonMekUnitRuntimeState,
    sources: readonly NonMekAmmoSourceLoads[],
    componentId: ComponentId,
    selection?: AttackerAmmoSelection,
): WeaponTargetSubject | null {
    const mount = index.components.get(componentId)?.mount;
    if (!(mount?.equipment instanceof WeaponEquipment) || mount.isPhysicalWeapon()) return null;
    const weapon = mount.equipment;
    const mode = effectiveNonMekComponentMode(entity, index, state, ruleset, componentId);
    let selectedAmmo: AmmoEquipment | null = null;
    for (const source of sources) {
        if (selection?.preferredSourceId !== undefined && source.componentId !== selection.preferredSourceId) continue;
        if (!ammoSourceFeedsWeapon(source.componentId, index.components.get(source.componentId)?.mount, componentId, weapon)) continue;
        const munitionKey = selection?.munitionKey ?? source.current.munitionKey;
        const loadout = source.loadouts.find(candidate => candidate.munitionKey === munitionKey
            && weaponAcceptsAmmo(weapon, candidate.equipment, mode));
        if (loadout) {
            selectedAmmo = loadout.equipment;
            break;
        }
    }
    const platoon = isInfantryEntity(entity) && mount.platoonWeapon === 'primary' ? entity : null;
    const headDestroyed = isProtoMekEntity(entity) && projectProtoMekRuntimeRules(entity, index, state, ruleset).criticalHits.head >= 2;
    const infantryWeapon = platoon ? conventionalInfantryRangeWeapon(platoon) : weapon;
    const antiAircraft = platoon ? [platoon.primaryWeapon(), platoon.secondaryWeapon()].some(w => w?.hasFlag('F_INF_AA'))
        : weapon.hasFlag('F_INF_AA');
    const underwater = isUnitWaterDepth(state.turn.cover);
    let artilleryRange = weapon.artilleryRangeFor(selectedAmmo);
    let artilleryLauncherRestriction: string | undefined;
    if (artilleryRange) {
        const aerospace = isAeroEntity(entity) && entity.entityType !== 'FixedWingSupport';
        const airborne = state.turn.airborne === true;
        if (artilleryRange.kind === 'air-defense' && (aerospace || airborne)) {
            artilleryLauncherRestriction = ADA_LAUNCHER_REASON;
        } else if (state.turn.airborne === null && canSwitchNonMekAirGroundState(entity)
            && (ruleset === 'total-warfare' || artilleryRange.kind === 'air-defense')) {
            artilleryLauncherRestriction = 'Choose Grounded or Airborne for this turn before firing artillery';
        } else if (ruleset === 'total-warfare' && airborne) {
            const altitude = velocityRecordValue(state.velocityRecord ?? [], state.turn.turnCounter + 1, 'altitude');
            if (!aerospace || (weapon.ammoType !== 'ARROW_IV' && weapon.ammoType !== 'ARROWIV_PROTO')) {
                artilleryLauncherRestriction = 'Only an airborne aerospace unit with a mounted Arrow IV can fire airborne artillery';
            } else if (altitude === undefined || altitude < 1 || altitude > 9) {
                artilleryLauncherRestriction = 'Airborne Arrow IV requires a recorded altitude of 1–9 this turn';
            } else {
                artilleryRange = artilleryRange.fromAirborneLauncher(altitude);
            }
        } else if (ruleset === 'core-2026' && entity.unitType() === 'Aero' && state.turn.airborne !== false) {
            artilleryRange = undefined;
        }
    }
    return Object.freeze({ weapon, selectedAmmo, underwater,
        artilleryRange, artilleryLauncherRestriction,
        attackerInWater: underwater || ['Naval', 'Hydrofoil', 'Submarine'].includes(entity.motiveType()),
        ...(platoon !== null && scubaPlatoon(platoon) ? { firesUnderwater: true } : {}),
        ...(headDestroyed ? { maximumRange: (resolveAmmoWeaponProfile(selectedAmmo)?.ranges
            ?? gameRulesFor(ruleset).weaponRanges(weapon, selectedAmmo, underwater))[1] ?? 0 } : {}),
        infantryOnly: infantryWeapon?.hasFlag('F_INF_NONPENETRATING'),
        groundToAirBlocked: isInfantryEntity(entity) && mount.location !== 'Field Guns' && !antiAircraft,
    });
}

function nonMekWeaponTargetSubjects(
    binding: NonMekRuntimeBinding,
    state: NonMekUnitRuntimeState,
): WeaponTargetSubjectResolver {
    let sources: readonly NonMekAmmoSourceLoads[] | undefined;
    return (componentId, ammo) => nonMekWeaponTargetSubject(binding.entity, binding.index, binding.ruleset, state,
        sources ??= nonMekAmmoSourceLoads(binding.entity, binding.index, binding.ruleset, state), componentId, ammo);
}

/** Family rule projections of one immutable state; destruction and statuses are read through the query. */
export interface NonMekRuntimeProjection {
    readonly vehicle: VehicleRuntimeRulesProjection | null;
    readonly protoMek: ProtoMekRuntimeRulesProjection | null;
    readonly infantry: InfantryRuntimeRulesProjection | null;
    readonly aero: AeroRuntimeRulesProjection | null;
    componentStatuses(): ComponentStatusProjection;
}

const EMPTY_COMPUTED_CONDITIONS: readonly UnitConditionKey[] = Object.freeze([]);

function projectNonMekRuntime(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    forcedWithdrawal = true,
    crewAssignment?: CrewAssignment,
): NonMekRuntimeProjection {
    const vehicle = isVehicleEntity(entity)
        ? projectVehicleRuntimeRules(entity, index, state, ruleset, crewAssignment)
        : null;
    const protoMek = isProtoMekEntity(entity)
        ? projectProtoMekRuntimeRules(entity, index, state, ruleset, forcedWithdrawal, crewAssignment)
        : null;
    const infantry = isInfantryFamilyEntity(entity)
        ? projectInfantryRuntimeRules(entity, index, state)
        : null;
    const aero = isAeroEntity(entity)
        ? projectAeroRuntimeRules(entity, index, state, ruleset)
        : null;
    const vehicleStatuses: ComponentStatusProjection | null = vehicle === null
        ? null
        : Object.freeze({
            committed: vehicle.componentStatuses,
            preview: vehicle.previewComponentStatuses,
        });
    let nonVehicleStatuses: ComponentStatusProjection | undefined;
    return Object.freeze({
        vehicle,
        protoMek,
        infantry,
        aero,
        componentStatuses: (): ComponentStatusProjection => {
            if (vehicleStatuses !== null) return vehicleStatuses;
            return nonVehicleStatuses ??= projectComponentLocationStatuses(index, state);
        },
    });
}

function createNonMekUnitQuery(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    rules: BoundOptionalRules,
    crewAssignment: CrewAssignment,
): NonMekUnitQueryPort {
    let runtimeProjection: NonMekRuntimeProjection | undefined;
    const projection = (): NonMekRuntimeProjection =>
        runtimeProjection ??= projectNonMekRuntime(
            entity,
            index,
            state,
            ruleset,
            rules.forcedWithdrawal,
            crewAssignment,
        );
    let projectedStateView: EntityStateView | undefined;
    const stateView = (): EntityStateView =>
        projectedStateView ??= projectNonMekStateViewFromProjection(
            entity,
            index,
            state,
            ruleset,
            projection(),
        );
    let effectiveConditionValues: readonly UnitConditionKey[] | undefined;
    const effectiveConditions = (): readonly UnitConditionKey[] => {
        if (effectiveConditionValues !== undefined) return effectiveConditionValues;
        const conditions = projectedConditions(entity, state, projection());
        const vacant = hasVacantNonMekCrew(index, crewAssignment);
        return effectiveConditionValues = vacant
            ? Object.freeze([...new Set<UnitConditionKey>([...conditions, 'abandoned', 'immobile'])])
            : conditions;
    };
    return Object.freeze({
        stateRevision: state.stateRevision,
        boundRules: () => rules,
        projection,
        crewAssignment: () => crewAssignment,
        hasPendingPhaseChanges: () => hasPendingNonMekPhaseChanges(state),
        hasPendingCombat: () => hasPendingNonMekChanges(state),
        destroyed: () => projectedRuntimeDestroyed(index, state, projection()),
        currentBaseBattleValue: () => entity.battleValueFor(stateView(), ruleset),
        remainingArmor: (
            faceId: ArmorFaceId,
            perspective: RuntimeStatePerspective = 'committed',
        ) => entityRemainingArmor(index, state, faceId, perspective),
        remainingInternal: (
            locationId: LocationId,
            perspective: RuntimeStatePerspective = 'committed',
        ) => entityRemainingInternal(index, state, locationId, perspective),
        componentStatus: (
            componentId: ComponentId,
            perspective: RuntimeStatePerspective = 'committed',
        ) => projectedComponentStatus(index, projection(), componentId, perspective),
        componentMode: (componentId: ComponentId) => {
            return effectiveNonMekComponentMode(entity, index, state, ruleset, componentId);
        },
        componentJammed: (componentId: ComponentId) => {
            if (!index.components.has(componentId)) throw new Error(`Unknown entity component ${componentId}`);
            return state.components.get(componentId)?.jammed ?? false;
        },
        remainingAmmo: (componentId: ComponentId) => {
            const component = index.components.get(componentId);
            if (!component) throw new Error(`Unknown entity component ${componentId}`);
            const runtime = state.ammo.get(componentId);
            const capacity = entityAmmoLoadout(
                entity,
                component.mount,
                ruleset,
                runtime?.munitionOverride,
            )?.capacity ?? 0;
            return Math.max(0, capacity - (runtime?.shotsSpent ?? 0));
        },
        ammoEquipment: (componentId: ComponentId) => {
            const component = index.components.get(componentId);
            if (!component) throw new Error(`Unknown entity component ${componentId}`);
            return entityAmmoLoadout(
                entity,
                component.mount,
                ruleset,
                state.ammo.get(componentId)?.munitionOverride,
            )?.equipment ?? null;
        },
        ammoHotLoaded: (componentId: ComponentId) => rules.hotLoadedAmmo && state.ammo.get(componentId)?.hotLoaded === true,
        attackerTargetingState: () => state.attackerTargeting,
        equipmentRowOrder: () => state.equipmentRowOrder,
        hasCondition: (condition: UnitConditionKey) => effectiveConditions().includes(condition),
        conditions: effectiveConditions,
        crewState: (positionId: CrewPositionId) => {
            if (!index.crewPositions.has(positionId)) {
                throw new Error(`Unknown entity crew position ${positionId}`);
            }
            return crewAssignment.positions.some(position => position.positionId === positionId)
                ? CrewMember.from(state.crew.get(positionId))
                : CrewMember.vacant;
        },
    });
}

function entityRuntimeDestroyed(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): boolean {
    return projectedRuntimeDestroyed(index, state, projectNonMekRuntime(entity, index, state, ruleset));
}

function projectedRuntimeDestroyed(
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    projection: NonMekRuntimeProjection,
): boolean {
    if (hasDetonatedNonMekBoobyTrap(index, state)) return true;
    return projection.vehicle?.destroyed
        ?? projection.protoMek?.destroyed
        ?? projection.infantry?.destroyed
        ?? projection.aero?.destroyed
        ?? state.explicitlyDestroyed;
}

function entityHasCondition(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    condition: UnitConditionKey,
    crewAssignment?: CrewAssignment,
): boolean {
    if (state.conditions.has(condition)) return true;
    return projectedHasCondition(projectNonMekRuntime(entity, index, state, ruleset, true, crewAssignment), condition);
}

function projectedHasCondition(
    projection: NonMekRuntimeProjection,
    condition: UnitConditionKey,
): boolean {
    return projectedComputedConditions(projection).includes(condition);
}

function projectedConditions(
    entity: BaseEntity,
    state: NonMekUnitRuntimeState,
    projection: NonMekRuntimeProjection,
): readonly UnitConditionKey[] {
    const conditions = new Set(state.conditions);
    conditions.delete('crippled');
    projectedComputedConditions(projection).forEach(condition => conditions.add(condition));
    conditions.delete('airborne');
    conditions.delete('grounded');
    const airGroundCondition = projectedNonMekAirGroundCondition(entity, state.turn.airborne);
    if (airGroundCondition !== null) conditions.add(airGroundCondition);
    return Object.freeze([...conditions]);
}

function projectedComputedConditions(
    projection: NonMekRuntimeProjection,
): readonly UnitConditionKey[] {
    return projection.vehicle?.computedConditions
        ?? projection.protoMek?.computedConditions
        ?? projection.aero?.computedConditions
        ?? EMPTY_COMPUTED_CONDITIONS;
}

function entityRemainingArmor(
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    faceId: ArmorFaceId,
    perspective: RuntimeStatePerspective,
): number {
    const face = index.armorFaces.get(faceId);
    if (!face) throw new Error(`Unknown entity armor face ${faceId}`);
    const committed = armorDamage(state, face.locationId, faceId);
    const damage = committed + (perspective === 'preview'
        ? state.pendingCombat.armorDamage.get(faceId) ?? 0
        : 0);
    return Math.max(0, face.maximumPoints - damage);
}

function entityRemainingInternal(
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    perspective: RuntimeStatePerspective,
): number {
    const location = index.locations.get(locationId);
    if (!location) throw new Error(`Unknown entity location ${locationId}`);
    const committed = state.locations.get(locationId)?.internalDamage ?? 0;
    const damage = committed + (perspective === 'preview'
        ? state.pendingCombat.locationInternalDamage.get(locationId) ?? 0
        : 0);
    return Math.max(0, location.internalPoints - damage);
}

function entityComponentStatus(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective,
): EquipmentStatus {
    return projectedComponentStatus(
        index,
        projectNonMekRuntime(entity, index, state, ruleset),
        componentId,
        perspective,
    );
}

function projectedComponentStatus(
    index: NonMekRuntimeIndex,
    projection: NonMekRuntimeProjection,
    componentId: ComponentId,
    perspective: RuntimeStatePerspective,
): EquipmentStatus {
    if (!index.components.has(componentId)) throw new Error(`Unknown entity component ${componentId}`);
    const statuses = projection.componentStatuses();
    return (perspective === 'preview' ? statuses.preview : statuses.committed)
        .get(componentId) ?? 'available';
}

function projectNonMekStateViewFromProjection(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    projection: NonMekRuntimeProjection,
): EntityStateView {
    const { vehicle, protoMek } = projection;
    const destroyed = projectedRuntimeDestroyed(index, state, projection);
    const immobile = destroyed
        || protoMek?.computedConditions.includes('immobile') === true
        || state.conditions.has('immobile');
    const statuses = projection.componentStatuses();
    const status = (componentId: ComponentId): EquipmentStatus =>
        statuses.committed.get(componentId) ?? 'available';
    const protoJump = protoMek === null ? null : [...index.components.values()]
        .filter(component => isJumpJetEquipment(component.mount.equipment)
            && status(component.id) === 'available').length;
    const protoUmu = protoMek === null ? null : [...index.components.values()]
        .filter(component => isUmuEquipment(component.mount.equipment)
            && status(component.id) === 'available').length;
    const proto = protoMek && isProtoMekEntity(entity)
        ? protoMekMovement(entity, protoMek.criticalHits, entity.computeWalkMP(BV_MOVEMENT_CALCULATION), protoJump ?? 0,
            BV_MOVEMENT_CALCULATION.ignoreMyomerBooster)
        : null;
    const movement = Object.freeze({
        walk: immobile ? 0 : vehicle?.battleValueMovement.walk ?? proto?.walk ?? entity.computeWalkMP(BV_MOVEMENT_CALCULATION),
        run: immobile ? 0 : vehicle?.battleValueMovement.maxRun ?? proto?.run ?? entity.computeRunMP(BV_MOVEMENT_CALCULATION),
        jump: immobile ? 0 : proto?.jump ?? entity.computeJumpMP(BV_MOVEMENT_CALCULATION),
        umu: immobile ? 0 : protoUmu ?? entity.umuMP(),
    });
    return Object.freeze({
        destroyed,
        movement,
        engineHits: vehicle?.systems.engineHit ? 1 : 0,
        equipmentStatus: (mountId: string) => status(mountId as ComponentId),
        armorRemaining: (location: string, face: 'front' | 'rear') => {
            const locationRow = [...index.locations.values()].find(row => row.code === location);
            const faceRow = locationRow?.armorFaceIds
                .map(id => index.armorFaces.get(id))
                .find(row => row?.face === face);
            return faceRow ? Math.ceil(entityRemainingArmor(index, state, faceRow.id, 'committed')
                / (entity.armorByLocation().get(location)?.damagePerPoint ?? 1)) : 0;
        },
        structureRemaining: (location: string) => {
            const row = [...index.locations.values()].find(candidate => candidate.code === location);
            return row ? Math.ceil(entityRemainingInternal(index, state, row.id, 'committed')
                / (entity.structureByLocation().get(location)?.damagePerPoint ?? 1)) : 0;
        },
        ammoRemaining: (mountId: string) => {
            const component = index.components.get(mountId as ComponentId);
            if (!component) throw new Error(`Runtime has no component for mount ${mountId}`);
            const runtime = state.ammo.get(component.id);
            const capacity = entityAmmoLoadout(
                entity,
                component.mount,
                ruleset,
                runtime?.munitionOverride,
            )?.capacity ?? 0;
            return Math.max(0, capacity - (runtime?.shotsSpent ?? 0));
        },
        ammoEquipment: (mountId: string) => {
            const component = index.components.get(mountId as ComponentId);
            if (!component) throw new Error(`Runtime has no component for mount ${mountId}`);
            return entityAmmoLoadout(
                entity,
                component.mount,
                ruleset,
                state.ammo.get(component.id)?.munitionOverride,
            )?.equipment ?? null;
        },
    });
}

function reduceNonMekUnitState(
    state: NonMekUnitRuntimeState,
    index: NonMekRuntimeIndex,
    entity: BaseEntity,
    ruleset: CBTRuleset,
    command: CBTUnitCommand,
    crewAssignment: CrewAssignment,
    rules: BoundOptionalRules,
): NonMekUnitRuntimeState | null {
    let candidate: Omit<NonMekUnitRuntimeState, 'stateRevision'> & { stateRevision: number } = state;
    switch (command.type) {
        case 'acknowledge-artillery': {
            const turn = acknowledgeArtillery(state.turn, command.ids, command.battlefieldTurn);
            if (!turn) return null;
            candidate = { ...state, turn };
            break;
        }
        case 'engage-ams': {
            const query = createNonMekUnitQuery(entity, index, state, ruleset, rules, crewAssignment);
            const system = missileDefenseSystems(entity, index, state, query, ruleset, command.arc).find(s => s.id === command.componentId);
            if (!system) return null;
            candidate = fireMissileDefense(state, system, entity.tracksHeat());
            break;
        }
        case 'set-destroyed':
            if (command.target === 'pending') {
                if (!command.destroyed || state.explicitlyDestroyed || state.pendingCombat.destroyed) return null;
                candidate = { ...state, pendingCombat: { ...state.pendingCombat, destroyed: true } };
                break;
            }
            if (!command.destroyed && hasDetonatedNonMekBoobyTrap(index, state)) {
                throw new Error('A detonated Booby Trap cannot be reset');
            }
            if (state.explicitlyDestroyed === command.destroyed) return null;
            candidate = { ...state, explicitlyDestroyed: command.destroyed };
            break;
        case 'detonate-booby-trap': {
            const component = index.components.get(command.componentId);
            const equipment = component?.mount.equipment;
            const statuses = isVehicleEntity(entity)
                ? projectVehicleRuntimeRules(entity, index, state, ruleset).componentStatuses
                : projectComponentLocationStatuses(index, state).committed;
            if (!component
                || !isBoobyTrapEquipment(equipment)
                || entityRuntimeDestroyed(entity, index, state, ruleset)
                || (statuses.get(command.componentId) ?? 'available') !== 'available'
                || isBoobyTrapDetonated(state.components.get(command.componentId)?.mode)) {
                throw new Error('Invalid Booby Trap detonation');
            }
            const detonated = withComponentMode(
                state,
                command.componentId,
                BOOBY_TRAP_DETONATED_MODE,
                BOOBY_TRAP_ARMED_MODE,
            );
            if (!detonated) return null;
            candidate = detonated;
            break;
        }
        case 'set-internal-damage': {
            const location = index.locations.get(command.locationId);
            const damage = boundedDamage(command.damage, location?.internalPoints);
            if (!location) throw new Error('Unknown location');
            if ((state.locations.get(command.locationId)?.internalDamage ?? 0) === damage) return null;
            candidate = setLocationDamage(state, command.locationId, damage);
            break;
        }
        case 'set-armor-damage': {
            const face = index.armorFaces.get(command.faceId);
            const damage = boundedDamage(command.damage, face?.maximumPoints);
            if (!face) throw new Error('Unknown armor face');
            if (armorDamage(state, face.locationId, face.id) === damage) return null;
            candidate = setArmorDamage(state, face.locationId, face.id, damage);
            break;
        }
        case 'damage-internal':
        case 'repair-internal': {
            const location = index.locations.get(command.locationId);
            if (!location) throw new Error('Unknown location');
            const delta = command.type === 'damage-internal'
                ? positiveAmount(command.amount)
                : -positiveAmount(command.amount);
            candidate = changeInternalDamage(state, location.id, location.internalPoints, delta, command.target);
            if (candidate === state) return null;
            break;
        }
        case 'damage-armor':
        case 'repair-armor': {
            const face = index.armorFaces.get(command.faceId);
            if (!face) throw new Error('Unknown armor face');
            const delta = command.type === 'damage-armor'
                ? positiveAmount(command.amount)
                : -positiveAmount(command.amount);
            candidate = changeArmorDamage(state, face.locationId, face.id, face.maximumPoints, delta, command.target);
            if (candidate === state) return null;
            break;
        }
        case 'damage-track':
        case 'repair-damage-track': {
            const definition = index.damageTracks.get(command.damageTrackId);
            if (!definition) throw new Error('Unknown non-Mek damage track');
            const delta = command.type === 'damage-track'
                ? positiveAmount(command.amount)
                : -positiveAmount(command.amount);
            candidate = changeDamageTrackHits(
                state,
                definition.id,
                definition.maximumHits,
                delta,
                command.target,
                command.type === 'damage-track' ? command.timestamp : undefined,
            );
            if (candidate === state) return null;
            break;
        }
        case 'set-system-damage-level':
            candidate = setSystemDamageLevel(
                state,
                index,
                command.system,
                command.level,
                command.target,
                command.timestamp,
            );
            if (candidate === state) return null;
            break;
        case 'set-component-status':
        case 'set-component-statuses':
        case 'hit-components': {
            let componentIds = command.type === 'set-component-status' ? [command.componentId] : command.componentIds;
            if (!Array.isArray(componentIds) || componentIds.length === 0
                || componentIds.length > MAX_ATTACKER_TARGETING_COMPONENTS
                || new Set(componentIds).size !== componentIds.length
                || componentIds.some(id => !index.components.has(id))) {
                throw new Error('Invalid components');
            }
            if (command.type === 'hit-components') {
                const perspective = command.target === 'pending' ? 'preview' : 'committed';
                const statuses = projectNonMekRuntime(entity, index, state, ruleset).componentStatuses()[perspective];
                const destroyed: ComponentId[] = [];
                for (const id of componentIds) {
                    if (statuses.get(id) === 'destroyed') continue;
                    if (nonMekHitDestroysComponent(index, state, ruleset, id, perspective)) {
                        destroyed.push(id);
                    } else {
                        candidate = withComponentAutocannonHit(candidate, id, true, command.target) ?? candidate;
                    }
                }
                componentIds = destroyed;
            }
            const status = command.type === 'hit-components' ? 'destroyed' : command.status;
            candidate = (command.target === 'pending'
                ? withPendingComponentStatuses(candidate, componentIds, status)
                : withComponentStatuses(candidate, componentIds, status)) ?? candidate;
            break;
        }
        case 'set-component-jammed': {
            if (!rapidFireAutocannonSupportsJamming(index.components.get(command.componentId)?.mount.equipment, ruleset)
                || typeof command.jammed !== 'boolean') {
                return null;
            }
            candidate = withComponentJammed(state, command.componentId, command.jammed) ?? state;
            break;
        }
        case 'repair-autocannon-hit': {
            requireDamageTarget(command.target);
            candidate = withComponentAutocannonHit(state, command.componentId, false, command.target) ?? state;
            break;
        }
        case 'set-component-mode': {
            const component = index.components.get(command.componentId);
            if (!component) throw new Error('Invalid component mode');
            if (isBoobyTrapEquipment(component.mount.equipment)) {
                throw new Error('Booby Traps require the atomic detonation command');
            }
            if (isMobileHpgEquipment(component.mount.equipment)) {
                const fact = nonMekMobileHpgFacts(index, state, projectNonMekRuntime(entity, index, state, ruleset))
                    .find(candidate => candidate.componentId === command.componentId);
                if (!fact?.operational || !isMobileHpgMode(command.mode)) {
                    throw new Error('Invalid Mobile HPG mode');
                }
                const movement = state.turn.movement;
                const reason = mobileHpgModeChangeReason(
                    fact.equipment,
                    fact.mode,
                    command.mode,
                    {
                        fusionEngine: entity.mountedEngine().isFusion,
                        selectedWeaponAttack: [...state.attackerTargeting.components.values()]
                            .some(targeting => targeting.selection !== undefined),
                        movementMode: movement?.mode ?? 'stationary',
                        movementDistance: movement?.distance ?? 0,
                    },
                );
                if (reason !== null) throw new Error(reason);
                const updated = withComponentMode(
                    state,
                    command.componentId,
                    command.mode,
                    HPG_IDLE_MODE,
                );
                if (updated === null) return null;
                candidate = updated;
                break;
            }
            const electronic = planElectronicModeRequest(
                buildNonMekElectronicFacts(entity, index, state, ruleset),
                command.componentId,
                command.mode,
                entity.entityType,
            );
            if (electronic.kind === 'invalid') throw new Error('Invalid component mode');
            if (electronic.kind === 'unchanged') return null;
            if (electronic.kind === 'changed') {
                let updated = state;
                for (const update of electronic.updates) {
                    const definition = index.components.get(update.componentId);
                    const defaultMode = nonMekComponentModes(
                        entity,
                        definition?.mount,
                        ruleset,
                    ).defaultMode;
                    updated = withComponentMode(
                        updated,
                        update.componentId,
                        update.mode,
                        defaultMode,
                    ) ?? updated;
                }
                if (updated === state) return null;
                candidate = updated;
                break;
            }
            const modeDefinition = nonMekComponentModes(entity, component.mount, ruleset);
            const status = entityComponentStatus(
                entity,
                index,
                state,
                ruleset,
                command.componentId,
                'committed',
            );
            const module = command.mode === APOLLO_SATURATION_MODE ? nonMekApolloSource(entity, component.mount)
                : command.mode === RISC_LASER_PULSE_MODE
                    ? entity.getLinkingMounts(component.mount).find(source => isRiscLaserPulseModule(source.equipment)) : undefined;
            if (state.components.get(command.componentId)?.mode === 'Jettisoned'
                || status !== 'available' || !modeDefinition.modes.includes(command.mode)
                || (module && entityComponentStatus(entity, index, state, ruleset, componentIdForMount(module), 'committed') !== 'available')) {
                throw new Error('Invalid component mode');
            }
            const updated = withComponentMode(
                state,
                command.componentId,
                command.mode,
                modeDefinition.defaultMode,
            );
            if (updated === null) return null;
            candidate = updated;
            break;
        }
        case 'edit-escalating-failure': {
            const component = index.components.get(command.componentId);
            const definition = component
                ? nonMekEscalatingFailureDefinition(
                    component.id,
                    component.mount.equipment,
                    ruleset,
                )
                : null;
            if (!definition || !canUseNonMekEscalatingFailure(entity, definition)) {
                throw new Error('Invalid escalating-failure component');
            }
            const components = editEscalatingFailureComponentState(
                state.components,
                definition,
                command.edit,
                entityComponentStatus(entity, index, state, ruleset, command.componentId, 'committed'),
                state.turn.airborne,
            );
            if (components === null) return null;
            candidate = { ...state, components };
            break;
        }
        case 'configure-ammo-source': {
            const component = index.components.get(command.componentId);
            if (!component) throw new Error('Unknown component');
            const loadout = entityAmmoLoadout(entity, component.mount, ruleset, command.munitionKey);
            if (!loadout
                || !Number.isSafeInteger(command.remaining)
                || command.remaining < 0
                || command.remaining > loadout.capacity) {
                throw new Error('Invalid ammunition loadout');
            }
            const defaultMunitionKey = entityAmmoDefaultMunitionKey(entity, component.mount);
            if (defaultMunitionKey === null) throw new Error('Component is not ammunition');
            if (command.hotLoaded !== undefined && typeof command.hotLoaded !== 'boolean') throw new Error('Invalid hot-load setting');
            if (command.hotLoaded && !loadout.equipment.hasFlag('F_HOT_LOAD')) throw new Error('Ammo cannot be hot-loaded');
            const configured = withAmmoConfiguration(state, command.componentId, {
                munitionKey: loadout.munitionKey,
                defaultMunitionKey,
                shotsSpent: loadout.capacity - command.remaining,
                hotLoadable: loadout.equipment.hasFlag('F_HOT_LOAD'),
                hotLoaded: command.hotLoaded,
            });
            if (configured === null) return null;
            candidate = configured;
            break;
        }
        case 'reset-ammo-loadout': {
            if (state.ammo.size === 0) return null;
            candidate = { ...state, ammo: new Map() };
            break;
        }
        case 'configure-bombs': {
            const issue = bombLoadoutIssue(command.loads, entity.bombCapacity());
            if (issue !== null) throw new Error(issue);
            const previous = state.bombs ?? [];
            const bombs = command.loads.map(load => Object.freeze({
                section: load.section,
                bombId: load.bombId,
                count: load.count,
                spent: Math.min(load.count, previous.find(entry =>
                    entry.section === load.section && entry.bombId === load.bombId)?.spent ?? 0),
            })).sort(compareBombLoads);
            if (bombs.length === previous.length && bombs.every((load, position) =>
                load.section === previous[position]!.section && load.bombId === previous[position]!.bombId
                && load.count === previous[position]!.count && load.spent === previous[position]!.spent)) return null;
            candidate = { ...state, bombs };
            break;
        }
        case 'set-tractor': {
            if (!isVehicleEntity(entity) || !entity.effectiveIsTrailer()) return null;
            if (command.unitId !== null && !command.unitId.trim()) throw new Error('Trailer requires a tractor unit ID');
            if ((state.towedBy ?? null) === command.unitId) return null;
            candidate = { ...state, towedBy: command.unitId ?? undefined };
            break;
        }
        case 'set-internal-bay-loads': {
            const loads = readInternalBayLoads(command.loads);
            const bays = internalCargoBays(entity);
            if (loads.some(load => !bays.some(bay => bay.id === load.bay && ('unitId' in load ? bay.troops : bay.cargo)))) {
                throw new Error('Load requires a dedicated internal bay');
            }
            const previous = state.internalBayLoads ?? [];
            if (state.pendingCombat.lostCargo?.length || JSON.stringify(loads) === JSON.stringify(previous)) return null;
            // Existing over-capacity manifests can be unloaded incrementally.
            if (bays.some(bay => usedBayCapacity(bay, loads) > Math.max(bay.capacity, usedBayCapacity(bay, previous)))) return null;
            candidate = { ...state, internalBayLoads: loads.length ? loads : undefined };
            break;
        }
        case 'destroy-bay-cargo': {
            const lost = state.pendingCombat.lostCargo ?? [];
            const available = remainingInternalBayLoads(state.internalBayLoads, command.target === 'pending' ? lost : []);
            const losses = 'losses' in command ? command.losses
                : available.filter(row => 'cargo' in row && row.bay === command.bay && row.cargo === command.cargo);
            if (!losses.length) return null;
            const combined = accumulateBayLosses(state.internalBayLoads ?? [], command.target === 'pending' ? lost : [], losses);
            if (!combined) return null;
            if (command.target === 'pending') {
                candidate = { ...state, pendingCombat: { ...state.pendingCombat, lostCargo: Object.freeze(combined) } };
            } else {
                const remaining = remainingInternalBayLoads(state.internalBayLoads, combined);
                candidate = { ...state, internalBayLoads: remaining.length ? remaining : undefined };
            }
            break;
        }
        case 'stun-vehicle-crew': {
            if (!isVehicleEntity(entity)) throw new Error('Only vehicle crews take stun criticals');
            candidate = command.target === 'pending'
                ? { ...state, pendingCombat: { ...state.pendingCombat, crewStuns: (state.pendingCombat.crewStuns ?? 0) + 1 } }
                : { ...state, vehicleCrewStun: extendVehicleCrewStun(state, 1) };
            break;
        }
        case 'set-swarming': {
            if (!isInfantryFamilyEntity(entity)) throw new Error('Only infantry swarm');
            if ((state.swarming ?? null) === command.target) return null;
            const { swarming: _released, ...rest } = state;
            candidate = command.target === null ? rest : { ...rest, swarming: command.target };
            break;
        }
        case 'set-velocity-record': {
            if (!isAeroEntity(entity)) throw new Error('Only aerospace units keep a velocity record');
            const issue = velocityRecordEntryIssue({ turn: command.turn, field: command.field, value: command.value ?? 0 }, entity.motiveType() === 'Airship');
            if (issue !== null) throw new Error(issue);
            const entries = state.velocityRecord ?? [];
            if (velocityRecordValue(entries, command.turn, command.field) === (command.value ?? undefined)) return null;
            candidate = { ...state, velocityRecord: withVelocityRecordValue(entries, command.turn, command.field, command.value, entity.motiveType() === 'Airship') };
            break;
        }
        case 'set-bombs-spent': {
            const bombs = state.bombs ?? [];
            const load = bombs.find(entry => entry.section === command.section && entry.bombId === command.bombId);
            if (!load || !Number.isSafeInteger(command.spent) || command.spent < 0 || command.spent > load.count) {
                throw new Error('Invalid spent bombs');
            }
            if (load.spent === command.spent) return null;
            candidate = { ...state, bombs: bombs.map(entry => entry === load ? { ...entry, spent: command.spent } : entry) };
            break;
        }
        case 'set-crew-state': {
            if (!crewAssignment.positions.some(position => position.positionId === command.positionId)) return null;
            const crew = withCrewMemberState(state.crew, command.positionId, command);
            if (crew === null) return null;
            candidate = {
                ...state,
                crew,
                turn: Object.freeze({ ...state.turn, phaseStateChanged: true }),
            };
            break;
        }
        case 'set-location-condition': {
            if (command.condition !== 'narc' || !index.locations.has(command.locationId)) return null;
            if (!Number.isSafeInteger(command.value) || command.value < 0) throw new Error('Invalid Narc count');
            const holder = command.target === 'pending' ? state.pendingCombat : state;
            const committed = command.target === 'pending' ? state.narcPods?.filter(id => id === command.locationId).length ?? 0 : 0;
            const count = command.value - committed;
            if (count < 0 || count > 1024) return null;
            const pods = (holder.narcPods ?? []).filter(id => id !== command.locationId);
            if (pods.length + count === (holder.narcPods?.length ?? 0)) return null;
            const narcPods = [...pods, ...Array<LocationId>(count).fill(command.locationId)].sort(compareText);
            const update = { ...holder, narcPods: narcPods.length ? Object.freeze(narcPods) : undefined };
            candidate = command.target === 'pending' ? { ...state, pendingCombat: { ...state.pendingCombat, narcPods: update.narcPods } }
                : { ...state, narcPods: update.narcPods };
            break;
        }
        case 'set-condition': {
            const condition = command.condition;
            if (condition === 'crippled') return null;
            if (condition === 'hitched' && (!isVehicleEntity(entity) || !entity.effectiveIsTrailer())) return null;
            if (condition in TURRET_CLEAR_ACTIONS && command.active) {
                if (!isVehicleEntity(entity) || state.turn.firedWeapons?.length || state.turn.turnStep > 4
                    || !canNonMekTakeActiveActions(entity, index, state, ruleset, crewAssignment)
                    || !projectVehicleRuntimeRules(entity, index, state, ruleset, crewAssignment).conditionControlKeys.includes(condition)) return null;
            }
            if (condition === 'airborne' || condition === 'grounded') {
                throw new Error('Airborne state requires the typed airborne command');
            }
            const active = state.conditions.has(condition);
            if (active === command.active) return null;
            const conditions = new Set(state.conditions);
            if (command.active) conditions.add(condition);
            else conditions.delete(condition);
            if (condition === 'out-of-control' && !command.active) {
                const { controlRecovery: _discarded, ...turn } = state.turn;
                candidate = { ...state, conditions, turn: Object.freeze(turn) };
            } else candidate = { ...state, conditions };
            break;
        }
        case 'set-pending-heat': {
            if (!entity.tracksHeat()) throw new Error('Unit does not track heat');
            const preview = command.heat === null ? undefined : boundedHeat(command.heat);
            if (state.heat.pendingOverride === preview) return null;
            candidate = { ...state, heat: withPendingHeat(state.heat, preview) };
            break;
        }
        case 'set-heat':
        case 'apply-heat': {
            if (!entity.tracksHeat()) throw new Error('Non-Mek unit does not track heat');
            const value = command.type === 'set-heat' ? boundedHeat(command.heat) : state.heat.pendingOverride;
            if (value === undefined) return null;
            if (command.type === 'apply-heat' && command.settle) {
                candidate = commitPendingHeat(entity, index, state, ruleset);
                break;
            }
            const heat = withEditedHeat(state.heat, value);
            if (heat === null) return null;
            candidate = { ...state, heat };
            break;
        }
        case 'add-outside-heat': {
            if (!entity.tracksHeat()) throw new Error('Non-Mek unit does not track heat');
            if (!Number.isSafeInteger(command.amount) || command.amount <= 0) {
                throw new Error('Outside heat must be a positive integer');
            }
            requireDamageTarget(command.target);
            // Heat from a pending attack waits with its damage: committed with it, cancelled with it until Resolve
            // applies it; the player applied and confirmed that heat, so it stays.
            if (command.target === 'pending') {
                const outsideHeat = addOutsideHeat(state.pendingCombat.outsideHeat ?? 0, command.amount);
                if (outsideHeat === state.pendingCombat.outsideHeat) return null;
                candidate = { ...state, pendingCombat: Object.freeze({ ...state.pendingCombat, outsideHeat }) };
            } else {
                const outsideHeat = addOutsideHeat(state.turn.outsideHeat ?? 0, command.amount);
                if (outsideHeat === state.turn.outsideHeat) return null;
                candidate = { ...state, turn: Object.freeze({ ...state.turn, outsideHeat }) };
            }
            break;
        }
        case 'add-inferno-missiles': {
            if (!Number.isSafeInteger(command.count) || command.count <= 0) {
                throw new Error('Inferno missiles must be a positive integer');
            }
            requireDamageTarget(command.target);
            candidate = command.target === 'pending'
                ? { ...state, pendingCombat: Object.freeze({
                    ...state.pendingCombat, infernoMissiles: (state.pendingCombat.infernoMissiles ?? 0) + command.count,
                }) }
                : { ...state, turn: Object.freeze({
                    ...state.turn, infernoMissiles: (state.turn.infernoMissiles ?? 0) + command.count,
                }) };
            break;
        }
        case 'set-heatsinks-off': {
            if (!entity.tracksHeat()) throw new Error('Non-Mek unit does not track heat');
            const available = isAeroEntity(entity)
                ? projectAeroRuntimeRules(entity, index, state, ruleset).heat.heatSinkCount : entity.engineHeatSinks();
            const heatsinksOff = boundedHeatsinksOff(command.heatsinksOff, available);
            if ((state.heat.heatsinksOffNext ?? state.heat.heatsinksOff) === heatsinksOff) return null;
            candidate = { ...state, heat: Object.freeze(withHeatSinkSwitch(state.heat, heatsinksOff, heatSinkSwitchIsImmediate(state.turn, state.turn.movement != null))) };
            break;
        }
        case 'set-airborne': {
            if (!canSwitchNonMekAirGroundState(entity)
                || (command.airborne !== null && typeof command.airborne !== 'boolean')) {
                throw new Error('Invalid airborne state');
            }
            if (state.turn.airborne === command.airborne && state.turn.movement === null) return null;
            if (command.airborne === true && isVehicleEntity(entity) && state.turn.airborne !== true) {
                const rules = projectVehicleRuntimeRules(entity, index, state, ruleset, crewAssignment);
                if (rules.systems.engineHit || rules.destroyed || rules.computedConditions.includes('immobile') || state.conditions.has('immobile')) return null;
            }
            // Landing brings a unit that flies at an Elevation down to the ground this turn; taking off lifts it at
            // least one.
            const thisTurn = state.turn.turnCounter + 1;
            const current = elevationAt(state.elevationRecord, thisTurn);
            const elevation = command.airborne === false && current > 0 ? 0
                : command.airborne === true && current === 0 ? 1 : null;
            candidate = {
                ...(nonMekFliesAtElevation(entity) && elevation !== null
                    ? withElevationRecord(state, thisTurn, elevation) : state),
                turn: Object.freeze({
                    ...state.turn,
                    airborne: command.airborne,
                    ...(state.turn.spotting === true && !canSpotWithoutTag(entity, command.airborne) ? { spotting: false } : {}),
                    movement: null,
                    phaseStateChanged: true,
                }),
            };
            break;
        }
        case 'set-elevation': {
            const thisTurn = state.turn.turnCounter + 1;
            const turn = command.turn ?? thisTurn;
            if (!nonMekFliesAtElevation(entity) || !Number.isSafeInteger(turn) || turn > thisTurn
                || elevationRecordEntryIssue({ turn, value: command.elevation ?? 0 }) !== null) {
                throw new Error('Invalid elevation');
            }
            if ((state.elevationRecord?.find(entry => entry.turn === turn)?.value ?? null) === command.elevation) return null;
            candidate = withElevationRecord(state, turn, command.elevation);
            // A unit lifted off the ground is airborne, and one set down grounded; switching chooses its movement anew.
            const before = elevationAt(state.elevationRecord, thisTurn);
            const after = elevationAt(candidate.elevationRecord, thisTurn);
            if (before !== after && state.turn.airborne !== after > 0) {
                candidate = {
                    ...candidate,
                    turn: Object.freeze({ ...state.turn, airborne: after > 0, movement: null, phaseStateChanged: true }),
                };
            }
            break;
        }
        case 'set-movement': {
            const movement = validateNonMekMovement(command.movement, state, index, entity, ruleset, true, crewAssignment);
            if (movement !== null
                && movement.mode !== 'stationary'
                && mobileHpgBlocksMovement(
                    nonMekMobileHpgFacts(index, state, projectNonMekRuntime(entity, index, state, ruleset)),
                )) throw new Error('Ground-Mobile HPG transmission blocks movement');
            if (sameNonMekMovement(state.turn.movement, movement)) return null;
            candidate = {
                ...state,
                turn: Object.freeze({
                    ...state.turn,
                    movement,
                    phaseStateChanged: true,
                    ...(movement?.mode === 'sprint' ? { spotting: false } : {}),
                }),
            };
            break;
        }
        case 'set-cover': {
            if (command.cover !== null && !isUnitCover(command.cover)) {
                throw new Error('Invalid non-Mek cover');
            }
            if (state.turn.cover === command.cover) return null;
            candidate = {
                ...state,
                turn: Object.freeze({ ...state.turn, cover: command.cover }),
            };
            break;
        }
        case 'complete-turn-step': {
            if (!isMarkableTurnStep(command.step) || command.step !== state.turn.turnStep) {
                throw new Error('Invalid real-phase step');
            }
            candidate = { ...state, turn: Object.freeze({ ...state.turn, turnStep: command.step + 1 }) };
            break;
        }
        case 'rewind-turn-step': {
            if (!isStoredTurnStep(command.step) || command.step >= state.turn.turnStep) {
                throw new Error('Invalid real-phase rewind');
            }
            candidate = { ...state, turn: Object.freeze({ ...state.turn, turnStep: command.step }) };
            break;
        }
        case 'join-turn': {
            if (!Number.isSafeInteger(command.turn) || !isStoredTurnStep(command.step)
                || compareTurnPositions(command, { turn: state.turn.turnCounter, step: state.turn.turnStep }) <= 0) {
                throw new Error('Invalid real-phase join');
            }
            const { joinedStep: _previous, ...turn } = state.turn;
            candidate = {
                ...state,
                turn: Object.freeze({
                    ...turn,
                    turnCounter: command.turn,
                    turnStep: command.step,
                    ...(command.step === 0 ? {} : { joinedStep: command.step }),
                }),
            };
            break;
        }
        case 'reset-turn-state':
            candidate = {
                ...state,
                conditions: conditionsCarriedIntoNextTurn(state.conditions),
                heat: withPendingHeat(state.heat, undefined),
                pendingCombat: emptyPendingCombat(),
                turn: pristineNonMekTurn(entity),
            };
            break;
        case 'set-spotting': {
            if ((typeof command.spotting !== 'boolean' && command.spotting !== 'tag')
                || (command.spotting === true && !canSpotWithoutTag(entity, state.turn.airborne))
                || (command.spotting && state.turn.movement?.mode === 'sprint')
                || (command.spotting
                    && !canNonMekTakeActiveActions(entity, index, state, ruleset, crewAssignment))) {
                throw new Error('Invalid non-Mek spotting state');
            }
            if (state.turn.spotting === command.spotting) return null;
            candidate = {
                ...state,
                turn: Object.freeze({ ...state.turn, spotting: command.spotting }),
            };
            break;
        }
        case 'set-control-recovery': {
            const workflow = command.workflow;
            if (!isAeroEntity(entity)
                || (workflow !== null && (
                    !state.conditions.has('out-of-control')
                    || !Number.isSafeInteger(workflow.readyTurn)
                    || workflow.readyTurn < 0
                    || (workflow.cause !== 'heat-random-movement'
                        && workflow.cause !== 'controller-loss')
                ))) throw new Error('Invalid aerospace Control recovery');
            const current = state.turn.controlRecovery;
            if (current?.readyTurn === workflow?.readyTurn
                && current?.cause === workflow?.cause) return null;
            if (current === undefined && workflow === null) return null;
            if (workflow === null) {
                const { controlRecovery: _discarded, ...turn } = state.turn;
                candidate = { ...state, turn: Object.freeze(turn) };
            } else {
                candidate = {
                    ...state,
                    turn: Object.freeze({
                        ...state.turn,
                        controlRecovery: Object.freeze({ ...workflow }),
                    }),
                };
            }
            break;
        }
        case 'end-phase': {
            const committed = commitCrewDeaths(commitPendingCombat(state, index));
            candidate = {
                ...committed,
                turn: Object.freeze({
                    ...committed.turn,
                    phaseStateChanged: false,
                    ...(command.endTurnBoundary
                        && committed.turn.endTurnCheckpoint === undefined
                        ? { endTurnCheckpoint: 'phase-ended' as const }
                        : {}),
                }),
            };
            break;
        }
        case 'mark-end-turn-heat-staged':
            if (state.turn.endTurnCheckpoint === 'heat-staged') return null;
            if (state.turn.endTurnCheckpoint !== 'phase-ended') {
                throw new Error('End Turn heat cannot be staged before its phase boundary');
            }
            candidate = {
                ...state,
                turn: Object.freeze({
                    ...state.turn,
                    endTurnCheckpoint: 'heat-staged',
                }),
            };
            break;
        case 'cancel-pending':
            if (!hasPendingNonMekChanges(state)) return null;
            candidate = { ...state, pendingCombat: emptyPendingCombat() };
            break;
        case 'end-turn': {
            if (state.turn.turnCounter >= Number.MAX_SAFE_INTEGER) {
                throw new Error('Non-Mek turn counter is exhausted');
            }
            if (command.policy !== 'automatic'
                && command.policy !== 'manual') {
                throw new Error('Invalid non-Mek heat policy');
            }
            // Heat settles first, as for 'Meks: pending damage generates heat now; only committed sink loss cools less.
            let committed = commitPendingCombat(settleNonMekEndTurnHeat(entity, index, state, ruleset, command.policy), index);
            // The heat-sink switch set during the turn holds from its End Phase.
            committed = { ...committed, heat: Object.freeze(settleHeatSinkSwitch(committed.heat)) };
            committed = settleNonMekEscalatingFailures(entity, index, committed, ruleset);
            committed = settleNonMekMobileHpgs(entity, index, committed);
            committed = settleNonMekElectronicSuites(entity, index, committed, ruleset);
            committed = commitCrewDeaths(committed);
            // Older records and the manual Stunned switch used a zero-wound unconscious marker.
            if (isVehicleEntity(entity)) {
                let crew = committed.crew;
                for (const [positionId, row] of committed.crew) {
                    if (row.unconscious && row.wounds === 0 && !row.dead) {
                        crew = withCrewMemberState(crew, positionId, { ...row, unconscious: false }) ?? crew;
                    }
                }
                if (crew !== committed.crew) committed = { ...committed, crew };
            }
            for (const [key, turret] of Object.entries(TURRET_CLEAR_ACTIONS)) {
                if (!committed.conditions.has(key as UnitConditionKey)) continue;
                const track = [...index.damageTracks.values()].find(row => row.system === 'turret-jam-cleared' && row.scope === turret);
                if (track && !committed.damageTracks.get(track.id)?.hits) committed = changeDamageTrackHits(
                    committed, track.id, 1, 1, 'committed', Date.now());
            }
            candidate = {
                ...committed,
                ...(committed.vehicleCrewStun && state.turn.turnCounter >= committed.vehicleCrewStun[1] ? { vehicleCrewStun: undefined } : {}),
                conditions: conditionsCarriedIntoNextTurn(committed.conditions),
                turn: Object.freeze({
                    ...pristineNonMekTurn(entity, state.turn.turnCounter + 1),
                    ...(state.turn.artillery ? { artillery: state.turn.artillery } : {}),
                    // A unit still in the air stays airborne into the next turn.
                    ...(elevationAt(committed.elevationRecord, state.turn.turnCounter + 2) > 0 ? { airborne: true } : {}),
                    ...(state.turn.controlRecovery === undefined
                        ? {}
                        : { controlRecovery: state.turn.controlRecovery }),
                }),
            };
            break;
        }
    }
    if (candidate === state) return null;
    if (command.type === 'reset-turn-state' || candidate.turn.turnCounter !== state.turn.turnCounter) {
        candidate = { ...candidate, attackerTargeting: expireSpotterTagDesignations(candidate.attackerTargeting) };
    }
    return freezeNonMekUnitState({ ...candidate, stateRevision: nextRevision(state.stateRevision) });
}

/** Discard any unconfirmed edit and settle only the chosen end-turn result. */
function settleNonMekEndTurnHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
    policy: HeatAutomationPolicy,
): NonMekUnitRuntimeState {
    const projection = projectNonMekEndTurnHeat(entity, index, state, ruleset);
    const pendingResolution = projection !== null
        && (projection.generated > 0 || projection.calculated !== state.heat.current);
    if (policy === 'manual' || !pendingResolution) {
        return state.heat.pendingOverride === undefined ? state : { ...state, heat: withPendingHeat(state.heat, undefined) };
    }
    return { ...state, heat: settleHeat(state.heat, projection.calculated) };
}

/** One shared aerospace heat calculation for reducers, review UI, and tests. */
export function projectNonMekEndTurnHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): NonMekEndTurnHeatProjection | null {
    const turn = aeroTurnHeat(entity, index, state, ruleset);
    if (turn === null) return null;
    return Object.freeze({
        current: state.heat.current,
        calculated: boundedHeat(turn.projected),
        generated: turn.generated,
        dissipated: turn.dissipated,
        dissipationBalance: turn.remaining - turn.deficit,
        sources: Object.freeze([
            ...turn.sources,
            ...(turn.deficit > 0
                ? [Object.freeze({ id: HEAT_DISSIPATION_DEFICIT_ID, label: 'Dissipation', value: turn.deficit })]
                : []),
            ...(turn.dissipated > 0
                ? [Object.freeze({ id: 'dissipation', label: 'Dissipation', value: -turn.dissipated })]
                : []),
        ]),
    });
}

/** What the aerospace turn's heat projects from, as a 'Mek's does; null for a unit without heat. */
export function nonMekTurnHeatBasis(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): TurnHeatBasis | null {
    if (!isAeroEntity(entity) || !entity.tracksHeat()) return null;
    return Object.freeze({
        current: state.heat.current,
        committedSources: aeroHeatSources(entity, index, state, ruleset),
        capacity: Math.max(0, projectAeroRuntimeRules(entity, index, state, ruleset).heat.dissipation),
        ledger: state.turn,
    });
}

/** The aerospace turn's heat against its ledger (`projectTurnHeat`), as a 'Mek's is; null for a unit without heat. */
function aeroTurnHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
) {
    const basis = nonMekTurnHeatBasis(entity, index, state, ruleset);
    if (basis === null) return null;
    return Object.freeze({
        capacity: basis.capacity,
        committedSources: basis.committedSources,
        ...projectTurnHeat(basis.current, basis.committedSources, basis.capacity, basis.ledger),
    });
}

/** The aerospace turn's heat sources, before the heat settled this turn is taken off. */
function aeroHeatSources(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): readonly Readonly<{ id: string; label: string; value: number }>[] {
    return Object.freeze([
        { id: 'weapons', label: 'Weapons', value: Math.max(0, state.turn.weaponsHeat) },
        { id: 'outside-heat', label: 'Outside Heat', value: outsideHeatThisTurn(state) },
        { id: 'nova-cews', label: 'Nova CEWS', value: Math.max(0, nonMekNovaHeat(entity, index, state, ruleset)) },
        { id: 'mobile-hpg', label: 'Mobile HPG', value: Math.max(0, nonMekMobileHpgHeat(entity, index, state, ruleset)) },
    ].filter(source => source.value > 0).map(source => Object.freeze(source)));
}

function buildNonMekAttackerTargetingContext(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    ruleset: CBTRuleset,
    state: NonMekUnitRuntimeState,
    registry: TargetRegistrySnapshot,
    forceReadOnly: boolean,
): AttackerTargetingValidationContext {
    const targets = registry.targets.map(target => Object.freeze({
        id: target.id,
        source: target.source ?? 'manual' as const,
        readOnly: target.readOnly ?? false,
    }));
    const components = [...index.components.values()];
    // Ammo loadouts depend on the source mount, not on the weapon considering
    // that source. Resolve them once per projection; large craft otherwise
    // repeated the same registry work hundreds of times per weapon.
    const ammoSources = components.flatMap(source => {
        const loadouts = entityAmmoLoadouts(entity, source.mount, ruleset);
        return loadouts.length === 0
            ? []
            : [Object.freeze({ componentId: source.id, mount: source.mount, loadouts })];
    });
    const weapons = components
        .filter(component => component.mount.equipment instanceof WeaponEquipment
            && !component.mount.isPhysicalWeapon())
        .map(component => {
            const weapon = component.mount.equipment;
            if (!(weapon instanceof WeaponEquipment)) throw new Error('Invalid non-Mek weapon mount');
            const selectedMode = effectiveNonMekComponentMode(
                entity,
                index,
                state,
                ruleset,
                component.id,
            );
            const sources = ammoSources.flatMap(source => {
                if (!ammoSourceFeedsWeapon(source.componentId, source.mount, component.id, weapon)) return [];
                const munitionKeys = source.loadouts
                    .filter(loadout => weaponAcceptsAmmo(weapon, loadout.equipment, selectedMode))
                    .map(loadout => loadout.munitionKey);
                const uniqueMunitionKeys = [...new Set(munitionKeys)].sort(compareText);
                return uniqueMunitionKeys.length === 0
                    ? []
                    : [Object.freeze({
                        componentId: source.componentId,
                        munitionKeys: Object.freeze(uniqueMunitionKeys),
                    })];
            }).sort((left, right) => compareText(left.componentId, right.componentId));
            return Object.freeze({
                componentId: component.id,
                compatibleMunitionKeys: Object.freeze([...new Set(
                    sources.flatMap(source => source.munitionKeys),
                )].sort(compareText)),
                sources: Object.freeze(sources),
            });
        }).sort((left, right) => compareText(left.componentId, right.componentId));
    const actions = Object.freeze([
        ...components
            .filter(component => component.mount.isPhysicalWeapon())
            .map(component => Object.freeze({
                kind: 'component' as const,
                componentId: component.id,
            })),
        ...entity.intrinsicWeapons().map(action => Object.freeze({
            kind: 'intrinsic' as const,
            actionId: action.id,
        })),
    ]);
    return Object.freeze({
        registryRevision: registry.revision,
        forceReadOnly,
        targets: Object.freeze(targets),
        weapons: Object.freeze(weapons),
        actions,
    });
}

/**
 * Resolve: the preview becomes the unit's heat and settles the turn so far, a pending attack's outside
 * heat included (`settleTurnHeatLedger`); heat generated afterwards meets only the dissipation left and adds at End
 * Turn. 'Meks apply it the same way (`applyPendingMekHeatV2`).
 */
function commitPendingHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): NonMekUnitRuntimeState {
    const pending = state.heat.pendingOverride;
    if (pending === undefined) return state;
    const turnHeat = aeroTurnHeat(entity, index, state, ruleset);
    const settled: NonMekUnitRuntimeState = { ...state, heat: settleHeat(state.heat, pending) };
    if (turnHeat === null) return settled;
    const ledger = settleTurnHeatLedger(state.turn, turnHeat.capacity, turnHeat.committedSources, turnHeat.dissipated);
    return { ...settled, turn: Object.freeze({ ...state.turn, ...ledger }) };
}

function extendVehicleCrewStun(state: NonMekUnitRuntimeState, count: number): readonly [number, number] {
    const turn = state.turn.turnCounter;
    const previous = state.vehicleCrewStun;
    return previous && previous[1] >= turn ? Object.freeze([previous[0], Math.max(previous[1], turn) + count])
        : Object.freeze([turn + 1, turn + count]);
}

function commitPendingCombat(
    state: NonMekUnitRuntimeState,
    index: NonMekRuntimeIndex,
): NonMekUnitRuntimeState {
    if (pendingCombatEmpty(state.pendingCombat)) return state;
    let next = state;
    for (const [locationId, delta] of state.pendingCombat.locationInternalDamage) {
        const maximum = index.locations.get(locationId)?.internalPoints;
        if (maximum === undefined) continue;
        next = setLocationDamage(next, locationId, Math.min(maximum,
            Math.max(0, (next.locations.get(locationId)?.internalDamage ?? 0) + delta)));
    }
    for (const [faceId, delta] of state.pendingCombat.armorDamage) {
        const face = index.armorFaces.get(faceId);
        if (!face) continue;
        const damage = Math.min(face.maximumPoints,
            Math.max(0, armorDamage(next, face.locationId, faceId) + delta));
        next = setArmorDamage(next, face.locationId, faceId, damage);
    }
    for (const [componentId, status] of state.pendingCombat.componentStatus) {
        if (!index.components.has(componentId)) continue;
        next = withComponentStatuses(next, [componentId], status) ?? next;
    }
    for (const componentId of state.pendingCombat.autocannonHits ?? []) {
        if (!index.components.has(componentId)) continue;
        next = withComponentAutocannonHit(next, componentId, true, 'committed') ?? next;
    }
    const damageTracks = new Map(next.damageTracks);
    for (const [damageTrackId, pending] of state.pendingCombat.damageTrackHits) {
        if (!index.damageTracks.has(damageTrackId)) continue;
        const current = damageTracks.get(damageTrackId);
        const currentHits = current?.hits ?? 0;
        const hits = currentHits + pending.hitDelta;
        const hitTimestamps = pending.hitDelta > 0
            ? [...(current?.hitTimestamps ?? []), ...pending.hitTimestamps].sort(compareNumbers)
            : [...(current?.hitTimestamps ?? [])].sort(compareNumbers).slice(0, hits);
        if (hits === 0) damageTracks.delete(damageTrackId);
        else damageTracks.set(damageTrackId, { hits, hitTimestamps });
    }
    const { outsideHeat, infernoMissiles } = state.pendingCombat;
    const turn = outsideHeat === undefined && infernoMissiles === undefined ? next.turn : Object.freeze({
        ...next.turn,
        ...(outsideHeat === undefined ? {} : { outsideHeat: addOutsideHeat(next.turn.outsideHeat ?? 0, outsideHeat) }),
        ...(infernoMissiles === undefined ? {} : { infernoMissiles: (next.turn.infernoMissiles ?? 0) + infernoMissiles }),
    });
    const narcPods = [...next.narcPods ?? [], ...state.pendingCombat.narcPods ?? []];
    const cargo = remainingInternalBayLoads(next.internalBayLoads, state.pendingCombat.lostCargo);
    return { ...next, damageTracks, turn,
        ...(state.pendingCombat.destroyed ? { explicitlyDestroyed: true } : {}),
        ...(state.pendingCombat.crewStuns ? { vehicleCrewStun: extendVehicleCrewStun(next, state.pendingCombat.crewStuns) } : {}),
        ...(state.pendingCombat.lostCargo?.length ? { internalBayLoads: cargo.length ? cargo : undefined } : {}),
        ...(narcPods.length ? { narcPods } : {}), pendingCombat: emptyPendingCombat() };
}

function buildNonMekElectronicFacts(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): readonly ElectronicComponentFact[] {
    const statuses = isVehicleEntity(entity)
        ? projectVehicleRuntimeRules(entity, index, state, ruleset).componentStatuses
        : projectComponentLocationStatuses(index, state).committed;
    const unavailable = entityRuntimeDestroyed(entity, index, state, ruleset)
        || state.conditions.has('shutdown');
    return Object.freeze([...index.components.values()].flatMap(component => {
        const equipment = component.mount.equipment;
        if (!equipment) return [];
        const claims = electronicClaims(equipment);
        if (!claims.ecm && !claims.probe
            && !isPowerControlledEquipment(equipment, entity.entityType)) return [];
        return [Object.freeze({
            componentId: component.id,
            equipment,
            mode: state.components.get(component.id)?.mode,
            operational: !unavailable && (statuses.get(component.id) ?? 'available') === 'available',
        })];
    }));
}

/** Mobile HPG facts read through the same destruction and status rules as the query. */
export function nonMekMobileHpgFacts(
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    projection: NonMekRuntimeProjection,
): readonly MobileHpgComponentFact[] {
    const statuses = projection.componentStatuses().committed;
    const unavailable = projectedRuntimeDestroyed(index, state, projection)
        || state.conditions.has('shutdown');
    return Object.freeze([...index.components.values()].flatMap(component => {
        const equipment = component.mount.equipment;
        if (!equipment || !isMobileHpgEquipment(equipment)) return [];
        return [Object.freeze({
            componentId: component.id,
            equipment,
            mode: state.components.get(component.id)?.mode,
            operational: !unavailable && (statuses.get(component.id) ?? 'available') === 'available',
        })];
    }));
}

function settleNonMekEscalatingFailures(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): NonMekUnitRuntimeState {
    let components = state.components;
    for (const component of index.components.values()) {
        const definition = nonMekEscalatingFailureDefinition(
            component.id,
            component.mount.equipment,
            ruleset,
        );
        if (!definition || !canUseNonMekEscalatingFailure(entity, definition)) continue;
        components = settleEscalatingFailureComponentState(components, definition) ?? components;
    }
    return components === state.components ? state : { ...state, components };
}

function settleNonMekMobileHpgs(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
): NonMekUnitRuntimeState {
    let settled = state;
    for (const component of index.components.values()) {
        const equipment = component.mount.equipment;
        if (!isMobileHpgEquipment(equipment)) continue;
        const current = settled.components.get(component.id)?.mode;
        const mode = settleMobileHpgMode(
            equipment,
            current,
            entity.weightClass() === 'Large Support',
        );
        if (mode === mobileHpgMode(current)) continue;
        settled = withComponentMode(settled, component.id, mode, HPG_IDLE_MODE) ?? settled;
    }
    return settled;
}

function settleNonMekElectronicSuites(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): NonMekUnitRuntimeState {
    let settled = state;
    for (const update of planElectronicSettlement(
        buildNonMekElectronicFacts(entity, index, state, ruleset),
        entity.entityType,
    )) {
        const definition = index.components.get(update.componentId);
        const defaultMode = nonMekComponentModes(
            entity,
            definition?.mount,
            ruleset,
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

function nonMekNovaHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): number {
    const facts = buildNonMekElectronicFacts(entity, index, state, ruleset);
    return facts.some(fact => isNovaCewsEquipment(fact.equipment)
        && fact.operational
        && effectiveEcmMode(facts, fact.componentId) !== ECMMode.OFF)
        ? 2
        : 0;
}

function nonMekMobileHpgHeat(
    entity: BaseEntity,
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
    ruleset: CBTRuleset,
): number {
    return nonMekMobileHpgFacts(index, state, projectNonMekRuntime(entity, index, state, ruleset)).reduce(
        (total, fact) => total + mobileHpgOperatingHeat(
            fact.equipment,
            fact.mode,
            fact.operational,
            entity.mountedEngine().isFusion,
        ),
        0,
    );
}

function hasDetonatedNonMekBoobyTrap(
    index: NonMekRuntimeIndex,
    state: NonMekUnitRuntimeState,
): boolean {
    return [...index.components].some(([componentId, component]) =>
        isBoobyTrapEquipment(component.mount.equipment)
        && isBoobyTrapDetonated(state.components.get(componentId)?.mode));
}

function nonMekEscalatingFailureDefinition(
    componentId: ComponentId,
    equipment: Equipment | undefined,
    ruleset: CBTRuleset,
): ComponentEscalatingFailureDefinition | null {
    if (!equipment || componentEscalatingFailureProfile(equipment.flags, ruleset) === null) return null;
    return createComponentEscalatingFailureDefinition({
        componentId,
        displayName: equipment.shortName || equipment.name,
        flags: equipment.flags,
        ruleset,
    });
}

function canUseNonMekEscalatingFailure(
    entity: BaseEntity,
    definition: ComponentEscalatingFailureDefinition,
): boolean {
    // Legacy TO:AUE explicitly exempts aerospace fighters from Blue Shield
    // failure checks. Other aerospace families and Core 2026 still use them.
    return definition.kind !== 'blue-shield'
        || definition.ruleset !== 'total-warfare'
        || entity.entityType !== 'Aero';
}

function setLocationDamage(
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    internalDamage: number,
): NonMekUnitRuntimeState {
    const armorDamage = state.locations.get(locationId)?.armorDamage ?? [];
    const locations = new Map(state.locations);
    if (internalDamage === 0 && armorDamage.length === 0) locations.delete(locationId);
    else locations.set(locationId, Object.freeze({ internalDamage, armorDamage }));
    return { ...state, locations };
}

function setArmorDamage(
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
    damage: number,
): NonMekUnitRuntimeState {
    const current = state.locations.get(locationId);
    const values = new Map((current?.armorDamage ?? []).map(entry => [entry.faceId, entry.damage] as const));
    if (damage === 0) values.delete(faceId);
    else values.set(faceId, damage);
    const armorDamage = Object.freeze([...values]
        .sort(([left], [right]) => compareText(left, right))
        .map(([id, value]) => Object.freeze({ faceId: id, damage: value })));
    const internalDamage = current?.internalDamage ?? 0;
    const locations = new Map(state.locations);
    if (internalDamage === 0 && armorDamage.length === 0) locations.delete(locationId);
    else locations.set(locationId, Object.freeze({ internalDamage, armorDamage }));
    return { ...state, locations };
}

function changeInternalDamage(
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    maximum: number,
    delta: number,
    target: 'committed' | 'pending',
): NonMekUnitRuntimeState {
    const committed = state.locations.get(locationId)?.internalDamage ?? 0;
    if (target === 'committed') {
        return setLocationDamage(state, locationId, boundedDamage(committed + delta, maximum));
    }
    const pending = state.pendingCombat.locationInternalDamage.get(locationId) ?? 0;
    boundedDamage(committed + pending + delta, maximum);
    return withPendingCombatDelta(state, 'locationInternalDamage', locationId, delta);
}

function changeArmorDamage(
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
    maximum: number,
    delta: number,
    target: 'committed' | 'pending',
): NonMekUnitRuntimeState {
    const committed = armorDamage(state, locationId, faceId);
    if (target === 'committed') {
        return setArmorDamage(state, locationId, faceId, boundedDamage(committed + delta, maximum));
    }
    const pending = state.pendingCombat.armorDamage.get(faceId) ?? 0;
    boundedDamage(committed + pending + delta, maximum);
    return withPendingCombatDelta(state, 'armorDamage', faceId, delta);
}

function changeDamageTrackHits(
    state: NonMekUnitRuntimeState,
    damageTrackId: SystemDamageTrackId,
    maximum: number,
    delta: number,
    target: 'committed' | 'pending',
    timestamp?: number,
): NonMekUnitRuntimeState {
    const current = state.damageTracks.get(damageTrackId);
    const committedHits = current?.hits ?? 0;
    if (target === 'committed') {
        const hits = boundedDamage(committedHits + delta, maximum);
        const committedTimestamps = [...(current?.hitTimestamps ?? [])].sort(compareNumbers);
        const hitTimestamps = delta > 0
            ? [...committedTimestamps, ...newHitTimestamps(timestamp, delta)].sort(compareNumbers)
            : committedTimestamps.slice(0, hits);
        const damageTracks = new Map(state.damageTracks);
        if (hits === 0) damageTracks.delete(damageTrackId);
        else damageTracks.set(damageTrackId, { hits, hitTimestamps });
        return { ...state, damageTracks };
    }

    const currentPending = state.pendingCombat.damageTrackHits.get(damageTrackId);
    const currentDelta = currentPending?.hitDelta ?? 0;
    const nextDelta = currentDelta + delta;
    boundedDelta(nextDelta, committedHits, maximum);
    const nextTimestampCount = Math.max(0, nextDelta);
    const currentTimestamps = [...(currentPending?.hitTimestamps ?? [])].sort(compareNumbers);
    const missingTimestamps = nextTimestampCount - currentTimestamps.length;
    const hitTimestamps = missingTimestamps > 0
        ? [...currentTimestamps, ...newHitTimestamps(timestamp, missingTimestamps)].sort(compareNumbers)
        : currentTimestamps.slice(0, nextTimestampCount);
    const values = new Map(state.pendingCombat.damageTrackHits);
    if (nextDelta === 0) values.delete(damageTrackId);
    else values.set(damageTrackId, { hitDelta: nextDelta, hitTimestamps });
    return {
        ...state,
        pendingCombat: { ...state.pendingCombat, damageTrackHits: values },
    };
}

/** Sets a hit-counter system (see isCumulativeSystemDamage) to a level: stages up to it hit, later ones clear. */
function setSystemDamageLevel(
    state: NonMekUnitRuntimeState,
    index: NonMekRuntimeIndex,
    system: SystemDamageKind,
    level: number,
    target: 'committed' | 'pending',
    timestamp: number,
): NonMekUnitRuntimeState {
    const stages = [...index.damageTracks.values()]
        .filter(track => track.system === system && isCumulativeSystemDamage(track))
        .map(track => ({ track, level: track.stage! }))
        .sort((left, right) => left.level - right.level);
    const maximumLevel = stages.at(-1)?.level ?? 0;
    if (maximumLevel === 0 || !Number.isSafeInteger(level) || level < 0 || level > maximumLevel) {
        throw new Error('Invalid system damage level');
    }
    let next = state;
    for (const stage of stages) {
        const committed = next.damageTracks.get(stage.track.id)?.hits ?? 0;
        const current = target === 'committed'
            ? committed
            : committed + (next.pendingCombat.damageTrackHits.get(stage.track.id)?.hitDelta ?? 0);
        const desired = stage.level <= level ? 1 : 0;
        const delta = desired - current;
        if (delta !== 0) {
            next = changeDamageTrackHits(
                next,
                stage.track.id,
                stage.track.maximumHits,
                delta,
                target,
                delta > 0 ? timestamp : undefined,
            );
        }
    }
    return next;
}

const NON_MEK_MOVEMENT_MODES = new Set<MotiveModes>([
    'stationary',
    'walk',
    'run',
    'jump',
    'UMU',
    'VTOL',
]);

function validateNonMekMovement(
    value: NonMekMovementDeclaration | null,
    state: NonMekUnitRuntimeState,
    index: NonMekRuntimeIndex,
    entity: BaseEntity,
    ruleset: CBTRuleset,
    enforceCurrentCapacity = true,
    crewAssignment?: CrewAssignment,
): NonMekMovementDeclaration | null {
    if (value === null) return null;
    if (!NON_MEK_MOVEMENT_MODES.has(value.mode)
        || !Number.isSafeInteger(value.distance)
        || value.distance < 0) {
        throw new Error('Invalid non-Mek movement declaration');
    }
    const boosterComponentIds = [...value.boosterComponentIds];
    if (new Set(boosterComponentIds).size !== boosterComponentIds.length
        || (value.mode !== 'run' && boosterComponentIds.length > 0)) {
        throw new Error('Invalid non-Mek movement boosters');
    }
    const capabilities = projectNonMekMovementCapabilities(entity, index, state, ruleset, crewAssignment);
    const availableBoosters = new Set(capabilities.boosterComponentIds);
    for (const componentId of boosterComponentIds) {
        const component = index.components.get(componentId);
        const equipment = component?.mount.equipment;
        if (!component || !isMascEquipment(equipment)
            || (enforceCurrentCapacity && !availableBoosters.has(componentId))) {
            throw new Error('Non-Mek movement references an unavailable booster');
        }
    }
    if (value.erratic !== undefined && (value.erratic !== true || !isVehicleEntity(entity) || value.mode !== 'run')) {
        throw new Error('Only a vehicle at flank speed makes erratic manoeuvres');
    }
    const maximum = !enforceCurrentCapacity ? Number.MAX_SAFE_INTEGER
        : value.erratic ? capabilities.maximum.walk
            : value.mode === 'run' && boosterComponentIds.length === 0
                ? capabilities.ordinaryRun
                : capabilities.maximum[value.mode];
    const minimum = enforceCurrentCapacity ? capabilities.minimum[value.mode] : 0;
    if (value.distance < minimum
        || value.distance > maximum
        || (value.mode === 'stationary' && value.distance !== 0)) {
        throw new Error('Non-Mek movement exceeds its effective capacity');
    }
    return Object.freeze({
        mode: value.mode,
        distance: value.distance,
        boosterComponentIds: Object.freeze(boosterComponentIds),
        ...(value.erratic ? { erratic: true as const } : {}),
    });
}

/** Standard movement plus runtime facts the entity cannot know, such as carried external bombs. */
export function nonMekMovementCalculation(state: NonMekUnitRuntimeState): MovementCalculationOptions {
    return { ...STANDARD_MOVEMENT_CALCULATION, externalBombPoints: carriedBombPoints(state.bombs ?? [], 'external') };
}

function entityMovementMaximum(
    mode: MotiveModes,
    boosted: boolean,
    state: NonMekUnitRuntimeState,
    entity: BaseEntity,
    vehicle: VehicleRuntimeRulesProjection | null,
    protoMek: ProtoMekRuntimeRulesProjection | null,
    immobile: boolean,
): number {
    if (mode === 'stationary') return 0;
    if (immobile) return 0;
    const movement = nonMekMovementCalculation(state);
    const suitMode = battleArmorVtolMoveMode(entity.unitSubtype(), entity.motiveType(), state.turn.airborne === true);
    if (suitMode) {
        if (mode !== suitMode) return 0;
        // The BLK jumpingMP field supplies the suit's non-ground propulsion allowance.
        if (suitMode === 'VTOL') return Math.max(0, entity.computeJumpMP(movement));
    }
    const proto = protoMek && isProtoMekEntity(entity)
        ? protoMekMovement(entity, protoMek.criticalHits, entity.computeWalkMP(movement),
            entity.computeJumpMP(STANDARD_MOVEMENT_CALCULATION), !boosted)
        : null;
    // IO:AE p. 93: a Glider ProtoMek that has landed may only move 1 MP, Walking; its Cruise and Flank MP fly it.
    const landedGlider = isProtoMekEntity(entity) && entity.isGlider() && state.turn.airborne !== true;
    if (mode === 'walk') {
        if (entity.unitType() === 'VTOL' && state.turn.airborne !== true) return 0;
        if (landedGlider) return (protoMek?.criticalHits.legs ?? 0) >= 3 ? 0 : 1;
        return vehicle?.movement.walk
            ?? proto?.walk
            ?? Math.max(0, entity.computeWalkMP(movement));
    }
    if (mode === 'run') {
        if (entity.unitType() === 'Infantry' || landedGlider
            || (entity.unitType() === 'VTOL' && state.turn.airborne !== true)) return 0;
        if (vehicle) return boosted ? vehicle.movement.maxRun : vehicle.movement.run;
        return proto?.run ?? Math.max(0, entity.computeRunMP(movement));
    }
    if (mode === 'jump') {
        return state.turn.airborne === true
            ? 0
            : proto?.jump ?? Math.max(0, entity.computeJumpMP(STANDARD_MOVEMENT_CALCULATION));
    }
    if (mode === 'UMU') return Math.max(0, entity.umuMP());
    return 0;
}

function sameNonMekMovement(
    left: NonMekMovementDeclaration | null,
    right: NonMekMovementDeclaration | null,
): boolean {
    return left === right || (left !== null && right !== null
        && left.mode === right.mode
        && left.distance === right.distance
        && left.erratic === right.erratic
        && left.boosterComponentIds.length === right.boosterComponentIds.length
        && left.boosterComponentIds.every((id, index) => id === right.boosterComponentIds[index]));
}

function validateState(
    state: NonMekUnitRuntimeState,
    index: NonMekRuntimeIndex,
    entity: BaseEntity,
    ruleset: CBTRuleset,
): NonMekUnitRuntimeState {
    state.stateRevision;
    if (typeof state.explicitlyDestroyed !== 'boolean') {
        throw new Error('Invalid explicit destroyed state');
    }
    for (const [locationId, location] of state.locations) {
        const definition = index.locations.get(locationId);
        if (!definition) throw new Error(`Runtime references unknown location ${locationId}`);
        boundedDamage(location.internalDamage, definition.internalPoints);
        const seenFaces = new Set<ArmorFaceId>();
        for (const armor of location.armorDamage) {
            const face = index.armorFaces.get(armor.faceId);
            if (!face || face.locationId !== locationId) throw new Error(`Runtime references unknown armor face ${armor.faceId}`);
            if (seenFaces.has(armor.faceId)) throw new Error(`Runtime repeats armor face ${armor.faceId}`);
            seenFaces.add(armor.faceId);
            boundedDamage(armor.damage, face.maximumPoints);
        }
    }
    for (const [componentId, component] of state.components) {
        const definition = index.components.get(componentId);
        if (!definition) throw new Error(`Runtime references unknown component ${componentId}`);
        if (component.statusOverride !== undefined
            && component.statusOverride !== 'disabled'
            && component.statusOverride !== 'destroyed') {
            throw new Error(`Runtime has invalid component status ${componentId}`);
        }
        if (component.mode !== undefined) {
            const modeDefinition = nonMekComponentStateModes(
                entity,
                definition.mount,
                ruleset,
            );
            if (!modeDefinition.modes.includes(component.mode)
                || component.mode === modeDefinition.defaultMode) {
                throw new Error(`Runtime has invalid component mode ${componentId}`);
            }
        }
        if (component.jammed !== undefined && (component.jammed !== true
            || !rapidFireAutocannonSupportsJamming(definition.mount.equipment, ruleset))) {
            throw new Error(`Runtime has invalid component jam state ${componentId}`);
        }
        if (component.autocannonHit !== undefined && (component.autocannonHit !== true
            || !canRecordAutocannonHit(definition.mount.equipment, ruleset))) {
            throw new Error(`Runtime has invalid autocannon hit ${componentId}`);
        }
        if (component.escalatingFailure !== undefined) {
            const failure = nonMekEscalatingFailureDefinition(
                componentId,
                definition.mount.equipment,
                ruleset,
            );
            if (!failure
                || !Number.isSafeInteger(component.escalatingFailure.sequence)
                || component.escalatingFailure.sequence < 1
                || component.escalatingFailure.sequence > failure.targets.length
                || (component.escalatingFailure.active !== undefined
                    && component.escalatingFailure.active !== true)
                || (component.statusOverride === 'disabled'
                    && component.escalatingFailure.active === true)) {
                throw new Error(`Runtime has invalid escalating-failure state ${componentId}`);
            }
        }
    }
    for (const [damageTrackId, track] of state.damageTracks) {
        const definition = index.damageTracks.get(damageTrackId);
        if (!definition) throw new Error(`Runtime references unknown damage track ${damageTrackId}`);
        boundedDamage(track.hits, definition.maximumHits);
        validateHitTimestamps(track.hitTimestamps, track.hits, damageTrackId);
    }
    for (const [componentId, ammo] of state.ammo) {
        if (ammo.munitionOverride !== undefined
            && (typeof ammo.munitionOverride !== 'string'
                || ammo.munitionOverride.length > 256
                || ammo.munitionOverride.includes('\0'))) {
            throw new Error(`Runtime has invalid munition override ${componentId}`);
        }
        const component = index.components.get(componentId);
        const loadout = component
            ? entityAmmoLoadout(entity, component.mount, ruleset, ammo.munitionOverride)
            : null;
        if (!loadout) throw new Error(`Runtime ammunition references invalid loadout ${componentId}`);
        if (ammo.hotLoaded !== undefined && (ammo.hotLoaded !== true || !loadout.equipment.hasFlag('F_HOT_LOAD'))) {
            throw new Error(`Runtime has invalid hot-loaded ammo ${componentId}`);
        }
        boundedDamage(ammo.shotsSpent, loadout.capacity);
    }
    for (const [positionId, crew] of state.crew) {
        if (!index.crewPositions.has(positionId)) throw new Error(`Runtime references unknown crew position ${positionId}`);
        if (!isSparseCrewMemberState(crew)) throw new Error(`Runtime has invalid crew state ${positionId}`);
    }
    for (const condition of state.conditions) {
        if (!isUnitConditionKey(condition)) throw new Error(`Runtime has invalid condition ${condition}`);
    }
    boundedHeat(state.heat.current);
    boundedHeat(state.heat.previous);
    if (state.heat.pendingOverride !== undefined) boundedHeat(state.heat.pendingOverride);
    if (state.heat.pendingOffset !== undefined
        && (state.heat.pendingOverride === undefined || !isHeatOffset(state.heat.pendingOffset))) {
        throw new Error('Invalid non-Mek NEXT offset');
    }
    boundedHeatsinksOff(state.heat.heatsinksOff, entity.engineHeatSinks());
    if (state.heat.heatsinksOffNext !== undefined
        && boundedHeatsinksOff(state.heat.heatsinksOffNext, entity.engineHeatSinks()) === state.heat.heatsinksOff) {
        throw new Error('A pending heat-sink switch must change the switch');
    }
    if (!entity.tracksHeat() && (state.heat.current !== 0
        || outsideHeatThisTurn(state) !== 0
        || state.turn.heatDissipationConsumed !== undefined || state.turn.settledHeat.size !== 0
        || state.heat.previous !== 0
        || state.heat.pendingOverride !== undefined
        || state.heat.heatsinksOff !== 0 || state.heat.heatsinksOffNext !== undefined)) {
        throw new Error('Runtime heat state belongs to a non-Mek unit that does not track heat');
    }
    if (!Number.isSafeInteger(state.turn.turnCounter) || state.turn.turnCounter < 0
        || !Number.isSafeInteger(state.turn.weaponsHeat) || state.turn.weaponsHeat < 0
        || state.turn.weaponsHeat > MAX_HEAT_VALUE
        || (state.turn.outsideHeat !== undefined && (!Number.isSafeInteger(state.turn.outsideHeat)
            || state.turn.outsideHeat < 0 || state.turn.outsideHeat > MAX_OUTSIDE_HEAT_PER_TURN))
        || (state.pendingCombat.outsideHeat !== undefined && (!Number.isSafeInteger(state.pendingCombat.outsideHeat)
            || state.pendingCombat.outsideHeat <= 0 || state.pendingCombat.outsideHeat > MAX_OUTSIDE_HEAT_PER_TURN))
        || (state.turn.infernoMissiles !== undefined
            && (!Number.isSafeInteger(state.turn.infernoMissiles) || state.turn.infernoMissiles < 0))
        || (state.pendingCombat.infernoMissiles !== undefined
            && (!Number.isSafeInteger(state.pendingCombat.infernoMissiles) || state.pendingCombat.infernoMissiles <= 0))
        || (state.turn.airborne !== null && typeof state.turn.airborne !== 'boolean')
        || (state.turn.cover !== null && !isUnitCover(state.turn.cover))
        || (typeof state.turn.spotting !== 'boolean' && state.turn.spotting !== 'tag')
        || typeof state.turn.phaseStateChanged !== 'boolean'
        || !Number.isSafeInteger(state.turn.turnStep) || state.turn.turnStep < 0
        || state.turn.turnStep > HEAT_TURN_STEP
        || (state.turn.joinedStep !== undefined && (!Number.isSafeInteger(state.turn.joinedStep)
            || state.turn.joinedStep < 1 || state.turn.joinedStep > HEAT_TURN_STEP))
        || (state.turn.spotting && state.turn.movement?.mode === 'sprint')) {
        throw new Error('Runtime has invalid non-Mek turn state');
    }
    if (state.turn.controlRecovery !== undefined && (
        !isAeroEntity(entity)
        || !state.conditions.has('out-of-control')
        || !Number.isSafeInteger(state.turn.controlRecovery.readyTurn)
        || state.turn.controlRecovery.readyTurn < 0
        || (state.turn.controlRecovery.cause !== 'heat-random-movement'
            && state.turn.controlRecovery.cause !== 'controller-loss')
    )) throw new Error('Runtime has invalid aerospace Control recovery');
    if (!entity.tracksHeat() && state.turn.weaponsHeat !== 0) {
        throw new Error('Runtime weapon heat belongs to a non-Mek unit that does not track heat');
    }
    validateNonMekMovement(state.turn.movement, state, index, entity, ruleset, false);
    const targeting = freezeAttackerTargetingState(state.attackerTargeting);
    const targetIds = new Set([
        ...targeting.targets.keys(),
        ...[...targeting.components.values()].flatMap(component =>
            component.selection?.kind === 'target' ? [component.selection.targetId] : []),
        ...[...targeting.actions.values()].flatMap(action =>
            action.selection.kind === 'target' ? [action.selection.targetId] : []),
    ]);
    const targetingValidation = reconcileAttackerTargetingState(
        targeting,
        buildNonMekAttackerTargetingContext(
            entity,
            index,
            ruleset,
            state,
            Object.freeze({
                revision: 0,
                targets: Object.freeze([...targetIds].map((id, position) => Object.freeze({
                    id,
                    letter: String(position + 1),
                    name: String(id),
                    color: '#000000',
                    source: 'manual' as const,
                    readOnly: false,
                }))),
            }),
            false,
        ),
    );
    if (!targetingValidation.accepted) {
        throw new Error(`Runtime has invalid attacker targeting state: ${targetingValidation.reason}`);
    }
    if (targetingValidation.changed) {
        throw new Error('Runtime has non-canonical attacker targeting state');
    }
    for (const id of [...state.narcPods ?? [], ...state.pendingCombat.narcPods ?? []]) {
        if (!index.locations.has(id)) throw new Error(`Unknown Narc attachment location ${id}`);
    }
    for (const [locationId, delta] of state.pendingCombat.locationInternalDamage) {
        const location = index.locations.get(locationId);
        if (!location) throw new Error(`Pending combat references unknown location ${locationId}`);
        boundedDelta(delta, state.locations.get(locationId)?.internalDamage ?? 0, location.internalPoints);
    }
    for (const [faceId, delta] of state.pendingCombat.armorDamage) {
        const face = index.armorFaces.get(faceId);
        if (!face) throw new Error(`Pending combat references unknown armor face ${faceId}`);
        boundedDelta(delta, armorDamage(state, face.locationId, faceId), face.maximumPoints);
    }
    for (const componentId of state.pendingCombat.autocannonHits ?? []) {
        if (!canRecordAutocannonHit(index.components.get(componentId)?.mount.equipment, ruleset)) {
            throw new Error(`Pending combat has invalid autocannon hit ${componentId}`);
        }
    }
    for (const [componentId, status] of state.pendingCombat.componentStatus) {
        if (!index.components.has(componentId)) throw new Error(`Pending combat references unknown component ${componentId}`);
        if (status !== 'available' && status !== 'disabled' && status !== 'destroyed') {
            throw new Error(`Pending combat has invalid component status ${componentId}`);
        }
    }
    for (const [damageTrackId, pending] of state.pendingCombat.damageTrackHits) {
        const definition = index.damageTracks.get(damageTrackId);
        if (!definition) throw new Error(`Pending combat references unknown damage track ${damageTrackId}`);
        boundedDelta(pending.hitDelta, state.damageTracks.get(damageTrackId)?.hits ?? 0, definition.maximumHits);
        validateHitTimestamps(pending.hitTimestamps, Math.max(0, pending.hitDelta), damageTrackId);
    }
    let canonical = state;
    if (state.conditions.has('airborne') || state.conditions.has('grounded')) {
        const conditions = new Set(state.conditions);
        conditions.delete('airborne');
        conditions.delete('grounded');
        canonical = { ...canonical, conditions };
    }
    const canonicalAirborne = canonicalNonMekAirborneState(entity, canonical.turn.airborne);
    if (canonical.turn.airborne !== canonicalAirborne) {
        canonical = { ...canonical, turn: { ...canonical.turn, airborne: canonicalAirborne } };
    }
    return freezeNonMekUnitState(canonical);
}

function armorDamage(
    state: NonMekUnitRuntimeState,
    locationId: LocationId,
    faceId: ArmorFaceId,
): number {
    return state.locations.get(locationId)?.armorDamage.find(entry => entry.faceId === faceId)?.damage ?? 0;
}

function boundedDamage(value: number, maximum: number | undefined): number {
    if (maximum === undefined || !Number.isSafeInteger(value) || value < 0 || value > maximum) {
        throw new Error('Damage is outside the entity capacity');
    }
    return value;
}

function positiveAmount(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('Damage amount must be a positive integer');
    return value;
}

function boundedDelta(value: number, current: number, maximum: number): void {
    if (!Number.isSafeInteger(value) || value < -current || value > maximum - current) {
        throw new Error('Pending damage is outside the entity capacity');
    }
}

function newHitTimestamps(timestamp: number | undefined, count: number): number[] {
    if (!Number.isSafeInteger(timestamp) || timestamp! < 0) throw new Error('Invalid damage-track timestamp');
    const values = Array.from({ length: count }, (_unused, index) => timestamp! + index);
    if (values.some(value => !Number.isSafeInteger(value))) throw new Error('Invalid damage-track timestamp');
    return values;
}

function validateHitTimestamps(
    timestamps: readonly number[],
    expectedCount: number,
    damageTrackId: SystemDamageTrackId,
): void {
    if (timestamps.length !== expectedCount
        || timestamps.some(timestamp => !Number.isSafeInteger(timestamp) || timestamp < 0)
        || timestamps.some((timestamp, index) => index > 0 && timestamp < timestamps[index - 1])) {
        throw new Error(`Runtime has invalid damage-track timestamps ${damageTrackId}`);
    }
}

function compareNumbers(left: number, right: number): number {
    return left - right;
}

function boundedHeat(value: number): number {
    if (!isHeatValue(value)) throw new Error('Invalid non-Mek heat');
    return value;
}

function boundedHeatsinksOff(value: number, installed: number): number {
    const maximum = Math.max(0, Math.trunc(installed));
    if (!Number.isSafeInteger(value) || value < 0 || value > maximum) {
        throw new Error('Invalid non-Mek heat-sink state');
    }
    return value;
}

function nextRevision(revision: number): number {
    if (revision >= Number.MAX_SAFE_INTEGER) throw new Error('Unit revision is exhausted');
    return revision + 1;
}

/** An empty set of pending autocannon hits stays absent. */
function freezePendingAutocannonHits(pending: NonMekPendingCombatState): NonMekPendingCombatState {
    const { autocannonHits, ...rest } = pending;
    return autocannonHits?.size ? { ...rest, autocannonHits: new ImmutableSet(autocannonHits) } : rest;
}

function emptyPendingCombat(): NonMekPendingCombatState {
    return Object.freeze({
        locationInternalDamage: new ImmutableIndex<LocationId, number>([]),
        armorDamage: new ImmutableIndex<ArmorFaceId, number>([]),
        componentStatus: new ImmutableIndex<ComponentId, EquipmentStatus>([]),
        damageTrackHits: new ImmutableIndex<SystemDamageTrackId, NonMekPendingDamageTrackState>([]),
    });
}

function requireDamageTarget(target: unknown): asserts target is 'committed' | 'pending' {
    if (target !== 'committed' && target !== 'pending') throw new Error('Damage target must be committed or pending');
}

function pendingCombatEmpty(value: NonMekPendingCombatState): boolean {
    return !value.destroyed && !value.crewStuns && !value.lostCargo?.length && !value.narcPods?.length && value.locationInternalDamage.size === 0
        && value.armorDamage.size === 0
        && value.componentStatus.size === 0
        && value.damageTrackHits.size === 0
        && !value.autocannonHits?.size
        && value.outsideHeat === undefined
        && value.infernoMissiles === undefined;
}
