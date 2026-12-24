// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { inject,Injectable,Injector } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
MekCriticalChanceDialogComponent,
type MekCriticalChanceDialogData,
} from '../components/page-viewer/mek-critical-chance-dialog.component';
import {
MekCriticalSlotRollDialogComponent,
criticalHitEffects,
mekCriticalSlotRollDialogData,
type MekCriticalSlotRollDialogResult,
} from '../components/page-viewer/mek-critical-slot-roll-dialog.component';
import type { MekDamageGroup, MekPendingWeaponAttack, MekWeaponHit } from '../models/runtime/mek-weapon-damage';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import { prototypeCaseFails } from '../models/case-equipment.model';

import type { AutomationCheck,AutomationCheckResolution } from '../models/automation-check.model';
import type { AutomationReviewEvent } from '../models/automation-review.model';
import type { CBTForce } from '../models/cbt-force.model';
import type { CBTForceUnitCommandDispatch,CBTForceUnitCommandResult } from '../models/cbt-force.types';
import {
cbtUnitCheckAutomaticEffect,
cbtUnitCheckAutomaticMessage,
cbtUnitCheckPresentation,
cbtUnitCheckReviewDescription,
} from '../models/cbt-unit-check-presentation';
import { hasMekRuntime,type CBTUnitSnapshot } from '../models/cbt-unit-snapshot';
import { structureConstructionKind } from '../models/construction-equipment.model';
import { activeCrewController } from '../models/crew-member.model';
import type { MekEntity } from '../models/entity/entities/mek/mek-entity';
import type { ComponentId,CrewPositionId,LocationId } from '../models/entity/entity-identifiers';
import { getMekLocationLabel,getTopologyFor,MEK_TORSO_LOCATIONS,type ArmorType } from '../models/entity/types';
import { modularArmorAt, rollFloatingMekHitLocation, struckArmorFace } from '../models/runtime/attack-hit-location';
import { gameRulesFor } from '../models/rules/game-rules';
import {
heatAmmoExplosionCandidates,
mekHeatAutomationChecks,
orderedCrewPositions,
riscOverrideKitMalfunction,
roll2D6,
rollD6,
twoD6Total,
} from '../models/runtime/mek-automation-rules';
import {
diceForSlotIndex,
HARDENED_CRITICAL_MODIFIER,
mekCriticalChanceTotal,
resolveMekCriticalChance,
rollMekCriticalSlot,
mekCriticalHitApplies,
type MekCriticalChanceModifier,
type MekCriticalChanceResult,
type MekCriticalRollPlanV2,
type MekEquipmentExplosionPlanV2,
mekExplosionProtectionBadge,
type MekInstalledExplosionProtection,
} from '../models/runtime/mek-critical-hit-v2';
import {
MEK_TORSO_CRIPPLING_RULE_CHECK_KEY,
type MekRuleCheckTokenV2,
} from '../models/runtime/mek-destruction-state-v2';
import {
resolveMekFallDamage,
resolveMekFallOrientation,
resolveMekStructureDamage,
compositeStructurePipCarries,
} from '../models/runtime/mek-fall-rules';
import { mekHeadHitPilotHits, projectMekLifeSupportPilotDamage } from '../models/runtime/mek-life-support';
import type { MekRuntimeIndex } from '../models/runtime/mek-runtime-index';
import { resolveMekUnitWaterState } from '../models/runtime/mek-targeting-rules';
import {
consumeMekCriticalHit,
type MekPendingCriticalChanceResultV2,
type MekPendingCriticalChanceV2,
type MekPendingCriticalEventV2,
type MekPendingCriticalHitV2,
type MekPendingExplosionV2,
type MekPendingBreachV2,
type MekPendingFallConsequencesV2,
type MekHeatAmmoProgress,
} from '../models/runtime/mek-turn-state-v2';
import type { MekUnitRuntimeState } from '../models/runtime/runtime-state';
import type { MekUnitQueryPort } from '../models/runtime/unit-instance';
import { mekHitLocationTable } from '../utils/record-sheet-reference-table';
import {
    ABLATION_CRITICAL_MODIFIER,
    armorForCriticalCheck,
    armorPiercingCheckModifiers,
    armorPiercingCheckPassesDestroyedLocation,
    ignoresSpecialArmor,
    FALL_DAMAGE,
    resolveArmorDamage,
    rifleHitDamage,
    swarmCriticalModifier,
} from '../models/rules/armor-damage-rules';
import { uuidv4 } from '../utils/uuid.util';
import type { SwarmShakeOffCause } from '../models/rules/anti-mek-attack-rules';
import { loadSwarmService } from './swarm-service-loader';
import { DialogsService } from './dialogs.service';
import {
automationCheckBatchIsFullyAutomatic,
automationCheckEvidenceDice,
CBTAutomationCheckService,
resolveAutomationChecksAutomatically,
} from './cbt-automation-check.service';
import { CBTAutomationToastService } from './cbt-automation-toast.service';
import { CBTAutomationService } from './cbt-automation.service';
import { explosionBaseDamage, reviewInternalExplosion } from './internal-explosion-review';
import {
CBTCrewHitAutomationService,
type PreparedCrewRecovery,
type ResolvedCrewHits,
type StagedCrewRecovery,
} from './cbt-crew-hit-automation.service';
import { directAutomationSubject } from './direct-automation-subject';
import {
EndTurnHeatAutomationService,
stagedEndTurnHeatChecks,
type EndTurnHeatAdapter,
type PreparedEndTurnHeatEffects,
type RolledHeatCheck,
type StagedEndTurnHeat,
} from './end-turn-heat-automation.service';
import { MekFallingAutomationService } from './mek-falling-automation.service';
import { OptionsService } from './options.service';
import type { Toast } from './toast.service';

type MekSnapshot = Omit<CBTUnitSnapshot, 'entity' | 'index' | 'state' | 'query'> & Readonly<{
    entity: MekEntity;
    index: MekRuntimeIndex;
    state: MekUnitRuntimeState;
    query: MekUnitQueryPort;
}>;

export interface PreparedDirectMekAutomationCommand {
    readonly command: CBTUnitCommand;
    readonly crewHits?: readonly ResolvedCrewHits[];
    readonly cancelled?: true;
    readonly heatEffects?: PreparedEndTurnHeatEffects<StagedMekHeatEffects>;
    readonly phaseBoundary?: PreparedMekPhaseBoundary;
    readonly pilotCheckFall?: PreparedMekFall;
    /** The roll shook the swarming infantry off with the 'Mech's jump. */
    readonly shookOffSwarm?: true;
}



export interface DirectMekEndTurnAutomationRequest {
    readonly instanceId: string;
    readonly command: Extract<CBTUnitCommand, { readonly type: 'end-turn' }>;
}

export interface DirectMekEndPhaseAutomationRequest {
    readonly instanceId: string;
    readonly command: Extract<CBTUnitCommand, { readonly type: 'end-phase' }>;
}

export interface PreparedDirectMekEndPhaseAutomation {
    readonly instanceId: string;
    readonly prepared: PreparedDirectMekAutomationCommand;
}

export interface PreparedDirectMekEndTurnAutomation {
    readonly instanceId: string;
    readonly prepared: PreparedDirectMekAutomationCommand;
}

export interface DirectMekAutomationReviewOptions {
    readonly interactive?: boolean;
    readonly phaseWork?: 'all' | 'unit-checks' | 'pilot-checks';
}

interface DirectCriticalChanceContext {
    /** Modifiers from the type of hit and the armor protecting the struck facing. */
    readonly causeModifiers?: readonly Readonly<{ label: string; value: number }>[];
    /** Internal-explosion protection carried into the resulting critical sequence. */
    readonly explosionProtection?: MekInstalledExplosionProtection;
    /** A hit that consumed this location's last structure pip. */
    readonly locationDestroyed?: boolean;
}

interface StagedMekHeatEffects extends StagedEndTurnHeat {
    readonly heatLifeHits: number;
    readonly drowningHits: number;
}

interface AppliedMekLifeSupportDamage {
    readonly kind: 'life-support-damage' | 'life-support-drowning';
    readonly hits: number;
}

interface StagedMekPilotCheck {
    readonly checkId: string;
    readonly reason: string;
    readonly targetNumber: number;
    readonly triggerKind: string;
    /** Rolled at once (see `MekPilotCheckRecordV2.immediate`): the boundary never skips it. */
    readonly immediate: boolean;
}

interface PreparedMekPilotCheck extends StagedMekPilotCheck {
    readonly dice: readonly [number, number];
    readonly total: number;
    readonly failed: boolean;
    readonly automaticFailure?: boolean;
}

interface StagedMekRuleCheck {
    readonly eventId: string;
    readonly token: MekRuleCheckTokenV2;
    readonly targetNumber: number;
}

interface PreparedMekRuleCheck extends StagedMekRuleCheck {
    readonly dice: readonly [number, number];
    readonly total: number;
    readonly outcome: 'success' | 'failed';
}

interface PreparedMekFall {
    readonly eventId: string;
    readonly accepted: boolean;
    readonly ruleset: MekSnapshot['ruleset'];
    readonly damage: ReturnType<typeof resolveMekFallDamage>;
    readonly orientation: ReturnType<typeof resolveMekFallOrientation>;
    readonly noticeRoll?: number;
    readonly locations: readonly MekDamageGroup[];
    readonly applyPilotHits: boolean;
    readonly forceSeatbeltFailure: boolean;
    readonly interactive: boolean;
    /** Eligible crew positions; targets and rolls use the post-fall runtime. */
    readonly seatbelts: readonly Readonly<{
        positionId: CrewPositionId;
    }>[];
}

interface StagedMekPhaseBoundaryReview {
    readonly snapshot: MekSnapshot;
    readonly command: Extract<CBTUnitCommand, { readonly type: 'end-phase' }>;
    readonly checks: readonly StagedMekPilotCheck[];
    readonly ruleCheck: StagedMekRuleCheck | null;
    readonly hadAutomaticFall: boolean;
    /** The phase's single fall is then the 2-level, rear-arc missed death from above fall. */
    readonly missedDeathFromAbove: boolean;
    readonly recoveries: readonly StagedCrewRecovery[];
}

interface PreparedMekPhaseBoundary {
    readonly work: 'all' | 'unit-checks' | 'pilot-checks';
    readonly checks: readonly PreparedMekPilotCheck[];
    readonly ruleCheck: PreparedMekRuleCheck | null;
    readonly acceptedCheckIds: ReadonlySet<string>;
    readonly hadAutomaticFall: boolean;
    readonly fall: PreparedMekFall | null;
    readonly recoveries: readonly PreparedCrewRecovery[];
    /** The first reduction deliberately leaves phase movement state open. */
    readonly needsSettlement: boolean;
}

/**
 * Coordinates user-selected automations around the direct Entity + runtime owner.
 * Rules remain pure or reducer-owned; this service only rolls, reviews, and emits typed commands.
 */
@Injectable({ providedIn: 'root' })
export class DirectMekAutomationService {
    private readonly automation = inject(CBTAutomationService);
    private readonly automationChecks = inject(CBTAutomationCheckService);
    private readonly automationToasts = inject(CBTAutomationToastService);
    private readonly crewHitAutomation = inject(CBTCrewHitAutomationService);
    private readonly fallingAutomation = inject(MekFallingAutomationService);
    private readonly options = inject(OptionsService);
    private readonly injector = inject(Injector);
    private readonly dialogs = inject(DialogsService);
    private readonly resolvingCriticalEvents = new WeakMap<CBTForce, Map<string, boolean>>();
    private readonly endTurnHeat = inject(EndTurnHeatAutomationService);
    private readonly endTurnHeatAdapter: EndTurnHeatAdapter<MekSnapshot, StagedMekHeatEffects> = {
        snapshot: (force, instanceId) => this.snapshot(force, instanceId),
        projectHeat: snapshot => {
            const result = snapshot.query.heatProjection();
            if (result.kind !== 'supported') return null;
            const projection = result.projection;
            return {
                current: projection.current,
                projected: projection.projected,
                sources: projection.sources,
                dissipationBalance: projection.dissipationBalance,
                consumedDissipation: projection.dissipated,
            };
        },
        stage: (snapshot, heat) => this.stageMekHeatEffects(snapshot, heat),
        extraPilotHitDescriptions: lifeSupportReviewDescriptions,
        applyEffects: (force, instanceId, prepared, dispatch) =>
            this.applyMekHeatEffects(force, instanceId, prepared, dispatch),
    };

    async prepareCommand(
        force: CBTForce,
        instanceId: string,
        command: CBTUnitCommand,
    ): Promise<PreparedDirectMekAutomationCommand> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return Object.freeze({ command });
        // A sheet damage entry is one hit, even when its armor overflow is marked separately.
        // Save the injury with the damage so closing a review can't lose it (TW p.41, Core p.117).
        if ((command.type === 'damage-armor' || command.type === 'damage-internal' && !command.armorDamagedBySameHit)
            && !command.attackStep && this.options.cbtAutomationMode('pilotHitsAndConsciousnessCheck') !== 'no') {
            const locationId = command.type === 'damage-armor'
                ? snapshot.index.armorFaces.get(command.faceId)?.locationId : command.locationId;
            if (locationId && snapshot.index.locations.get(locationId)?.code === 'HD') {
                const headHits = mekHeadHitPilotHits(snapshot.entity);
                if (headHits) command = { ...command, attackStep: { next: { target: command.target, hits: [], headHits } } };
            }
        }
        if (command.type === 'damage-internal') {
            if (!snapshot.index.locations.has(command.locationId) || !Number.isSafeInteger(command.amount) || command.amount <= 0
                || command.amount > snapshot.query.remainingInternal(command.locationId, 'preview')) return { command };
            const remaining = snapshot.query.remainingInternal(command.locationId, command.target === 'pending' ? 'preview' : 'committed');
            const criticalChance = this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no' ? undefined
                : this.createCriticalChance(snapshot, command.locationId, command.target, { locationDestroyed: remaining === command.amount });
            const breach = command.armorDamagedBySameHit ? undefined : this.prepareBreach(snapshot, command.locationId, command.target);
            return { command: { ...command, ...(criticalChance && { criticalChance }), ...(breach && { breach }) } };
        }
        if (command.type === 'set-crew-state') {
            return this.crewHitAutomation.prepareCrewEdit(snapshot, command);
        }
        if (command.type === 'end-turn') {
            const batch = await this.prepareEndTurnCommands(force, [{ instanceId, command }]);
            return batch?.[0]?.prepared
                ?? Object.freeze({ command, cancelled: true });
        }
        if (command.type === 'end-phase') {
            const batch = await this.prepareEndPhaseCommands(force, [{ instanceId, command }]);
            return batch?.[0]?.prepared
                ?? Object.freeze({ command, cancelled: true });
        }
        // A failed attempt to stand falls again and takes falling damage (TW p. 50; Core p. 51).
        if (command.type === 'resolve-mek-stand-attempt' && command.evidence !== undefined) {
            const movement = snapshot.query.mekMovementPsr();
            const dice = command.evidence.dice;
            const failed = movement.kind === 'supported' && movement.standing.requiresPilotCheck
                && dice.length === 2 && dice.every(die => Number.isSafeInteger(die) && die >= 1 && die <= 6)
                && twoD6Total(dice) < movement.standing.targetNumber - (command.carefulStand ? 2 : 0);
            if (!failed) return Object.freeze({ command });
            const fall = await this.prepareFall(snapshot, 'Getting up', true);
            return fall === null
                ? Object.freeze({ command, cancelled: true })
                : Object.freeze({ command, pilotCheckFall: fall });
        }
        // A swarmed 'Mech's jump is harder to shake magnetic claws off with (TW p. 222).
        if (command.type === 'declare-mek-movement' && command.declaration.mode === 'jump'
            && snapshot.query.hasCondition('swarmed')) {
            const member = force.getCBTMembers().find(candidate => candidate.id === instanceId);
            const claws = member !== undefined && (await loadSwarmService(this.injector)).removalModifier(member) > 0;
            return Object.freeze({
                command: claws ? { ...command, swarmerMagneticClaws: true as const } : command,
            });
        }
        if (command.type === 'set-condition' && command.condition === 'prone' && command.active
            && snapshot.query.hasCondition('swarmed') && !snapshot.query.hasCondition('prone')
            && this.options.cbtAutomationMode('pilotSkillCheck') !== 'no') {
            return this.prepareDropProne(force, snapshot, command);
        }
        if (command.type === 'resolve-mek-pilot-check') {
            const check = snapshot.query.mekPilotChecks()
                .find(candidate => candidate.checkId === command.checkId);
            const rolled = check?.status === 'pending'
                && command.evidence.dice.length === 2
                && command.evidence.dice.every(die => Number.isSafeInteger(die) && die >= 1 && die <= 6);
            const failed = rolled && twoD6Total(command.evidence.dice) < check.targetNumber;
            // Shaking swarming infantry off with a jump: failing leaves it on and the 'Mech standing (TW p. 222).
            if (check?.source.triggerKind === SHAKE_OFF_JUMP) {
                return Object.freeze({
                    command, ...(rolled && !failed ? { shookOffSwarm: true as const } : {}),
                });
            }
            if (!failed || (snapshot.query.hasCondition('prone') && !thrashFailureFalls(check.source.triggerKind))) {
                return Object.freeze({ command });
            }
            const fall = await this.prepareFall(snapshot, check.reason, true, false, false, false,
                check.source.triggerKind === 'jump-into-water');
            return fall === null
                ? Object.freeze({ command, cancelled: true })
                : Object.freeze({ command, pilotCheckFall: fall });
        }
        const slot = command.type === 'hit-critical' && command.hits === 1
            ? snapshot.index.slots.get(command.slotId) : undefined;
        const roll: CBTUnitCommand = slot && command.type === 'hit-critical'
            ? {
                type: 'apply-mek-critical-roll' as const,
                locationId: slot.locationId,
                results: diceForSlotIndex(snapshot.index.locations.get(slot.locationId)!.code, slot.slotIndex),
                target: command.target,
            }
            : command;
        if (roll.type !== 'apply-mek-critical-roll') return { command };

