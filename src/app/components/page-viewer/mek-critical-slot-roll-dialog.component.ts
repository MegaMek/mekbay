// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal, viewChild } from '@angular/core';

import type { CBTMekUnitSnapshot } from '../../models/cbt-unit-snapshot';
import { getMekLocationLabel } from '../../models/entity/types';
import {
    diceForSlotIndex,
    mekCriticalHitApplies,
    mekExplosionProtectionBadge,
    rollMekCriticalSlot,
    type MekCriticalRollPlanV2,
    type MekCriticalRollProfileV2,
    type MekInstalledExplosionProtection,
} from '../../models/runtime/mek-critical-hit-v2';
import type { MekPendingCriticalHitV2 } from '../../models/runtime/mek-turn-state-v2';
import { DiceRollerComponent } from '../dice-roller/dice-roller.component';

/** One slot of the location's critical table. */
export interface MekCriticalSlotRow {
    /** Absent for a slot that cannot be hit. */
    readonly option?: Readonly<{
        /** The dice that land on this slot. */
        dice: readonly number[];
        label: string;
        explosive: boolean;
    }>;
    /** A slot that cannot be hit because it was already destroyed. */
    readonly destroyed: boolean;
}

export interface MekCriticalSlotRollOutcome {
    /** False when the roll has no effect and the critical hit is discarded. */
    readonly applies: boolean;
    readonly slotNumber: number;
    readonly lines: readonly string[];
}

/** The automation owns the rules; this dialog only takes the roll or the picked slot and shows what it hits. */
export interface MekCriticalSlotRollDialogData {
    /** The unit taking the hit: automation can open this away from its record sheet. */
    readonly subject: string;
    /** This check's place among the unit's queued critical checks, such as `1/2`. */
    readonly queuePosition?: string;
    readonly locationLabel: string;
    readonly remainingHits: number;
    /** Only hits on explosive slots take effect in a destroyed location. */
    readonly locationDestroyed: boolean;
    readonly explosionProtection: MekInstalledExplosionProtection;
    readonly explosionProtectionNote: string | null;
    readonly diceCount: number;
    readonly slots: readonly MekCriticalSlotRow[];
    /** The dice the next roll lands on. */
    readonly roll: () => readonly number[];
    /** An inapplicable slot returns null so the player can roll again. */
    readonly describe: (results: readonly number[]) => MekCriticalSlotRollOutcome | null;
}

/** The dice to apply, or `discard` for a physical roll that hit no explosive slot. */
export type MekCriticalSlotRollDialogResult = readonly number[] | 'discard';

export function criticalHitEffects(plan: Extract<MekCriticalRollPlanV2, { kind: 'applied' }>): readonly string[] {
    const explosion = plan.explosion ?? plan.pendingExplosion;
    return [
        plan.armoredAbsorption ? 'Component armor absorbs the critical hit' : 'Critical slot is destroyed',
        ...(explosion ? [`${explosion.equipment} can explode for ${explosion.rawDamage} base damage`] : []),
    ];
}

/** A standalone roll and an owed hit use the same slot table, including transferred hits. */
export function mekCriticalSlotRollDialogData(
    unit: CBTMekUnitSnapshot,
    profile: MekCriticalRollProfileV2,
    subject: string,
    hit: Pick<MekPendingCriticalHitV2, 'target' | 'locationDestroyed' | 'remainingHits'>,
    queuePosition?: string,
): MekCriticalSlotRollDialogData {
    const targetCode = unit.index.locations.get(profile.targetLocationId)!.code;
    const source = getMekLocationLabel(profile.sourceLocationCode) ?? profile.sourceLocationCode;
    const target = getMekLocationLabel(targetCode) ?? targetCode;
    const slotRoll = (dice: readonly number[]) => unit.query.mekCriticalRoll(
        profile.sourceLocationId, dice, hit.target, { destructionCheck: hit.locationDestroyed });
    return {
        subject,
        ...(queuePosition ? { queuePosition } : {}),
        locationLabel: profile.sourceLocationId === profile.targetLocationId ? target : `${source} → ${target}`,
        remainingHits: hit.remainingHits,
        locationDestroyed: hit.locationDestroyed ?? false,
        explosionProtection: profile.explosionProtection,
        explosionProtectionNote: profile.explosionProtectionNote,
        diceCount: profile.diceCount,
        slots: Array.from({ length: profile.diceCount * 6 }, (_, slotIndex) => {
            const dice = diceForSlotIndex(targetCode, slotIndex);
            const plan = slotRoll(dice);
            return plan.kind === 'applied'
                ? { option: { dice, label: plan.equipment, explosive: plan.explosiveSlot }, destroyed: false }
                : { destroyed: plan.kind === 'not-applied' && plan.reason === 'already-damaged' };
        }),
        roll: () => rollMekCriticalSlot(profile.validRolls),
        describe: dice => {
            const plan = slotRoll(dice);
            if (plan.kind !== 'applied') return null;
            const applies = mekCriticalHitApplies(plan, hit.locationDestroyed);
            return {
                applies,
                slotNumber: plan.slotNumber,
                lines: [`Slot ${plan.slotNumber}: ${plan.equipment}`,
                    ...(applies ? criticalHitEffects(plan) : ['This critical hit is discarded.'])],
            };
        },
    };
}

