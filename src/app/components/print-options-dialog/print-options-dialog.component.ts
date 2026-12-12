// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { GameSystem } from '../../models/common.model';
import type { RecordSheetGroupWeapons } from '../../models/options.model';
import type { PRINT_OPTION_VALUES, PrintAllOptions } from '../../models/print-options.model';
import { OptionsService } from '../../services/options.service';


export interface PrintOptionsDialogData {
    gameSystem: GameSystem;
    printSummary: (printOptions: PrintAllOptions) => Promise<void>;
    printUnits: (printOptions: PrintAllOptions) => Promise<void>;
}

@Component({
    selector: 'print-options-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'fullscreen-dialog-host glass'
    },
    template: `
    <div class="wide-dialog print-dialog">
        <h2 class="wide-dialog-title">Print Options</h2>
        <div class="wide-dialog-body">
            <p class="message">Changes are saved. Paper size, center panel and weapon grouping also apply to the record sheets.</p>

            <div class="option-grid">
                <div class="option-col">
                    <div class="option-row">
                        <label for="cleanPrint">Units condition:</label>
                        <select id="cleanPrint" class="bt-select option-select" [value]="printOptions().clean"
                            (change)="onBooleanChange('clean', $event)">
                            <option value="false">Keep current state</option>
                            <option value="true">Print fresh</option>
                        </select>
                    </div>
                </div>

                <div class="option-col">
                    <div class="option-row">
                        <label for="printPaperSize">Paper size:</label>
                        <select id="printPaperSize" class="bt-select option-select"
                            [value]="printOptions().paperSize"
                            (change)="onSelectChange('paperSize', $event)">
                            <option value="letter">Letter</option>
                            <option value="a4">A4</option>
                        </select>
                    </div>
                    <div class="description">
                        <p>For printer output, also select the matching paper size in the browser's print dialog.</p>
                    </div>
                </div>

                @if (isCBT()) {
                <div class="option-col">
                    <div class="option-row">
                        <label for="recordSheetPageLayout">Sheet layout:</label>
                        <select id="recordSheetPageLayout" class="bt-select option-select"
                            [value]="printOptions().recordSheetPageLayout"
                            (change)="onSelectChange('recordSheetPageLayout', $event)">
                            <option value="single">One unit per page</option>
                            <option value="grouped">Group by unit type</option>
                            <option value="mixed">Mix unit types</option>
                        </select>
                    </div>
                    <div class="description">
                        @switch (printOptions().recordSheetPageLayout) {
                            @case ('single') { <p>Each unit starts on a new page in force order.</p> }
                            @case ('grouped') { <p>Units of the same type print together and share a page when they fit.</p> }
                            @case ('mixed') { <p>Units print in force order and share a page whenever they fit.</p> }
                        }
                    </div>
                </div>

                <div class="option-col">
                    <div class="option-row">
                        <label for="printPilotData">Pilot data:</label>
                        <select id="printPilotData" class="bt-select option-select"
                            [value]="printOptions().printPilotData"
                            (change)="onBooleanChange('printPilotData', $event)">
                            <option value="true">Enabled</option>
                            <option value="false">Disabled</option>
                        </select>
                    </div>
                </div>

                <div class="option-col">
                    <div class="option-row">
                        <label for="recordSheetCenterPanelContent">Center panel:</label>
                        <select id="recordSheetCenterPanelContent" class="bt-select option-select"
                            [value]="printOptions().recordSheetCenterPanelContent"
                            (change)="onSelectChange('recordSheetCenterPanelContent', $event)">
                            <option value="clusterTable">Hit location and cluster table</option>
                            <option value="fluffImage">Artwork</option>
                        </select>
                    </div>
                </div>

                <div class="option-col">
                    <div class="option-row">
                        <label for="recordSheetGroupWeapons">Group identical weapons:</label>
                        <select id="recordSheetGroupWeapons" class="bt-select option-select"
                            [value]="groupWeapons()"
                            (change)="onGroupWeaponsChange($event)">
                            <option value="disabled">Disabled</option>
                            <option value="previews">Only previews</option>
                            <option value="enabled">Enabled</option>
                        </select>
                    </div>
                    <div class="description">
                        <p>Count identical weapons on one inventory row instead of printing a row each. Only previews prints a row each.</p>
                    </div>
                </div>
                }

                @if (isAlphaStrike()) {
                <div class="option-col">
                    <div class="option-row">
                        <label for="ASPrintCardSize">Card size:</label>
                        <select id="ASPrintCardSize" class="bt-select option-select"
                            [value]="printOptions().ASPrintCardSize"
                            (change)="onSelectChange('ASPrintCardSize', $event)">
                            <option value="standard">Standard (8 per page)</option>
                            <option value="enlarged">Enlarged (4 per page)</option>
                        </select>
                    </div>
                </div>

                <div class="option-col">
                    <div class="option-row">
                        <label for="ASPrintPageBreakOnGroups">Group page breaks:</label>
                        <select id="ASPrintPageBreakOnGroups" class="bt-select option-select"
                            [value]="printOptions().ASPrintPageBreakOnGroups"
                            (change)="onBooleanChange('ASPrintPageBreakOnGroups', $event)">
                            <option value="true">Enabled</option>
                            <option value="false">Disabled</option>
                        </select>
                    </div>
                    <div class="description">
                        <p>Start each Alpha Strike group on its own printed page.</p>
                    </div>
                </div>
                }

                <div class="option-col">
                    <div class="option-row">
                        <label for="printMargin">Print margins:</label>
                        <select id="printMargin" class="bt-select option-select"
                            [value]="printOptions().printMargin"
                            (change)="onSelectChange('printMargin', $event)">
                            <option value="none">None (recommended)</option>
                            <option value="browserDefined">Handled by browser</option>
                        </select>
                    </div>
                    <div class="description">
                        <p>None is recommended for record sheets. Summaries and unit tiles always include a small page margin. If headers and footers appear, turn them off in the browser's print dialog.</p>
                    </div>
                </div>
            </div>
        </div>
        <div class="wide-dialog-actions">
            <button class="bt-button primary" [disabled]="isPrinting()" (click)="onPrint()">{{ isCBT() ? 'SHEETS' : 'CARDS' }}</button>
            <button class="bt-button" [disabled]="isPrinting()" (click)="onPrintSummary()">SUMMARY</button>
            <button class="bt-button" [disabled]="isPrinting()" (click)="onPrintUnits()">UNITS</button>
            <button class="bt-button" [disabled]="isPrinting()" (click)="onClose()">DISMISS</button>
        </div>
    </div>
    `,
    styles: [`
        .print-dialog {
            width: min(680px, calc(100vw - 32px));
        }

        .message {
            margin: 0;
            font-size: 0.95em;
            color: var(--text-color-secondary);
            margin-bottom: 1rem;
        }

        .option-grid {
            display: flex;
            flex-direction: column;
            gap: 0.75rem;
        }

        .option-col {
            display: flex;
            flex-direction: column;
            padding-left: 0.5rem;
            padding-right: 0.5rem;
        }

        .option-row {
            display: flex;
            flex-direction: row;
            justify-content: space-between;
            align-items: center;
            gap: 0.75rem;
        }

        .option-row > label {
            text-align: left;
        }

        .description {
            font-size: 0.8em;
            color: var(--text-color-secondary);
            text-align: left;
        }

        .description p {
            margin-top: 0;
            margin-bottom: 0.3em;
        }

        .option-select {
            width: 50%;
            min-width: 220px;
            max-width: 260px;
        }

        @media (max-width: 600px) {
            .print-dialog {
                width: calc(100vw - 16px);
            }

            .option-row:has(> label + select) {
                display: grid;
                grid-template-columns: minmax(0, 1fr) auto;
                align-items: center;
            }

            .option-row > label + select {
                width: max-content;
                min-width: 140px;
                max-width: min(360px, 55vw);
            }
        }
    `]
})
export class PrintOptionsDialogComponent {
    private dialogRef = inject(DialogRef<PrintAllOptions | null>);
    private data = inject<PrintOptionsDialogData>(DIALOG_DATA);
    private optionsService = inject(OptionsService);