        const { plan, hotLoadExplosion, prototypeCaseRoll } = rolledExplosionPlan(snapshot, roll);
        // A sheet edit must never land on a different slot through critical transfer.
        if (plan.kind !== 'applied' || (slot && plan.slotId !== slot.id)) return { command };
        const explosion = plan.explosion ?? plan.pendingExplosion;
        if (!explosion) return { command };

        const pending = snapshot.state.turn.pendingCriticalEvents?.[0];
        const manual = !!slot || (pending?.type === 'critical-hit' && pending.manual === true
            && pending.eventId === roll.pendingHit?.eventId);
        const reviewId = uuidv4();
        const location = getMekLocationLabel(plan.targetLocationCode) ?? plan.targetLocationCode;
        const event: AutomationReviewEvent = {
            id: `explosion:${reviewId}`,
            subject: this.subject(snapshot),
            event: `${explosion.equipment} · ${location}`,
            description: mekExplosionDescription(snapshot, explosion)
                + (hotLoadExplosion ? ` Hot-load check: ${hotLoadExplosion.dice.join(' + ')}.` : '')
                + prototypeCaseDescription(prototypeCaseRoll)
                + (plan.pendingExplosion ? ' Resolves at phase end only if the weapon is still charged.' : '')
                + (plan.pendingExplosion?.prototypeCaseRoll === null
                    ? ' CASE-P is checked then and fails on 1 or 2; the damage shown assumes it vents.' : ''),
            effects: mekExplosionEffects(explosion),
        };
        const applyExplosion = await reviewInternalExplosion(this.automation, event, manual);
        if (applyExplosion === null) {
            return Object.freeze({ command, cancelled: true });
        }
        return Object.freeze({
            command: {
                ...roll,
                applyExplosion,
                ...(applyExplosion && plan.explosion ? { explosionFollowUp: { eventId: reviewId,
                    checkCriticals: this.options.cbtAutomationMode('criticalHitChanceCheck') !== 'no' } } : {}),
                applyPilotHits: false,
                ...(hotLoadExplosion === undefined ? {} : { hotLoadExplosion }),
                ...(prototypeCaseRoll === undefined ? {} : { prototypeCaseRoll }),
            },
        });
    }

    /** Reviews the complete force-wide Mek end-turn plan before any turn is committed. */
    async prepareEndTurnCommands(
        force: CBTForce,
        requests: readonly DirectMekEndTurnAutomationRequest[],
        review: DirectMekAutomationReviewOptions = {},
    ): Promise<readonly PreparedDirectMekEndTurnAutomation[] | null> {
        const fresh = requests.filter(row => !this.snapshot(force, row.instanceId)?.state.turn.heatAmmo);
        const prepared = fresh.length ? await this.endTurnHeat.prepare(this.endTurnHeatAdapter, force, fresh, review.interactive) : [];
        return prepared && requests.map(row => prepared.find(result => result.instanceId === row.instanceId)
            ?? { instanceId: row.instanceId, prepared: { command: row.command } });
    }

    /** Commit all reviewed heat checks before a batch can pause on its first unit. */
    reviewedBatchHeat(snapshot: MekSnapshot, prepared: PreparedDirectMekAutomationCommand) {
        const effects = prepared.heatEffects;
        if (prepared.command.type !== 'end-turn' || !effects || (!effects.staged.checks.length && !mekLifeSupportHits(effects.staged))) return null;
        const heatAmmo = reviewedMekHeatEffects(effects);
        return { type: 'set-heat' as const, heat: this.endTurnHeat.reviewedHeat(snapshot, prepared.command, effects.staged.heat), heatAmmo };
    }

    /** Applies the reviewed heat/consequence chain before the turn reset. */
    async settleBeforeCommand(
        force: CBTForce,
        instanceId: string,
        prepared: PreparedDirectMekAutomationCommand,
        dispatch: CBTForceUnitCommandDispatch,
        appliedBatchHeat?: MekSnapshot,
    ): Promise<PreparedDirectMekAutomationCommand | null> {
        // Record the player's entire chance before asking about any other outstanding roll.
        if (prepared.command.type === 'queue-mek-critical-hits' || prepared.command.type === 'cancel-pending') return prepared;
        const resumedFall = await this.resumePendingFallConsequences(
            force,
            instanceId,
            dispatch,
        );
        if (resumedFall === false) return null;
        const phaseWork = prepared.phaseBoundary?.work;
        if (phaseWork !== 'unit-checks'
            && !await this.resumePendingCriticalEvents(force, instanceId, dispatch, false)) {
            return null;
        }
        if (prepared.command.type === 'end-phase' && prepared.phaseBoundary) {
            if (!await this.applyPhaseBoundary(
                force,
                instanceId,
                prepared.phaseBoundary,
                dispatch,
                resumedFall ?? undefined,
            )) return null;
            // A fall or other phase consequence can create a critical chain
            // after the opening drain. Never commit the phase over that work.
            if (phaseWork !== 'unit-checks'
                && !await this.resumePendingCriticalEvents(force, instanceId, dispatch, false)) {
                return null;
            }
            const settled = this.snapshot(force, instanceId);
            if (!settled) return null;
            return Object.freeze({
                ...prepared,
                command: Object.freeze({
                    ...prepared.command,
                }),
                phaseBoundary: undefined,
            });
        }
        if (appliedBatchHeat) {
            return this.endTurnHeat.settle(this.endTurnHeatAdapter, force, instanceId, prepared, dispatch, appliedBatchHeat);
        }
        const heatAmmo = this.snapshot(force, instanceId)?.state.turn.heatAmmo;
        if (prepared.command.type === 'end-turn' && heatAmmo) {
            if (heatAmmo.shutdown !== undefined && !await this.applyHeatShutdown(force, instanceId, heatAmmo.shutdown !== false, dispatch, false)) return null;
            if (heatAmmo.malfunction && await this.resolveOverrideKitMalfunction(force, instanceId, dispatch, false) === null) return null;
            if (heatAmmo.bin && await this.explodeAmmo(force, instanceId, heatAmmo.bin, dispatch) === null) return null;
            if ((heatAmmo.heatLifeHits || heatAmmo.drowningHits) && !await this.applyLifeSupportHits(force, instanceId,
                { heatLifeHits: heatAmmo.heatLifeHits ?? 0, drowningHits: heatAmmo.drowningHits ?? 0 }, dispatch)) return null;
            return { ...prepared, command: { ...prepared.command, policy: 'manual' } };
        }
        const receipt = reviewedMekHeatEffects(prepared.heatEffects);
        if (!receipt.malfunction && !receipt.bin && !(receipt.shutdown && this.snapshot(force, instanceId)?.ruleset === 'total-warfare')) {
            return this.endTurnHeat.settle(this.endTurnHeatAdapter, force, instanceId, prepared, dispatch);
        }
        // Save the accepted heat effects with the heat edit, before their first review can pause End Turn.
        return this.endTurnHeat.settle(this.endTurnHeatAdapter, force, instanceId, prepared, (command, automate) =>
            dispatch(command.type === 'set-heat' ? { ...command, heatAmmo: receipt } : command, automate));
    }

    async afterCommand(
        force: CBTForce,
        instanceId: string,
        before: CBTUnitSnapshot | null,
        prepared: PreparedDirectMekAutomationCommand,
        result: CBTForceUnitCommandResult,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        // The phase is over: its owed Core consciousness rolls come now, never from a mid-phase badge.
        if (result.accepted && prepared.command.type === 'end-phase'
            && !await this.rollDueConsciousness(force, instanceId, dispatch)) return false;
        if (!result.accepted || !result.changed) return true;
        if (before && prepared.crewHits) this.crewHitAutomation.showConsciousnessToasts(before, prepared.crewHits);
        const command = prepared.command;
        if (prepared.pilotCheckFall?.accepted
            && !await this.applyPreparedFall(
                force,
                instanceId,
                prepared.pilotCheckFall,
                dispatch,
            )) return false;
        // The swarming infantry comes off with a roll that shook it off, or with the 'Mech's fall (TW p. 222).
        const shakeOff = prepared.shookOffSwarm ? jumpShakeOff : prepared.pilotCheckFall ? fallShakeOff : null;
        if (shakeOff && !await this.releaseSwarm(force, instanceId, shakeOff, dispatch)) return false;
        // A swarmed 'Mech wading into Depth 2 or deeper water drowns the infantry (TW p. 222).
        const after = this.snapshot(force, instanceId);
        if (after && coverWaterDepth(after.query.turnState().cover) >= 2
            && coverWaterDepth(before?.state.turn.cover ?? null) < 2
            && !await this.releaseSwarm(force, instanceId, deepWaterShakeOff, dispatch)) return false;
        if (command.type === 'damage-internal') {
            if (command.criticalChance || command.breach || command.attackStep) return this.resumePendingCriticalEvents(force, instanceId, dispatch, false);
        } else if (command.type === 'damage-armor') {
            await this.resolveBreachOrFlood(force, instanceId, command, dispatch);
            if (command.attackStep) return this.resumePendingCriticalEvents(force, instanceId, dispatch, false);
        } else if (command.type === 'queue-mek-critical-hits'
            || (command.type === 'apply-mek-critical-roll' && command.explosionFollowUp)) {
            return this.resumePendingCriticalEvents(force, instanceId, dispatch, false);
        }
        return true;
    }

    /** Groups every Mek's boundary checks before the first phase is committed. */
    async prepareEndPhaseCommands(
        force: CBTForce,
        requests: readonly DirectMekEndPhaseAutomationRequest[],
        review: DirectMekAutomationReviewOptions = {},
    ): Promise<readonly PreparedDirectMekEndPhaseAutomation[] | null> {
        const phaseWork = review.phaseWork ?? 'all';
        const includeRecoveries = phaseWork !== 'pilot-checks';
        const includePilotChecks = phaseWork !== 'unit-checks';
        const pilotSkillMode = this.options.cbtAutomationMode('pilotSkillCheck');
        const rows = requests.map(request => {
            const snapshot = this.snapshot(force, request.instanceId);
            return Object.freeze({
                request,
                staged: snapshot ? this.stagePhaseBoundary(snapshot, request.command) : null,
            });
        });
        // `no` skips PSRs only at the phase boundary. Clicking their badge is an
        // explicit request to resolve them and therefore uses the manual workflow,
        // as does an immediate check, which the phase can never end without rolling.
        const manualPilotChecks = review.interactive === true || pilotSkillMode === 'no'
            && rows.some(row => row.staged?.checks.some(check => check.immediate) === true);
        const pilotChecksEnabled = pilotSkillMode !== 'no' || manualPilotChecks;
        // Origin/next resolves every eligible recovery before presenting PSRs.
        // Project that ordering during preflight so cancellation remains atomic.
        const recoveries = await this.crewHitAutomation.resolveRecoveries(
            includeRecoveries ? rows.flatMap(row => row.staged?.recoveries ?? []) : [],
            review.interactive,
        );
        if (recoveries === null) return null;

        const initiallyFailedGroups = new Set<string>();
        const automaticallyResolvedChecks: AutomationCheckResolution[] = [];
        const checkCandidates = includePilotChecks ? rows.flatMap(row => {
            const staged = row.staged;
            if (!staged) return [];
            const fallGroup = `fall:${row.request.instanceId}`;
            const rowInitiallyFailedGroups = new Set<string>();
            if (staged.hadAutomaticFall) {
                rowInitiallyFailedGroups.add(fallGroup);
                initiallyFailedGroups.add(fallGroup);
            }
            const recoveredPositions = new Set(staged.recoveries
                .filter(recovery => recoveries.get(recovery.eventId)?.recovered)
                .map(recovery => recovery.positionId));
            const movement = staged.snapshot.query.mekMovementPsr();
            const pilotCanControl = activeCrewController(staged.snapshot, 'piloting', recoveredPositions) !== null
                || movement.kind === 'supported' && movement.controlledByDrone;
            const result: AutomationCheck[] = [];
            if (staged.ruleCheck) result.push(Object.freeze({
                id: staged.ruleCheck.eventId,
                subject: this.subject(staged.snapshot),
                label: 'Crippling Destruction Check',
                description: 'Check whether the Mek becomes crippled.',
                failureOutcome: 'Mek becomes crippled',
                targetNumber: staged.ruleCheck.targetNumber,
                ...(!pilotCanControl
                    || staged.snapshot.query.hasCondition('shutdown')
                    ? { automaticOutcome: 'failed' as const }
                    : {}),
            }));
            result.push(...staged.checks.map(check => Object.freeze({
                id: check.checkId,
                subject: this.subject(staged.snapshot),
                label: 'Piloting Skill Check',
                description: check.reason,
                failureOutcome: check.triggerKind === SHAKE_OFF_JUMP ? 'Infantry holds on'
                    : thrashFailureFalls(check.triggerKind) ? 'Falling damage' : 'Fall',
                targetNumber: check.targetNumber,
                ...(check.triggerKind === 'shutdown' || thrashFailureFalls(check.triggerKind)
                    || check.triggerKind === SHAKE_OFF_JUMP
                    ? {}
                    : {
                        failureGroup: fallGroup,
                        cascadeFailureLabel: 'FAILED — PREVIOUS FALL CHECK FAILED',
                    }),
                ...(!pilotCanControl
                    || staged.snapshot.query.hasCondition('shutdown')
                        && check.triggerKind !== 'shutdown'
                    ? { automaticOutcome: 'failed' as const }
                    : {}),
            } satisfies AutomationCheck)));
            // origin/next bypasses the PSR panel when a unit has no rollable
            // checks (no active pilot, shutdown, or an already-forced fall).
            // Resolve that unit now so other units' actionable rows can still
            // share one force-wide dialog without displaying automatic-only rows.
            if (pilotChecksEnabled
                && automationCheckBatchIsFullyAutomatic(result, rowInitiallyFailedGroups)) {
                automaticallyResolvedChecks.push(...resolveAutomationChecksAutomatically(
                    result,
                    rowInitiallyFailedGroups,
                ));
                return [];
            }
            return result;
        }) : [];
        const reviewedCheckResults = await this.automationChecks.resolve(
            'pilotSkillCheck',
            checkCandidates,
            {
                title: 'Piloting Skill Rolls',
                initiallyFailedGroups,
                interactive: review.interactive,
                manualResolution: manualPilotChecks,
            },
        );
        if (reviewedCheckResults === null) return null;
        const checkResults = Object.freeze([
            ...automaticallyResolvedChecks,
            ...reviewedCheckResults,
        ]);
        const checkById = new Map(checkResults.map(result => [result.id, result]));
        const acceptedCheckIds = new Set(checkResults.map(result => result.id));

        const falls = new Map<string, PreparedMekFall | null>();
        // Disabled PSRs pass the boundary and are discarded; a badge-driven
        // manual resolution still applies the selected roll and its consequences.
        for (const row of includePilotChecks && pilotChecksEnabled ? rows : []) {
            const staged = row.staged;
            if (!staged) continue;
            const failedCheck = staged.checks.find(check => check.triggerKind !== SHAKE_OFF_JUMP
                && checkById.get(check.checkId)?.outcome === 'failed');
            if (!failedCheck && !staged.hadAutomaticFall) continue;
            const fall = await this.prepareFall(
                staged.snapshot,
                failedCheck?.reason ?? 'Automatic fall',
                true,
                false,
                review.interactive === true,
                staged.missedDeathFromAbove,
                // Another failed roll of the phase does not keep the 'Mech from tumbling to the bottom.
                staged.checks.some(check => check.triggerKind === 'jump-into-water'
                    && checkById.get(check.checkId)?.outcome === 'failed'),
            );
            if (fall === null) return null;
            falls.set(row.request.instanceId, fall);
        }

        return Object.freeze(rows.map(row => {
            const { request, staged } = row;
            if (!staged) return Object.freeze({
                instanceId: request.instanceId,
                prepared: Object.freeze({ command: request.command }),
            });
            return Object.freeze({
                instanceId: request.instanceId,
                prepared: Object.freeze({
                    command: request.command,
                    phaseBoundary: Object.freeze({
                        work: phaseWork,
                        checks: Object.freeze((includePilotChecks ? staged.checks : []).map(check => {
                            const resolution = checkById.get(check.checkId);
                            return resolution
                                ? this.resolvedPilotCheck(check, resolution)
                                : this.skippedPilotCheck(check);
                        })),
                        ruleCheck: includePilotChecks && staged.ruleCheck
                            && checkById.has(staged.ruleCheck.eventId)
                            ? this.resolvedRuleCheck(
                                staged.ruleCheck,
                                checkById.get(staged.ruleCheck.eventId)!,
                            )
                            : includePilotChecks && staged.ruleCheck
                                ? this.skippedRuleCheck(staged.ruleCheck)
                                : null,
                        acceptedCheckIds: new Set(acceptedCheckIds),
                        hadAutomaticFall: includePilotChecks && staged.hadAutomaticFall,
                        fall: falls.get(request.instanceId) ?? null,
                        recoveries: Object.freeze((includeRecoveries ? staged.recoveries : [])
                            .map(recovery => recoveries.get(recovery.eventId)!)),
                        needsSettlement: includePilotChecks && (
                            staged.checks.length > 0
                            || staged.ruleCheck !== null
                            || staged.hadAutomaticFall
                        ),
                    }),
                }),
            });
        }));
    }

    private stagePhaseBoundary(
        snapshot: MekSnapshot,
        command: Extract<CBTUnitCommand, { readonly type: 'end-phase' }>,
    ): StagedMekPhaseBoundaryReview | null {
        const preview = snapshot.query.previewEndPhase();
        if (!preview.accepted) return null;

        const checks = Object.freeze(snapshot.query.previewEndPhasePilotChecks()
            .filter(check => check.status === 'pending')
            .map(check => Object.freeze({
                checkId: check.checkId,
                reason: check.reason,
                targetNumber: check.targetNumber,
                triggerKind: check.source.triggerKind,
                immediate: check.immediate === true,
            } satisfies StagedMekPilotCheck)));
        const movement = snapshot.query.mekMovementPsr();
        const torsoCheck = preview.state.ruleChecks.get(MEK_TORSO_CRIPPLING_RULE_CHECK_KEY);
        const ruleCheck = torsoCheck?.status === 'pending'
            ? Object.freeze({
                eventId: `rule-check:${torsoCheck.token}`,
                token: torsoCheck.token,
                targetNumber: movement.kind === 'supported'
                    ? movement.pilotingTargetNumber
                    : 7,
            } satisfies StagedMekRuleCheck)
            : null;
        const hadAutomaticFall = preview.state.movementPsr.automaticFalls.length > 0;
        return Object.freeze({
            snapshot,
            command,
            checks,
            ruleCheck,
            hadAutomaticFall,
            missedDeathFromAbove: preview.state.movementPsr.automaticFalls
                .some(fall => fall.triggerKind === 'missed-death-from-above'),
            recoveries: this.crewHitAutomation.stageRecoveries(snapshot),
        });
    }

    private resolvedPilotCheck(
        check: StagedMekPilotCheck,
        resolution: AutomationCheckResolution,
    ): PreparedMekPilotCheck {
        const dice = automationCheckEvidenceDice(resolution, check.targetNumber);
        return Object.freeze({
            ...check,
            dice,
            total: twoD6Total(dice),
            failed: resolution.outcome === 'failed',
            automaticFailure: resolution.automatic && resolution.outcome === 'failed',
        });
    }

    private resolvedRuleCheck(
        check: StagedMekRuleCheck,
        resolution: AutomationCheckResolution,
    ): PreparedMekRuleCheck {
        const dice = automationCheckEvidenceDice(resolution, check.targetNumber);
        return Object.freeze({
            ...check,
            dice,
            total: twoD6Total(dice),
            outcome: resolution.outcome,
        });
    }

    private skippedPilotCheck(check: StagedMekPilotCheck): PreparedMekPilotCheck {
        return Object.freeze({ ...check, dice: [1, 1] as const, total: 2, failed: false });
    }

    private skippedRuleCheck(check: StagedMekRuleCheck): PreparedMekRuleCheck {
        return Object.freeze({ ...check, dice: [1, 1] as const, total: 2, outcome: 'success' });
    }

    private async applyPhaseBoundary(
        force: CBTForce,
        instanceId: string,
        prepared: PreparedMekPhaseBoundary,
        dispatch: CBTForceUnitCommandDispatch,
        resumedFallEventId?: string,
    ): Promise<boolean> {
        const opening = this.snapshot(force, instanceId);
        if (!opening) return false;
        if (prepared.needsSettlement && opening.query.hasPendingCombat()) {
            const committed = await dispatch({
                type: 'commit-pending',
            }, false);
            if (!committed.accepted) return false;
        }
        // Recovery is an end-phase check that resolves before PSRs and their
        // consequences. A recovered pilot must be conscious for a later fall.
        if (!await this.crewHitAutomation.applyRecoveries(
            force,
            instanceId,
            opening,
            prepared.recoveries,
            dispatch,
        )) return false;
        if (prepared.ruleCheck
            && prepared.acceptedCheckIds.has(prepared.ruleCheck.eventId)) {
            const result = await dispatch({
                type: 'resolve-mek-rule-check',
                key: MEK_TORSO_CRIPPLING_RULE_CHECK_KEY,
                token: prepared.ruleCheck.token,
                outcome: prepared.ruleCheck.outcome,
            }, false);
            if (!result.accepted) return false;
            if (this.options.cbtAutomationMode('pilotSkillCheck') === 'yes') {
                this.toast(
                    opening,
                    `Crippling Destruction Check: ${prepared.ruleCheck.outcome === 'success' ? 'PASSED' : 'FAILED'} (${prepared.ruleCheck.total} vs ${prepared.ruleCheck.targetNumber}+)`,
                    prepared.ruleCheck.outcome === 'success' ? 'success' : 'error',
                );
            }
        }
        const dismissed = prepared.checks
            .filter(check => !prepared.acceptedCheckIds.has(check.checkId)
                || check.automaticFailure)
            .map(check => check.checkId);
        if (dismissed.length > 0) {
            const result = await dispatch({
                type: 'dismiss-mek-pilot-checks',
                checkIds: dismissed,
            }, false);
            if (!result.accepted) return false;
        }
        for (const check of prepared.checks.filter(row =>
            prepared.acceptedCheckIds.has(row.checkId) && !row.automaticFailure)) {
            const result = await dispatch({
                type: 'resolve-mek-pilot-check',
                checkId: check.checkId,
                evidence: { dice: check.dice },
            }, false);
            if (!result.accepted) return false;
            if (this.options.cbtAutomationMode('pilotSkillCheck') === 'yes') {
                this.toast(
                    opening,
                    `Piloting Skill Check: ${check.failed ? 'FAILED' : 'PASSED'} (${check.total} vs ${check.targetNumber}+) — ${check.reason}`,
                    check.failed ? 'error' : 'success',
                );
            }
        }
        for (const check of prepared.checks.filter(row => row.automaticFailure)) {
            if (this.options.cbtAutomationMode('pilotSkillCheck') === 'yes') {
                this.toast(
                    opening,
                    `Piloting Skill Check: FAILED (automatic) — ${check.reason}`,
                    'error',
                );
            }
        }
        if (prepared.checks.some(check => check.triggerKind === SHAKE_OFF_JUMP && !check.failed
                && prepared.acceptedCheckIds.has(check.checkId))
            && !await this.releaseSwarm(force, instanceId, jumpShakeOff, dispatch)) return false;
        if (prepared.fall) {
            // A manual failed roll makes the reducer prone itself. Automatic
            // failures and rules-level automatic falls have no dice command,
            // so establish the same state before resolving (or skipping) damage.
            const prone = await dispatch({
                type: 'set-condition', condition: 'prone', active: true,
            }, false);
            if (!prone.accepted) return false;
            if (!await this.releaseSwarm(force, instanceId, fallShakeOff, dispatch)) return false;
            if (prepared.fall.accepted && prepared.fall.eventId !== resumedFallEventId
                && !await this.applyPreparedFall(
                    force,
                    instanceId,
                    prepared.fall,
                    dispatch,
                )) return false;
        }
        if (prepared.hadAutomaticFall) {
            const result = await dispatch({
                type: 'dismiss-mek-automatic-falls',
            }, false);
            if (!result.accepted) return false;
        }
        return true;
    }

    /** Core p.117: after the phase's damage, PSRs and falls, each hit warrior makes one consciousness roll. */
    private async rollDueConsciousness(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        const due = snapshot?.state.turn.consciousnessRollsDue;
        if (!snapshot || !due) return snapshot !== null;
        const resolved = await this.crewHitAutomation.resolveDueConsciousness(
            snapshot, due, `consciousness:${instanceId}:${snapshot.query.stateRevision}`);
        if (resolved === null
            || !await this.crewHitAutomation.applyResolvedHits(snapshot, resolved, dispatch)) return false;
        this.crewHitAutomation.showConsciousnessToasts(snapshot, resolved);
        return (await dispatch({ type: 'set-consciousness-rolls-due', positionIds: [] }, false)).accepted;
    }

    private async resolveCriticalChance(
        force: CBTForce,
        instanceId: string,
        locationId: LocationId,
        target: 'committed' | 'pending',
        context: DirectCriticalChanceContext,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
    ): Promise<void> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return;
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') return;
        const pending = this.createCriticalChance(snapshot, locationId, target, context);
        if (pending && await this.appendPendingCriticalEvent(force, instanceId, pending, dispatch)) {
            await this.resumePendingCriticalEvents(force, instanceId, dispatch, interactive);
        }
    }

    private createCriticalChance(
        snapshot: MekSnapshot, locationId: LocationId, target: 'committed' | 'pending', context: DirectCriticalChanceContext,
    ): MekPendingCriticalChanceV2 | undefined {
        const mode = this.options.cbtAutomationMode('criticalHitChanceCheck');
        const profile = snapshot.query.mekCriticalChance(locationId, target);
        if (context.locationDestroyed && !snapshot.query.mekCriticalRollProfile(locationId, target, true).validRolls.length) return;
        const modifiers: MekCriticalChanceModifier[] = profile.modifiers.filter(row => row.label !== HARDENED_CRITICAL_MODIFIER.label);
        if (snapshot.ruleset === 'core-2026' && context.explosionProtection === 'case-ii') {
            modifiers.push(Object.freeze({ label: 'CASE II internal explosion', value: -1 }));
        }
        modifiers.push(...context.causeModifiers ?? []);
        const modifier = modifiers.reduce((total, row) =>
            total + (!row.optional || row.enabled ? row.value : 0), 0);
        const caseII = snapshot.ruleset === 'total-warfare' && context.explosionProtection === 'case-ii';
        const chance = {
            type: 'critical-chance' as const,
            eventId: `critical:${snapshot.instanceId}:${snapshot.query.stateRevision}:${locationId}`,
            locationId,
            target,
            ...(context.locationDestroyed ? { locationDestroyed: true as const } : {}),
            modifier,
            breakdown: Object.freeze(modifiers
                .filter(row => !row.optional || row.enabled)
                .map(row => Object.freeze({ label: row.label, value: row.value }))),
        };
        let pending: MekPendingCriticalChanceV2;
        if (mode !== 'yes') {
            // The player rolls this chance in the critical chance dialog.
            pending = Object.freeze({ ...chance, ...(caseII ? { caseII: true as const } : {}) });
        } else {
            const dice = roll2D6();
            const total = mekCriticalChanceTotal(twoD6Total(dice), modifier, profile.industrialMek);
            const outcome = resolveMekCriticalChance(total, profile.canBlowOff, profile.industrialMek);
            const hits = outcome.kind === 'critical-hits' ? outcome.count : 0;
            const caseIIChecks = caseII ? rollCaseIIChecks(hits) : [];
            pending = Object.freeze({
                ...chance,
                roll: dice,
                total,
                result: criticalChanceResult(outcome),
                effects: Object.freeze([
                    context.locationDestroyed ? DESTROYED_LOCATION_CRITICAL_NOTE : undefined,
                    describeCriticalChance(outcome),
                    ...caseIIChecks.map(describeCaseIICheck),
                ].filter((row): row is string => row !== undefined)),
                caseIIDiscards: caseIIDiscards(hits, caseIIChecks),
            });
        }
        return pending;
    }

    /** Resumes the ordered durable critical chain advertised by the unit badge. */
    async resumePendingAutomation(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = true,
        phaseEnd = false,
    ): Promise<boolean> {
        while (true) {
            if (!await this.resumePendingCriticalEvents(force, instanceId, dispatch, interactive)) return false;
            if (!phaseEnd) return true;
            // A weapon hit while charged explodes only now (Core pp. 185, 188). Its follow-ups can hit another one.
            const snapshot = this.snapshot(force, instanceId);
            const explosion = snapshot?.query.mekChargedExplosion();
            if (!snapshot || !explosion) return true;
            const prototypeCaseRoll = explosion.prototypeCaseRoll === null ? rollD6() : undefined;
            const exploded = await dispatch({ type: 'explode-mek-charged-weapon', eventId: uuidv4(), prototypeCaseRoll,
                checkCriticals: this.options.cbtAutomationMode('criticalHitChanceCheck') !== 'no' }, false);
            if (!exploded.accepted || !exploded.changed) return exploded.accepted;
            if (prototypeCaseRoll !== undefined) {
                this.toast(snapshot, `${explosion.equipment} explosion.${prototypeCaseDescription(prototypeCaseRoll)}`,
                    prototypeCaseFails(prototypeCaseRoll) ? 'error' : 'info');
            }
        }
    }

    /** Resumes durable fall consequences before lower-priority badge work. */
    async resumePendingFallAutomation(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = true,
    ): Promise<boolean> {
        return (await this.resumePendingFallConsequences(
            force,
            instanceId,
            dispatch,
            interactive,
        )) !== false;
    }

    private async resumePendingCriticalEvents(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive: boolean,
    ): Promise<boolean> {
        let active = this.resolvingCriticalEvents.get(force);
        if (!active) {
            active = new Map<string, boolean>();
            this.resolvingCriticalEvents.set(force, active);
        }
        if (active.has(instanceId)) return true;
        active.set(instanceId, interactive);
        try {
            let resolved = 0;
            while (true) {
                const snapshot = this.snapshot(force, instanceId);
                const queue = snapshot?.state.turn.pendingCriticalEvents ?? [];
                const pending = queue[0];
                if (!pending) {
                    if (!snapshot?.state.turn.weaponAttack) return true;
                    if (!await this.advanceWeaponAttack(force, instanceId, snapshot, snapshot.state.turn.weaponAttack, dispatch, interactive)) return false;
                    continue;
                }
                if (pending.type === 'explosion') {
                    if (!await this.resolvePendingExplosion(force, instanceId, pending, dispatch)) return false;
                    continue;
                }
                if (pending.type === 'breach') {
                    const snapshot = this.snapshot(force, instanceId);
                    if (!snapshot || !await this.reviewBreach(snapshot, pending, dispatch)
                        || !await this.discardPendingCriticalEvent(force, instanceId, pending.eventId, dispatch)) return false;
                    continue;
                }
                // A lone check needs no place in the queue.
                const total = resolved + queue.length;
                const queuePosition = total > 1 ? `${resolved + 1}/${total}` : undefined;
                const advanced = pending.type === 'critical-chance'
                    ? await this.resumePendingCriticalChance(
                        force, instanceId, pending, dispatch, interactive, queuePosition,
                    )
                    : await this.resumePendingCriticalHit(
                        force, instanceId, pending, dispatch, interactive, queuePosition,
                    );
                if (!advanced) return false;
                // A chance keeps its event id while its critical hits are still owed.
                const next = this.snapshot(force, instanceId)?.state.turn.pendingCriticalEvents?.[0];
                if (next?.eventId !== pending.eventId) resolved++;
            }
        } finally {
            active.delete(instanceId);
            if (active.size === 0) this.resolvingCriticalEvents.delete(force);
        }
    }

    private async resumePendingCriticalChance(
        force: CBTForce,
        instanceId: string,
        pending: MekPendingCriticalChanceV2,
        dispatch: CBTForceUnitCommandDispatch,
        interactive: boolean,
        queuePosition: string | undefined,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        if (pending.roll === undefined) {
            const profile = snapshot.query.mekCriticalChance(pending.locationId, pending.target);
            const ref = this.dialogs.createDialog<MekCriticalChanceResult | undefined>(
                MekCriticalChanceDialogComponent,
                {
                    data: {
                        subject: this.subject(snapshot),
                        ...(queuePosition ? { queuePosition } : {}),
                        locationLabel: getMekLocationLabel(profile.locationCode) ?? profile.locationCode,
                        canBlowOff: profile.canBlowOff,
                        industrialMek: profile.industrialMek,
                        modifiers: pending.breakdown,
                    } satisfies MekCriticalChanceDialogData,
                },
            );
            const outcome = await firstValueFrom(ref.closed);
            // Closing keeps the unrolled chance on the unit badge.
            if (!outcome) return false;
            const hits = outcome.kind === 'critical-hits' ? outcome.count : 0;
            const caseIIChecks = pending.caseII ? rollCaseIIChecks(hits) : [];
            caseIIChecks.forEach((check, index) => this.toast(
                snapshot,
                describeCaseIICheck(check, index),
                check.discarded ? 'success' : 'error',
            ));
            return this.applyCriticalChance(
                force,
                instanceId,
                pending,
                criticalChanceResult(outcome),
                caseIIDiscards(hits, caseIIChecks),
                dispatch,
            );
        }
        const event: AutomationReviewEvent = Object.freeze({
            id: pending.eventId,
            subject: this.subject(snapshot),
            event: 'Critical Hit Chance',
            description: `Rolled ${describeRoll(pending.roll, pending.modifier, pending.total)}.`,
            breakdown: Object.freeze(pending.breakdown.map((row, index) => Object.freeze({
                id: String(index), label: row.label, value: row.value,
            }))),
            effects: pending.effects,
        });
        const accepted = await this.automation.resolve(
            'criticalHitChanceCheck',
            [event],
            {
                title: 'Review Critical Hit Chance',
                interactive,
                // origin/next treats "no" as the manual critical workflow,
                // never as permission to throw the queued chance away.
                manualResolution: this.options.cbtAutomationMode(
                    'criticalHitChanceCheck',
                ) === 'no',
            },
        );
        if (accepted === null) return false;
        if (!accepted.has(event.id)) {
            return this.discardPendingCriticalEvent(force, instanceId, pending.eventId, dispatch);
        }
        return this.applyCriticalChance(
            force, instanceId, pending, pending.result, pending.caseIIDiscards, dispatch,
        );
    }

    /** Turns a settled chance into its blow-off or its owed critical hits. */
    private async applyCriticalChance(
        force: CBTForce,
        instanceId: string,
        pending: MekPendingCriticalChanceV2,
        result: MekPendingCriticalChanceResultV2,
        caseIIDiscards: readonly boolean[],
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        if (result === 'none') {
            return this.discardPendingCriticalEvent(force, instanceId, pending.eventId, dispatch);
        }
        if (result === 'blown-off') {
            const blownOff = await dispatch({
                type: 'apply-mek-blow-off', chanceId: pending.eventId,
                locationId: pending.locationId,
                target: pending.target,
            }, false);
            return blownOff.accepted && blownOff.changed;
        }
        const hit: MekPendingCriticalHitV2 = Object.freeze({
            type: 'critical-hit',
            eventId: pending.eventId,
            locationId: pending.locationId,
            target: pending.target,
            ...(pending.locationDestroyed ? { locationDestroyed: true as const } : {}),
            remainingHits: result,
            caseIIDiscards,
        });
        return this.replacePendingCriticalEvent(force, instanceId, hit, dispatch);
    }

    private async resumePendingCriticalHit(
        force: CBTForce,
        instanceId: string,
        pending: MekPendingCriticalHitV2,
        dispatch: CBTForceUnitCommandDispatch,
        interactive: boolean,
        queuePosition: string | undefined,
    ): Promise<boolean> {
        if (pending.caseIIDiscards[0]) {
            return this.consumePendingCriticalHit(force, instanceId, pending, dispatch);
        }
        let snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        const rollProfile = snapshot.query.mekCriticalRollProfile(pending.locationId, pending.target, pending.locationDestroyed);
        if (rollProfile.validRolls.length === 0) {
            return this.consumePendingCriticalHit(force, instanceId, pending, dispatch);
        }
        const slotRoll = (dice: readonly number[]) =>
            snapshot!.query.mekCriticalRoll(pending.locationId, dice, pending.target, { destructionCheck: pending.locationDestroyed });
        let results = pending.roll;
        const playerRolls = pending.manual || (!results && this.options.cbtAutomationMode('criticalHitChanceCheck') === 'ask');
        if (playerRolls && !results) {
            const ref = this.dialogs.createDialog<MekCriticalSlotRollDialogResult | undefined>(
                MekCriticalSlotRollDialogComponent,
                { data: mekCriticalSlotRollDialogData(snapshot, rollProfile, this.subject(snapshot), pending, queuePosition) },
            );
            const rolled = await firstValueFrom(ref.closed);
            // Closing keeps the unrolled hit on the unit badge.
            if (!rolled) return false;
            if (rolled === 'discard') return this.consumePendingCriticalHit(force, instanceId, pending, dispatch);
            results = rolled;
        } else if (!results) {
            results = rollMekCriticalSlot(rollProfile.validRolls);
        }
        const chosen = slotRoll(results);
        if (!pending.roll && chosen.kind === 'applied') {
            pending = { ...pending, roll: results, rolledSlotId: chosen.slotId, ...(playerRolls ? { confirmed: true } : {}) };
            if (!await this.replacePendingCriticalEvent(force, instanceId, pending, dispatch)) return false;
            snapshot = this.snapshot(force, instanceId);
            if (!snapshot) return false;
        }
        const plan = slotRoll(results);
        if (plan.kind !== 'applied' || (pending.rolledSlotId && pending.rolledSlotId !== plan.slotId)) {
            return this.replacePendingCriticalEvent(force, instanceId, { ...pending, roll: undefined, rolledSlotId: undefined }, dispatch);
        }
        if (!mekCriticalHitApplies(plan, pending.locationDestroyed)) {
            return this.consumePendingCriticalHit(force, instanceId, pending, dispatch);
        }
        const targetLabel = getMekLocationLabel(plan.targetLocationCode)
            ?? plan.targetLocationCode;
        const event: AutomationReviewEvent = Object.freeze({
            id: `${pending.eventId}:hit:${pending.remainingHits}`,
            subject: this.subject(snapshot),
            event: 'Critical Hit',
            description: `${targetLabel} · roll ${results.join(', ')} · slot ${plan.slotNumber}: ${plan.equipment}`,
            effects: criticalHitEffects(plan),
        });
        if (!playerRolls && !pending.confirmed) {
            const accepted = await this.automation.resolve(
                'criticalHitChanceCheck',
                [event],
                {
                    title: 'Review Critical Hit',
                    interactive,
                    manualResolution: this.options.cbtAutomationMode(
                        'criticalHitChanceCheck',
                    ) === 'no',
                },
            );
            // Closing retains both the cursor and its exact dice. Skipping consumes
            // only this hit so a multi-hit sequence can continue in order.
            if (accepted === null) return false;
            if (!accepted.has(event.id)) {
                return this.consumePendingCriticalHit(force, instanceId, pending, dispatch);
            }
        }
        const command = {
            type: 'apply-mek-critical-roll' as const,
            locationId: pending.locationId,
            results,
            target: pending.target,
            pendingHit: { eventId: pending.eventId, remainingHits: pending.remainingHits },
            ...(pending.locationDestroyed ? { destructionCheck: true as const } : {}),
            hotLoadExplosion: pending.hotLoadExplosion, prototypeCaseRoll: pending.prototypeCaseRoll,
        };
        const explosion = rolledExplosionPlan(snapshot, command);
        if (explosion.plan.kind === 'applied' && (explosion.plan.explosion || explosion.plan.pendingExplosion)
            && (!pending.confirmed || explosion.hotLoadExplosion !== pending.hotLoadExplosion
                || explosion.prototypeCaseRoll !== pending.prototypeCaseRoll)) {
            if (!await this.replacePendingCriticalEvent(force, instanceId, { ...pending, roll: results,
                rolledSlotId: plan.slotId, confirmed: true, hotLoadExplosion: explosion.hotLoadExplosion,
                prototypeCaseRoll: explosion.prototypeCaseRoll }, dispatch)) return false;
        }
        const result = await dispatch({ ...command, hotLoadExplosion: explosion.hotLoadExplosion,
            prototypeCaseRoll: explosion.prototypeCaseRoll }, true);
        if (result.accepted && result.changed && !pending.manual && explosion.plan.kind === 'applied'
            && this.options.cbtAutomationMode('internalExplosionsCheck') === 'yes') {
            const blast = explosion.plan.explosion ?? explosion.plan.pendingExplosion;
            if (blast) {
                const outcome = explosion.plan.pendingExplosion ? 'pending until phase end' : mekExplosionEffects(blast).join(' · ');
                this.toast(snapshot, `${blast.equipment} explosion · ${blast.rawDamage} base damage · ${outcome}`, 'error');
            }
        }
        return result.accepted && result.changed;
    }

    private async appendPendingCriticalEvent(
        force: CBTForce,
        instanceId: string,
        event: MekPendingCriticalEventV2,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const current = this.snapshot(force, instanceId)?.state.turn.pendingCriticalEvents ?? [];
        if (current.some(candidate => candidate.eventId === event.eventId)) return true;
        return this.replacePendingCriticalEvents(force, instanceId, [...current, event], dispatch);
    }

    private async replacePendingCriticalEvent(
        force: CBTForce,
        instanceId: string,
        event: MekPendingCriticalEventV2,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const current = this.snapshot(force, instanceId)?.state.turn.pendingCriticalEvents ?? [];
        const index = current.findIndex(candidate => candidate.eventId === event.eventId);
        if (index < 0) return false;
        const next = [...current];
        next[index] = event;
        return this.replacePendingCriticalEvents(force, instanceId, next, dispatch);
    }

    private async consumePendingCriticalHit(
        force: CBTForce,
        instanceId: string,
        pending: MekPendingCriticalHitV2,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        const turn = snapshot && consumeMekCriticalHit(snapshot.state.turn, pending);
        return !!turn && (await dispatch({ type: 'replace-turn-state', turn }, false)).accepted;
    }

    private async discardPendingCriticalEvent(
        force: CBTForce,
        instanceId: string,
        eventId: string,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const current = this.snapshot(force, instanceId)?.state.turn.pendingCriticalEvents ?? [];
        return this.replacePendingCriticalEvents(
            force,
            instanceId,
            current.filter(event => event.eventId !== eventId),
            dispatch,
        );
    }

    private async replacePendingCriticalEvents(
        force: CBTForce,
        instanceId: string,
        events: readonly MekPendingCriticalEventV2[],
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        const { pendingCriticalEvents: _discarded, ...baseTurn } = snapshot.state.turn;
        const result = await dispatch({
            type: 'replace-turn-state',
            turn: events.length === 0
                ? baseTurn
                : Object.freeze({
                    ...baseTurn,
                    pendingCriticalEvents: Object.freeze(events),
                }),
        }, false);
        return result.accepted && result.changed;
    }

    private async resolveBreachOrFlood(
        force: CBTForce,
        instanceId: string,
        command: Readonly<{
            faceId: Extract<CBTUnitCommand, { readonly type: 'damage-armor' }>['faceId'];
            target: Extract<CBTUnitCommand, { readonly type: 'damage-armor' }>['target'];
        }>,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<void> {
        const snapshot = this.snapshot(force, instanceId);
        const face = snapshot?.index.armorFaces.get(command.faceId);
        if (!snapshot || !face) return;
        await this.resolveBreachOrFloodLocation(
            force,
            instanceId,
            face.locationId,
            command.target,
            dispatch,
        );
    }

    private async resolveBreachOrFloodLocation(
        force: CBTForce,
        instanceId: string,
        locationId: LocationId,
        target: 'committed' | 'pending',
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<void> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return;
        const check = this.prepareBreach(snapshot, locationId, target);
        if (check) await this.reviewBreach(snapshot, check, dispatch);
    }

    private prepareBreach(
        snapshot: MekSnapshot, locationId: LocationId, target: 'committed' | 'pending',
        hit?: { faceId: string; damage: number },
    ): MekPendingBreachV2 | undefined {
        if (this.options.cbtAutomationMode('breachAndFloodCheck') === 'no') return;
        const location = snapshot.index.locations.get(locationId);
        if (!location || !this.locationUnderwater(snapshot, location.code)) return;
        const perspective = target === 'pending' ? 'preview' as const : 'committed' as const;
        if (snapshot.query.locationCondition(location.id, 'flooded', perspective) > 0
            || snapshot.query.locationCondition(location.id, 'blown-off', perspective) > 0) return;
        const remainingByFacing = location.armorFaceIds.map(faceId =>
            snapshot.query.remainingArmor(faceId, perspective) - (faceId === hit?.faceId ? hit.damage : 0));
        const armorDepleted = remainingByFacing.length === 0
            || remainingByFacing.some(remaining => remaining === 0);
        return {
            type: 'breach', eventId: `breach:${snapshot.instanceId}:${snapshot.query.stateRevision}:${locationId}`,
            locationId, target, ...(armorDepleted ? {} : { roll: roll2D6() }),
        };
    }

    private async reviewBreach(
        snapshot: MekSnapshot, check: MekPendingBreachV2, dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const { locationId, target } = check;
        const perspective = target === 'pending' ? 'preview' : 'committed';
        const location = snapshot.index.locations.get(locationId);
        if (!location || snapshot.query.locationCondition(locationId, 'flooded', perspective) > 0
            || snapshot.query.locationCondition(locationId, 'blown-off', perspective) > 0) return true;
        const rules = gameRulesFor(snapshot.ruleset);
        const armorDepleted = !check.roll;
        const total = check.roll ? twoD6Total(check.roll) : null;
        const floods = total === null || rules.hullBreachCheckSucceeds(total);
        const event: AutomationReviewEvent = Object.freeze({
            id: check.eventId,
            subject: this.subject(snapshot),
            event: armorDepleted ? 'Flood Location' : 'Hull Breach Check',
            description: armorDepleted
                ? `${getMekLocationLabel(location.code) ?? location.code} armor is depleted underwater.`
                : `Rolled ${total} (${rules.getHullBreachCheckRangeLabel()} breaches).`,
            effects: Object.freeze([
                floods ? 'Location floods' : 'Hull remains intact',
            ]),
        });
        const accepted = await this.automation.resolve(
            'breachAndFloodCheck',
            [event],
            { title: 'Review Breach and Flooding' },
        );
        if (accepted === null) return false;
        if (!accepted.has(event.id) || !floods) return true;
        return (await dispatch({
            type: 'set-location-condition',
            locationId: location.id,
            condition: 'flooded',
            value: 1,
            target,
        }, false)).accepted;
    }

    private async resolvePendingExplosion(
        force: CBTForce, instanceId: string, event: MekPendingExplosionV2,
        dispatch: CBTForceUnitCommandDispatch, preflightedCrew?: readonly ResolvedCrewHits[],
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        const crew = preflightedCrew ?? await this.crewHitAutomation.resolveUnitHits(snapshot, event.pilotHits,
            event.eventId, { interactive: false, pendingDamage: event.target === 'pending',
                progress: event.consciousness,
                saveProgress: consciousness => this.replacePendingCriticalEvent(force, instanceId, { ...event, consciousness }, dispatch),
            });
        if (crew === null) return false;
        const chances = event.locations.flatMap(location => {
            if (!location.critical) return [];
            const chance = this.createCriticalChance(snapshot, location.locationId, event.target, {
                locationDestroyed: location.critical === 'destroyed',
                explosionProtection: location.caseII ? 'case-ii' : 'none',
            });
            return chance ? [chance] : [];
        });
        const result = await dispatch({
            type: 'resolve-mek-explosion', eventId: event.eventId,
            crew: this.crewHitAutomation.resolvedCrewEdits(snapshot, crew),
            deferredConsciousness: crew.filter(row => row.consciousness === 'deferred').map(row => row.id as CrewPositionId),
            breaches: event.locations.flatMap(location => this.prepareBreach(snapshot, location.locationId, event.target) ?? []),
            chances,
        }, false);
        if (!result.accepted || !result.changed) return false;
        this.crewHitAutomation.showConsciousnessToasts(snapshot, crew);
        return true;
    }

    private stageMekHeatEffects(
        snapshot: MekSnapshot,
        heat: number,
    ): StagedMekHeatEffects {
        const ammoCandidates = heatAmmoExplosionCandidates(snapshot);
        const checks = mekHeatAutomationChecks({
            heat,
            shutdown: snapshot.query.hasCondition('shutdown'),
            activeController: activeCrewController(snapshot, 'piloting') !== null,
            hasExplosiveAmmo: ammoCandidates.length > 0,
            riscHeatSinkOverrideKit: snapshot.entity.hasRiscHeatSinkOverrideKit(),
        });
        const lifeSupport = projectMekLifeSupportPilotDamage(
            snapshot.entity,
            snapshot.index,
            snapshot.ruleset,
            snapshot.query,
            heat,
        );
        return Object.freeze({
            ...stagedEndTurnHeatChecks(snapshot, heat, checks),
            heatLifeHits: lifeSupport.heatHits,
            drowningHits: lifeSupport.oxygenHits,
            ammoCandidates,
        });
    }

    private async applyMekHeatEffects(
        force: CBTForce,
        instanceId: string,
        prepared: PreparedEndTurnHeatEffects<StagedMekHeatEffects>,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        let snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        if (!prepared.applyEffects) return true;
        for (const row of prepared.staged.checks) {
            let appliedEffect: string | undefined;
            const shutdown = heatShutdown(row);
            if (shutdown !== undefined) {
                if (!await this.applyHeatShutdown(force, instanceId, shutdown, dispatch, prepared.interactive)) return false;
            } else if (row.check.kind === 'ammo-explosion' && row.outcome === 'failed'
                && prepared.staged.ammo) {
                const explosion = await this.explodeAmmo(
                    force,
                    instanceId,
                    prepared.staged.ammo.componentId,
                    dispatch,
                    prepared.interactive,
                );
                if (explosion === null) return false;
                appliedEffect = explosion;
            }
            const malfunctioned = isOverrideKitMalfunction(row);
            if (malfunctioned) {
                const malfunction = await this.resolveOverrideKitMalfunction(
                    force,
                    instanceId,
                    dispatch,
                    prepared.interactive,
                );
                if (malfunction === null) return false;
                if (this.options.cbtAutomationMode('criticalHitChanceCheck') !== 'no') {
                    appliedEffect = `${cbtUnitCheckAutomaticEffect(row.check.kind, row.outcome)}; ${malfunction}`;
                }
            }
            snapshot = this.snapshot(force, instanceId) ?? snapshot;
            // A malfunction is reported even when the player rolled the check: it changed a roll that looked passed.
            if (malfunctioned || this.options.cbtAutomationMode('heatEffectsCheck') === 'yes') {
                this.toast(
                    snapshot,
                    cbtUnitCheckAutomaticMessage(row.check.kind, {
                        outcome: row.outcome,
                        total: row.total,
                        targetNumber: row.check.target,
                        ...(appliedEffect === undefined ? {} : { effect: appliedEffect }),
                    }),
                    row.outcome === 'success' && !malfunctioned ? 'success' : 'error',
                );
            }
        }
        if (prepared.applyPilotHits && mekLifeSupportHits(prepared.staged) > 0) {
            const applied = await this.applyLifeSupportHits(
                force,
                instanceId,
                prepared.staged,
                dispatch,
                prepared.interactive,
            );
            if (applied === null) return false;
            const settled = this.snapshot(force, instanceId);
            if (settled
                && this.options.cbtAutomationMode('pilotHitsAndConsciousnessCheck') === 'yes') {
                for (const damage of applied) {
                    this.toast(
                        settled,
                        cbtUnitCheckAutomaticMessage(damage.kind, {
                            outcome: 'failed',
                            total: null,
                        }, { hits: damage.hits }),
                        'error',
                    );
                }
            }
        }
        return true;
    }

    /**
     * Rolls the RISC Heat Sink Override Kit malfunction (`riscOverrideKitMalfunction`) and marks its engine hits.
     * Returns the applied effect, or null when cancelled. Like any new critical chance, disabled critical-hit
     * automation leaves the hits to the player.
     */
    private async resolveOverrideKitMalfunction(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive: boolean,
    ): Promise<string | null> {
        const snapshot = this.snapshot(force, instanceId);
        const receipt = snapshot?.state.turn.heatAmmo;
        if (!snapshot || !receipt?.malfunction) return null;
        if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') {
            this.toast(snapshot, 'RISC override kit malfunction: resolve its engine critical hits manually', 'error');
            const cleared = await dispatch({ type: 'replace-turn-state', turn: { ...snapshot.state.turn,
                heatAmmo: { ...receipt, malfunction: undefined } } }, false);
            return cleared.changed ? 'RISC override kit malfunction: resolve its engine critical hits manually' : null;
        }
        const pending = receipt.malfunction;
        const roll = pending === true ? roll2D6() : pending;
        if (pending === true && !(await dispatch({ type: 'replace-turn-state', turn: { ...snapshot.state.turn,
            heatAmmo: { ...receipt, malfunction: roll } } }, false)).changed) return null;
        const malfunction = riscOverrideKitMalfunction(snapshot, roll);
        const modifier = malfunction.modifiers.reduce((total, row) => total + row.value, 0);
        const excess = malfunction.hits - malfunction.slotIds.length;
        const event: AutomationReviewEvent = Object.freeze({
            id: `override-kit-malfunction:${instanceId}:${snapshot.query.stateRevision}`,
            subject: this.subject(snapshot),
            event: 'RISC Override Kit Malfunction',
            description: `Center torso critical check rolled ${describeRoll(malfunction.roll, modifier, malfunction.total)}`
                + `: ${malfunction.hits} engine critical hit${malfunction.hits === 1 ? '' : 's'}.`,
            breakdown: Object.freeze(malfunction.modifiers.map((row, index) => Object.freeze({
                id: String(index), label: row.label, value: row.value,
            }))),
            effects: Object.freeze([
                ...malfunction.slotIds.map(slotId =>
                    `Engine hit in center torso slot ${snapshot.index.slots.get(slotId)!.slotIndex + 1}`),
                ...(excess > 0 ? [`${excess} excess hit${excess === 1 ? '' : 's'} with no effect`] : []),
            ]),
        });
        const accepted = await this.automation.resolve(
            'criticalHitChanceCheck',
            [event],
            { title: 'Review Override Kit Malfunction', interactive },
        );
        if (accepted === null) return null;
        const apply = accepted.has(event.id);
        const slots = apply ? malfunction.slotIds : [];
        const result = await dispatch({ type: 'resolve-mek-heat-malfunction', slots, roll }, false);
        if (!result.accepted || !result.changed) return null;
        return apply ? `RISC override kit malfunction: ${slots.length} engine critical hit${slots.length === 1 ? '' : 's'}`
            : 'RISC override kit malfunction skipped';
    }

    private async applyHeatShutdown(force: CBTForce, instanceId: string, shutdown: boolean,
        dispatch: CBTForceUnitCommandDispatch, interactive: boolean): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        if (shutdown && !snapshot.query.hasCondition('shutdown') && snapshot.ruleset === 'total-warfare'
            && !await this.resolveShutdownFall(force, instanceId, dispatch, interactive)) return false;
        // A skipped damage review still dislodges swarming infantry when the Mek goes prone.
        if (shutdown && this.snapshot(force, instanceId)?.state.turn.heatAmmo?.shutdown === 'fall'
            && !await this.releaseSwarm(force, instanceId, fallShakeOff, dispatch)) return false;
        return (await dispatch({ type: 'set-mek-shutdown-state', shutdown, settleHeat: true }, false)).accepted;
    }

    private async resolveShutdownFall(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        const movement = snapshot?.query.mekMovementPsr();
        if (!snapshot) return false;
        if (movement?.kind !== 'supported' || snapshot.query.hasCondition('prone')) return true;
        if (snapshot.state.turn.heatAmmo?.shutdown !== 'fall') {
            const check: AutomationCheck = Object.freeze({
                id: `shutdown-psr:${instanceId}:${snapshot.query.stateRevision}`,
                subject: this.subject(snapshot),
                label: 'Piloting Skill Check',
                description: 'Involuntary shutdown.',
                failureOutcome: 'Fall',
                targetNumber: movement.pilotingTargetNumber,
            });
            const resolutions = await this.automationChecks.resolve(
                'pilotSkillCheck',
                [check],
                { title: 'Piloting Skill Rolls', interactive },
            );
            if (resolutions === null) return false;
            const resolution = resolutions[0];
            if (!resolution) return true;
            if (this.options.cbtAutomationMode('pilotSkillCheck') === 'yes') {
                const total = resolution.dice ? twoD6Total(resolution.dice) : null;
                this.toast(
                    snapshot,
                    `Piloting Skill Check: ${resolution.outcome === 'success' ? 'PASSED' : 'FAILED'}`
                        + `${total === null ? ' (automatic)' : ` (${total} vs ${movement.pilotingTargetNumber}+)`}`
                        + ' — Involuntary shutdown',
                    resolution.outcome === 'success' ? 'success' : 'error',
                );
            }
            if (resolution.outcome !== 'failed') return true;
            const turn = snapshot.state.turn;
            if (!(await dispatch({ type: 'replace-turn-state', turn: { ...turn,
                heatAmmo: { ...turn.heatAmmo, shutdown: 'fall' } } }, false)).changed) return false;
        }
        const fall = await this.prepareFall(
            snapshot,
            'Involuntary shutdown',
            true,
            true,
            interactive,
        );
        if (fall === null) return false;
        const prone = await dispatch({
            type: 'set-condition', condition: 'prone', active: true,
            ...(fall.accepted && { shutdownFall: { hits: fall.locations, consequences: fallConsequences(fall, 0, 'damage') } }),
        }, false);
        if (!prone.accepted || !prone.changed) return false;
        if (!fall.accepted) return true;
        return (await this.resumePendingFallConsequences(force, instanceId, dispatch, interactive)) !== false;
    }

    /**
     * A swarmed 'Mech going prone may drop hard to shake the infantry off: a Piloting Skill Roll, magnetic claws +1.
     * On a success the 'Mech takes an accidental fall and the infantry falls off with it; on a failure it is only
     * prone (TW p. 222).
     */
    private async prepareDropProne(
        force: CBTForce,
        snapshot: MekSnapshot,
        command: CBTUnitCommand,
    ): Promise<PreparedDirectMekAutomationCommand> {
        const prone = Object.freeze({ command });
        const cancelled = Object.freeze({ command, cancelled: true as const });
        const movement = snapshot.query.mekMovementPsr();
        const member = force.getCBTMembers().find(candidate => candidate.id === snapshot.instanceId);
        if (movement.kind !== 'supported' || !member) return prone;
        const choice = await this.dialogs.choose<'hard' | 'prone' | 'cancel'>(
            'Drop Prone',
            `${this.subject(snapshot)} is swarmed. Drop prone hard to shake the infantry off?`,
            [
                { label: 'DROP HARD', value: 'hard' },
                { label: 'GO PRONE', value: 'prone' },
                { label: 'CANCEL', value: 'cancel' },
            ],
            'cancel',
        );
        if (choice === 'cancel') return cancelled;
        if (choice === 'prone') return prone;
        const swarm = await loadSwarmService(this.injector);
        const targetNumber = movement.pilotingTargetNumber + swarm.removalModifier(member);
        const resolutions = await this.automationChecks.resolve('pilotSkillCheck', [Object.freeze({
            id: `drop-prone:${snapshot.instanceId}:${snapshot.query.stateRevision}`,
            subject: this.subject(snapshot),
            label: 'Piloting Skill Check',
            description: 'Dropping prone to shake off swarming infantry.',
            failureOutcome: 'Infantry holds on',
            targetNumber,
        })], { title: 'Piloting Skill Rolls' });
        if (resolutions === null) return cancelled;
        const resolution = resolutions[0];
        if (!resolution) return prone;
        if (this.options.cbtAutomationMode('pilotSkillCheck') === 'yes') {
            const total = resolution.dice ? twoD6Total(resolution.dice) : null;
            this.toast(
                snapshot,
                `Piloting Skill Check: ${resolution.outcome === 'success' ? 'PASSED' : 'FAILED'}`
                    + `${total === null ? ' (automatic)' : ` (${total} vs ${targetNumber}+)`}`
                    + ' — Dropping prone to shake off swarming infantry',
                resolution.outcome === 'success' ? 'success' : 'error',
            );
        }
        if (resolution.outcome === 'failed') return prone;
        const fall = await this.prepareFall(snapshot, 'Dropped prone hard', true);
        return fall === null ? cancelled : Object.freeze({ command, pilotCheckFall: fall });
    }

    /**
     * Swarming infantry comes off the 'Mech: it is sent what it takes (`SwarmService.shakeOff`) and the 'Mech is no
     * longer swarmed, unless the infantry holds on.
     */
    private async releaseSwarm(
        force: CBTForce,
        instanceId: string,
        cause: (snapshot: MekSnapshot) => SwarmShakeOffCause,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        const member = force.getCBTMembers().find(candidate => candidate.id === instanceId);
        if (!snapshot?.query.hasCondition('swarmed') || !member
            || !(await loadSwarmService(this.injector)).shakeOff(member, cause(snapshot))) return true;
        return (await dispatch({ type: 'set-condition', condition: 'swarmed', active: false }, false)).accepted;
    }

    private async prepareFall(
        snapshot: MekSnapshot,
        reason: string,
        allowCancel: boolean,
        shutdownFall = false,
        interactive = false,
        missedDeathFromAbove = false,
        jumpIntoWater = false,
    ): Promise<PreparedMekFall | null> {
        const waterDepth = coverWaterDepth(snapshot.query.turnState().cover);
        const table = mekHitLocationTable(snapshot.entity);
        const floatingCriticals = this.options.options().CBTOptionalRules.floatingCriticals;
        const eventId = `fall:${snapshot.instanceId}:${snapshot.query.stateRevision}`;
        // Core and TW: a missed death from above falls 2 levels and its damage always strikes the rear. A failed jump
        // into water tumbles to the bottom, falling levels equal to the depth (TW p. 53; Core p. 50).
        const levelsFallen = missedDeathFromAbove ? 2 : jumpIntoWater ? waterDepth : 0;
        const result = await this.fallingAutomation.resolve(Object.freeze({
            unitName: this.subject(snapshot),
            sourceMessage: fallSourceMessage(reason, missedDeathFromAbove, jumpIntoWater, waterDepth),
            ruleset: snapshot.ruleset,
            tons: snapshot.entity.tonnage(),
            levelsFallen,
            alwaysRear: missedDeathFromAbove,
            waterDepth,
            // A missed death from above comes down on the water from above its surface.
            ...(missedDeathFromAbove && waterDepth > 0 ? { aboveSurface: true } : {}),
            hitLocationTable: table,
            floatingCriticals,
            ...(snapshot.entity.armorLocations.some(location =>
                snapshot.entity.armorAt(location).type === 'IMPACT_RESISTANT')
                ? { armorNote: 'Impact-Resistant Armor is resolved against the armor in each struck location.' }
                : {}),
        }), { interactive, ...(shutdownFall && { deferAutomaticNotice: true }) });
        if (result === null || result.action === 'close') return null;
        const applyFall = result.action === 'accept';
        const damage = applyFall
            ? result.damage
            : resolveMekFallDamage(snapshot.ruleset, snapshot.entity.tonnage(), levelsFallen, waterDepth,
                missedDeathFromAbove);
        const orientation = applyFall
            ? result.orientation
            : resolveMekFallOrientation(snapshot.ruleset, 1, missedDeathFromAbove);
        const locations = applyFall ? result.groups.flatMap(group => group.location ? [{
            damage: group.damage, location: group.location, rear: group.rear, arc: orientation.hitArc,
            throughArmorCritical: group.throughArmorCritical, source: FALL_DAMAGE,
            ...(group.throughArmorCritical && floatingCriticals ? { floatingCritical: true as const } : {}),
        }] : []) : [];
        const headHits = applyFall
            ? locations.filter(row => row.location === 'HD').length * mekHeadHitPilotHits(snapshot.entity)
            : 0;
        const reviewedPilotHits = shutdownFall ? headHits : headHits > 0
            ? await this.reviewPilotHits(
                snapshot,
                headHits,
                `${eventId}:head`,
                allowCancel,
            )
            : 0;
        if (reviewedPilotHits === null) return null;
        const seatbelts = applyFall
            ? this.prepareFallSeatbelts(snapshot)
            : Object.freeze([]);
        return Object.freeze({
            eventId,
            accepted: applyFall,
            ruleset: snapshot.ruleset,
            damage,
            orientation,
            locations: Object.freeze(locations),
            ...('noticePending' in result && { noticeRoll: orientation.roll }),
            applyPilotHits: reviewedPilotHits > 0,
            forceSeatbeltFailure: shutdownFall,
            interactive,
            seatbelts,
        });
    }

    private prepareFallSeatbelts(snapshot: MekSnapshot): PreparedMekFall['seatbelts'] {
        if (this.options.cbtAutomationMode('pilotHitsAndConsciousnessCheck') === 'no') {
            return Object.freeze([]);
        }
        return Object.freeze(orderedCrewPositions(snapshot).flatMap(position => {
            if (!snapshot.query.crewState(position.id).isAliveAboard()) return [];
            return [Object.freeze({ positionId: position.id })];
        }));
    }

    private async applyPreparedFall(
        force: CBTForce,
        instanceId: string,
        prepared: PreparedMekFall,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        let headHits = 0;
        for (const hit of prepared.locations) {
            headHits += await this.applyDamageGroup(force, instanceId, hit, 'committed', dispatch, prepared.interactive);
        }
        const settled = this.snapshot(force, instanceId);
        if (!settled) return false;
        const pending = fallConsequences(prepared, headHits, 'head-hits');
        if (!await this.setPendingFallConsequences(force, instanceId, pending, dispatch)) {
            return false;
        }
        return (await this.resumePendingFallConsequences(
            force,
            instanceId,
            dispatch,
            prepared.interactive,
        )) !== false;
    }

    /** Continues only the unapplied post-fall stage after CLOSE/reopen. */
    private async resumePendingFallConsequences(
        force: CBTForce,
        instanceId: string,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
    ): Promise<string | null | false> {
        let snapshot = this.snapshot(force, instanceId);
        let pending = snapshot?.state.turn.pendingFallConsequences;
        if (!snapshot || !pending) return null;
        if (pending.stage === 'damage') {
            // A critical command generated by this fall re-enters settlement while its damage is draining.
            if (this.resolvingCriticalEvents.get(force)?.has(instanceId)) return null;
            if (pending.noticeRoll !== undefined) {
                await this.fallingAutomation.showNotice({ unitName: this.subject(snapshot),
                    orientation: resolveMekFallOrientation(snapshot.ruleset, pending.noticeRoll) });
                const { noticeRoll, ...acknowledged } = pending;
                if (!await this.setPendingFallConsequences(force, instanceId, acknowledged, dispatch)) return false;
            }
            if (!await this.releaseSwarm(force, instanceId, fallShakeOff, dispatch)
                || !await this.resumePendingCriticalEvents(force, instanceId, dispatch, interactive)) return false;
            snapshot = this.snapshot(force, instanceId);
            pending = snapshot?.state.turn.pendingFallConsequences;
            if (!snapshot || !pending) return false;
            const hits = await this.reviewPilotHits(snapshot, pending.headHits, `${pending.eventId}:head`, true, interactive);
            if (hits === null) return false;
            pending = { ...pending, applyPilotHits: hits > 0, stage: 'head-hits' };
            if (!await this.setPendingFallConsequences(force, instanceId, pending, dispatch)) return false;
        }
        const headHits = pending.headHits;
        if (pending.stage === 'head-hits') {
            const hits = snapshot.ruleset === 'total-warfare' && pending.applyPilotHits ? headHits : 0;
            if (!await this.settleFallCrew(snapshot, 'head-hits', hits, dispatch, interactive)) return false;
            pending = { ...pending, stage: 'seatbelts' };
        }
        if (pending.stage === 'seatbelts') {
            const seatbeltFailures = await this.resolveFallSeatbelts(
                force,
                instanceId,
                pending.seatbeltPositionIds.map(positionId => ({ positionId })),
                pending.forceSeatbeltFailure,
                interactive,
            );
            if (seatbeltFailures === null) return false;
            pending = Object.freeze({
                ...pending,
                stage: 'crew-hits',
                seatbeltFailures: Object.freeze([...seatbeltFailures].sort()),
            });
            if (!await this.setPendingFallConsequences(force, instanceId, pending, dispatch)) {
                return false;
            }
        }
        const hitsByPosition = new Map<CrewPositionId, number>();
        snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        for (const position of orderedCrewPositions(snapshot)) {
            const hits = (snapshot.ruleset === 'core-2026' && pending.applyPilotHits ? headHits : 0)
                + (pending.seatbeltFailures?.includes(position.id) ? 1 : 0);
            if (hits > 0) hitsByPosition.set(position.id, hits);
        }
        if (!await this.settleFallCrew(snapshot, 'crew-hits', hitsByPosition, dispatch, interactive)) return false;
        const completed = this.snapshot(force, instanceId);
        if (completed && this.options.cbtAutomationMode('fallingCheck') === 'yes') {
            this.toast(
                completed,
                `Fall resolved: ${pending.totalDamage} damage from the ${pending.hitArcLabel.toLowerCase()} arc`,
                'error',
            );
        }
        if (completed && pending.applyPilotHits && headHits > 0
            && this.options.cbtAutomationMode('pilotHitsAndConsciousnessCheck') === 'yes') {
            this.toast(
                completed,
                `Falling head hit: ${headHits} pilot hit${headHits === 1 ? '' : 's'} applied`,
                'error',
            );
        }
        return pending.eventId;
    }

    private async setPendingFallConsequences(
        force: CBTForce,
        instanceId: string,
        pending: MekPendingFallConsequencesV2 | null,
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot) return false;
        const result = await dispatch({
            type: 'set-pending-fall-consequences', pending,
        }, false);
        return result.accepted;
    }

    private async resolveFallSeatbelts(
        force: CBTForce,
        instanceId: string,
        seatbelts: PreparedMekFall['seatbelts'],
        forceFailure: boolean,
        interactive = false,
    ): Promise<ReadonlySet<CrewPositionId> | null> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot || seatbelts.length === 0) return new Set<CrewPositionId>();
        const movement = snapshot.query.mekMovementPsr();
        const byCheckId = new Map<string, CrewPositionId>();
        const checks = seatbelts.flatMap(seatbelt => {
            const crew = snapshot.query.crewState(seatbelt.positionId);
            if (!crew.isAliveAboard()) return [];
            const assignment = snapshot.crewAssignment.positions.find(position =>
                position.positionId === seatbelt.positionId);
            const targetNumber = (assignment?.piloting ?? 5)
                + (snapshot.ruleset === 'total-warfare' && movement.kind === 'supported'
                    ? movement.permanentPsrModifier
                    : 0);
            const automaticFailure = forceFailure
                || crew.unconscious
                || snapshot.query.hasCondition('shutdown')
                || movement.kind !== 'supported'
                || movement.immobile
                || targetNumber > 12;
            const id = `seatbelt:${instanceId}:${snapshot.query.stateRevision}:${seatbelt.positionId}`;
            byCheckId.set(id, seatbelt.positionId);
            return [Object.freeze({
                id,
                subject: this.subject(snapshot),
                ...cbtUnitCheckPresentation('seatbelt', {
                    targetNumber: automaticFailure ? undefined : targetNumber,
                }),
                ...(automaticFailure
                    ? { automaticOutcome: 'failed' as const }
                    : { targetNumber }),
            } satisfies AutomationCheck)];
        });
        const resolutions = await this.automationChecks.resolve(
            'pilotHitsAndConsciousnessCheck',
            checks,
            { title: 'Resolve Pending Checks', interactive },
        );
        if (resolutions === null) return null;
        return new Set(resolutions.flatMap(result => {
            const positionId = byCheckId.get(result.id);
            return result.outcome === 'failed' && positionId !== undefined ? [positionId] : [];
        }));
    }

    /**
     * Applies accepted weapon hits as one damage group each, with the same armor, transfer and critical
     * rules as falls; their head hits wound the crew through the shared crew-hit rules. Inferno missiles and
     * heat-causing weapons heat the Mek in this turn's Heat Phase (TW pp. 141, 159): a hit's heat is recorded just
     * before its damage, where the attack's earlier hits leave it to strike, through the armor there as it is then
     * (Core p. 201).
     */
    async applyWeaponHits(
        force: CBTForce,
        instanceId: string,
        hits: readonly MekWeaponHit[],
        target: 'committed' | 'pending',
        dispatch: CBTForceUnitCommandDispatch,
    ): Promise<boolean> {
        const snapshot = this.snapshot(force, instanceId);
        if (!snapshot || snapshot.state.turn.weaponAttack) return false;
        if (!hits.length) return true;
        const saved = await dispatch({ type: 'replace-turn-state', turn: { ...snapshot.state.turn,
            weaponAttack: { target, hits } } }, false);
        if (!saved.accepted || !saved.changed) return false;
        // A new attack follows automation settings. Only an explicit badge review forces interaction.
        // Closing a review leaves the accepted attack on the unit. Its caller must not submit it again.
        await this.resumePendingCriticalEvents(force, instanceId, dispatch, false);
        return this.snapshot(force, instanceId)?.editContext.owner === snapshot.editContext.owner;
    }

    /** Advance one damage edit, then let any critical or breach it caused resolve before the next edit. */
    private async advanceWeaponAttack(force: CBTForce, instanceId: string, snapshot: MekSnapshot,
        attack: MekPendingWeaponAttack, dispatch: CBTForceUnitCommandDispatch, interactive: boolean): Promise<boolean> {
        const [first, ...rest] = attack.hits;
        if (!first) {
            const turn = snapshot.state.turn;
            const fall = turn.pendingFallConsequences;
            if (fall?.stage === 'damage') {
                return (await dispatch({ type: 'replace-turn-state', turn: { ...turn, weaponAttack: undefined,
                    pendingFallConsequences: { ...fall, headHits: attack.headHits ?? 0 } } }, false)).changed;
            }
            const hits = await this.reviewPilotHits(snapshot, attack.headHits ?? 0,
                `weapon-hits:${instanceId}:${snapshot.query.stateRevision}:head`, false, interactive);
            if (hits === null) return false;
            const crew = hits ? await this.crewHitAutomation.resolveUnitHits(snapshot, hits, 'weapon-head-hit',
                { interactive, pendingDamage: attack.target === 'pending' }) : [];
            if (crew === null) return false;
            const result = await dispatch({ type: 'settle-mek-crew-hits', cause: 'weapon-attack',
                crew: this.crewHitAutomation.resolvedCrewEdits(snapshot, crew),
                deferredConsciousness: crew.filter(row => row.consciousness === 'deferred').map(row => row.id as CrewPositionId) }, false);
            if (result.accepted) this.crewHitAutomation.showConsciousnessToasts(snapshot, crew);
            return result.accepted && result.changed;
        }
        const hit = 'location' in first && !attack.cursor ? this.floatHit(snapshot.entity, first) : first;
        if (hit.outsideHeat && hit.outsideHeat > 0) {
            const located = 'location' in hit;
            const remaining = located && hit.damage ? [{ ...hit, outsideHeat: undefined }, ...rest] : rest;
            const next = remaining.length || attack.headHits ? { ...attack, hits: remaining } : undefined;
            const result = await dispatch({ type: 'add-outside-heat', amount: hit.outsideHeat, target: attack.target,
                ...(located ? { location: { code: hit.location, rear: hit.rear }, source: hit.source } : {}), attackStep: { next } }, false);
            return result.accepted && result.changed;
        }
        if (!('location' in hit)) return this.storeAttackStep(snapshot, { ...attack, hits: rest }, [], dispatch);
        return (await this.applyDamageGroup(force, instanceId, hit, attack.target, dispatch, interactive,
            { ...attack, hits: [hit, ...rest] })) >= 0;
    }

    private async storeAttackStep(snapshot: MekSnapshot, next: MekPendingWeaponAttack,
        chances: readonly MekPendingCriticalChanceV2[], dispatch: CBTForceUnitCommandDispatch): Promise<boolean> {
        const turn = snapshot.state.turn;
        return (await dispatch({ type: 'replace-turn-state', turn: { ...turn,
            weaponAttack: next.hits.length || next.headHits ? next : undefined,
            ...(chances.length ? { pendingCriticalEvents: [...turn.pendingCriticalEvents ?? [], ...chances] } : {}) } }, false)).changed;
    }

    /**
     * Applies one damage group with armor, transfer and critical rules. Resolves to the pilot hits it
     * dealt: a head hit that damaged the 'Mech wounds the crew (TW p.41, Core p.117).
     */
    private async applyDamageGroup(
        force: CBTForce,
        instanceId: string,
        group: MekDamageGroup,
        target: 'committed' | 'pending',
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
        attack?: MekPendingWeaponAttack,
    ): Promise<number> {
        const cursor = attack?.cursor;
        const { location: sourceCode, rear: rearArc, damage: incomingDamage, throughArmorCritical } = group;
        const perspective = target === 'pending' ? 'preview' : 'committed';
        // A committed mark must also fit beside any damage already pending on the sheet.
        const available = (read: (view: 'preview' | 'committed') => number) => target === 'pending'
            ? read('preview') : Math.min(read('preview'), read('committed'));
        let damage = cursor?.damage ?? incomingDamage;
        let code: string | null = cursor ? cursor.location : sourceCode;
        let groupDamaged: boolean = !!cursor?.damaged;
        let sharedCompositePip: boolean = !!cursor?.shared;
        const initial = this.snapshot(force, instanceId);
        if (!initial) return 0;
        const floatingCore = group.floatingCritical && initial.ruleset === 'core-2026';
        const topology = getTopologyFor([...initial.index.locations.values()].map(location => location.code));
        // A rifle hit loses 3 points against the armor where it strikes (`rifleHitDamage`).
        if (!cursor && group.source.kind === 'weapon' && group.source.rifle) {
            const location = [...initial.index.locations.values()].find(row => row.code === sourceCode);
            const face = location && struckArmorFace(initial.index, location.id, rearArc && MEK_TORSO_LOCATIONS.has(sourceCode));
            const armor = face ? available(view => initial.query.remainingArmor(face.id, view)) : 0;
            damage = rifleHitDamage(initial.ruleset, damage, { entity: initial.entity, location: sourceCode, armor });
        }
        // A tandem-charge warhead checks the armor it reaches through an already missing limb (TO:AUE p.184).
        // AP autocannon rounds do so only under Core (Core p.191, errata; TW p.140).
        let armorPiercingCheck = cursor?.piercing;
        let structureDamaged: boolean = !!cursor?.structureDamaged;
        let criticalCode = cursor?.criticalCode ?? sourceCode;
        let struckArmor: ArmorType | null = cursor?.struckArmor ?? null;
        let tacNegated: boolean = !!cursor?.tacNegated;
        const specialCritical = throughArmorCritical || (group.source.kind === 'physical' && !!group.source.infantryCritical);
        const piercingAmmo = group.source.kind === 'weapon' && (group.source.ammo === 'armor-piercing' || group.source.ammo === 'tandem-charge');
        const headHits = () => (attack?.headHits ?? 0) + (groupDamaged && sourceCode === 'HD' ? mekHeadHitPilotHits(initial.entity) : 0);
        const finish = (): MekPendingWeaponAttack => ({ target, hits: attack!.hits.slice(1), headHits: headHits() || undefined });
        const progress = (location: string | null, points: number, pastArmor = false): MekPendingWeaponAttack | undefined => {
            if ((!location || (!points && !sharedCompositePip)) && !specialCritical && (!armorPiercingCheck || structureDamaged)) {
                const next = finish();
                return next.hits.length || next.headHits ? next : undefined;
            }
            return { ...attack!, cursor: { location, damage: points,
                pastArmor: pastArmor || undefined, shared: sharedCompositePip || undefined,
                damaged: (specialCritical || sourceCode === 'HD') && groupDamaged || undefined,
                structureDamaged: piercingAmmo && structureDamaged || undefined,
                criticalCode: specialCritical && criticalCode !== sourceCode ? criticalCode : undefined,
                struckArmor: specialCritical && (struckArmor === 'HARDENED' || struckArmor === 'ANTI_PENETRATIVE_ABLATION') ? struckArmor : undefined,
                tacNegated: tacNegated || undefined, piercing: structureDamaged ? undefined : armorPiercingCheck } };
        };
        const visited = new Set<string>();
        while (code && (damage > 0 || sharedCompositePip) && !visited.has(code)) {
            visited.add(code);
            let snapshot = this.snapshot(force, instanceId);
            const location = snapshot && [...snapshot.index.locations.values()].find(row => row.code === code);
            if (!snapshot || !location) break;
            const rear = rearArc && MEK_TORSO_LOCATIONS.has(code);
            const nextCode: string | null = topology[code as keyof typeof topology]?.transfersTo ?? null;
            // A severed limb can still have recorded armor and structure marks.
            if (snapshot.query.locationStatus(location.id, perspective) === 'destroyed') {
                if (throughArmorCritical && code === criticalCode && nextCode) criticalCode = nextCode;
                code = nextCode;
                continue;
            }
            const face = struckArmorFace(snapshot.index, location.id, rear);
            if (!face) break;
            let modularDamage = 0;
            const pastArmor = cursor?.pastArmor && code === cursor.location;
            if (damage > 0 && !pastArmor) {
                modularDamage = Math.min(damage, available(view => modularArmorAt(snapshot!, location.id, view)));
                damage -= modularDamage;
            }
            const remainingArmor = available(view => snapshot!.query.remainingArmor(face.id, view));
            const armor = resolveArmorDamage(
                snapshot.ruleset,
                damage,
                remainingArmor,
                location.armor.type,
                group.source,
                snapshot.entity,
            );
            const armorPips = pastArmor ? 0 : modularDamage + armor.armorDamage;
            if (armorPips > 0) {
                const armorCommand = { type: 'damage-armor' as const, faceId: face.id, amount: armorPips, target };
                const criticalArmor = armorForCriticalCheck(snapshot.ruleset, location.armor.type, remainingArmor, armor.armorDamage);
                if (code === criticalCode) {
                    struckArmor = ignoresSpecialArmor(snapshot.ruleset, criticalArmor, group.source)
                        ? null : criticalArmor;
                    // Core p.91: ablation negates the TAC as the hit lands, including one whose damage transfers.
                    tacNegated ||= throughArmorCritical && snapshot.ruleset === 'core-2026'
                        && struckArmor === 'ANTI_PENETRATIVE_ABLATION';
                }
                const modifiers = code === sourceCode || armorPiercingCheckPassesDestroyedLocation(snapshot.ruleset, group.source)
                    ? armorPiercingCheckModifiers(snapshot.ruleset, criticalArmor, group.source,
                        snapshot.entity.isIndustrial() && location.armor.armor.bar < 10)
                    : null;
                armorPiercingCheck = modifiers ? { locationId: location.id, modifiers } : undefined;
                if (attack) {
                    groupDamaged = true;
                    const breach = this.prepareBreach(snapshot, location.id, target, { faceId: face.id, damage: armor.armorDamage });
                    return (await dispatch({ ...armorCommand, attackStep: { next: progress(code, armor.remainingDamage, true), breach } }, false)).changed ? 0 : -1;
                }
                const result = await dispatch(armorCommand, false);
                groupDamaged ||= result.accepted;
                if (result.accepted) await this.resolveBreachOrFlood(force, instanceId, { faceId: face.id, target }, dispatch);
            }
            if (!pastArmor) damage = armor.remainingDamage;
            snapshot = this.snapshot(force, instanceId);
            if (!snapshot) break;
            const remainingInternal = available(view => snapshot!.query.remainingInternal(location.id, view));
            const receivedSharedCompositePip: boolean = sharedCompositePip;
            const sharedInternalDamage: number = receivedSharedCompositePip && remainingInternal > 0 ? 1 : 0;
            sharedCompositePip = false;
            const construction = structureConstructionKind(location.structure.structure);
            const kind = construction === 'composite' || construction === 'reinforced' ? construction : 'standard';
            const structureIncomingDamage = damage;
            const structure = resolveMekStructureDamage(damage, Math.max(0, remainingInternal - sharedInternalDamage), kind);
            const internalDamage: number = sharedInternalDamage + structure.internalDamage;
            const internalCommand = { type: 'damage-internal' as const, locationId: location.id, amount: internalDamage,
                target, armorDamagedBySameHit: armorPips > 0 || !!pastArmor };
            if (internalDamage > 0) {
                if (attack) {
                    groupDamaged = structureDamaged = true;
                } else {
                    const result = await dispatch(internalCommand, false);
                    groupDamaged ||= result.accepted;
                    structureDamaged ||= result.accepted;
                    if (result.accepted) {
                        await this.resolveCriticalChance(
                            force,
                            instanceId,
                            location.id,
                            target,
                            { locationDestroyed: floatingCore
                                && this.snapshot(force, instanceId)?.query.remainingInternal(location.id, perspective) === 0 },
                            dispatch,
                            interactive,
                        );
                    }
                }
            }
            damage = structure.overflowDamage;
            sharedCompositePip = !receivedSharedCompositePip
                && compositeStructurePipCarries(snapshot.ruleset, kind, structureIncomingDamage, remainingInternal, internalDamage)
                && this.canShareCompositePip(force, instanceId, nextCode, rearArc, perspective);
            // Core pp.91, 95: damage carries a TAC past an already destroyed location, and a floating TAC also
            // follows overflow from a location this shot destroyed. Its explosive slots have been checked above.
            if (throughArmorCritical && code === criticalCode && nextCode && (damage > 0 || sharedCompositePip)
                && (remainingInternal === 0 || floatingCore)) {
                criticalCode = nextCode;
                struckArmor = null;
            }
            if (attack && internalDamage > 0) {
                const chance = this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no' ? undefined
                    : this.createCriticalChance(snapshot, location.id, target, { locationDestroyed: floatingCore && internalDamage === remainingInternal });
                return (await dispatch({ ...internalCommand, criticalChance: chance, attackStep: { next: progress(nextCode, damage) } }, false)).changed ? 0 : -1;
            }
            code = nextCode;
        }
        const chances: MekPendingCriticalChanceV2[] = [];
        const check = async (locationId: LocationId, context: DirectCriticalChanceContext) => {
            if (!attack) return this.resolveCriticalChance(force, instanceId, locationId, target, context, dispatch, interactive);
            if (this.options.cbtAutomationMode('criticalHitChanceCheck') === 'no') return;
            const chance = this.createCriticalChance(initial, locationId, target, context);
            if (chance) chances.push(chances.some(row => row.eventId === chance.eventId)
                ? { ...chance, eventId: `${uuidv4()}:${locationId}` } : chance);
        };
        const infantry = group.source.kind === 'physical' ? group.source.infantryCritical : undefined;
        if ((throughArmorCritical || infantry) && groupDamaged && !tacNegated) {
            const latest = this.snapshot(force, instanceId);
            const location = latest && [...latest.index.locations.values()].find(row => row.code === criticalCode);
            // Core p.91 (errata v0.2) and IO:AE p.80 restrict these armor effects to a genuine 2.
            const ablation = throughArmorCritical && struckArmor === 'ANTI_PENETRATIVE_ABLATION';
            if (location) {
                const hardened = (throughArmorCritical && struckArmor === 'HARDENED')
                    || swarmCriticalModifier(initial.ruleset, struckArmor, group.source) === -2;
                await check(location.id, {
                    causeModifiers: hardened ? [HARDENED_CRITICAL_MODIFIER] : ablation ? [ABLATION_CRITICAL_MODIFIER] : [],
                    locationDestroyed: floatingCore
                        && latest.query.remainingInternal(location.id, perspective) === 0,
                });
            }
        }
        // Core p.191 stacks it with a TAC; TW p.140 and Core make only the standard check once structure is damaged.
        if (armorPiercingCheck && !structureDamaged) {
            await check(armorPiercingCheck.locationId, { causeModifiers: armorPiercingCheck.modifiers });
        }
        if (attack) return await this.storeAttackStep(initial, finish(), chances, dispatch) ? 0 : -1;
        return groupDamaged && sourceCode === 'HD' ? mekHeadHitPilotHits(initial.entity) : 0;
    }

    private canShareCompositePip(
        force: CBTForce,
        instanceId: string,
        locationCode: string | null,
        rearArc: boolean,
        perspective: 'committed' | 'preview',
    ): boolean {
        if (!locationCode) return false;
        const snapshot = this.snapshot(force, instanceId);
        const location = snapshot && [...snapshot.index.locations.values()]
            .find(candidate => candidate.code === locationCode);
        if (!snapshot || !location
            || structureConstructionKind(location.structure.structure) !== 'composite') return false;
        const rear = rearArc && MEK_TORSO_LOCATIONS.has(locationCode);
        const face = location.armorFaceIds
            .map(faceId => snapshot.index.armorFaces.get(faceId))
            .find(candidate => candidate?.face === (rear ? 'rear' : 'front'));
        if (!face || snapshot.query.remainingArmor(face.id, perspective) > 0
            || snapshot.query.remainingInternal(location.id, perspective) <= 0) return false;
        return modularArmorAt(snapshot, location.id, perspective) === 0;
    }

    private async reviewPilotHits(
        snapshot: MekSnapshot,
        hits: number,
        eventId: string,
        allowCancel = false,
        interactive = false,
    ): Promise<number | null> {
        if (hits <= 0) return 0;
        const event: AutomationReviewEvent = Object.freeze({
            id: eventId,
            subject: this.subject(snapshot),
            event: 'Pilot Hits and Consciousness',
            description: `Apply ${hits} pilot hit${hits === 1 ? '' : 's'} and resolve consciousness.`,
            delta: hits,
        });
        const accepted = await this.automation.resolve(
            'pilotHitsAndConsciousnessCheck',
            [event],
            { title: 'Review Pilot Injury', allowCancel, interactive },
        );
        if (accepted === null) return null;
        return accepted?.has(event.id) ? hits : 0;
    }

    /**
     * Heat and submerged-Life-Support damage are separate origin/next damage
     * groups. Resolve both consciousness sequences before mutating crew state
     * so CLOSE cannot leave a half-applied group that is duplicated on retry.
     */
    private async applyLifeSupportHits(
        force: CBTForce,
        instanceId: string,
        staged: Pick<StagedMekHeatEffects, 'heatLifeHits' | 'drowningHits'>,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
    ): Promise<readonly AppliedMekLifeSupportDamage[] | null> {
        const initial = this.snapshot(force, instanceId);
        if (!initial) return null;
        let projected = new Map(orderedCrewPositions(initial).map(position => {
            const state = initial.query.crewState(position.id);
            return [position.id, Object.freeze({
                wounds: state.wounds,
                unconscious: state.unconscious,
            })] as const;
        }));
        const groups: readonly [AppliedMekLifeSupportDamage['kind'], string, number][] = [
            ['life-support-damage', 'heat', staged.heatLifeHits],
            ['life-support-drowning', 'drowning', staged.drowningHits],
        ];
        const resolvedGroups: Readonly<{
            readonly resolved: readonly ResolvedCrewHits[];
            readonly notification: AppliedMekLifeSupportDamage;
        }>[] = [];

        for (const [presentationKind, eventKind, hits] of groups) {
            if (hits <= 0) continue;
            const beforeGroup = projected;
            const resolved = await this.crewHitAutomation.resolveUnitHits(
                initial,
                hits,
                `life-support:${eventKind}:${instanceId}:${initial.query.stateRevision}`,
                { projected, interactive },
            );
            if (resolved === null) return null;
            const appliedHits = resolved.reduce((total, plan) => total + Math.max(
                0,
                plan.wounds - (beforeGroup.get(plan.id as CrewPositionId)?.wounds ?? plan.wounds),
            ), 0);
            resolvedGroups.push(Object.freeze({
                resolved,
                notification: Object.freeze({ kind: presentationKind, hits: appliedHits }),
            }));
            projected = new Map(resolved.map(plan => [plan.id as CrewPositionId, Object.freeze({
                wounds: plan.wounds,
                unconscious: plan.unconscious,
            })]));
        }
        const finalPlans = resolvedGroups.at(-1)?.resolved ?? [];
        if (initial.state.turn.heatAmmo) {
            const settled = await dispatch({ type: 'settle-mek-crew-hits', cause: 'heat-ammo',
                crew: this.crewHitAutomation.resolvedCrewEdits(initial, finalPlans), deferredConsciousness: [] }, false);
            if (!settled.changed) return null;
        } else if (!await this.crewHitAutomation.applyResolvedHits(initial, finalPlans, dispatch)) return null;
        this.crewHitAutomation.showConsciousnessToasts(
            initial,
            resolvedGroups.flatMap(group => group.resolved),
        );
        return Object.freeze(resolvedGroups.map(group => group.notification));
    }

    /** Apply this fall stage's crew edits and advance its saved position in the same command. */
    private async settleFallCrew(snapshot: MekSnapshot, stage: 'head-hits' | 'crew-hits',
        hits: number | ReadonlyMap<CrewPositionId, number>, dispatch: CBTForceUnitCommandDispatch,
        interactive: boolean): Promise<boolean> {
        const resolved = await this.crewHitAutomation.resolveUnitHits(snapshot, hits,
            `fall:${snapshot.instanceId}:${snapshot.query.stateRevision}`, { interactive });
        if (resolved === null) return false;
        const result = await dispatch({ type: 'settle-mek-crew-hits', cause: stage,
            crew: this.crewHitAutomation.resolvedCrewEdits(snapshot, resolved),
            deferredConsciousness: resolved.filter(row => row.consciousness === 'deferred').map(row => row.id as CrewPositionId),
        }, false);
        if (result.changed) this.crewHitAutomation.showConsciousnessToasts(snapshot, resolved);
        return result.accepted && result.changed;
    }

    private async explodeAmmo(
        force: CBTForce,
        instanceId: string,
        componentId: ComponentId,
        dispatch: CBTForceUnitCommandDispatch,
        interactive = false,
    ): Promise<string | null> {
        const initial = this.snapshot(force, instanceId);
        if (!initial) return null;
        const saved = initial.state.turn.heatAmmo;
        if (!saved || saved.bin !== componentId) return null;
        const skipUnavailableBin = async () => {
            const { heatLifeHits, drowningHits } = saved;
            const result = await dispatch({ type: 'replace-turn-state', turn: { ...initial.state.turn,
                heatAmmo: { heatLifeHits, drowningHits } } }, false);
            return result.changed ? 'no eligible ammunition remains; no explosion applied' : null;
        };
        const slot = [...initial.index.slots.values()].find(candidate =>
            candidate.componentIds.includes(componentId));
        if (!slot || initial.query.remainingAmmo(componentId) === 0) return skipUnavailableBin();
        const profile = initial.query.mekCriticalRollProfile(slot.locationId, 'committed');
        const results = profile.validRolls.find(dice => {
            const plan = initial.query.mekCriticalRoll(slot.locationId, dice, 'committed');
            return plan.kind === 'applied' && plan.slotId === slot.id;
        });
        if (!results) return skipUnavailableBin();
        const { plan, prototypeCaseRoll } = rolledExplosionPlan(initial, { type: 'apply-mek-critical-roll',
            locationId: slot.locationId, results, target: 'committed', prototypeCaseRoll: saved?.vent });
        if (plan.kind !== 'applied' || (!plan.explosion && !plan.pendingExplosion)) {
            return skipUnavailableBin();
        }

        // The heat check is the explosion gate. Preflight its unavoidable crew injury,
        // then bypass generic critical-hit automation so one accepted heat event cannot
        // open a second internal-explosion review for the same ammunition bin.
        const pilotHits = plan.explosion?.pilotHits
            ?? gameRulesFor(initial.ruleset).getMekInternalExplosionPilotHits();
        const { shutdown, malfunction, ...remaining } = saved;
        const heatAmmo = { ...remaining, vent: prototypeCaseRoll };
        const save = (progress: typeof heatAmmo) => {
            const current = this.snapshot(force, instanceId);
            return current ? dispatch({ type: 'replace-turn-state', turn: { ...current.state.turn, heatAmmo: progress } }, false)
                .then(result => result.accepted) : Promise.resolve(false);
        };
        if ((shutdown !== undefined || malfunction || saved.vent !== prototypeCaseRoll) && !await save(heatAmmo)) return null;
        const resolvedCrew = await this.crewHitAutomation.resolveUnitHits(
            initial, pilotHits, `heat-ammo:${instanceId}:${componentId}`,
            { interactive, progress: heatAmmo.consciousness, saveProgress: consciousness => save({ ...heatAmmo, consciousness }) },
        );
        if (resolvedCrew === null) return null;

        const eventId = uuidv4();
        const result = await dispatch({
            type: 'apply-mek-critical-roll',
            locationId: slot.locationId,
            results,
            target: 'committed',
            applyExplosion: true,
            heatAmmoBin: componentId,
            explosionFollowUp: { eventId, checkCriticals: this.options.cbtAutomationMode('criticalHitChanceCheck') !== 'no',
                ...(pilotHits ? { consciousness: { completedStages: pilotHits,
                    failed: resolvedCrew.filter(row => row.unconscious).map(row => row.id as CrewPositionId).sort() } } : {}) },
            applyPilotHits: false,
            ...(prototypeCaseRoll === undefined ? {} : { prototypeCaseRoll }),
        }, false);
        const owed = this.snapshot(force, instanceId)?.state.turn.pendingCriticalEvents?.[0];
        if (!result.accepted || owed?.type !== 'explosion' || owed.eventId !== eventId) return null;
        if (!await this.resolvePendingExplosion(force, instanceId, owed, dispatch, resolvedCrew)) return null;
        if (!await this.resumePendingCriticalEvents(force, instanceId, dispatch, interactive)) return null;

        const explosion = plan.explosion;
        const rawDamage = explosion?.rawDamage ?? plan.pendingExplosion?.rawDamage ?? 0;
        const details = [
            `${plan.equipment} exploded for ${rawDamage} damage in `
                + `${getMekLocationLabel(plan.targetLocationCode) ?? plan.targetLocationCode}`,
        ];
        const appliedPilotHits = resolvedCrew.reduce((total, crew) => {
            const before = initial.query.crewState(crew.id as CrewPositionId).wounds;
            return total + Math.max(0, crew.wounds - before);
        }, 0);
        if (appliedPilotHits > 0) {
            details.push(`${appliedPilotHits} pilot hit${appliedPilotHits === 1 ? '' : 's'} applied`);
        }
        if (explosion?.automaticCritical) {
            details.push(
                `automatic critical: ${explosion.automaticCritical.equipment} in `
                    + `${getMekLocationLabel(explosion.automaticCritical.locationCode)
                        ?? explosion.automaticCritical.locationCode} `
                    + `(slot ${explosion.automaticCritical.slotNumber})`,
            );
        }
        return details.join('; ');
    }

    private floatHit(entity: MekEntity, group: MekDamageGroup): MekDamageGroup {
        if (!group.throughArmorCritical || group.floatingCritical
            || !this.options.options().CBTOptionalRules.floatingCriticals) return group;
        const { result } = rollFloatingMekHitLocation(entity, group.arc);
        return { ...group, location: result.location!, rear: result.rear, floatingCritical: true };
    }

    private locationUnderwater(snapshot: MekSnapshot, locationCode: string): boolean {
        const water = resolveMekUnitWaterState(
            snapshot.entity,
            snapshot.query.turnState().cover,
            snapshot.query.hasCondition('prone'),
        );
        return water.submerged || (water.partiallyUnderwater && snapshot.entity.locationIsLeg(locationCode));
    }

    private snapshot(force: CBTForce, instanceId: string): MekSnapshot | null {
        const snapshot = force.getUnitSnapshot(instanceId);
        return snapshot && hasMekRuntime(snapshot) ? snapshot as MekSnapshot : null;
    }

    private subject(snapshot: MekSnapshot): string {
        return directAutomationSubject(snapshot, this.options.options().displayUnitNameFormat);
    }

    private toast(snapshot: MekSnapshot, message: string, type: Toast['type']): void {
        this.automationToasts.show(
            String(snapshot.instanceId),
            this.subject(snapshot),
            message,
            type,
        );
    }
}

