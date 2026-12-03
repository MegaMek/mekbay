// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { AutomationMode } from '../../models/options.model';
import { cbtUnitCheckPresentation } from '../../models/cbt-unit-check-presentation';
import {
    hasMekRuntime,
    hasNonMekRuntime,
    type CBTMekUnitSnapshot,
    type CBTNonMekUnitSnapshot,
    type CBTUnitSnapshot,
} from '../../models/cbt-unit-snapshot';
import { activeCrewController } from '../../models/crew-member.model';
import { getMekLocationLabel } from '../../models/entity/types';
import { isAeroEntity } from '../../models/entity/utils/entity-type-guards';
import { projectAeroRuntimeRules } from '../../models/rules/aero-runtime-rules';
import { projectAeroHeatAutomationChecks } from '../../models/runtime/aero-heat-automation-rules';
import { endTurnHeat, endTurnHeatStep } from '../../models/runtime/end-turn-heat-selection';
import { MEK_TORSO_CRIPPLING_RULE_CHECK_KEY } from '../../models/runtime/mek-destruction-state-v2';
import {
    crewPositionLabel,
    dueConsciousnessRecoveryTarget,
    heatAmmoExplosionCandidates,
    mekHeatAutomationChecks,
    orderedCrewPositions,
} from '../../models/runtime/mek-automation-rules';
import { projectMekLifeSupportPilotDamage } from '../../models/runtime/mek-life-support';
import {
    mekAutomaticFallReasonV2,
    type MekAutomaticFallV2,
    type MekPilotCheckV2,
} from '../../models/runtime/mek-movement-psr-v2';
import { projectNonMekEndTurnHeat } from '../../models/runtime/non-mek-unit-instance';
import { actionableMekPilotChecks } from '../page-viewer/overlay/page-turn-summary.util';
import type { TooltipLine } from '../tooltip/tooltip.component';

export type RuntimeUnitNotificationKind =
    | 'fall'
    | 'crippling'
    | 'psr'
    | 'critical-chance'
    | 'critical-hit'
    | 'unit-check';

export interface RuntimeUnitNotificationEvent {
    readonly kind: RuntimeUnitNotificationKind;
    readonly count: number;
    readonly tooltip: readonly TooltipLine[];
}

/** Detached notification facts shared by the sheet overlay and force unit card. */
export interface RuntimeUnitNotificationSnapshot {
    readonly pendingEvents: readonly RuntimeUnitNotificationEvent[];
    readonly automaticFallTooltip: readonly TooltipLine[] | null;
}

export interface RuntimeUnitNotificationOptions {
    /** `no` suppresses boundary resolution, never the informational PSR badge. */
    readonly pilotSkillCheck: AutomationMode;
    readonly pilotHitsAndConsciousnessCheck: AutomationMode;
    readonly heatAndDissipationResolution?: AutomationMode;
    readonly heatEffectsCheck?: AutomationMode;
}

/**
 * Projects the actionable phase work from the same end-phase preview consumed
 * by direct automation. Pending combat deliberately has no live PSR rows until
 * that preview, so reading only the current query loses exactly the work that
 * a cancelled End Phase must advertise.
 */
export function projectRuntimeUnitNotifications(
    snapshot: CBTUnitSnapshot | null | undefined,
    options: RuntimeUnitNotificationOptions,
): RuntimeUnitNotificationSnapshot | null {
    if (!snapshot) return null;
    return hasMekRuntime(snapshot)
        ? projectMekNotifications(snapshot, options)
        : hasNonMekRuntime(snapshot)
            ? projectNonMekNotifications(snapshot, options)
            : null;
}

