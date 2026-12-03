// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, computed, Directive, ElementRef, inject, input, output, signal } from '@angular/core';
import { GROUND_MAPSHEET_HEXES, groundMapsheetsForHexes } from '../../models/rules/artillery-range';

/** A single target row and its calculator share this display preference. */
export class TargetDistanceScale {
    readonly maxMapsheets = signal(0);
    private readonly preferMapsheets = signal(false);
    readonly inMapsheets = computed(() => this.maxMapsheets() > 0 && this.preferMapsheets());
    readonly unit = computed(() => this.inMapsheets() ? 'mapsheets' : 'hexes');

    toggle(): void {
        this.preferMapsheets.update(value => !value);
    }

    display(hexes: number): number {
        return this.inMapsheets() ? groundMapsheetsForHexes(hexes) : hexes;
    }

    toHexes(value: number): number {
        return Math.max(0, this.inMapsheets() ? Math.round(value) * GROUND_MAPSHEET_HEXES : value);
    }

    step(hexes: number, delta: number): number {
        return this.toHexes(this.display(hexes) + delta);
    }

    sliderMax(existingHexes: number): number {
        const reach = this.maxMapsheets() * GROUND_MAPSHEET_HEXES;
        return Math.ceil(this.display(Math.max(25, reach, existingHexes)));
    }
}

@Directive({
    selector: 'input[targetDistanceScale]',
    host: {
        min: '0',
        step: '1',
        '[value]': 'displayValue()',
        '[title]': "hexDistance() === null ? '' : hexDistance() + ' hexes'",
        '(input)': 'edit(false)',
        '(change)': 'edit(true)',
    },
})
export class TargetDistanceInputDirective {
    readonly targetDistanceScale = input.required<TargetDistanceScale>();
    readonly liveHexInput = input(false);
    readonly hexDistance = input.required<number | null>();
    readonly hexDistanceChange = output<number>();
    private readonly element = inject<ElementRef<HTMLInputElement>>(ElementRef);
    readonly displayValue = computed(() => {
        const hexes = this.hexDistance();
        return hexes === null ? '' : this.targetDistanceScale().display(hexes);
    });

    edit(committed: boolean): void {
        const field = this.element.nativeElement;
        const scale = this.targetDistanceScale();
        const commitOnly = scale.inMapsheets() || !this.liveHexInput();
        if (field.disabled || field.readOnly || commitOnly !== committed) return;
        const hexes = scale.toHexes(field.valueAsNumber || 0);
        if (!Number.isFinite(hexes)) {
            field.value = String(this.displayValue());
            return;
        }
        if (committed) field.value = String(scale.display(hexes));
        this.hexDistanceChange.emit(hexes);
    }
}

@Component({
    selector: 'target-distance-unit',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (scale().maxMapsheets() > 0) {
            <button type="button" [attr.aria-label]="targetName() ? 'Use mapsheets for ' + targetName() : 'Use mapsheets for target distance'"
                [attr.aria-pressed]="scale().inMapsheets()" [title]="hint" (click)="scale().toggle()">
                {{ scale().inMapsheets() ? 'Mapsheets' : 'Hexes' }} <span aria-hidden="true">⇄</span>
            </button>
        }`,
    styles: [`
        :host { display: contents; }
        button {
            display: inline-flex;
            align-items: center;
            gap: 0.2em;
            min-height: 24px;
            padding: 0 2px;
            border: 0;
            background: transparent;
            color: var(--bt-yellow);
            font: inherit;
            font-weight: 700;
            cursor: pointer;
        }
        button:hover, button:focus-visible { text-decoration: underline; }
    `],
})
export class TargetDistanceUnitComponent {
    readonly scale = input.required<TargetDistanceScale>();
    readonly targetName = input('');
    readonly hint = `Switch distance units (1 mapsheet ≈ ${GROUND_MAPSHEET_HEXES} hexes)`;
}
