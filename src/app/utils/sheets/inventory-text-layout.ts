// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { formatInventoryTargetSignedModifier, inventoryTargetRangeModifier } from '../inventory-target-number.util';
import { measureSvgTextCanvas } from '../svg-text.util';
import { isMapsheetRange } from '../../models/rules/artillery-range';
import { addText, formatNumber, setAttributes, svgElement, transparentRect, valueXAfterCaptions } from './record-sheet-svg-rendering';
import { INVENTORY_BADGE, RECORD_SHEET_CAP_HEIGHT, RECORD_SHEET_FONT } from './record-sheet-typography';

export const MIN_INVENTORY_FONT = 4.5;
export const MIN_INVENTORY_LINE_RATIO = 0.93;
export const MAX_INVENTORY_LINE_RATIO = 1.35;
/**
 * How far a fitted inventory's first row rises toward its headings: by as much as its rows tightened, less the
 * room its smaller type gives up, because the headings keep their full size.
 */
export function inventoryHeadingLift(lineStep: number, fontSize: number): number {
    return Math.max(0, RECORD_SHEET_FONT.inventory * MAX_INVENTORY_LINE_RATIO - lineStep
        - (RECORD_SHEET_FONT.inventory - fontSize));
}
/** The wrap width addInventoryText laid a cell out at. */
export const INVENTORY_TEXT_WIDTH_ATTRIBUTE = 'data-mekbay-max-width';

export function sheetHasMapsheetRange(sheet: SVGSVGElement): boolean {
    return [...sheet.querySelectorAll('.range_long, #field_gun_long')].some(cell => isMapsheetRange(cell.textContent));
}

/**
 * Match MegaMekLab: tighten line spacing, then reduce type, preserving a readable minimum. At that minimum a row
 * gives up its badge's minimum height before rows would overlap; only then does the result not fit.
 */
export function fitInventoryText<T>(height: number,
    measure: (fontSize: number) => { lineCount: number; content: T; badgeRows?: readonly number[] }) {
    let fontSize: number = RECORD_SHEET_FONT.inventory;
    while (true) {
        const { lineCount, content, badgeRows = [] } = measure(fontSize);
        const minimumStep = fontSize * MIN_INVENTORY_LINE_RATIO;
        const maximumStep = fontSize * MAX_INVENTORY_LINE_RATIO;
        const withBadges = (step: number) => lineCount * step
            + badgeRows.reduce((extra, lines) => extra + Math.max(0, INVENTORY_BADGE.minimumHeight - lines * step), 0);
        const atMinimum = fontSize <= MIN_INVENTORY_FONT;
        const requiredHeight = atMinimum && withBadges(minimumStep) > height ? (step: number) => lineCount * step : withBadges;
        if (requiredHeight(minimumStep) <= height || atMinimum) {
            let lineStep = maximumStep;
            if (requiredHeight(maximumStep) > height) {
                let low = minimumStep;
                let high = maximumStep;
                for (let i = 0; i < 24; i++) {
                    const middle = (low + high) / 2;
                    if (requiredHeight(middle) <= height) low = middle;
                    else high = middle;
                }
                lineStep = low;
            }
            // The badge height the rows were fitted with, which inventoryRowSpan must space them by.
            const badgeHeight = requiredHeight === withBadges ? INVENTORY_BADGE.minimumHeight : 0;
            return { fontSize, lineStep, content, fits: requiredHeight(lineStep) <= height, badgeHeight };
        }
        fontSize = Math.max(MIN_INVENTORY_FONT, Number((fontSize - 0.05).toFixed(2)));
    }
}

/**
 * Keep enough leading for a row's badge to stay legible as it shrinks with dense leading: the fit's `badgeHeight`
 * (`fitInventoryText`), so rows are spaced as they were fitted.
 */
export function inventoryRowSpan(lines: number, lineStep: number, badgeHeight: number): number {
    return Math.max(lines, badgeHeight / lineStep);
}