function projectMekNotifications(
    snapshot: CBTMekUnitSnapshot,
    options: RuntimeUnitNotificationOptions,
): RuntimeUnitNotificationSnapshot {
    const preview = snapshot.query.hasPendingPhaseChanges()
        ? snapshot.query.previewEndPhase()
        : null;
    const previewed = preview?.accepted === true && preview.state !== null;
    const phaseState = previewed ? preview!.state! : snapshot.state;
    const movementState = phaseState.movementPsr;
    const pilotChecks = previewed ? snapshot.query.previewEndPhasePilotChecks() : snapshot.query.mekPilotChecks();
    const pendingEvents: RuntimeUnitNotificationEvent[] = [];

    const pendingFall = snapshot.state.turn.pendingFallConsequences;
    if (pendingFall) {
        pendingEvents.push(Object.freeze({
            kind: 'fall',
            count: 1,
            tooltip: Object.freeze([Object.freeze({
                label: 'Fall damage',
                value: `${pendingFall.totalDamage} damage pending`,
            })]),
        }));
    }

    if (snapshot.state.turn.weaponAttack && !snapshot.state.turn.pendingCriticalEvents?.length) {
        pendingEvents.push({ kind: 'critical-hit', count: 1, tooltip: [{ label: 'Weapon damage', value: 'Continue resolving this attack' }] });
    }
    for (const critical of snapshot.state.turn.pendingCriticalEvents ?? []) {
        const location = snapshot.index.locations.get(critical.locationId);
        const locationLabel = location
            ? getMekLocationLabel(location.code) ?? location.code
            : critical.locationId;
        if (critical.type === 'breach') {
            pendingEvents.push({ kind: 'critical-hit', count: 1,
                tooltip: [{ label: `Breach and Flooding: ${locationLabel}`, value: 'Review pending' }] });
            continue;
        }
        if (critical.type === 'explosion') {
            pendingEvents.push({ kind: 'critical-hit', count: 1,
                tooltip: [{ label: `Internal explosion: ${locationLabel}`, value: 'Resolve crew injury and damage checks' }] });
            continue;
        }
        pendingEvents.push(Object.freeze({
            kind: critical.type,
            count: critical.type === 'critical-hit' ? critical.remainingHits : 1,
            tooltip: Object.freeze([Object.freeze({
                label: `${critical.type === 'critical-hit' ? 'Critical Hit' : 'Critical Chance'}: ${locationLabel}`,
                value: critical.type === 'critical-hit'
                    ? `${critical.remainingHits} hit${critical.remainingHits === 1 ? '' : 's'} pending`
                    : critical.roll === undefined ? 'Roll pending' : criticalChanceStatus(critical.result),
            })]),
        }));
    }

    const recoveries = options.pilotHitsAndConsciousnessCheck === 'no'
        ? []
        : dueCrewRecoveries(snapshot);
    if (recoveries.length > 0) {
        pendingEvents.push(Object.freeze({
            kind: 'unit-check',
            count: recoveries.length,
            tooltip: Object.freeze(recoveries),
        }));
    }

    const automaticFall = movementState.automaticFalls.length > 0;
    const movement = snapshot.query.mekMovementPsr();
    const pilotCanControl = activeCrewController(snapshot, 'piloting') !== null
        || movement.kind === 'supported' && movement.controlledByDrone;
    const pendingChecks = pilotChecks.filter(check => check.status === 'pending');
    const actionableChecks = actionableMekPilotChecks(pendingChecks, automaticFall);
    const actionableCheckIds = new Set(actionableChecks.map(check => check.checkId));
    const automaticallyFallingChecks = pendingChecks.filter(check =>
        check.source.triggerKind !== 'get-up'
        && (pilotCheckAutomaticallyFails(snapshot, check, pilotCanControl)
            || !actionableCheckIds.has(check.checkId)));
    const checks = actionableChecks.filter(check =>
        !pilotCheckAutomaticallyFails(snapshot, check, pilotCanControl));
    const torsoCheck = phaseState.ruleChecks.get(MEK_TORSO_CRIPPLING_RULE_CHECK_KEY);
    const ruleCheckIsAutomatic = !pilotCanControl
        || snapshot.query.hasCondition('shutdown');
    if (torsoCheck?.status === 'pending' && !ruleCheckIsAutomatic) {
        pendingEvents.push(Object.freeze({
            kind: 'crippling',
            count: 1,
            tooltip: Object.freeze([Object.freeze({
                label: 'Crippling destruction',
                value: movement.kind === 'supported'
                    ? `Target ${movement.pilotingTargetNumber}+`
                    : 'Pending',
            })]),
        }));
    }
    if (checks.length > 0) {
        pendingEvents.push(Object.freeze({
            kind: 'psr',
            count: checks.length,
            tooltip: Object.freeze(checks.map(check => Object.freeze({
                label: check.reason,
                value: `Target ${check.targetNumber}+`,
            }))),
        }));
    }

    const endTurnChecks = projectMekEndTurnChecks(snapshot, options);
    if (endTurnChecks.length > 0) {
        pendingEvents.push(Object.freeze({
            kind: 'unit-check',
            count: endTurnChecks.length,
            tooltip: Object.freeze(endTurnChecks),
        }));
    }

    return Object.freeze({
        pendingEvents: Object.freeze(pendingEvents),
        automaticFallTooltip: pendingFall
            ? null
            : automaticPilotFailureTooltip(automaticallyFallingChecks)
                ?? automaticFallTooltip(movementState.automaticFalls),
    });
}