const DESTROYED_LOCATION_CRITICAL_NOTE = 'Only explosive hits take effect in a destroyed location.';

function mekExplosionDescription(snapshot: MekSnapshot, explosion: MekEquipmentExplosionPlanV2): string {
    const { shots, rawDamage, locations } = explosion;
    const base = explosionBaseDamage(rawDamage, shots);
    const protection = locations[0]?.protection;
    if (protection && protection !== 'none') {
        return `${base} ${mekExplosionProtectionBadge(protection)} ${gameRulesFor(snapshot.ruleset).getMekExplosionProtectionNote(protection)}`;
    }
    return base + (locations.length > 1 ? ' Excess damage transfers inward, bypassing armor.' : '')
        + (snapshot.ruleset === 'core-2026' && rawDamage > 20
            ? ' Each explosion is capped at 20 internal damage. Excess damage vents through armor if the last location survives.'
            : '');
}

function mekExplosionEffects(explosion: MekEquipmentExplosionPlanV2): string[] {
    const effects = explosion.locations.map(row => {
        const parts = [getMekLocationLabel(row.locationCode) ?? row.locationCode];
        if (row.protection !== 'none') parts.push(mekExplosionProtectionBadge(row.protection));
        if (row.internalDamage) parts.push(`${row.internalDamage} internal`);
        if (row.armorDamage) parts.push(`${row.armorDamage} ${row.armorRear ? 'rear ' : ''}armor`);
        if (!row.internalDamage && !row.armorDamage) parts.push('No damage');
        return parts.join(' · ');
    });
    if (explosion.pilotHits) {
        effects.push(`MechWarrior feedback · ${explosion.pilotHits} hit${explosion.pilotHits === 1 ? '' : 's'}`);
    }
    const critical = explosion.automaticCritical;
    if (critical) {
        effects.push(`Automatic critical · ${critical.equipment} · ${getMekLocationLabel(critical.locationCode) ?? critical.locationCode} slot ${critical.slotNumber}`);
    }
    return effects;
}