/** Wrap at word boundaries, splitting a long identifier only when it cannot fit by itself. */
export function inventoryCellLines(value: string, width: number, fontSize: number = RECORD_SHEET_FONT.inventory): string[] {
    if (!value) return [''];
    const probe = svgElement('text');
    probe.setAttribute('font-size', String(fontSize));
    probe.setAttribute('font-family', 'Roboto, Arial, sans-serif');
    const fits = (text: string) => measureSvgTextCanvas(probe, text) <= width;
    const lines: string[] = [];
    let line = '';
    // No-break spaces (U+00A0, U+202F) join their words, so they never become line breaks.
    for (const word of value.trim().split(/[^\S  ]+/u)) {
        if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
        if (line) { lines.push(line); line = ''; }
        for (const character of word) {
            if (line && !fits(line + character)) { lines.push(line); line = ''; }
            line += character;
        }
    }
    if (line) lines.push(line);
    return lines;
}

export function inventoryRowLineCount(cells: readonly (readonly [string, number])[], fontSize: number = RECORD_SHEET_FONT.inventory): number {
    return Math.max(1, ...cells.map(([value, width]) => inventoryCellLines(value, width, fontSize).length));
}

/** Inventory cells always wrap; textLength must never squeeze their glyphs. */
export function addInventoryText(parent: SVGElement, value: string, x: number, y: number,
    options: Parameters<typeof addText>[4] & { readonly lineHeight?: number } = {}): SVGTextElement {
    const { maxWidth, lineHeight = (options.size ?? RECORD_SHEET_FONT.inventory) * 1.35, ...style } = options;
    const text = addText(parent, '', x, y, { ...style, size: style.size ?? RECORD_SHEET_FONT.inventory });
    // Binders rewrap live values at this width, so they keep the lines laid out here.
    if (maxWidth) text.setAttribute(INVENTORY_TEXT_WIDTH_ATTRIBUTE, formatNumber(maxWidth));
    const lines = maxWidth ? inventoryCellLines(value, maxWidth, style.size) : [value];
    if (lines.length === 1) text.textContent = lines[0];
    else {
        let sourceOffset = 0;
        const source = value.trim().replace(/[^\S  ]+/gu, ' ');
        lines.forEach((line, index) => {
            const span = svgElement('tspan');
            setAttributes(span, { x, y: y + index * lineHeight, 'font-size': style.size ?? RECORD_SHEET_FONT.inventory });
            span.textContent = line;
            text.appendChild(span);
            sourceOffset += line.length;
            if (index < lines.length - 1 && source[sourceOffset] === ' ') {
                text.appendChild(document.createTextNode(' '));
                sourceOffset++;
            }
        });
    }
    return text;
}

const RANGE_BOX_WIDTH = 12.4;
const RANGE_BOX_GAP = 1.4;
const RANGE_PITCH = RANGE_BOX_WIDTH + RANGE_BOX_GAP;
/**
 * Five range columns close up to leave the damage column room: a 'Mek's or vehicle's missile damage ("1/Msl [M,C,S]")
 * stays on one line on A4 and Letter, and the bold Med and Lng headings stay apart.
 */
const EXTREME_RANGE_PITCH = 13.4;
/** The widest value a range column prints before it wraps. */
export const INVENTORY_RANGE_VALUE_WIDTH = 12;
const RANGE_HEADINGS = ['Min', 'Sht', 'Med', 'Lng', 'Ext'] as const;
/** The range columns' cell classes, in column order; play bindings write live values into them. */
export const INVENTORY_RANGE_CLASSES = ['range_min', 'range_short', 'range_medium', 'range_long', 'range_extreme'] as const;

/** An inventory's row band and range columns, in its template units. */
export interface InventoryRangeColumns {
    readonly bandLeft: number;
    readonly bandRight: number;
    readonly boxWidth: number;
    /** Centres of the Min, Sht, Med and Lng columns, then Ext under the extreme range rule. */
    readonly ranges: readonly number[];
}

