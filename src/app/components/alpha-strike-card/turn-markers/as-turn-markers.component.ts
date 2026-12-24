// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal } from '@angular/core';
import type { ASForceUnit } from '../../../models/as-force-unit.model';
import { AS_MOVEMENT_MODE_DEFINITIONS, asStatusDurationLabel, asUnitStatusDefinition, formatASModifier, formatASTargetModifier, formatASTmm, type ASUnitStatusId } from '../../../models/as-turn-markers.model';
import { AS_MOVEMENT_TOKEN_RADIUS, AsMovementTokenComponent, hexPoints } from './as-movement-token.component';

// Card units (1120 × 800). The tabs hang from the inner edge of the card's frame down to the bottom of the PV box
// and stack leftwards from it, sharing the lean of its left edge (857.584,16.016 to 902.384,100.016) with no gap.
const PV_SLOPE = 44.8 / 84;
const LIP_TOP = 20.16;
const LIP_HEIGHT = 100.016 - LIP_TOP;
const LIP_SLANT = PV_SLOPE * LIP_HEIGHT;
const LIP_WIDTH = 46;
const LIP_RIGHT = 857.584 + PV_SLOPE * (LIP_TOP - 16.016);
const LIP_NAME_FONT = '900 28px "Roboto Condensed"';
const LIP_NAME_SPACING = 0.6;
const LIP_DURATION_FONT = '500 17px Roboto';

function lipPath(x: number, width: number): string {
    return `M${x} ${LIP_TOP}h${width}l${LIP_SLANT} ${LIP_HEIGHT}h${-width}z`;
}

/*
 * The play markers of an Alpha Strike card: the movement token over the unit's picture and the status tabs
 * beside the PV box. Screen only; the card decides what a tap on the token or the "+" tab opens.
 */
@Component({
    selector: 'g[as-turn-markers]',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [AsMovementTokenComponent],
    templateUrl: './as-turn-markers.component.html',
    styleUrl: './as-turn-markers.component.scss',
    host: {
        class: 'screen-only',
        'data-screen-only': 'true',
        '[class.interactive]': 'interactive()',
        '[class.monochrome]': 'monochrome()',
    },
})
export class AsTurnMarkersComponent {
    private readonly host = inject<ElementRef<SVGGElement>>(ElementRef);
    private readonly textContext = document.createElement('canvas').getContext('2d')!;

    readonly forceUnit = input.required<ASForceUnit>();
    readonly interactive = input(false);
    readonly monochrome = input(true);

    /** The token (or its placeholder) was pressed. */
    readonly movementClick = output<Event>();
    readonly addStatusClick = output<void>();

    protected readonly tokenFace = hexPoints(AS_MOVEMENT_TOKEN_RADIUS);
    protected readonly lipMiddle = LIP_TOP + LIP_HEIGHT / 2;
    protected readonly lipAngle = Math.atan2(LIP_HEIGHT, LIP_SLANT) * 180 / Math.PI;

    private readonly expanded = signal<ASUnitStatusId | null>(null);

    protected readonly canDeclareMovement = computed(() => {
        const unit = this.forceUnit();
        return this.interactive() && !unit.isDestroyed() && unit.movementOptions().length > 0;
    });

    protected readonly movementLabel = computed(() => {
        const unit = this.forceUnit();
        const declared = unit.declaredMovement();
        if (declared) {
            const label = AS_MOVEMENT_MODE_DEFINITIONS[declared.mode].label;
            const target = formatASTargetModifier(declared);
            if (target === null) return label;
            const tmm = formatASTmm(declared);
            if (tmm !== null) return `${label}, TMM: ${tmm}`;
            if (declared.airToAirModifier !== undefined) {
                return `${label}, ${target} from ground, ${formatASModifier(declared.airToAirModifier)} from air`;
            }
            return `${label}, ${target} to be hit`;
        }
        const flight = unit.flightMovement();
        return flight ? `Declare movement (${AS_MOVEMENT_MODE_DEFINITIONS[flight.mode].label})` : 'Declare movement';
    });

    /** The tabs from the PV box leftwards, in the order the statuses were set, then the "+" tab. */
    protected readonly lips = computed(() => {
        const expanded = this.expanded();
        const interactive = this.interactive();
        let right = LIP_RIGHT;
        const place = (width: number): number => {
            right -= width;
            return right;
        };
        const statuses = [...this.forceUnit().getState().statuses()].map(([id, turns]) => {
            const status = asUnitStatusDefinition(id);
            const label = status.label.toUpperCase();
            const duration = asStatusDurationLabel(turns);
            const isExpanded = id === expanded;
            const width = isExpanded
                ? Math.max(
                    this.textWidth(label, LIP_NAME_FONT) + label.length * LIP_NAME_SPACING + (interactive ? 58 : 38),
                    this.textWidth(duration, LIP_DURATION_FONT) + (interactive ? 67 : 24),
                )
                : LIP_WIDTH;
            const x = place(width);
            return { id, status, label, duration, ending: turns === 1, expanded: isExpanded, x, width, path: lipPath(x, width) };
        });
        const addX = interactive ? place(LIP_WIDTH) : null;
        return { statuses, addX, addPath: addX === null ? null : lipPath(addX, LIP_WIDTH) };
    });

    constructor() {
        // An open tab closes on the next press anywhere else.
        effect(onCleanup => {
            if (this.expanded() === null) return;
            const collapse = (event: Event): void => {
                const target = event.target;
                if (target instanceof Element && this.host.nativeElement.contains(target) && target.closest('.lip.expanded')) return;
                this.expanded.set(null);
            };
            document.addEventListener('pointerdown', collapse, true);
            onCleanup(() => document.removeEventListener('pointerdown', collapse, true));
        });
    }

    protected lipCenterX(x: number): number {
        return x + (LIP_WIDTH + LIP_SLANT) / 2;
    }

    /** Where the slanted left edge of a tab is at height `y`. */
    protected lipEdgeX(x: number, y: number): number {
        return x + LIP_SLANT * (y - LIP_TOP) / LIP_HEIGHT;
    }

    protected onMovementClick(event: Event): void {
        event.preventDefault();
        event.stopPropagation();
        if (this.canDeclareMovement()) this.movementClick.emit(event);
    }

    protected onLipClick(id: ASUnitStatusId, event: MouseEvent): void {
        event.stopPropagation();
        this.expanded.update(current => current === id ? null : id);
    }

    protected onRemoveClick(id: ASUnitStatusId, event: MouseEvent): void {
        event.stopPropagation();
        this.expanded.set(null);
        this.forceUnit().setStatus(id, false);
    }

    protected onAddClick(event: MouseEvent): void {
        event.stopPropagation();
        this.addStatusClick.emit();
    }

    private textWidth(text: string, font: string): number {
        this.textContext.font = font;
        return this.textContext.measureText(text).width;
    }
}