/** The dice as rolled: `2 + 4 = 6`, modified `2 + 4 − 1 = 5`; one unmodified die stands alone. */
function describeRoll(dice: readonly number[], modifier: number, total: number): string {
    const terms = dice.join(' + ')
        + (modifier === 0 ? '' : ` ${modifier > 0 ? '+' : '−'} ${Math.abs(modifier)}`);
    return dice.length === 1 && modifier === 0 ? terms : `${terms} = ${total}`;
}

interface CaseIICheck {
    readonly total: number;
    readonly discarded: boolean;
}

/** Total Warfare CASE II: each critical hit is discarded on its own 8+. */
function rollCaseIIChecks(hits: number): readonly CaseIICheck[] {
    return Array.from({ length: hits }, () => {
        const total = twoD6Total(roll2D6());
        return Object.freeze({ total, discarded: total >= 8 });
    });
}

function describeCaseIICheck(check: CaseIICheck, index: number): string {
    return `CASE II check ${index + 1}: ${check.total} vs 8+ — ${check.discarded ? 'critical discarded' : 'critical applies'}`;
}

function caseIIDiscards(hits: number, checks: readonly CaseIICheck[]): readonly boolean[] {
    return Object.freeze(Array.from({ length: hits }, (_, index) => checks[index]?.discarded ?? false));
}

