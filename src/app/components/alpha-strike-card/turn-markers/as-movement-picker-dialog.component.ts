// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, signal } from '@angular/core';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import type { ASMovementTokenMode, ASMovementOption } from '../../../models/as-turn-markers.model';
import { AS_MOVEMENT_TOKEN_RADIUS, AsMovementTokenComponent, hexPoints } from './as-movement-token.component';

export interface AsMovementPickerDialogData {
    options: readonly ASMovementOption[];
    /** The mode already declared, which the middle of the tray offers to clear. */
    declared: ASMovementTokenMode | null;
    /** Where the press landed, in viewport pixels; the tray opens around it. */
    x: number;
    y: number;
}

/** The picked mode, or null to clear the declared one. */
export type AsMovementPickerResult = ASMovementTokenMode | null;

// Screen pixels: the size a token is drawn at, and the gap between neighbours.
const TOKEN_WIDTH = 94;
const TOKEN_HEIGHT = 82;
const GAP = 6;
/**
 * With a declared mode, its "clear" cell takes the middle and the tokens sit around it like cells of a honeycomb:
 * neighbouring flat-topped hexagons are one hexagon height apart. Directions in degrees, clockwise from east, for
 * up to six tokens.
 */
const SPACING = TOKEN_HEIGHT + GAP;
const RING_ANGLES: readonly (readonly number[])[] = [
    [270], [210, 330], [210, 330, 90], [210, 330, 150, 30],
    [210, 270, 330, 150, 30], [210, 270, 330, 150, 90, 30],
];
/** With nothing to clear, the same 1 to 4 tokens close up around the press, in the same corners. */
const X = (TOKEN_WIDTH + GAP) / 2;
const Y = (TOKEN_HEIGHT + GAP) / 2;
const PACKED_OFFSETS: readonly (readonly (readonly [number, number])[])[] = [
    [[0, 0]],
    [[-X, 0], [X, 0]],
    [[-X, -X / Math.sqrt(3)], [X, -X / Math.sqrt(3)], [0, 2 * X / Math.sqrt(3)]],
    [[-X, -Y], [X, -Y], [-X, Y], [X, Y]],
];
const HALF_WIDTH = SPACING * Math.cos(Math.PI / 6) + TOKEN_WIDTH * 0.6;
const HALF_HEIGHT = SPACING + TOKEN_HEIGHT / 2;
const MARGIN = 6;

function clamp(value: number, half: number, size: number): number {
    return Math.max(half + MARGIN, Math.min(size - half - MARGIN, value));
}

/**
 * The movement picker of an Alpha Strike card: a tray of the tokens the unit can take this turn, each drawn as it
 * will lie on the card. Picking one closes the dialog with its mode.
 */
