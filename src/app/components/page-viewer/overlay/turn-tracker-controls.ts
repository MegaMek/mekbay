// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { mekChoosesAirborne, mekConversionModeLabel, mekConvertedMotiveLabel, mekConvertedMotiveModes, type MekConversionMode } from '../../../models/mek-conversion-mode';
import { Overlay } from '@angular/cdk/overlay';
import { computed,DestroyRef,Directive,effect,inject,Injector,input,signal } from '@angular/core';
import { merge } from 'rxjs';

import type {
CBTEquipmentChoice,
CBTForceEndTurnAllResult,
} from '../../../models/cbt-force.types';
import { projectCBTUnitTagEcmCapabilitySummary } from '../../../models/runtime/cbt-unit-capability-projection';
import type { SpottingMode } from '../../../models/target-number-calculator.model';
import { hasNonMekRuntime } from '../../../models/cbt-unit-snapshot';
import {
calculateModifierTotal,
type UnitModifierBreakdownEntry,
type UnitModifierTotal,
} from '../../../models/combat-modifier';
import type { ComponentId } from '../../../models/entity/entity-identifiers';
import {
isCBTForceMember,
isCBTMekForceMember,
type CBTForceMember,
} from '../../../models/force-member.model';
import {
canChangeAirborneGround,
getMotiveModeLabel,
getMotiveModesOptionsByUnit,
motiveModeFactsForEntity,
type MotiveModeOption,
type MotiveModes,
} from '../../../models/motiveModes.model';
import { selectedWeaponHeat } from '../../../models/runtime/equipment-panel';
import type { MekMovementModeV2 } from '../../../models/runtime/mek-movement-psr-v2';
import {
isMekTurnPanelDirty,
} from '../../../models/runtime/mek-turn-panel';
import { canSpotWithoutTag, canSwitchNonMekAirGroundState } from '../../../models/runtime/non-mek-airborne-state';
import {
hasNonMekAirborneTurnSelection,
hasPendingNonMekChanges,
nonMekAttackMovementModifier,
projectNonMekControlRoll,
projectNonMekDefenseModifierBreakdown,
projectNonMekEndTurnHeat,
projectNonMekMovementCapabilities,
type NonMekMovementDeclaration,
} from '../../../models/runtime/non-mek-unit-instance';
import {
isUnitBuildingLevel,
isUnitWaterDepth,
resolveUnitBuildingCoverState,
resolveUnitWaterState,
type UnitCover,
} from '../../../models/unit-cover.model';
import { DialogsService } from '../../../services/dialogs.service';
import { GameTurnService } from '../../../services/game-turn.service';
import { OptionsService } from '../../../services/options.service';
import { OverlayManagerService } from '../../../services/overlay-manager.service';
import { ToastService } from '../../../services/toast.service';
import { orderedModifierTooltipLines } from '../../../utils/hit-target-tooltip.util';
import type { TooltipLine } from '../../tooltip/tooltip.component';
import {
MekTurnSummaryRuntimeController,
} from './mek-turn-summary-runtime.controller';
import { openPsrWarningOverlay, togglePsrWarningOverlay } from './page-psr-warning-panel.component';
import { toggleStandingUpOverlay } from './page-standing-up-panel.component';
import {
composeTurnSummaryHeatRows,
mekPsrDisplayModifiers,
runWithTurnSummaryCloseBlocked,
} from './page-turn-summary.util';

const MAX_VISIBLE_FAILURE_STEPS = 5;

interface EquipmentTrackControlRow {
    readonly componentId: ComponentId;
    readonly label: string;
    readonly damaged: boolean;
    readonly active: boolean;
    readonly sequenceChoices: readonly CBTEquipmentChoice[];
    readonly statusChoice?: CBTEquipmentChoice;
}

function visibleEscalatingFailureSteps(choices: readonly CBTEquipmentChoice[]): CBTEquipmentChoice[] {
    if (choices.length <= MAX_VISIBLE_FAILURE_STEPS) return [...choices];
    const selectedIndex = choices.findIndex(choice =>
        choice.active && choice.selectionTone !== 'muted');
    const nextIndex = choices.findIndex(choice => !choice.disabled && !choice.active);
    const lastActiveIndex = choices.reduce(
        (last, choice, index) => choice.active ? index : last,
        -1,
    );
    const focusIndex = selectedIndex >= 0
        ? selectedIndex
        : nextIndex >= 0 ? nextIndex : Math.max(0, lastActiveIndex);
    const start = Math.max(0, Math.min(
        focusIndex - Math.floor(MAX_VISIBLE_FAILURE_STEPS / 2),
        choices.length - MAX_VISIBLE_FAILURE_STEPS,
    ));
    return choices.slice(start, start + MAX_VISIBLE_FAILURE_STEPS);
}