/**
 * Min/Sht/Med/Lng columns, then Ext when `extreme` (TO:AR p. 83), whose last box ends at `right`: equal range boxes a
 * constant gap apart, and the row band from `bandLeft` to that gap before Min, so every inventory spaces its ranges alike.
 */
export function inventoryRangeColumns(bandLeft: number, right: number, extreme = false): InventoryRangeColumns {
    const count = extreme ? 5 : 4;
    const pitch = extreme ? EXTREME_RANGE_PITCH : RANGE_PITCH;
    const boxWidth = pitch - RANGE_BOX_GAP;
    const ranges = Array.from({ length: count }, (_, index) => right - boxWidth / 2 - (count - 1 - index) * pitch);
    return Object.freeze({
        bandLeft,
        bandRight: ranges[0] - boxWidth / 2 - RANGE_BOX_GAP,
        boxWidth,
        ranges: Object.freeze(ranges),
    });
}

/** The full-width ('Mek and vehicle) inventory, its last range box close to the frame. */
export function standardInventoryColumns(extreme: boolean): InventoryRangeColumns {
    return inventoryRangeColumns(6, 221.6, extreme);
}

/** The room an Ext column takes: how much further left the band ends than beside Min/Sht/Med/Lng at the same edge. */
export function inventoryExtremeColumnShift(columns: InventoryRangeColumns): number {
    const right = columns.ranges[columns.ranges.length - 1] + columns.boxWidth / 2;
    return inventoryRangeColumns(columns.bandLeft, right).bandRight - columns.bandRight;
}

/** Range headings centred on their columns. */
export function inventoryRangeHeadings(columns: InventoryRangeColumns): readonly (readonly [string, number, 'middle'])[] {
    return columns.ranges.map((position, index) => [RANGE_HEADINGS[index], position, 'middle'] as const);
}

/** The short, medium, long and extreme range to-hit modifiers, as printed over their range columns. */
const RANGE_MODIFIER_LABELS = Object.freeze((['short', 'medium', 'long', 'extreme'] as const)
    .map(range => formatInventoryTargetSignedModifier(inventoryTargetRangeModifier(range))));

/**
 * Range to-hit modifiers centred over range columns at `xs` (sheet units), short range first, on the row of an
 * inventory's start-anchored `title` of font `size`: the sheet's modifier badges, only where the first clears the
 * title by a space.
 */
export function appendRangeModifiers(title: SVGTextElement, xs: readonly number[], size: number): void {
    const badge = recordSheetBadgeSize(size / RECORD_SHEET_FONT.inventory, Infinity);
    if (xs[0] - badge.width / 2 < valueXAfterCaptions([title])) return;
    // Centred on the title's capitals.
    const center = Number(title.getAttribute('y')) - size * RECORD_SHEET_CAP_HEIGHT / 2;
    xs.forEach((x, index) => appendRecordSheetBadge(title.parentNode as SVGElement, x, center, badge, RANGE_MODIFIER_LABELS[index]));
}

/** The row band and the Sht/Med/Lng (and Ext) boxes through a layout's template-to-sheet x scale. */
export function inventoryRangeButtons(columns: InventoryRangeColumns, x: (value: number) => number): Readonly<{
    band: readonly [x: number, width: number];
    ranges: readonly (readonly [className: string, x: number, width: number])[];
}> {
    const classes = ['shrButton', 'medButton', 'lngButton', 'extButton'] as const;
    return Object.freeze({
        band: [x(columns.bandLeft), x(columns.bandRight - columns.bandLeft)] as const,
        ranges: columns.ranges.slice(1).map((position, index) =>
            [classes[index], x(position - columns.boxWidth / 2), x(columns.boxWidth)] as const),
    });
}

/** Vertical middle of an inventory line's text, shared by its badges and click targets. */
function inventoryLineMiddle(baseline: number, scale: number): number {
    return baseline - 2.5 * scale;
}

