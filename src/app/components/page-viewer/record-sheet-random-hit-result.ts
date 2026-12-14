// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { appendTspan, fitRecordSheetTextLine, setAttributes, svgElement } from '../../utils/sheets/record-sheet-svg-rendering';

const RANDOM_HIT_RESULT_DURATION_MS = 4000;
export const THROUGH_ARMOR = 'THROUGH ARMOR';

export interface RecordSheetRandomHit {
    readonly locationCode: string;
    readonly rear: boolean;
    readonly transferredFrom?: string;
    readonly warningLines: readonly string[];
}

/** Shared paperdoll hit highlight and badge, scoped to one displayed unit. */
export class RecordSheetRandomHitResult {
    private randomHitResult: Readonly<{ unitId: string; svg: SVGSVGElement; timeout: number }> | null = null;

    get unitId(): string | undefined { return this.randomHitResult?.unitId; }

    show(
        unitId: string,
        svg: SVGSVGElement,
        button: SVGElement,
        { locationCode, rear, transferredFrom, warningLines }: RecordSheetRandomHit,
    ): void {
        this.clear();
        // The hit location's contours on the armor paperdolls: its armor and, where that diagram draws them inside
        // the location (vehicles, ProtoMeks), its internal structure bands. A separate structure diagram stays unmarked.
        const zones = [...svg.querySelectorAll<SVGElement>(
            '[data-mekbay-paperdoll][data-type="armor"] .unitLocation:is(.armor, .structure)[data-loc]',
        )].filter(element => element.dataset['loc'] === locationCode);
        const matchingZones = zones.filter(element => element.hasAttribute('data-rear') === rear);
        const highlighted = matchingZones.length > 0 ? matchingZones : zones;
        highlighted.forEach(element => element.classList.add('random-hit-location-highlight'));

        const result = svgElement('g');
        setAttributes(result, { class: 'mek-random-hit-result', role: 'status' });
        const badge = svgElement('g');
        badge.setAttribute('class', 'mek-random-hit-result-badge');
        const background = svgElement('circle');
        setAttributes(background, { class: 'mek-random-hit-result-background', r: 17 });
        badge.appendChild(background);
        const locationText = svgElement('text');
        setAttributes(locationText, { class: 'mek-random-hit-result-location', y: transferredFrom ? -4 : 0, dy: '.35em' });
        locationText.textContent = locationCode;
        badge.appendChild(locationText);
        if (transferredFrom) {
            const transferText = svgElement('text');
            setAttributes(transferText, { class: 'mek-random-hit-result-transferred-from', y: 7 });
            transferText.textContent = `from ${transferredFrom}`;
            badge.appendChild(transferText);
        }
        const buttonMatrix = button instanceof SVGGraphicsElement ? button.getCTM() : null;
        const svgMatrix = svg.getCTM();
        if (buttonMatrix && svgMatrix) {
            // The badge replaces the button in place, so it is centred on the button's own geometry.
            const bounds = (button as SVGGraphicsElement).getBBox();
            const center = buttonMatrix.translate(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
            badge.setAttribute('transform', this.rootRelativeTransform(svgMatrix, center));
        }
        result.appendChild(badge);
        svg.appendChild(result);
        const armorLayer = svg.querySelector<SVGGraphicsElement>('[data-mekbay-paperdoll-view="front"]')
            ?? svg.querySelector<SVGGraphicsElement>('[data-mekbay-paperdoll][data-type="armor"]');
        if (warningLines.length && armorLayer) {
            const warning = svgElement('text');
            const artWidth = Number(armorLayer.dataset['artWidth']);
            const x = Number(armorLayer.dataset['artX']) + artWidth / 2;
            const y = Number(armorLayer.dataset['artY']) + Number(armorLayer.dataset['artHeight']) * 2 / 5;
            const armorMatrix = armorLayer.getCTM();
            setAttributes(warning, {
                class: 'mek-random-hit-result-warning',
                x, y, 'text-anchor': 'middle', 'dominant-baseline': 'central',
                transform: armorMatrix && svgMatrix ? this.rootRelativeTransform(svgMatrix, armorMatrix) : undefined,
                role: 'button', tabindex: 0, 'aria-label': `Dismiss ${warningLines.join(' — ')}`,
            });
            result.appendChild(warning);
            // Fit each line in the mounted sheet's font, leaving space for the outline on narrow hulls.
            warningLines.forEach((value, index) => {
                const line = appendTspan(warning, value, x, y);
                line.setAttribute('dy', `${(index - (warningLines.length - 1) / 2) * 1.1}em`);
                fitRecordSheetTextLine(line, value, artWidth - 6, warning);
            });
            const dismissResult = (event: Event): void => {
                event.preventDefault();
                event.stopPropagation();
                this.clear();
            };
            warning.addEventListener('pointerdown', dismissResult, { passive: false });
            warning.addEventListener('keydown', event => {
                if (event.key === 'Enter' || event.key === ' ') dismissResult(event);
            });
        }
        const timeout = window.setTimeout(() => this.clear(), RANDOM_HIT_RESULT_DURATION_MS);
        this.randomHitResult = Object.freeze({ unitId, svg, timeout });
    }

    private rootRelativeTransform(svgMatrix: DOMMatrix, elementMatrix: DOMMatrix): string {
        const matrix = svgMatrix.inverse().multiply(elementMatrix);
        return `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})`;
    }

    clear(): void {
        if (!this.randomHitResult) return;
        window.clearTimeout(this.randomHitResult.timeout);
        this.randomHitResult.svg.querySelectorAll('.random-hit-location-highlight')
            .forEach(element => element.classList.remove('random-hit-location-highlight'));
        this.randomHitResult.svg.querySelector('.mek-random-hit-result')?.remove();
        this.randomHitResult = null;
    }

}