@Directive()
export abstract class TurnTrackerControls {
    private readonly overlayManager = inject(OverlayManagerService);
    private readonly injector = inject(Injector);
    private readonly overlay = inject(Overlay);
    private readonly toastService = inject(ToastService);
    private readonly options = inject(OptionsService);
    private readonly dialogs = inject(DialogsService);
    private readonly destroyRef = inject(DestroyRef);

    readonly member = input<CBTForceMember | null>(null);
    /** Real phases: the game clock owns phase and turn boundaries, so per-unit End Phase/Turn are hidden. */
    readonly realPhases = inject(GameTurnService).enabled;

    private controller: MekTurnSummaryRuntimeController | null = null;
    private readonly forceRuntimeVersion = signal(0);
    private readonly entityMovementDistancePreview = signal<Readonly<{
        mode: MotiveModes;
        value: number;
    }> | null>(null);

    constructor() {
        effect(onCleanup => {
            const member = this.member();
            if (!member) return;
            const subscription = merge(member.force.changed, member.force.sessionChanged).subscribe(() => {
                if (!isCBTMekForceMember(member)) {
                    this.entityMovementDistancePreview.set(null);
                }
                this.forceRuntimeVersion.update(value => value + 1);
            });
            onCleanup(() => subscription.unsubscribe());
        });
    }

    runtime(): MekTurnSummaryRuntimeController | null {
        const member = this.member();
        if (!isCBTMekForceMember(member)) return null;
        if (!this.controller || this.controller.member !== member) {
            this.controller = new MekTurnSummaryRuntimeController(
                member,
                this.options,
                this.toastService,
                this.destroyRef,
            );
        }
        return this.controller;
    }