/**
 * An inventory row's click targets: the main (or alternative-mode) button and the range buttons, each a band of whole
 * line pitches centred on the row's text like its badges, so the selection highlight sits on the row in every layout.
 */
export function appendInventoryRowButtons(
    row: SVGElement,
    baseline: number,
    scale: number,
    lineHeight: number,
    lines: number,
    main: readonly [x: number, width: number],
    ranges: readonly (readonly [className: string, x: number, width: number])[] = [],
    mainClass: 'mainButton' | 'alternativeModeButton' = 'mainButton',
): void {
    const top = inventoryLineMiddle(baseline, scale) - lineHeight / 2;
    const height = lines * lineHeight;
    row.appendChild(transparentRect(main[0], top, main[1], height, `inventoryEntryButton ${mainClass}`));
    for (const [className, x, width] of ranges) {
        row.appendChild(transparentRect(x, top, width, height, `inventoryEntryButton ${className}`));
    }
}

/**
 * A row's weapon to-hit modifier and selected-target number, sharing one slot straddling the frame's left border: the
 * target number takes the modifier's place while a target is selected. A layout whose rows start further inside its
 * frame gives the slot's centre `x`.
 */
export function appendInventoryBadges(parent: SVGElement, baseline: number, scale = 1, lineHeight = 9 * scale,
    x = INVENTORY_BADGE.offsetX * scale): void {
    appendInventoryBadge(parent, 'hitMod', x, baseline, scale, lineHeight);
    appendInventoryBadge(parent, 'targetTn', x, baseline, scale, lineHeight);
}

/**
 * The one modifier badge of every sheet, for inventory rows and movement modes alike: the standard size at the layout's
 * `scale`, shrunk as a whole, keeping its proportions, only where rows `lineHeight` apart are too dense for it.
 */
export function recordSheetBadgeSize(scale: number, lineHeight: number): {
    readonly scale: number; readonly width: number; readonly height: number; readonly fontSize: number;
} {
    const height = Math.min(INVENTORY_BADGE.height * scale, Math.max(INVENTORY_BADGE.minimumHeight * scale, lineHeight));
    const badgeScale = height / INVENTORY_BADGE.height;
    return { scale: badgeScale, width: INVENTORY_BADGE.width * badgeScale, height, fontSize: INVENTORY_BADGE.fontSize * badgeScale };
}

/**
 * One modifier badge centred on a point: a black box with bold white monospace text, or, `outlined`, a white box
 * with a black border and text. Returns its box and its text.
 */
export function appendRecordSheetBadge(parent: SVGElement, x: number, center: number,
    size: ReturnType<typeof recordSheetBadgeSize>, label = '', outlined = false): readonly [SVGRectElement, SVGTextElement] {
    const rect = svgElement('rect');
    setAttributes(rect, { x: x - size.width / 2, y: center - size.height / 2, width: size.width, height: size.height,
        fill: outlined ? '#fff' : '#000', stroke: outlined ? '#000' : undefined, 'stroke-width': outlined ? 0.8 * size.scale : undefined });
    parent.appendChild(rect);
    const text = addText(parent, label, x, center + size.fontSize / 3, {
        size: size.fontSize, weight: 700, fill: outlined ? undefined : '#fff', anchor: 'middle' });
    text.setAttribute('font-family', 'monospace');
    return [rect, text];
}

function appendInventoryBadge(parent: SVGElement, kind: 'hitMod' | 'targetTn', x: number, baseline: number, scale: number,
    lineHeight: number): void {
    const [rect, text] = appendRecordSheetBadge(parent, x, inventoryLineMiddle(baseline, scale),
        recordSheetBadgeSize(scale, lineHeight), '', kind === 'targetTn');
    rect.setAttribute('class', `${kind}-rect`);
    text.setAttribute('class', `${kind}-text`);
    for (const part of [rect, text]) part.setAttribute('display', 'none');
}