function describeCriticalChance(result: MekCriticalChanceResult): string {
    if (result.kind === 'none') return 'No critical hit';
    if (result.kind === 'blown-off') return 'Location blown off';
    return `${result.count} critical hit${result.count === 1 ? '' : 's'}`;
}

function criticalChanceResult(result: MekCriticalChanceResult): MekPendingCriticalChanceResultV2 {
    if (result.kind === 'none') return 'none';
    if (result.kind === 'blown-off') return 'blown-off';
    return result.count;
}

function mekLifeSupportHits(staged: StagedMekHeatEffects): number {
    return staged.heatLifeHits + staged.drowningHits;
}

function lifeSupportReviewDescriptions(staged: StagedMekHeatEffects): readonly string[] {
    return Object.freeze([
        ...(staged.heatLifeHits > 0
            ? [cbtUnitCheckReviewDescription('life-support-damage', {
                hits: staged.heatLifeHits,
            })]
            : []),
        ...(staged.drowningHits > 0
            ? [cbtUnitCheckReviewDescription('life-support-drowning', {
                hits: staged.drowningHits,
            })]
            : []),
    ]);
}

/** Why the Mek falls, as the falling-damage review says it. */
function fallSourceMessage(reason: string, missedDeathFromAbove: boolean, jumpIntoWater: boolean, depth: number): string {
    if (missedDeathFromAbove) return 'The missed death from above drops the Mek 2 levels; all damage strikes the rear.';
    if (jumpIntoWater) return `The Mek tumbles to the bottom of the water, falling ${depth} level${depth === 1 ? '' : 's'}.`;
    if (/stand|get.?up/i.test(reason)) return 'The stand-up attempt failed, so the Mek falls again.';
    if (/thrash/i.test(reason)) return 'The thrash\'s Piloting Skill Roll failed: falling damage as for a failed attempt to stand.';
    return reason === 'Automatic fall'
        ? 'The Mek falls automatically.'
        : 'A failed Piloting Skill Roll caused the Mek to fall.';
}