@Component({
    selector: 'as-movement-picker-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [AsMovementTokenComponent],
    host: { '(click)': 'close()' },
    template: `
    @if (center(); as center) {
    <div class="tray" [class.grid]="useGrid" [style.left.px]="useGrid ? null : center.x" [style.top.px]="useGrid ? null : center.y">
        @for (slot of slots; track slot.option.mode) {
            <button type="button" class="slot" [class.current]="slot.current"
                [style.--dx.px]="slot.dx" [style.--dy.px]="slot.dy" [style.animation-delay.ms]="$index * 30"
                [attr.aria-label]="slot.option.mode" (click)="pick(slot.option.mode, $event)">
                <svg [attr.viewBox]="viewBox" aria-hidden="true">
                    @if (slot.current) {
                        <polygon class="current-ring" [attr.points]="ring" />
                    }
                    <g as-movement-token [option]="slot.option"></g>
                </svg>
            </button>
        }
        @if (canClear) {
            <button type="button" class="slot clear" aria-label="Clear movement" (click)="pick(null, $event)">
                <svg [attr.viewBox]="viewBox" aria-hidden="true">
                    <polygon class="clear-face" [attr.points]="face" />
                    <path class="clear-glyph" d="M-17 -27L17 7M17 -27L-17 7" />
                    <text class="clear-label" y="44">CLEAR</text>
                </svg>
            </button>
        }
    </div>
    }
    `,
    styles: [`
        :host { position: fixed; inset: 0; display: block; -webkit-user-select: none; user-select: none; }
        .tray { position: absolute; width: 0; height: 0; }
        .slot {
            position: absolute;
            left: var(--dx, 0px);
            top: var(--dy, 0px);
            width: 108px;
            padding: 0;
            border: 0;
            background: none;
            cursor: pointer;
            transform: translate(-50%, -50%);
            transition: transform 0.12s ease-out, filter 0.12s;
            animation: slot-out 0.2s cubic-bezier(0.2, 1.3, 0.4, 1) backwards;
            -webkit-tap-highlight-color: transparent;
        }
        .slot svg { display: block; width: 100%; overflow: visible; }
        .slot:hover, .slot:focus-visible {
            z-index: 1;
            outline: none;
            transform: translate(-50%, -50%) scale(1.14);
            filter: drop-shadow(0 0 7px rgba(255, 255, 255, 0.85));
        }
        .slot:active { transform: translate(-50%, -50%) scale(1.04); }
        .tray.grid {
            position: fixed; inset: 0; margin: auto; width: min(324px, 100%); height: fit-content; max-height: 100%;
            overflow-y: auto; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
        }
        .grid .slot { position: static; width: 100%; transform: none; animation: none; }
        @keyframes slot-out {
            from { opacity: 0; transform: translate(calc(-50% - var(--dx, 0px)), calc(-50% - var(--dy, 0px))) scale(0.3); }
        }
        .current-ring { fill: none; stroke: var(--bt-yellow); stroke-width: 7; stroke-linejoin: round; }
        .clear-face { fill: rgba(20, 20, 20, 0.85); stroke: #ddd; stroke-width: 3; stroke-dasharray: 9 7; stroke-linejoin: round; }
        .clear-glyph { fill: none; stroke: #eee; stroke-width: 8; stroke-linecap: round; }
        .clear-label { fill: #eee; font: 900 19px 'Roboto Condensed', sans-serif; letter-spacing: 2px; text-anchor: middle; }
    `],
})
export class AsMovementPickerDialogComponent {
    private readonly dialogRef = inject<DialogRef<AsMovementPickerResult>>(DialogRef);
    protected readonly data = inject<AsMovementPickerDialogData>(DIALOG_DATA);
    protected readonly canClear = this.data.declared !== null;
    protected readonly useGrid = this.data.options.length > RING_ANGLES.length;

    private readonly box = AS_MOVEMENT_TOKEN_RADIUS + 12;
    protected readonly viewBox = `${-this.box} ${-this.box} ${this.box * 2} ${this.box * 2}`;
    protected readonly face = hexPoints(AS_MOVEMENT_TOKEN_RADIUS);
    protected readonly ring = hexPoints(AS_MOVEMENT_TOKEN_RADIUS + 7);

    /** The middle of the tray within this layer: the press, pulled in so that the whole tray stays on screen. */
    protected readonly center = signal<{ x: number; y: number } | null>(null);

    constructor() {
        const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
        afterNextRender(() => {
            const layer = host.getBoundingClientRect();
            this.center.set({
                x: clamp(this.data.x - layer.left, HALF_WIDTH, layer.width),
                y: clamp(this.data.y - layer.top, HALF_HEIGHT, layer.height),
            });
        });
    }

    protected readonly slots = this.data.options.map((option, index) => {
        const current = option.mode === this.data.declared;
        if (this.useGrid) return { option, current, dx: 0, dy: 0 };
        const count = this.data.options.length;
        const angle = RING_ANGLES[count - 1][index] * Math.PI / 180;
        const [dx, dy] = this.canClear || count > PACKED_OFFSETS.length
            ? [SPACING * Math.cos(angle), SPACING * Math.sin(angle)]
            : PACKED_OFFSETS[count - 1][index];
        return { option, current, dx: Math.round(dx), dy: Math.round(dy) };
    });

    protected pick(mode: AsMovementPickerResult, event: MouseEvent): void {
        event.stopPropagation();
        this.dialogRef.close(mode);
    }

    protected close(): void {
        this.dialogRef.close();
    }
}