    readonly entitySnapshot = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        if (!member || isCBTMekForceMember(member)) return null;
        const snapshot = member.force.getUnitSnapshot(member.id);
        return snapshot && hasNonMekRuntime(snapshot) ? snapshot : null;
    });
    private readonly entityMovementCapabilities = computed(() => {
        const snapshot = this.entitySnapshot();
        return snapshot
            ? projectNonMekMovementCapabilities(
                snapshot.entity,
                snapshot.index,
                snapshot.state,
                snapshot.ruleset,
                snapshot.crewAssignment,
            )
            : null;
    });

    readonly dirty = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        return member !== null && this.hasTurnActivity(member);
    });
    readonly phaseDirty = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        return member?.force.getUnitSnapshot(member.id)?.query.hasPendingPhaseChanges() === true;
    });
    readonly endPhaseForAllButtonVisible = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        if (!member) return false;
        const members = member.force.members().filter(isCBTForceMember);
        return members.length > 1 && members.some(candidate =>
            candidate.force.getUnitSnapshot(candidate.id)?.query.hasPendingPhaseChanges() === true);
    });
    readonly endTurnForAllButtonVisible = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        if (!member) return false;
        const members = member.force.members().filter(isCBTForceMember);
        return members.length > 1 && members.some(candidate => this.hasTurnActivity(candidate));
    });

    private hasTurnActivity(member: CBTForceMember): boolean {
        if (isCBTMekForceMember(member)) {
            const snapshot = member.force.getMekTurnPanelSnapshot(member.id);
            return snapshot !== null && (
                isMekTurnPanelDirty(snapshot)
                || member.force.hasPendingEndTurnForUnit(member.id)
            );
        }
        const snapshot = member.force.getUnitSnapshot(member.id);
        if (!snapshot || !hasNonMekRuntime(snapshot)) return false;
        const state = snapshot.state;
        return hasPendingNonMekChanges(state)
            || hasNonMekAirborneTurnSelection(snapshot.entity, state)
            || state.turn.movement !== null
            || state.turn.cover !== null
            || !!state.turn.spotting
            || member.force.hasRuntimeHistoryForUnitTurn(member.id, state.turn.turnCounter + 1)
            || member.force.hasPendingEndTurnForUnit(member.id);
    }
    readonly endTurnButtonVisible = computed(() => this.dirty() || this.showImmobileStatus());

    readonly damageReceived = computed(() => {
        const runtime = this.runtime();
        if (runtime) return runtime.snapshot().movementState.damageThisPhase;
        const pending = this.entitySnapshot()?.state.pendingCombat;
        return pending
            ? [...pending.locationInternalDamage.values(), ...pending.armorDamage.values()]
                .reduce((total, amount) => total + Math.max(0, amount), 0)
            : 0;
    });
    readonly hasPSRChecks = computed(() => (this.runtime()?.pendingChecks().length ?? 0) > 0);
    /** A check the full phase system rolls at once holds the unit until it is rolled. */
    readonly immediatePilotCheckPending = computed(() =>
        this.runtime()?.pendingChecks().some(check => check.immediate === true) ?? false);
    readonly falling = computed(() =>
        (this.runtime()?.snapshot().movementState.automaticFalls.length ?? 0) > 0);
    readonly PSRChecksCount = computed(() => this.runtime()?.pendingChecks().length ?? 0);
    private readonly entityControlRoll = computed(() => {
        const snapshot = this.entitySnapshot();
        return snapshot
            ? projectNonMekControlRoll(
                snapshot.entity,
                snapshot.index,
                snapshot.state,
                snapshot.ruleset,
                snapshot.crewAssignment,
            )
            : null;
    });
    readonly controlRollShortLabel = computed(() =>
        this.entityControlRoll()?.shortLabel ?? 'PSR');
    readonly controlRollFullLabel = computed(() =>
        this.entityControlRoll()?.fullLabel ?? 'Piloting Skill Rolls');
    readonly currentMoveMode = computed(() => {
        const runtime = this.runtime();
        if (runtime) return runtime.currentMovement()?.mode ?? null;
        const mode = this.entitySnapshot()?.state.turn.movement?.mode;
        return mode && this.moveModes().some(option => option.mode === mode) ? mode : null;
    });
    readonly prone = computed(() => this.runtime()?.snapshot().conditions.includes('prone')
        ?? this.entitySnapshot()?.state.conditions.has('prone')
        ?? false);
    readonly immobile = computed(() => {
        const movement = this.runtime()?.snapshot().movement;
        if (movement?.kind === 'supported') return movement.immobile;
        return this.entityMovementCapabilities()?.immobile ?? false;
    });
    readonly showImmobileStatus = computed(() => {
        const movement = this.runtime()?.snapshot().movement;
        if (movement?.kind === 'supported') {
            return movement.rulesFlavor === 'core-2026' && movement.immobile;
        }
        const snapshot = this.entitySnapshot();
        return snapshot?.ruleset === 'core-2026' && this.immobile();
    });
    readonly showMovementControls = computed(() =>
        !this.showImmobileStatus() || this.currentMoveMode() !== null);
    readonly canStandUp = computed(() => this.runtime()?.unitActions()
        .some(action => action.kind === 'get-up' && action.legal) ?? false);
    readonly standing = computed(() => {
        const movement = this.runtime()?.snapshot().movement;
        return movement?.kind === 'supported' ? movement.standing : null;
    });
    readonly standUpRequiresPSR = computed(() => this.standing()?.requiresPilotCheck ?? false);
    readonly standAttempts = computed(() => this.standing()?.attempts ?? 0);
    readonly standAttemptMovementPointsSpent = computed(() =>
        this.standing()?.movementPointsSpent ?? 0);

    private readonly entityDefenseModifierBreakdown = computed<readonly UnitModifierBreakdownEntry[]>(() => {
        const snapshot = this.entitySnapshot();
        return snapshot
            ? projectNonMekDefenseModifierBreakdown(
                snapshot.entity,
                snapshot.index,
                snapshot.state,
                snapshot.ruleset,
                snapshot.crewAssignment,
            )
            : [];
    });

    readonly getTotalTargetModifierAsDefender = computed(() => {
        const runtime = this.runtime();
        if (runtime) return this.formatModifierTotal(runtime.snapshot().defenseModifierTotal);
        return this.formatModifierTotal(calculateModifierTotal(this.entityDefenseModifierBreakdown()));
    });

    readonly defenseTargetModifierTooltip = computed<TooltipLine[] | null>(() => {
        const snapshot = this.runtime()?.snapshot();
        if (snapshot) {
            return this.buildModifierTooltip(
                'Defense Target Modifier',
                snapshot.defenseModifierBreakdown,
                snapshot.defenseModifierTotal,
            );
        }
        return this.entitySnapshot()
            ? this.buildModifierTooltip(
                'Defense Target Modifier',
                this.entityDefenseModifierBreakdown(),
                calculateModifierTotal(this.entityDefenseModifierBreakdown()),
            )
            : null;
    });

    readonly spotting = computed(() => this.runtime()?.snapshot().turn.spotting
        ?? this.entitySnapshot()?.state.turn.spotting
        ?? false);
    readonly cover = computed(() => this.runtime()?.snapshot().turn.cover
        ?? this.entitySnapshot()?.state.turn.cover
        ?? null);
    readonly waterDepth = computed(() => {
        const cover = this.cover();
        return isUnitWaterDepth(cover) ? cover : '';
    });
    readonly buildingLevel = computed(() => {
        const cover = this.cover();
        return isUnitBuildingLevel(cover) ? cover : '';
    });
    readonly coverModifierLabel = computed(() => {
        const runtime = this.runtime();
        const cover = this.cover();
        const partiallyUnderwater = runtime?.snapshot().cover.partiallyUnderwater
            ?? resolveUnitWaterState(
                isUnitWaterDepth(cover) ? cover : undefined,
                1,
            ).partiallyUnderwater;
        if (cover === 'light' || partiallyUnderwater) return '+1';
        if (cover === 'heavy') return '+2';
        const modifier = runtime?.snapshot().cover.building.modifier
            ?? resolveUnitBuildingCoverState(
                isUnitBuildingLevel(cover) ? cover : undefined,
                1,
            ).modifier;
        return modifier === 0 ? null : `+${modifier}`;
    });
    /** Always shown, +0 included, so the button keeps its layout and the user sees spotting costs nothing. */
    readonly spottingModifierLabel = computed(() => this.formatModifier(this.runtime()?.snapshot().spottingModifier
        ?? (this.entitySnapshot() ? 1 : 0)));

    private readonly entityHeatProjection = computed(() => {
        const snapshot = this.entitySnapshot();
        return snapshot
            ? projectNonMekEndTurnHeat(
                snapshot.entity,
                snapshot.index,
                snapshot.state,
                snapshot.ruleset,
            )
            : null;
    });
    readonly tracksHeat = computed(() =>
        this.runtime()?.snapshot().heatProjection.kind === 'supported'
        || this.entityHeatProjection() !== null);
    readonly heatRows = computed(() => {
        const runtime = this.runtime();
        const projection = runtime?.snapshot().heatProjection;
        if (projection?.kind === 'supported') {
            return composeTurnSummaryHeatRows(
                projection.projection.sources,
                runtime?.selectedWeaponsHeat() ?? null,
                projection.projection.underwaterBonus,
            );
        }
        const entityProjection = this.entityHeatProjection();
        if (!entityProjection) return [];
        const member = this.member();
        const panel = member?.force.getEquipmentPanelSnapshot(member.id) ?? null;
        const selected = panel ? selectedWeaponHeat(panel) : null;
        return composeTurnSummaryHeatRows(
            entityProjection.sources.filter(source => source.id !== 'dissipation'),
            selected?.hasSelection ? selected.value : null,
            0,
        );
    });

    readonly psrModifiers = computed(() => {
        const snapshot = this.runtime()?.snapshot();
        if (!snapshot) return this.entityControlRoll()?.modifiers ?? [];
        return mekPsrDisplayModifiers(snapshot.movement);
    });

    readonly airborne = computed(() => this.runtime()?.snapshot().turn.airborne
        ?? this.entitySnapshot()?.state.turn.airborne
        ?? null);

    /** A LAM's or QuadVee's conversion modes, for its mode selector; empty for every other unit. */
    readonly conversionModes = computed(() => (this.runtime()?.snapshot().conversion.modes ?? [])
        .map(mode => ({ mode, label: mekConversionModeLabel(mode) })));

    readonly conversionMode = computed(() => this.runtime()?.snapshot().conversion.mode ?? 'mek');

    readonly canSwitchAirborneMode = computed(() => {
        const entity = this.entitySnapshot()?.entity;
        if (entity) return canSwitchNonMekAirGroundState(entity);
        const member = this.member();
        const mekEntity = member?.force.getUnitSnapshot?.(member.id)?.entity;
        return this.runtime() !== null && mekEntity !== undefined
            ? canChangeAirborneGround(motiveModeFactsForEntity(mekEntity)) && mekChoosesAirborne(this.conversionMode())
            : false;
    });

    readonly moveModes = computed<MotiveModeOption[]>(() => {
        const runtime = this.runtime();
        if (runtime) {
            // A converted LAM or QuadVee declares its mode's movement, under that mode's names.
            const conversionMode = this.conversionMode();
            const airborne = runtime.snapshot().turn.airborne === true;
            const converted = conversionMode === 'mek' ? null : mekConvertedMotiveModes(conversionMode, airborne);
            return runtime.movementActions()
                .filter(action => converted === null || converted.includes(action.kind as MotiveModes))
                .map(action => ({
                    mode: action.kind as MotiveModes,
                    label: conversionMode !== 'mek'
                        ? mekConvertedMotiveLabel(conversionMode, airborne, action.kind as MotiveModes)
                        : action.kind === 'UMU'
                            ? 'UMU'
                            : action.kind.charAt(0).toUpperCase() + action.kind.slice(1),
                    psr: action.requiresPilotCheck === true,
                }));
        }
        const snapshot = this.entitySnapshot();
        if (!snapshot) return [];
        const facts = motiveModeFactsForEntity(snapshot.entity);
        const airborne = snapshot.state.turn.airborne === true;
        const supported = getMotiveModesOptionsByUnit(facts, airborne);
        for (const mode of ['jump', 'UMU'] satisfies MotiveModes[]) {
            if ((mode !== 'jump' || !airborne)
                && !supported.some(option => option.mode === mode)
                && this.entityMovementMaximum(mode) > 0) {
                supported.push({ mode, label: getMotiveModeLabel(mode, facts, airborne) });
            }
        }
        const available = supported.filter(option => option.mode === 'stationary'
            || this.entityMovementMaximum(option.mode) > 0);
        const current = snapshot.state.turn.movement?.mode;
        if (!current || available.some(option => option.mode === current)) return available;
        const currentOption = supported.find(option => option.mode === current);
        if (!currentOption) return available;
        const visible = new Map(available.map(option => [option.mode, option]));
        visible.set(current, currentOption);
        return supported.flatMap(option => {
            const candidate = visible.get(option.mode);
            return candidate ? [candidate] : [];
        });
    });

    readonly overDistance = computed(() => {
        const runtime = this.runtime();
        const movement = runtime?.currentMovement();
        if (runtime && movement) {
            return movement.distance < runtime.movementMinimum(movement.mode)
                || movement.distance > runtime.movementMaximum(movement.mode);
        }
        const entityMovement = this.entitySnapshot()?.state.turn.movement;
        return entityMovement !== null && entityMovement !== undefined
            && (entityMovement.distance < this.entityMovementMinimum(entityMovement.mode)
                || entityMovement.distance > this.entityMovementMaximum(entityMovement.mode));
    });

    readonly jumpJetChoice = computed(() => {
        const runtime = this.runtime();
        const movement = runtime?.snapshot().movement;
        const range = movement?.kind === 'supported' ? movement.declaration?.jumpJets : undefined;
        return range && range.maximum > range.minimum
            ? { ...range, fired: runtime?.currentMovement()?.jumpJetsFired ?? range.minimum } : null;
    });

    setJumpJetsFired(event: Event): void {
        const control = event.target as HTMLInputElement;
        const choice = this.jumpJetChoice();
        if (choice && control.value && control.validity.valid) {
            void this.runtime()?.setJumpJetsFired(control.valueAsNumber);
        } else if (choice) control.value = String(choice.fired);
    }

    /** A Mek with both working jump systems picks the one its jump uses (TO:AUE p. 105). */
    readonly jumpSystemChoice = computed(() => {
        const runtime = this.runtime();
        const movement = runtime?.snapshot().movement;
        const current = runtime?.currentMovement();
        return movement?.kind === 'supported' && current?.mode === 'jump'
            && movement.jumpJetMp > 0 && movement.jumpBoosterMp > 0
            ? { boosters: current.mechanicalJumpBoosters === true } : null;
    });

    setMechanicalJumpBoosters(boosters: boolean): void {
        void this.runtime()?.setMechanicalJumpBoosters(boosters);
    }

    readonly moveDistance = computed(() => {
        const runtime = this.runtime();
        if (runtime) return runtime.movementDistance();
        const movement = this.entitySnapshot()?.state.turn.movement;
        const preview = this.entityMovementDistancePreview();
        return movement && preview?.mode === movement.mode ? preview.value : movement?.distance ?? 0;
    });
    readonly moveCapacity = computed(() => {
        const runtime = this.runtime();
        const runtimeMode = runtime?.currentMovement()?.mode;
        if (runtime && runtimeMode) return runtime.movementCapacity(runtimeMode);
        const entityMode = this.entitySnapshot()?.state.turn.movement?.mode;
        return entityMode ? this.entityMovementMaximum(entityMode) : 0;
    });
    readonly moveMax = computed(() => {
        const runtime = this.runtime();
        const runtimeMode = runtime?.currentMovement()?.mode;
        if (runtime && runtimeMode) return runtime.movementMaximum(runtimeMode);
        const entityMode = this.entitySnapshot()?.state.turn.movement?.mode;
        return entityMode ? this.entityMovementMaximum(entityMode) : 0;
    });
    readonly moveMin = computed(() => {
        const runtime = this.runtime();
        const runtimeMode = runtime?.currentMovement()?.mode;
        if (runtime && runtimeMode) return runtime.movementMinimum(runtimeMode);
        const entityMode = this.entitySnapshot()?.state.turn.movement?.mode;
        return entityMode ? this.entityMovementMinimum(entityMode) : 0;
    });
    readonly moveDistanceTicks = computed(() =>
        Array.from({ length: Math.max(0, this.moveCapacity() + 1) }, (_value, index) => index));
    readonly hasMoveDistance = computed(() => {
        const runtime = this.runtime();
        return runtime
            ? runtime.currentMovement() !== null
            : this.entitySnapshot()?.state.turn.movement !== null
                && this.entitySnapshot()?.state.turn.movement !== undefined;
    });
    readonly onlyStationaryMoveMode = computed(() => {
        const modes = this.moveModes();
        return modes.length === 1 && modes[0]?.mode === 'stationary';
    });
    readonly installedTag = computed(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        if (!member?.entity.equipment().some(mount => mount.equipment?.hasFlag('F_TAG'))) return null;
        const snapshot = member.force.getUnitSnapshot(member.id);
        return snapshot ? projectCBTUnitTagEcmCapabilitySummary(snapshot).tag : null;
    });
    readonly canSpot = computed(() => {
        const runtime = this.runtime();
        if (runtime) {
            return runtime.snapshot().canTakeActiveActions
                && runtime.currentMovement()?.mode !== 'sprint';
        }
        return this.entityMovementCapabilities()?.canTakeActiveActions === true
            && this.entitySnapshot()?.state.turn.movement?.mode !== 'sprint';
    });
    readonly canSpotNormally = computed(() => {
        const snapshot = this.entitySnapshot();
        return this.canSpot() && (!snapshot || canSpotWithoutTag(snapshot.entity, snapshot.state.turn.airborne));
    });
    readonly equipmentTrackControlRows = computed<readonly EquipmentTrackControlRow[]>(() => {
        this.forceRuntimeVersion();
        const member = this.member();
        if (!member) return Object.freeze([]);
        const statuses = new Map(
            (member.force.getEquipmentPanelSnapshot(member.id)?.components ?? [])
                .map(component => [component.componentId, component.status] as const),
        );
        return Object.freeze(member.force.getEquipmentInteractions(member.id, 'turn-summary')
            .map(interaction => {
            const choices = interaction.choices.filter(choice =>
                choice.interactionKind === 'escalating-failure');
            const sequenceChoices = choices.filter(choice => choice.failureTarget !== undefined);
            const statusChoice = choices.find(choice => choice.failureTarget === undefined);
            const active = sequenceChoices.some(choice =>
                choice.active && choice.selectionTone !== 'muted');
            return Object.freeze({
                componentId: interaction.componentId,
                label: interaction.componentLabel,
                damaged: statuses.get(interaction.componentId) === 'destroyed',
                active,
                sequenceChoices: Object.freeze(visibleEscalatingFailureSteps(sequenceChoices)),
                ...(statusChoice === undefined ? {} : { statusChoice }),
            } satisfies EquipmentTrackControlRow);
        }).filter(row => (!row.damaged || row.active) && row.sequenceChoices.length > 0));
    });

    moveModeModifierLabel(mode: MotiveModes): string | null {
        const runtime = this.runtime();
        const modifier = runtime
            ? runtime.snapshot().attackMovementModifiers[mode as MekMovementModeV2] ?? 0
            : this.entitySnapshot()?.entity
                ? nonMekAttackMovementModifier(this.entitySnapshot()!.entity, mode)
                : 0;
        return modifier === 0 ? null : this.formatModifier(modifier);
    }

    setConversionMode(mode: MekConversionMode): void {
        if (mode !== this.conversionMode()) void this.runtime()?.setConversionMode(mode);
    }

    setAirborne(airborne: boolean): void {
        const runtime = this.runtime();
        if (runtime) {
            void runtime.setAirborne(runtime.snapshot().turn.airborne === airborne ? null : airborne);
            return;
        }
        const snapshot = this.entitySnapshot();
        if (snapshot) void this.dispatchEntity({
            type: 'set-airborne',
            airborne: snapshot.state.turn.airborne === airborne ? null : airborne,
        });
    }

    selectMove(mode: MotiveModes): void {
        if (this.isMoveModeDisabled(mode)) return;
        const runtime = this.runtime();
        const action = runtime?.movementActions().find(candidate => candidate.kind === mode);
        if (runtime && action) {
            void runtime.selectMovement(action).then(() => this.rollImmediatePilotChecks());
            return;
        }
        const snapshot = this.entitySnapshot();
        if (!snapshot || !this.moveModes().some(candidate => candidate.mode === mode)) return;
        this.entityMovementDistancePreview.set(null);
        void this.dispatchEntity({
            type: 'set-movement',
            movement: snapshot.state.turn.movement?.mode === mode
                ? null
                : {
                    mode,
                    distance: this.entityMovementMinimum(mode),
                    boosterComponentIds: [],
                },
        });
    }

    isMoveModeDisabled(mode: MotiveModes): boolean {
        if (this.prone() && (mode === 'jump' || mode === 'sprint')) return true;
        if (this.currentMoveMode() === mode) return this.immediatePilotCheckPending();
        const runtime = this.runtime();
        return runtime
            ? mode === 'VTOL' || runtime.movementAction(mode)?.legal !== true
            : !this.moveModes().some(candidate => candidate.mode === mode);
    }

    async standUp(event: MouseEvent): Promise<void> {
        event.stopPropagation();
        const runtime = this.runtime();
        const action = runtime?.unitActions().find(candidate => candidate.kind === 'get-up');
        if (!runtime || !action?.legal) return;
        if (!await runtime.prepareStand()) return;
        const movement = runtime.snapshot().movement;
        if (movement.kind === 'supported' && !movement.standing.requiresPilotCheck) {
            await runtime.resolveStandOutcome(false, 'success');
            return;
        }
        const member = this.member();
        if (isCBTMekForceMember(member)) {
            toggleStandingUpOverlay(member, this.overlayManager, this.injector, this.overlay);
        }
    }

    reviewStandAttempts(event: MouseEvent): void {
        event.stopPropagation();
        if (this.standAttempts() === 0) return;
        const member = this.member();
        if (isCBTMekForceMember(member)) {
            toggleStandingUpOverlay(member, this.overlayManager, this.injector, this.overlay, true);
        }
    }

    toggleSpotting(mode: true | 'tag' = true): void {
        const runtime = this.runtime();
        if (!this.canSpot() || (mode === true && !this.canSpotNormally() && this.spotting() !== true)) return;
        if (mode === 'tag' && this.spotting() !== 'tag' && this.installedTag()?.unavailable !== false) return;
        if (runtime) {
            void runtime.toggleSpotting(mode);
            return;
        }
        const snapshot = this.entitySnapshot();
        if (snapshot) void this.dispatchEntity({
            type: 'set-spotting',
            spotting: snapshot.state.turn.spotting === mode ? false : mode,
        });
    }

    selectCover(cover: UnitCover): void {
        const runtime = this.runtime();
        if (runtime) {
            void runtime.selectCover(cover);
            return;
        }
        const snapshot = this.entitySnapshot();
        if (snapshot) void this.dispatchEntity({
            type: 'set-cover',
            cover: snapshot.state.turn.cover === cover ? null : cover,
        });
    }

    readonly canEnterAnotherWaterHex = computed(() => !!this.waterDepth() && this.runtime()?.canEnterAnotherWaterHex());
    enterAnotherWaterHex(): void {
        if (this.canEnterAnotherWaterHex()) void this.runtime()?.enterAnotherWaterHex();
    }

    selectWaterDepth(value: string): void {
        if (isUnitWaterDepth(value)) this.selectCover(value);
    }

    selectBuildingLevel(value: string): void {
        if (isUnitBuildingLevel(value)) this.selectCover(value);
    }

    handleEquipmentTrackChoice(choice: CBTEquipmentChoice): void {
        const runtime = this.runtime();
        if (runtime) {
            void runtime.selectEquipmentTrackChoice(choice);
            return;
        }
        const member = this.member();
        if (!member || choice.disabled) return;
        void member.force.dispatchEquipmentChoice(choice.command).then(result => {
            if (!result.accepted) {
                this.toastService.showToast(`Equipment action rejected: ${result.reason}`, 'error');
            }
        });
    }

    setMoveDistance(value: number, _markModified = true): void {
        const runtime = this.runtime();
        if (runtime) {
            runtime.previewMovementDistance(value);
            return;
        }
        const movement = this.entitySnapshot()?.state.turn.movement;
        if (!movement || !Number.isFinite(value)) return;
        const minimum = this.entityMovementMinimum(movement.mode);
        this.entityMovementDistancePreview.set(Object.freeze({
            mode: movement.mode,
            value: Math.max(
                minimum,
                Math.min(this.entityMovementMaximum(movement.mode), Math.round(value)),
            ),
        }));
    }

    commitMoveDistance(value: number): void {
        const runtime = this.runtime();
        if (runtime) {
            void runtime.setMovementDistance(value).then(() => this.rollImmediatePilotChecks());
            return;
        }
        const snapshot = this.entitySnapshot();
        const movement = snapshot?.state.turn.movement;
        if (!snapshot || !movement || !Number.isSafeInteger(value)) return;
        const minimum = this.entityMovementMinimum(movement.mode);
        const maximum = this.entityMovementMaximum(movement.mode);
        const distance = Math.max(minimum, Math.min(maximum, value));
        const capabilities = this.entityMovementCapabilities();
        const boosters = movement.mode === 'run'
            && capabilities !== null
            && distance > capabilities.ordinaryRun
            ? capabilities.boosterComponentIds
            : [];
        this.entityMovementDistancePreview.set(null);
        void this.dispatchEntity({
            type: 'set-movement',
            movement: { ...movement, distance, boosterComponentIds: boosters },
        });
    }

    async endPhase(event: MouseEvent): Promise<void> {
        event.stopPropagation();
        if (this.turnTrackerUsesManagedOverlay()) this.close();
        const runtime = this.runtime();
        if (runtime) {
            await runtime.boundary('end-phase');
        } else if (this.entitySnapshot()) {
            await this.dispatchEntity({ type: 'end-phase' });
        }
    }

    async endPhaseForAll(event: MouseEvent): Promise<void> {
        event.stopPropagation();
        const member = this.member();
        if (!member) return;
        const confirmed = await this.confirmForceBoundary(
            'Are you sure you want to end the phase for all units?',
            'End Phase',
        );
        if (!confirmed) return;
        if (this.turnTrackerUsesManagedOverlay()) this.close();
        await this.runForceBoundary(
            'end phase',
            () => member.force.endPhaseForAllUnits(),
        );
    }

    async endTurn(): Promise<void> {
        const runtime = this.runtime();
        if (runtime) {
            await runtime.boundary('end-turn');
            return;
        }
        if (this.entitySnapshot()) await this.dispatchEntity({ type: 'end-turn', policy: 'automatic' });
    }

    async endTurnForAll(event: MouseEvent): Promise<void> {
        event.stopPropagation();
        const member = this.member();
        if (!member) return;
        const confirmed = await this.confirmForceBoundary(
            'Are you sure you want to end the turn for all units?',
            'End Turn',
        );
        if (!confirmed) return;
        await this.runForceBoundary(
            'end turn',
            () => member.force.endTurnForAllUnits(),
        );
    }

    openPsrWarning(event: MouseEvent): void {
        event.stopPropagation();
        const member = this.member();
        togglePsrWarningOverlay(
            isCBTMekForceMember(member) ? member : null,
            this.overlayManager,
            this.injector,
            this.overlay,
        );
    }

    close(): void {
        this.overlayManager.closeManagedOverlay(`turnSummary-${this.member()?.id}`);
    }

    /** Opens the existing roll panel at once for a check the full phase system rolls at once (TW p.59; Core p.113). */
    private rollImmediatePilotChecks(): void {
        const member = this.member();
        if (!this.immediatePilotCheckPending() || !isCBTMekForceMember(member)) return;
        openPsrWarningOverlay(member, this.overlayManager, this.injector, this.overlay);
    }

    private entityMovementMaximum(mode: MotiveModes): number {
        return this.entityMovementCapabilities()?.maximum[mode] ?? 0;
    }

    private entityMovementMinimum(mode: MotiveModes): number {
        return this.entityMovementCapabilities()?.minimum[mode] ?? 0;
    }

    private async dispatchEntity(
        command: Readonly<{
            readonly type: 'set-airborne';
            readonly airborne: boolean | null;
        }> | Readonly<{
            readonly type: 'set-movement';
            readonly movement: NonMekMovementDeclaration | null;
        }> | Readonly<{
            readonly type: 'set-cover';
            readonly cover: UnitCover | null;
        }> | Readonly<{
            readonly type: 'set-spotting';
            readonly spotting: SpottingMode;
        }> | Readonly<{
            readonly type: 'end-phase';
        }> | Readonly<{
            readonly type: 'end-turn';
            readonly policy: 'automatic' | 'manual';
        }>,
    ): Promise<boolean> {
        const member = this.member();
        const snapshot = this.entitySnapshot();
        if (!member || !snapshot) return false;
        try {
            const result = await member.force.dispatchUnitCommand(member.id, {
                ...command,
            });
            if (!result.accepted) {
                this.toastService.showToast('This force is read-only.', 'error');
            }
            return result.accepted;
        } catch (error) {
            this.toastService.showToast(
                `Turn action failed: ${error instanceof Error ? error.message : 'unexpected error'}`,
                'error',
            );
            return false;
        }
    }

    private confirmForceBoundary(message: string, title: string): Promise<boolean> {
        const operation = () => this.dialogs.requestConfirmation(message, title, 'info');
        const instanceId = this.member()?.id;
        return !this.turnTrackerUsesManagedOverlay() || !instanceId
            ? operation()
            : runWithTurnSummaryCloseBlocked(this.overlayManager, instanceId, operation);
    }

    private async runForceBoundary(
        action: 'end phase' | 'end turn',
        operation: () => Promise<CBTForceEndTurnAllResult>,
    ): Promise<void> {
        const label = action[0]!.toUpperCase() + action.slice(1);
        try {
            const result = await operation();
            if (result.accepted) return;
            const failures = result.results
                .filter(row => !row.accepted)
                .map(row => `${row.instanceId}: ${(row.reason ?? 'command rejected')
                    .replaceAll('_', ' ')
                    .toLowerCase()}`);
            const detail = failures.length > 0
                ? failures.join('; ')
                : 'the force owner rejected the command';
            this.toastService.showToast(
                result.changed
                    ? `${label} completed only partially: ${detail}.`
                    : `Could not ${action} for all units: ${detail}.`,
                'error',
            );
        } catch (error) {
            this.toastService.showToast(
                `Could not ${action} for all units: ${error instanceof Error
                    ? error.message
                    : 'unexpected error'}.`,
                'error',
            );
        }
    }

    private buildModifierTooltip(
        title: string,
        entries: readonly UnitModifierBreakdownEntry[],
        total: UnitModifierTotal,
    ): TooltipLine[] {
        return [
            { value: title, isHeader: true },
            ...(entries.length > 0
                ? orderedModifierTooltipLines(entries, entry => this.formatModifierTotal(entry))
                : [{ label: 'No active modifiers', value: '+0' }]),
            { isBreak: true },
            { label: 'Total', value: this.formatModifierTotal(total) },
        ];
    }

    private formatModifierTotal(total: UnitModifierTotal): string {
        const value = this.formatModifier(total.modifier);
        const label = total.alternateModifierLabel ? ` ${total.alternateModifierLabel}` : '';
        return total.alternateModifier !== undefined && total.alternateModifier !== total.modifier
            ? `${value} (${this.formatModifier(total.alternateModifier)}${label})`
            : value;
    }

    private formatModifier(value: number): string {
        return value >= 0 ? `+${value}` : `${value}`;
    }

    protected abstract turnTrackerUsesManagedOverlay(): boolean;
}
