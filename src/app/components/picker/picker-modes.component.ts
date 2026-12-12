// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import type { PickerMode } from './picker.interface';

/**
 * The modes of a numeric picker as chips, in a row or stacked in a column beside a vertical list, with a line saying
 * what the chosen one does. One chip is on at a time; pressing it again turns it off. Every picker that offers modes
 * shows them through this component.
 */
@Component({
    selector: 'picker-modes',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        '[class.light-theme]': 'lightTheme()',
        '[class.column]': 'column()',
        '[class.trailing]': 'trailing()',
        // A press here belongs to the chips: it neither turns the dial nor takes the picker's keyboard focus.
        '(pointerdown)': '$event.stopPropagation()',
        '(mousedown)': '$event.preventDefault()',
    },
    template: `
        <div class="chips" role="group" [attr.aria-label]="prompt()">
            @for (mode of modes(); track mode.id) {
                <button type="button" class="chip" tabindex="-1" [class.active]="mode.id === selected()"
                    [attr.aria-pressed]="mode.id === selected()" [attr.aria-label]="mode.name" [title]="mode.name"
                    (click)="selectedChange.emit(mode.id === selected() ? null : mode.id)">{{ mode.label }}</button>
            }
        </div>
        <div class="caption" aria-live="polite">{{ caption() ?? prompt() }}</div>
    `,
    styles: [`
        :host {
            display: flex;
            flex-direction: column;
            align-items: center;
            gap: 3px;
            width: max-content;
            max-width: min(280px, calc(100vw - 16px));
            font-family: 'Roboto', sans-serif;
            -webkit-user-select: none;
            user-select: none;
            touch-action: manipulation;
            --modes-surface: #000;
            --modes-ink: #fff;
        }
        :host(.light-theme) {
            --modes-surface: #fff;
            --modes-ink: #000;
        }
        .chips {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 3px;
        }
        .chip {
            min-width: 34px;
            min-height: 26px;
            padding: 2px 6px;
            border: 2px solid var(--modes-ink);
            background: var(--modes-surface);
            color: var(--modes-ink);
            font: inherit;
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.03em;
            cursor: pointer;
        }
        /* A column of equal chips; its line starts at the column's inner edge and runs away from the list. */
        :host(.column) { align-items: flex-start; }
        :host(.column.trailing) { align-items: flex-end; }
        :host(.column) .chips {
            flex-direction: column;
            flex-wrap: nowrap;
            align-items: stretch;
        }
        .chip:hover { background: var(--bt-yellow); color: #000; }
        .chip.active {
            background: var(--bt-yellow);
            border-color: var(--bt-yellow);
            color: #000;
        }
        .caption {
            padding: 1px 8px;
            background: var(--modes-surface);
            color: var(--modes-ink);
            font-size: 11px;
            font-weight: 600;
            line-height: 1.3;
            text-align: center;
        }
        :host(.column) .caption { text-align: left; }
        :host(.column.trailing) .caption { text-align: right; }
        @media (pointer: coarse) {
            .chip { min-width: 42px; min-height: 36px; font-size: 13px; }
        }
    `],
})
export class PickerModesComponent {
    readonly modes = input.required<readonly PickerMode[]>();
    /** What the modes are, such as "Damage type": shown until one is chosen. */
    readonly prompt = input('');
    readonly selected = input<string | null>(null);
    readonly caption = input<string | null>(null);
    readonly lightTheme = input(false);
    /** Stacks the chips, for a place beside a vertical list. */
    readonly column = input(false);
    /** The column stands left of its list: its line then ends at the column's right edge. */
    readonly trailing = input(false);

    readonly selectedChange = output<string | null>();
}