/** A thrash is made prone, and failing its roll deals falling damage as a failed attempt to stand (TW p. 151). */
/** The roll a swarmed 'Mech makes on landing a jump to shake the infantry off (TW p. 222). */
const SHAKE_OFF_JUMP = 'shake-off-jump';

/** A jump shakes the infantry off into the landing hex; each trooper takes 1 point per Jump MP used. */
function jumpShakeOff(snapshot: MekSnapshot): SwarmShakeOffCause {
    return Object.freeze({
        kind: 'jump',
        jumpMp: snapshot.state.movementPsr.movement?.distance ?? 0,
        waterDepth: coverWaterDepth(snapshot.query.turnState().cover),
    });
}

function fallShakeOff(snapshot: MekSnapshot): SwarmShakeOffCause {
    return Object.freeze({ kind: 'fall', waterDepth: coverWaterDepth(snapshot.query.turnState().cover) });
}

function deepWaterShakeOff(snapshot: MekSnapshot): SwarmShakeOffCause {
    return Object.freeze({ kind: 'deep-water', waterDepth: coverWaterDepth(snapshot.query.turnState().cover) });
}

function thrashFailureFalls(triggerKind: string): boolean {
    return triggerKind === 'made-thrash';
}

function coverWaterDepth(cover: string | null): number {
    if (!cover?.startsWith('underwater-depth-')) return 0;
    return Math.max(0, Number(cover.slice('underwater-depth-'.length)) || 0);
}

