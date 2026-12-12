// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DIALOG_DATA,DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy,Component,computed,inject,signal,viewChild } from '@angular/core';

import { hasMekRuntime } from '../../models/cbt-unit-snapshot';
import type { LocationId } from '../../models/entity/entity-identifiers';
import { getMekLocationLabel } from '../../models/entity/types';
import type { CBTMekForceMember } from '../../models/force-member.model';
import {
mekExplosionProtectionBadge,
mekCriticalHitApplies,
rollMekCriticalSlot,
type MekCriticalMutationTarget,
type MekCriticalRollPlanV2,
type MekCriticalRollProfileV2,
} from '../../models/runtime/mek-critical-hit-v2';
import { isUnitEditContextCurrent,type UnitEditContext } from '../../models/runtime/unit-edit-context';
import { ToastService } from '../../services/toast.service';
import { uuidv4 } from '../../utils/uuid.util';
import { DiceRollerComponent } from '../dice-roller/dice-roller.component';

export interface MekCriticalRollDialogData {
    readonly member: CBTMekForceMember;
    readonly locationId: LocationId;
    readonly destructionCheck?: boolean;
    readonly target: MekCriticalMutationTarget;
    readonly context?: UnitEditContext;
}

@Component({
    selector: 'mek-critical-roll-dialog',
    imports: [DiceRollerComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <div class="panel glass preventZoomReset framed-borders has-shadow" (click)="$event.stopPropagation()">
            <div class="header">Critical Roll · {{ locationLabel() }}</div>
            <div class="body">
                <div class="critical-dialog-body">
                    @if (initialExplosionProtection !== 'none') {
                        <div class="explosion-protection" role="note">
                            <span class="protection-badge">{{ explosionProtectionLabel }}</span>
                            <span class="protection-note">{{ initialExplosionProtectionNote }}</span>
                        </div>
                    }
                    <dice-roller #roller [diceCount]="profile().diceCount" [showSum]="false" (finished)="onFinished($event)" />

                    @if (outcome(); as currentOutcome) {
                        <div class="critical-result" aria-live="polite">
                            {{ outcomeLabel(currentOutcome) }}
                        </div>
                        @if (currentOutcome.explosion; as explosion) {
                            <div class="explosion-result">
                                <strong>{{ explosion.equipment }} explodes for {{ explosion.rawDamage }} damage.</strong>
                                @for (damage of explosion.locations; track damage.locationId) {
                                    <div>
                                        {{ locationName(damage.locationCode) }}:
                                        {{ damage.internalDamage }} internal
                                        @if (damage.armorDamage > 0) {
                                            · {{ damage.armorDamage }} {{ damage.armorRear ? 'rear ' : '' }}armor
                                        }
                                        @if (damage.protection !== 'none') {
                                            · {{ damage.protection === 'case-ii' ? 'CASE II' : 'CASE' }}
                                        }
                                    </div>
                                }
                                <div>MechWarrior feedback: {{ explosion.pilotHits }} hit{{ explosion.pilotHits === 1 ? '' : 's' }}.</div>
                                @if (explosion.automaticCritical; as automatic) {
                                    <div>
                                        {{ automatic.equipment }} slot {{ automatic.slotNumber }}:
                                        automatic critical applied.
                                    </div>
                                }
                            </div>
                        }
                        @if (currentOutcome.pendingExplosion; as pendingExplosion) {
                            <div class="explosion-result pending-explosion" role="note">
                                <strong>
                                    {{ pendingExplosion.equipment }} explosion pending
                                    ({{ pendingExplosion.rawDamage }} damage).
                                </strong>
                                <div>It resolves at phase end. Firing the weapon this phase prevents it.</div>
                            </div>
                        }
                    } @else if (!hasRollableSlot()) {
                        <div class="critical-result reroll">No valid critical slots remain; excess critical hits are discarded.</div>
                    }
                </div>
            </div>
            <div class="actions">
                <button
                    class="bt-button primary"
                    type="button"
                    [disabled]="roller.isRolling() || applying()"
                    (click)="roll()">
                    {{ rollButtonLabel() }}
                </button>
                <button class="bt-button" type="button" (click)="close()">DISMISS</button>
            </div>
        </div>
    `,
    styleUrls: [
        './overlay/page-psr-warning-panel.component.scss',
        './mek-critical-dialog.component.scss',
    ],
})
export class MekCriticalRollDialogComponent {
    private readonly dialogRef = inject(DialogRef<void>);
    private readonly toast = inject(ToastService);
    readonly data = inject<MekCriticalRollDialogData>(DIALOG_DATA);
    private context = this.data.context ?? this.data.member.force.getUnitSnapshot(this.data.member.id)?.editContext;
    readonly roller = viewChild<DiceRollerComponent>('roller');
    readonly profile = signal(this.readProfile());
    readonly outcome = signal<Extract<MekCriticalRollPlanV2, { readonly kind: 'applied' }> | null>(null);
    readonly applying = signal(false);
    readonly hasRollableSlot = computed(() => this.profile().validRolls.length > 0);
    readonly locationLabel = computed(() => {
        const profile = this.profile();
        const source = this.locationName(profile.sourceLocationCode);
        const target = this.locationName(profile.targetLocationCode);
        return profile.sourceLocationId === profile.targetLocationId ? target : `${source} → ${target}`;
    });
    readonly initialExplosionProtection = this.profile().explosionProtection;
    readonly initialExplosionProtectionNote = this.profile().explosionProtectionNote;
    readonly explosionProtectionLabel = mekExplosionProtectionBadge(this.initialExplosionProtection);

    roll(): void {
        const validRolls = this.profile().validRolls;
        if (validRolls.length === 0) {
            this.close();
            return;
        }
        this.outcome.set(null);
        this.roller()?.roll(rollMekCriticalSlot(validRolls));
    }

    async onFinished(event: { readonly results: readonly number[] }): Promise<void> {
        const unit = this.data.member.force.getUnitSnapshot(this.data.member.id);
        if (!unit || !hasMekRuntime(unit) || !this.context
            || !isUnitEditContextCurrent(this.context, unit.editContext)) {
            this.toast.showToast('This critical roll is no longer current.', 'error');
            this.close();
            return;
        }
        const plan = unit.query.mekCriticalRoll(this.data.locationId, event.results, this.data.target,
            { destructionCheck: this.data.destructionCheck });
        if (plan.kind !== 'applied') {
            this.refreshProfile();
            this.roll();
            return;
        }
        if (!mekCriticalHitApplies(plan, this.data.destructionCheck)) {
            this.outcome.set(plan);
            return;
        }

        this.applying.set(true);
        const eventId = uuidv4();
        const result = await this.data.member.force.dispatchUnitCommand(this.data.member.id, {
            type: 'queue-mek-critical-hits',
            eventId, count: 1,
            locationId: this.data.locationId,
            selection: { roll: event.results, rolledSlotId: plan.slotId },
            target: this.data.target,
            ...(this.data.destructionCheck ? { destructionCheck: true as const } : {}),
        }, this.context);
        this.applying.set(false);
        if (!result.accepted || !result.state) {
            this.toast.showToast('This critical roll is no longer current, or the force is read-only.', 'error');
            return;
        }
        if (!result.changed && result.state === this.context.state) return;
        this.context = { owner: this.context.owner, state: result.state };
        const current = this.data.member.force.getUnitSnapshot(this.data.member.id);
        if (current && hasMekRuntime(current) && current.state.turn.pendingCriticalEvents?.some(event => event.eventId === eventId)) {
            this.close();
            return;
        }
        this.refreshProfile();
        this.outcome.set(plan);
    }

    rollButtonLabel(): string {
        return this.hasRollableSlot() ? 'ROLL CRITICAL' : 'CLOSE';
    }

    outcomeLabel(outcome: Extract<MekCriticalRollPlanV2, { readonly kind: 'applied' }>): string {
        if (!mekCriticalHitApplies(outcome, this.data.destructionCheck)) {
            return `Slot ${outcome.slotNumber}: ${outcome.equipment}. Critical hit discarded.`;
        }
        if (outcome.armoredAbsorption) {
            return `Slot ${outcome.slotNumber}: ${outcome.equipment} — armored slot absorbs the hit.`;
        }
        return `Slot ${outcome.slotNumber}: ${outcome.equipment} critical slot destroyed.`;
    }

    locationName(locationCode: string): string {
        return getMekLocationLabel(locationCode) ?? locationCode;
    }

    close(): void {
        this.dialogRef.close();
    }

    private readProfile(): MekCriticalRollProfileV2 {
        const unit = this.data.member.force.getUnitSnapshot(this.data.member.id);
        if (!unit || !hasMekRuntime(unit)) {
            throw new Error(`CBT Mek ${this.data.member.id} is no longer owned`);
        }
        return unit.query.mekCriticalRollProfile(this.data.locationId, this.data.target, this.data.destructionCheck);
    }

    private refreshProfile(): void {
        const unit = this.data.member.force.getUnitSnapshot(this.data.member.id);
        if (unit && hasMekRuntime(unit) && this.context
            && isUnitEditContextCurrent(this.context, unit.editContext)) {
            this.profile.set(this.readProfile());
        }
    }
}