    protected readonly printOptions = computed(() => this.optionsService.options().printAllOptions);
    protected readonly groupWeapons = computed(() => this.optionsService.options().recordSheetGroupWeapons);
    protected readonly isPrinting = signal(false);

    protected readonly isCBT = computed(() => this.data.gameSystem === GameSystem.CBT);
    protected readonly isAlphaStrike = computed(() => this.data.gameSystem === GameSystem.AS);

    protected onBooleanChange(key: 'clean' | 'printPilotData' | 'ASPrintPageBreakOnGroups', event: Event): void {
        const value = (event.target as HTMLSelectElement).value === 'true';
        void this.optionsService.setPrintOption(key, value);
    }

    protected onGroupWeaponsChange(event: Event): void {
        void this.optionsService.setOption('recordSheetGroupWeapons', (event.target as HTMLSelectElement).value as RecordSheetGroupWeapons);
    }

    protected onSelectChange<K extends keyof typeof PRINT_OPTION_VALUES>(key: K, event: Event): void {
        const value = (event.target as HTMLSelectElement).value as PrintAllOptions[K];
        void this.optionsService.setPrintOption(key, value);
    }

    protected onClose(): void {
        if (this.isPrinting()) return;
        this.dialogRef.close(null);
    }

    protected async onPrint(): Promise<void> {
        await this.runPrint(printOptions => this.dialogRef.close(printOptions));
    }

    protected async onPrintSummary(): Promise<void> {
        await this.runPrint(printOptions => this.data.printSummary(printOptions));
    }

    protected async onPrintUnits(): Promise<void> {
        await this.runPrint(printOptions => this.data.printUnits(printOptions));
    }

    private async runPrint(action: (printOptions: PrintAllOptions) => void | Promise<void>): Promise<void> {
        if (this.isPrinting()) return;
        this.isPrinting.set(true);
        try {
            await action(this.printOptions());
        } finally {
            this.isPrinting.set(false);
        }
    }
}