function randomIndex(length: number): number {
    return Math.max(0, Math.min(length - 1, Math.floor(Math.random() * length)));
}


/**
 * An explosion meeting prototype CASE rolls 1D6 for its vent (IO:AE p. 65); the plan is made again with that roll. A
 * roll the command already carries is kept.
 */
function withPrototypeCaseRoll(
    plan: MekCriticalRollPlanV2,
    roll: number | undefined,
    project: (roll: number) => MekCriticalRollPlanV2,
): Readonly<{ plan: MekCriticalRollPlanV2; roll?: number }> {
    if (roll !== undefined || plan.kind !== 'applied' || plan.explosion?.prototypeCaseRoll !== null) {
        return Object.freeze({ plan, ...(roll === undefined ? {} : { roll }) });
    }
    const rolled = rollD6();
    return Object.freeze({ plan: project(rolled), roll: rolled });
}

function rolledExplosionPlan(snapshot: MekSnapshot, command: Extract<CBTUnitCommand, { type: 'apply-mek-critical-roll' }>) {
    let hotLoadExplosion = command.hotLoadExplosion;
    const project = (caseRoll?: number) => snapshot.query.mekCriticalRoll(
        command.locationId, command.results, command.target,
        { hotLoadExplosion, prototypeCaseRoll: caseRoll, destructionCheck: command.destructionCheck });
    let plan = project(command.prototypeCaseRoll);
    if (plan.kind === 'applied' && plan.hotLoadAmmoIds?.length && !hotLoadExplosion) {
        const dice = [rollD6(), rollD6()];
        const ammoComponentId = dice[0] + dice[1] <= 5
            ? plan.hotLoadAmmoIds[randomIndex(plan.hotLoadAmmoIds.length)] : undefined;
        hotLoadExplosion = { dice, ...(ammoComponentId ? { ammoComponentId } : {}) };
        plan = project(command.prototypeCaseRoll);
    }
    const prototypeCase = withPrototypeCaseRoll(plan, command.prototypeCaseRoll, project);
    return { plan: prototypeCase.plan, hotLoadExplosion, prototypeCaseRoll: prototypeCase.roll };
}