interface StagedRoll {
    readonly dice: readonly number[];
    readonly outcome: MekCriticalSlotRollOutcome;
}

@Component({
    selector: 'mek-critical-slot-roll-dialog',
    imports: [DiceRollerComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <div class="panel glass preventZoomReset framed-borders has-shadow" (click)="$event.stopPropagation()">
            <div class="header">Critical Hit: {{ data.locationLabel }}</div>
            @if (data.queuePosition; as position) {
                <div class="critical-queue-position" [title]="'Critical check ' + position + ' on this unit'">
                    {{ position }}
                </div>
            }
            <div class="body">
                <div class="critical-dialog-body">
                    <div class="critical-subject">{{ data.subject }}</div>
                    @if (data.remainingHits > 1) {
                        <div class="guided-progress">
                            {{ data.remainingHits - 1 }} more critical hit{{ data.remainingHits === 2 ? '' : 's' }} to resolve
                        </div>
                    }
                    @if (data.locationDestroyed) {
                        <div class="explosion-protection" role="note">
                            Reroll inapplicable slots. An explosive hit resolves. A hit on any other eligible slot is discarded.
                        </div>
                    }
                    @if (data.explosionProtection !== 'none') {
                        <div class="explosion-protection" role="note">
                            <span class="protection-badge">{{ protectionBadge }}</span>
                            <span class="protection-note">{{ data.explosionProtectionNote }}</span>
                        </div>
                    }
                    @if (!staged()) {
                        <div
                            class="critical-random-row"
                            [class.roll-disabled]="isRolling()"
                            (click)="roll()"
                        >
                            <button
                                class="random-button"
                                type="button"
                                aria-label="Roll a random critical slot"
                                title="Roll a random critical slot"
                                [disabled]="isRolling()"
                            ></button>
                            <div
                                class="critical-dice-trigger"
                                role="button"
                                [attr.tabindex]="isRolling() ? -1 : 0"
                                aria-label="Roll critical slot dice"
                                [attr.aria-disabled]="isRolling()"
                                (keydown.enter)="roll()"
                                (keydown.space)="roll(); $event.preventDefault()"
                            >
                                <dice-roller
                                    #roller
                                    [diceCount]="data.diceCount"
                                    [showSum]="false"
                                    (finished)="stage($event.results)"
                                />
                            </div>
                        </div>
                    }
                    @if (staged(); as current) {
                        <div class="critical-result" [class.no-critical]="!current.outcome.applies" aria-live="polite">
                            @for (line of current.outcome.lines; track $index) {
                                <div>{{ line }}</div>
                            }
                        </div>
                    }
                    <div class="critical-slot-options" aria-label="Choose a critical slot manually">
                        @for (block of slotBlocks; track block.firstDieRange) {
                            <div
                                class="critical-slot-block"
                                [class.critical-slot-single-block]="block.firstDieRange === null"
                                role="group"
                                [attr.aria-label]="block.firstDieRange ? 'First die ' + block.firstDieRange : null"
                            >
                                @if (block.firstDieRange; as firstDieRange) {
                                    <div class="critical-slot-first-die" aria-hidden="true"
                                        [title]="'First die: ' + firstDieRange">{{ firstDieRange }}</div>
                                }
                                <div class="critical-slot-block-rows">
                                    @for (row of block.rows; track row.slotNumber) {
                                        @if (row.option; as option) {
                                            <div
                                                class="critical-slot-option"
                                                [class.critical-slot-hit]="stagedSlotNumber() === row.slotNumber"
                                                [class.critical-slot-dimmed]="staged() && stagedSlotNumber() !== row.slotNumber"
                                                [class.critical-slot-collapsed]="staged() && stagedSlotNumber() !== row.slotNumber"
                                            >
                                                <span class="critical-slot-number">{{ (row.slotNumber - 1) % 6 + 1 }}</span>
                                                <span class="critical-slot-name">
                                                    {{ option.label }}
                                                    @if (option.explosive) {
                                                        <svg
                                                            class="critical-slot-explosion-icon"
                                                            viewBox="0 0 24 24"
                                                            role="img"
                                                            aria-label="Can explode"
                                                        >
                                                            <path d="M12 1.5l2.2 5.1 4.6-3.2-.7 5.6 5.4.1-4.5 3.2 4.1 3.7-5.5-.7 1.5 5.3-4.5-3.1L12 22.5l-2.6-5-4.5 3.1 1.5-5.3-5.5.7L5 12.3.5 9.1 5.9 9l-.7-5.6 4.6 3.2L12 1.5Z" />
                                                            <circle cx="12" cy="12" r="2.5" />
                                                        </svg>
                                                    }
                                                </span>
                                                @if (stagedSlotNumber() === row.slotNumber) {
                                                    <button
                                                        class="bt-button critical-slot-hit-button"
                                                        type="button"
                                                        (click)="staged.set(null)"
                                                    >
                                                        UNDO
                                                    </button>
                                                } @else if (!staged()) {
                                                    <button
                                                        class="bt-button danger critical-slot-hit-button"
                                                        type="button"
                                                        [disabled]="isRolling()"
                                                        (click)="stage(option.dice)"
                                                    >
                                                        HIT
                                                    </button>
                                                }
                                            </div>
                                        } @else {
                                            <div class="critical-slot-unavailable"
                                                [class.critical-slot-destroyed]="row.destroyed"
                                                [class.critical-slot-hit]="stagedSlotNumber() === row.slotNumber"
                                                [class.critical-slot-dimmed]="staged() && stagedSlotNumber() !== row.slotNumber"
                                                aria-hidden="true"></div>
                                        }
                                    }
                                </div>
                            </div>
                        }
                    </div>
                    @if (data.locationDestroyed && !staged()) {
                        <button class="bt-button critical-non-explosive-action" type="button"
                            [disabled]="isRolling()" (click)="dialogRef.close('discard')">
                            PHYSICAL ROLL HIT AN ELIGIBLE NON-EXPLOSIVE SLOT · DISCARD CRITICAL
                        </button>
                    }
                </div>
            </div>
            <div class="actions">
                <button
                    class="bt-button primary"
                    type="button"
                    [disabled]="!staged()"
                    (click)="continueWithRoll()"
                >
                    {{ staged()?.outcome?.applies === false ? 'DISCARD' : data.remainingHits > 1 ? 'NEXT' : 'APPLY' }}
                </button>
                <button class="bt-button" type="button" [disabled]="isRolling()" (click)="close()">CLOSE</button>
            </div>
        </div>
    `,
    styleUrls: [
        './overlay/page-psr-warning-panel.component.scss',
        './mek-critical-dialog.component.scss',
    ],
})
export class MekCriticalSlotRollDialogComponent {
    readonly dialogRef = inject(DialogRef<MekCriticalSlotRollDialogResult | undefined>);
    readonly data = inject<MekCriticalSlotRollDialogData>(DIALOG_DATA);
    readonly roller = viewChild<DiceRollerComponent>('roller');
    readonly isRolling = computed(() => this.roller()?.isRolling() ?? false);
    /** The rolled or picked slot, shown before the player applies it. */
    readonly staged = signal<StagedRoll | null>(null);
    readonly stagedSlotNumber = computed(() => this.staged()?.outcome.slotNumber ?? null);
    readonly protectionBadge = mekExplosionProtectionBadge(this.data.explosionProtection);
    /** A two-dice location reads its table in two blocks picked by the first die. */
    readonly slotBlocks = (this.data.diceCount === 1 ? [null] : ['1–3', '4–6']).map((firstDieRange, block) => ({
        firstDieRange,
        rows: this.data.slots.slice(block * 6, block * 6 + 6)
            .map((row, index) => ({ ...row, slotNumber: block * 6 + index + 1 })),
    }));

    roll(): void {
        if (!this.isRolling()) this.roller()?.roll(this.data.roll());
    }

    stage(dice: readonly number[]): void {
        const outcome = this.data.describe(dice);
        this.staged.set(outcome ? { dice, outcome } : null);
    }

    continueWithRoll(): void {
        const staged = this.staged();
        if (staged) this.dialogRef.close(staged.dice);
    }

    close(): void {
        if (!this.isRolling()) this.dialogRef.close();
    }
}
