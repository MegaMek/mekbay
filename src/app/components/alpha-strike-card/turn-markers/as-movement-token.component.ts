// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { AS_MOVEMENT_MODE_DEFINITIONS, formatASModifier, formatASTargetModifier, formatASTmm, isASFlightToken, type ASMovementOption } from '../../../models/as-turn-markers.model';

/** Circumradius of the token's flat-topped hexagon, in the units of the SVG it is drawn in, centered on the origin. */
export const AS_MOVEMENT_TOKEN_RADIUS = 82;

export function hexPoints(radius: number): string {
    const half = radius / 2;
    const rise = radius * Math.sqrt(3) / 2;
    return `${radius},0 ${half},${rise} ${-half},${rise} ${-radius},0 ${-half},${-rise} ${half},${-rise}`;
}

/** A movement token: the mode in its color, the TMM (or the signed total to be hit) and the attacker movement modifier. */
@Component({
    selector: 'g[as-movement-token]',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <svg:polygon class="shadow" [attr.points]="face" transform="translate(4 6)" />
        <svg:polygon class="face" [attr.points]="face" [attr.fill]="view().color" />
        <svg:polygon class="bevel" [attr.points]="bevel" [attr.stroke]="view().textColor" />
        <svg:text class="label" [class.long]="view().label.length > 7" y="-31" [attr.fill]="view().textColor">{{ view().label }}</svg:text>
        <svg:text class="value" [class.with-breakdown]="view().breakdown" [attr.y]="view().breakdown ? 10 : 24" [attr.fill]="view().textColor">@if (view().showsTmm) {<svg:tspan class="tmm">TMM: </svg:tspan>}{{ view().value }}</svg:text>
        @if (view().breakdown; as breakdown) {
            <svg:text class="breakdown" y="30" [attr.fill]="view().textColor">{{ breakdown }}</svg:text>
        }
        @if (!cropped() && view().caption; as caption) {
            <svg:text class="attack" [class.to-hit]="view().toHit" y="51" [attr.fill]="view().textColor">{{ caption }}</svg:text>
        }
    `,
    styles: [`
        text { pointer-events: none; text-anchor: middle; }
        .shadow { fill: rgba(0, 0, 0, 0.35); }
        .face { stroke: rgba(0, 0, 0, 0.6); stroke-width: 2.4; stroke-linejoin: round; }
        .bevel { fill: none; stroke-width: 2.4; stroke-opacity: 0.4; stroke-linejoin: round; }
        .label { font: 900 19px 'Roboto Condensed', sans-serif; letter-spacing: 0.9px; }
        .label.long { font-size: 14.5px; }
        .value { font: 900 62px Roboto, sans-serif; }
        .value.with-breakdown { font-size: 47px; }
        .tmm { font: 900 20px 'Roboto Condensed', sans-serif; }
        .breakdown { font: 700 14px 'Roboto Condensed', sans-serif; }
        .attack { font: 700 14.5px 'Roboto Condensed', sans-serif; letter-spacing: 0.7px; }
        .attack.to-hit { font-size: 17px; }
    `],
})
export class AsMovementTokenComponent {
    readonly option = input.required<ASMovementOption>();
    /** The bottom of the token is cut off, so its last line is left out. */
    readonly cropped = input(false);

    protected readonly face = hexPoints(AS_MOVEMENT_TOKEN_RADIUS);
    protected readonly bevel = hexPoints(AS_MOVEMENT_TOKEN_RADIUS - 10);

    protected readonly view = computed(() => {
        const { mode, tmm, airborneModifier, airToAirModifier, attack } = this.option();
        const definition = AS_MOVEMENT_MODE_DEFINITIONS[mode];
        const tmmAlone = formatASTmm(this.option());
        const target = formatASTargetModifier(this.option());
        const toHit = target !== null && airToAirModifier === undefined && !isASFlightToken(mode) && attack !== null;
        return {
            color: definition.color,
            textColor: definition.textColor,
            label: definition.label.toUpperCase() + (definition.tmmModifier ? ` ${formatASModifier(definition.tmmModifier)}` : ''),
            toHit,
            showsTmm: tmmAlone !== null,
            value: tmmAlone ?? target ?? '✓',
            breakdown: airToAirModifier !== undefined ? 'FROM GROUND'
                : tmm !== null && airborneModifier ? `TMM ${tmm} ${formatASModifier(airborneModifier)} AIR` : null,
            caption: toHit ? `TO HIT ${formatASModifier(attack)}` : target === null ? null
                : airToAirModifier !== undefined ? `${formatASModifier(airToAirModifier)} FROM AIR`
                : isASFlightToken(mode) ? 'TO BE HIT' : 'NO ATTACK',
        };
    });
}