function reviewedMekHeatEffects(effects: PreparedEndTurnHeatEffects<StagedMekHeatEffects> | undefined): MekHeatAmmoProgress {
    const checks = effects?.applyEffects ? effects.staged.checks : [];
    const control = checks.find(row => row.check.kind === 'shutdown' || row.check.kind === 'startup');
    return {
        shutdown: control && heatShutdown(control),
        malfunction: control && isOverrideKitMalfunction(control) ? true : undefined,
        bin: checks.some(row => row.check.kind === 'ammo-explosion' && row.outcome === 'failed')
            ? effects?.staged.ammo?.componentId : undefined,
        heatLifeHits: effects?.applyPilotHits && effects.staged.heatLifeHits || undefined,
        drowningHits: effects?.applyPilotHits && effects.staged.drowningHits || undefined,
    };
}

function fallConsequences(prepared: PreparedMekFall, headHits: number,
    stage: MekPendingFallConsequencesV2['stage']): MekPendingFallConsequencesV2 {
    return {
        eventId: prepared.eventId,
        ...(prepared.noticeRoll !== undefined && { noticeRoll: prepared.noticeRoll }),
        totalDamage: prepared.damage.totalDamage,
        hitArcLabel: prepared.orientation.hitArcLabel,
        applyPilotHits: prepared.applyPilotHits,
        forceSeatbeltFailure: prepared.forceSeatbeltFailure,
        seatbeltPositionIds: Object.freeze(prepared.seatbelts
            .map(row => row.positionId)
            .sort()),
        headHits,
        stage,
    };
}

/** The unmodified shutdown roll triggers the kit even when its modifier avoids shutdown. */
function isOverrideKitMalfunction(row: RolledHeatCheck): boolean {
    return row.check.overrideKit === true && row.total === 2;
}

function heatShutdown(row: RolledHeatCheck): boolean | undefined {
    if (row.check.kind === 'shutdown' && row.outcome === 'failed') return true;
    if (row.check.kind === 'startup' && row.outcome === 'success') return false;
    return undefined;
}

function prototypeCaseDescription(roll: number | undefined): string {
    if (roll === undefined) return '';
    return ` CASE-P check: ${roll}, ${prototypeCaseFails(roll) ? 'it fails to vent the explosion' : 'it vents the explosion'}.`;
}