function criticalChanceStatus(result: 'none' | 'blown-off' | 1 | 2 | 3 | 4): string {
    if (result === 'none') return 'No criticals';
    if (result === 'blown-off') return 'Blown off';
    return `${result} critical hit${result === 1 ? '' : 's'}`;
}

function projectMekEndTurnChecks(
    snapshot: CBTMekUnitSnapshot,
    options: RuntimeUnitNotificationOptions,
): readonly TooltipLine[] {
    if (snapshot.state.turn.endTurnCheckpoint !== 'phase-ended'
        || options.heatEffectsCheck === 'no') return Object.freeze([]);
    const projection = snapshot.query.heatProjection();
    const heat = endTurnHeat(endTurnHeatStep(options.heatAndDissipationResolution ?? 'yes', true), snapshot.state.heat,
        projection.kind === 'supported' ? projection.projection.projected : snapshot.state.heat.current);
    const rows: TooltipLine[] = mekHeatAutomationChecks({
        heat,
        shutdown: snapshot.query.hasCondition('shutdown'),
        activeController: activeCrewController(snapshot, 'piloting') !== null,
        hasExplosiveAmmo: heatAmmoExplosionCandidates(snapshot).length > 0,
        riscHeatSinkOverrideKit: snapshot.entity.hasRiscHeatSinkOverrideKit(),
    }).map(check => Object.freeze({
        label: check.kind === 'shutdown'
            ? 'Heat shutdown check'
            : check.kind === 'startup'
                ? 'Shutdown recovery check'
                : 'Heat ammunition explosion check',
        value: check.target === undefined ? 'Automatic' : `Target ${check.target}+`,
    }));
    if (options.pilotHitsAndConsciousnessCheck !== 'no') {
        const lifeSupport = projectMekLifeSupportPilotDamage(
            snapshot.entity,
            snapshot.index,
            snapshot.ruleset,
            snapshot.query,
            heat,
        );
        if (lifeSupport.heatHits > 0) rows.push(Object.freeze({
            label: 'Life Support heat damage',
            value: `${lifeSupport.heatHits} pilot hit${lifeSupport.heatHits === 1 ? '' : 's'}`,
        }));
        if (lifeSupport.oxygenHits > 0) rows.push(Object.freeze({
            label: 'Life Support drowning',
            value: `${lifeSupport.oxygenHits} pilot hit${lifeSupport.oxygenHits === 1 ? '' : 's'}`,
        }));
    }
    return Object.freeze(rows);
}

function projectNonMekNotifications(
    snapshot: CBTNonMekUnitSnapshot,
    options: RuntimeUnitNotificationOptions,
): RuntimeUnitNotificationSnapshot {
    const events: RuntimeUnitNotificationEvent[] = [];
    const recoveries = options.pilotHitsAndConsciousnessCheck === 'no'
        ? []
        : dueCrewRecoveries(snapshot);
    const controlRecovery = snapshot.state.turn.controlRecovery;
    const controlDue = controlRecovery !== undefined
        && controlRecovery.readyTurn <= snapshot.state.turn.turnCounter
        && snapshot.query.hasCondition('out-of-control')
        && (controlRecovery.cause === 'heat-random-movement'
            ? options.heatEffectsCheck !== 'no'
            : options.pilotHitsAndConsciousnessCheck !== 'no');
    const tooltip: TooltipLine[] = [
        ...recoveries,
        ...(controlDue ? [Object.freeze({
            label: controlRecovery.cause === 'heat-random-movement'
                ? 'Heat control recovery'
                : 'Control recovery',
            value: 'Pending',
        })] : []),
    ];
    if (tooltip.length > 0) {
        events.push(Object.freeze({
            kind: 'unit-check',
            count: tooltip.length,
            tooltip: Object.freeze(tooltip),
        }));
    }
    const endTurnChecks = projectAeroEndTurnChecks(snapshot, options);
    if (endTurnChecks.length > 0) {
        events.push(Object.freeze({
            kind: 'unit-check',
            count: endTurnChecks.length,
            tooltip: endTurnChecks,
        }));
    }
    return Object.freeze({
        pendingEvents: Object.freeze(events),
        automaticFallTooltip: null,
    });
}

