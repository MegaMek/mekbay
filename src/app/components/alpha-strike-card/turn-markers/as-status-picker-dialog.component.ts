// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { asStatusDurationLabel, type ASUnitStatus, type ASUnitStatusId } from '../../../models/as-turn-markers.model';
import { formatSummaryMovement } from '../../../models/pilot-abilities.model';

export interface AsStatusPickerDialogData {
    unitName: string;
    /** The statuses to offer. */
    statuses: readonly ASUnitStatus[];
    /** The statuses the unit has, with the End Phases each still lasts through. */
    active: ReadonlyMap<ASUnitStatusId, number>;
    /** Distances in hexes instead of inches, as on the card. */
    useHex: boolean;
}

interface StatusGroup {
    readonly title: string;
    readonly statuses: readonly { readonly status: ASUnitStatus; readonly summary: string }[];
}

/** Lists the Alpha Strike statuses by how long they last; picking one closes the dialog with its id. */
@Component({
    selector: 'as-status-picker-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
    <div class="status-dialog glass framed-borders has-shadow">
        <div class="dialog-header">
            <span class="title">STATUS</span>
            <span class="unit-name">{{ data.unitName }}</span>
        </div>
        <div class="dialog-content">
            @for (group of groups; track group.title) {
                <div class="group-title">{{ group.title }}</div>
                @for (row of group.statuses; track row.status.id) {
                    @let status = row.status;
                    @let turns = data.active.get(status.id);
                    <button type="button" class="status-row" [class.active]="turns !== undefined" (click)="pick(status.id)">
                        <svg class="swatch" viewBox="0 0 30 34" aria-hidden="true">
                            <path d="M1 1 h17 l11 32 h-17 z" [attr.fill]="status.color" />
                        </svg>
                        <span class="text">
                            <span class="label">{{ status.label }}</span>
                            <span class="summary"><span [innerHTML]="row.summary"></span><span class="page"> ({{ status.page }})</span></span>
                        </span>
                        @if (turns !== undefined) {
                            <span class="state">{{ durationLabel(turns) }}<br><span class="remove">tap to remove</span></span>
                        }
                    </button>
                }
            }
        </div>
        <div class="dialog-buttons">
            <button type="button" class="bt-button" (click)="close()">DISMISS</button>
        </div>
    </div>
    `,
    styles: [`
        :host { display: block; }
        .status-dialog { width: min(560px, 94vw); max-height: 86dvh; display: flex; flex-direction: column; }
        .dialog-header { display: flex; align-items: baseline; gap: 12px; padding: 12px 16px; border-bottom: 1px solid var(--border-color); }
        .title { font-size: 1.1em; font-weight: bold; color: var(--bt-yellow); letter-spacing: 0.05em; }
        .unit-name { color: var(--text-color-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .dialog-content { padding: 0 8px 12px; overflow-y: auto; flex: 1; }
        .group-title {
            position: sticky; top: 0; z-index: 1; margin: 0 -8px; padding: 10px 16px 6px;
            font-size: 0.75em; font-weight: bold; letter-spacing: 0.1em; text-transform: uppercase;
            color: var(--text-color-secondary); background: var(--background-color-menu, #1a1a1a);
        }
        .status-row {
            display: flex; align-items: center; gap: 12px; width: 100%; padding: 8px; margin: 0;
            border: 1px solid transparent; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer;
        }
        .status-row:hover, .status-row:focus-visible { background: rgba(255, 255, 255, 0.07); outline: none; }
        .status-row.active { border-color: var(--bt-yellow); background: rgba(240, 192, 64, 0.1); }
        .swatch { flex: none; width: 26px; height: 30px; }
        .text { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
        .label { font-weight: bold; text-transform: uppercase; letter-spacing: 0.04em; }
        .summary { font-size: 0.82em; line-height: 1.35; color: var(--text-color-secondary); }
        .page { white-space: nowrap; opacity: 0.8; }
        .state { flex: none; font-size: 0.75em; font-weight: bold; text-align: right; color: var(--bt-yellow); }
        .remove { font-weight: normal; color: var(--text-color-secondary); }
        .dialog-buttons { display: flex; justify-content: center; padding: 8px 16px 12px; }
    `],
})
export class AsStatusPickerDialogComponent {
    private readonly dialogRef = inject<DialogRef<ASUnitStatusId>>(DialogRef);
    protected readonly data = inject<AsStatusPickerDialogData>(DIALOG_DATA);
    protected readonly durationLabel = asStatusDurationLabel;

    protected readonly groups: readonly StatusGroup[] = ([
        ['Until removed', undefined],
        ['Through the next turn', 2],
        ['Three turns', 3],
        ['This turn only', 1],
    ] as const)
        .map(([title, turns]) => ({
            title,
            statuses: this.data.statuses
                .filter(status => status.turns === turns)
                .map(status => ({ status, summary: formatSummaryMovement(status.summary, this.data.useHex) })),
        }))
        .filter(group => group.statuses.length > 0);

    protected pick(id: ASUnitStatusId): void {
        this.dialogRef.close(id);
    }

    protected close(): void {
        this.dialogRef.close();
    }
}