function projectAeroEndTurnChecks(
    snapshot: CBTNonMekUnitSnapshot,
    options: RuntimeUnitNotificationOptions,
): readonly TooltipLine[] {
    if (snapshot.state.turn.endTurnCheckpoint !== 'phase-ended'
        || options.heatEffectsCheck === 'no'
        || !isAeroEntity(snapshot.entity)) return Object.freeze([]);
    const heatProjection = projectNonMekEndTurnHeat(
        snapshot.entity,
        snapshot.index,
        snapshot.state,
        snapshot.ruleset,
    );
    if (!heatProjection) return Object.freeze([]);
    const heat = endTurnHeat(endTurnHeatStep(options.heatAndDissipationResolution ?? 'yes', true), snapshot.state.heat,
        heatProjection.calculated);
    const state = heat === snapshot.state.heat.current
        ? snapshot.state
        : Object.freeze({
            ...snapshot.state,
            heat: Object.freeze({ ...snapshot.state.heat, current: heat }),
        });
    const rules = projectAeroRuntimeRules(
        snapshot.entity,
        snapshot.index,
        state,
        snapshot.ruleset,
    );
    if (!rules.heat.tracked) return Object.freeze([]);
    const hadHeatControlEffect = snapshot.state.turn.controlRecovery?.cause
        === 'heat-random-movement'
        && snapshot.query.hasCondition('out-of-control')
        && snapshot.query.hasCondition('random-movement');
    const checks = projectAeroHeatAutomationChecks({
        effects: rules.heat.effects,
        shutdown: snapshot.query.hasCondition('shutdown'),
        activeController: activeCrewController(snapshot, 'aeroPiloting') !== null,
        hasExplosiveAmmo: heatAmmoExplosionCandidates(snapshot).length > 0,
        hadHeatControlEffect,
    }).filter(check => check.kind !== 'pilot-damage'
        || options.pilotHitsAndConsciousnessCheck !== 'no');
    return Object.freeze(checks.map(check => {
        const presentation = cbtUnitCheckPresentation(check.kind, {
            targetNumber: check.target,
            heat,
            ...(check.kind === 'pilot-damage' ? { hits: 1 } : {}),
        });
        return Object.freeze({
            label: presentation.label,
            value: check.automaticOutcome === undefined
                ? `Target ${check.target}+`
                : 'Automatic',
        });
    }));
}

function dueCrewRecoveries(snapshot: CBTUnitSnapshot): readonly TooltipLine[] {
    return Object.freeze(orderedCrewPositions(snapshot).flatMap(position => {
        const target = dueConsciousnessRecoveryTarget(
            snapshot.query.crewState(position.id),
            snapshot.state.turn.turnCounter,
        );
        return target === undefined ? [] : [Object.freeze({
            label: `${crewPositionLabel(snapshot, position.id)}: Consciousness recovery`,
            value: `Target ${target}+`,
        })];
    }));
}

function pilotCheckAutomaticallyFails(
    snapshot: CBTMekUnitSnapshot,
    check: MekPilotCheckV2,
    pilotCanControl: boolean,
): boolean {
    return !pilotCanControl
        || snapshot.query.hasCondition('shutdown')
            && check.source.triggerKind !== 'shutdown';
}

function automaticPilotFailureTooltip(
    checks: readonly MekPilotCheckV2[],
): readonly TooltipLine[] | null {
    if (checks.length === 0) return null;
    return Object.freeze(checks.map(check => Object.freeze({
        label: check.reason,
        value: 'Automatic fall',
    })));
}

function automaticFallTooltip(
    falls: readonly MekAutomaticFallV2[],
): readonly TooltipLine[] | null {
    if (falls.length === 0) return null;
    return Object.freeze(falls.map(fall => Object.freeze({
        label: 'Automatic fall',
        value: mekAutomaticFallReasonV2(fall.triggerKind),
    })));
}
