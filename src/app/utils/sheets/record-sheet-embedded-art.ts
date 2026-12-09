// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import {
    addLine,
    addText,
    appendBattleValue,
    type Box,
    setAttributes,
    svgElement,
} from './record-sheet-svg-rendering';
import { RECORD_SHEET_ERA_ART } from './record-sheet-era-art.generated';
import { RECORD_SHEET_CAP_HEIGHT } from './record-sheet-typography';
import { type SVGFrameOptions, SvgFrameUtil } from './svg-frame.util';

export interface EmbeddedRecordSheetRaster {
    readonly id: string;
    readonly dataUri: string;
    readonly width: number;
    readonly height: number;
}

/** Embeds hand-editable artwork once; callers place it with local symbol uses. */
export async function appendEmbeddedSvgDefinition(svg: SVGSVGElement, assetUrl: string, id: string): Promise<void> {
    if (svg.getElementById(id)) return;
    const response = await fetch(assetUrl);
    if (!response.ok) throw new Error(`Unable to load record-sheet artwork (${response.status}): ${assetUrl}`);
    const source = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement;
    const symbol = svgElement('symbol');
    symbol.id = id;
    symbol.setAttribute('viewBox', source.getAttribute('viewBox')!);
    for (const child of Array.from(source.children)) symbol.appendChild(document.importNode(child, true));
    svg.querySelector('defs')!.appendChild(symbol);
}

/** Places a compact block's embedded masthead artwork in the masthead icon box (31.018 × 41.357 authored). */
export function appendMastheadArt(parent: SVGGElement, box: Box, artId: string, className: string): void {
    const use = svgElement('use');
    setAttributes(use, {
        href: `#${artId}`, class: className, width: 56.7 * box.width / 31.018, height: 45.357 * box.height / 41.357,
    });
    parent.appendChild(use);
}

// MegaMekLab template artwork, stored once per generated SVG and reused with <use>.
export const INFANTRY_TROOPER_ART: EmbeddedRecordSheetRaster = Object.freeze({
    id: 'mekbay-infantry-trooper-art',
    width: 13.047,
    height: 29.58,
    dataUri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABEAAAAgCAYAAAD0S5PyAAAACXBIWXMAAAPoAAAD6AG1e1JrAAABMElEQVRIia2VPUsDQRCGH6xsxFZJlV8hEgQbK+sUkir/QLATEVuxkNhEEMF/oBCEFDYWVgFBsBIl2ljYCCnSbjiYhVF2bnfv7oXhbr+e27nl3QFbE8BRQxfqfVQV8vOv/ZALuJY0dPzmQiYBSLa2gFMFuAVWgJNUwDNwpwA3wBzYBo6AQQzgEmPZAqxlQEy9NgFxiXFoATYyIDtq3WqVnZwD60Bf9Q2B7xTIpez22BhvechZRkrO+slLwFvCovey0ylLaSrPrxQfxXYxFlAtiIsBQpDdJiDUhbxUhWyqyU8GPKquscCp6DQBcTHIvhhsJDe+V3E1emkXB7VnfPFT2gfi4KicxMzo/4gBeiV530t/tBLqylfUGa2irHoTBnWVcALaAo9yQf1RqtH0eFsPLAAj6u/rn/6ubQAAAABJRU5ErkJggg==',
});

export const BATTLE_ARMOR_DEFAULT_ART: EmbeddedRecordSheetRaster = Object.freeze({
    id: 'mekbay-battle-armor-default-art',
    width: 37.8,
    height: 41.357,
    dataUri: 'data:image/png;base64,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',
});

export const PROTOMEK_DEFAULT_ART: EmbeddedRecordSheetRaster = Object.freeze({
    id: 'mekbay-protomek-default-art',
    width: 37.8,
    height: 41.357,
    dataUri: 'data:image/png;base64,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',
});

export function appendRecordSheetEraIcon(
    svg: SVGSVGElement,
    parent: SVGElement,
    year: number,
    box: Box,
): SVGUseElement | null {
    const asset = recordSheetEraArt(year);
    return asset === null
        ? null
        : appendEmbeddedRasterUse(svg, parent, asset, box, 'record-sheet-era-icon');
}

/** The clear space around a fire control, and the width of its outline, at a type scale of one. */
const FIRE_CONTROL_GAP = 1.5;
const FIRE_CONTROL_STROKE = 1.2;

/** The width of the outline of a fire control `height` tall. */
const fireControlStroke = (height: number, scale: number): number => FIRE_CONTROL_STROKE * Math.min(scale, height / 12);

/** The group of the two fire controls: for the screen only, and hidden until the binder shows them. */
function fireControlsGroup(): SVGGElement {
    const controls = svgElement('g');
    setAttributes(controls, { class: 'fireControls screen-only edit-only', display: 'none' });
    return controls;
}

/** One fire control: its outline `d`, and its word centred between `from` and `to` on the `middle` line of a control `height` tall. */
function appendFireControl(controls: SVGGElement, kind: 'clear' | 'fire', d: string, from: number, to: number, middle: number,
    height: number, scale: number): void {
    const fire = kind === 'fire';
    // The longest word a control shows (FIRED) fits its width, and any word its height.
    const size = Math.min((fire ? 9.4 : 6.6) * scale, (to - from) / 3.4, height * 0.62);
    const button = svgElement('g');
    setAttributes(button, {
        class: fire ? 'fireControl no-autocolor' : 'fireControl', 'data-mekbay-fire-control': kind,
        role: 'button', 'aria-label': fire ? 'Fire the selected weapons' : 'Unselect all weapons',
    });
    const shape = svgElement('path');
    setAttributes(shape, { d, fill: fire ? '#c62828' : '#fff', stroke: '#000',
        'stroke-width': fireControlStroke(height, scale), 'stroke-linejoin': 'round' });
    button.appendChild(shape);
    addText(button, fire ? 'FIRE' : 'CLEAR', (from + to) / 2, middle + size * RECORD_SHEET_CAP_HEIGHT / 2,
        { size, weight: 700, anchor: 'middle', fill: fire ? '#fff' : undefined });
    controls.appendChild(button);
}

/**
 * The sheet's two fire controls, for the screen only and hidden until the binder shows them. They fill the room
 * beside the frame's bottom-left notch (`tab`: `SvgFrameUtil.bottomTab`) below `top`, each following the border it
 * lies against: CLEAR the notch's slope, FIRE the frame's cut corner. They cover what is printed there (the era
 * icon), which shows again when they go. `scale` is the layout's type scale. Where something is printed in that room,
 * `width` keeps them to its right end, and CLEAR stands straight.
 */
export function appendFireControls(parent: SVGElement, frameTab: ReturnType<typeof SvgFrameUtil.bottomTab>, top: number, scale = 1,
    width?: number): void {
    const tab = width === undefined || frameTab.right - frameTab.left <= width ? frameTab
        : { ...frameTab, left: frameTab.right - width, slope: { x: 0, y: 0 } };
    // A slanted border lies further off sideways than it does straight across.
    const lean = (cut: { readonly x: number; readonly y: number }) => (cut.y === 0 ? 1 : Math.hypot(cut.x, cut.y) / cut.y);
    const rise = (cut: { readonly x: number; readonly y: number }) => (cut.y === 0 ? 0 : cut.x / cut.y);
    /** The room at `inset` from the centre of each border, below `ceiling`: its corners, clockwise from the top left. */
    const room = (inset: number, ceiling: number) => {
        const left = tab.left + inset * lean(tab.slope), right = tab.right - inset, bottom = tab.bottom - inset;
        const cornerFoot = tab.right - tab.corner.x - inset * lean(tab.corner) + rise(tab.corner) * inset;
        const cornerTop = Math.max(ceiling, bottom - (right - cornerFoot) / (rise(tab.corner) || 1));
        const slopeTop = Math.max(ceiling, tab.slopeTop);
        return { left, right, bottom, ceiling, cornerFoot, cornerTop, slopeTop,
            slopeHead: left + rise(tab.slope) * (slopeTop - tab.slopeTop), slopeFoot: left + rise(tab.slope) * (bottom - tab.slopeTop) };
    };
    const controls = fireControlsGroup();
    const cover = room(tab.stroke / 2, top);
    const backing = svgElement('path');
    setAttributes(backing, {
        d: `M${cover.slopeHead} ${cover.ceiling}H${cover.right}V${cover.cornerTop}L${cover.cornerFoot} ${cover.bottom}H${cover.slopeFoot}L${cover.slopeHead} ${cover.slopeTop}Z`,
        fill: '#fff',
    });
    controls.appendChild(backing);

    const clearance = (FIRE_CONTROL_GAP + FIRE_CONTROL_STROKE / 2) * scale;
    const { left, right, bottom, ceiling, cornerFoot, cornerTop, slopeTop, slopeHead, slopeFoot } = room(tab.stroke / 2 + clearance, top + clearance);
    // A third of the room for CLEAR, or what its word needs.
    const split = left + Math.max((right - left) * 0.33, 25 * scale), gap = FIRE_CONTROL_GAP * 1.4 * scale, middle = (ceiling + bottom) / 2;
    appendFireControl(controls, 'clear', `M${slopeHead} ${ceiling}H${split}V${bottom}H${slopeFoot}L${slopeHead} ${slopeTop}Z`,
        Math.max(left, (slopeHead + slopeFoot) / 2), split, middle, bottom - ceiling, scale);
    appendFireControl(controls, 'fire', `M${split + gap} ${ceiling}H${right}V${cornerTop}L${cornerFoot} ${bottom}H${split + gap}Z`,
        split + gap, right, middle, bottom - ceiling, scale);
    parent.appendChild(controls);
}

/** How far the grey edge of a frame reaches beyond the centre of its black border. */
const FRAME_SHADOW_REACH = 4.1;

/**
 * The same two controls slotted into the recess under a frame's raised bottom-left notch, for a sheet whose frame
 * has no free room inside: they lie against the notch's border and FIRE against its slope, sharing the frame's
 * black line, and they end level with the frame's grey edge.
 */
export function appendFireControlsUnderNotch(parent: SVGElement, tab: ReturnType<typeof SvgFrameUtil.bottomTab>, scale = 1): void {
    // From the outer edge of the notch's border down to the frame's grey edge.
    const height = tab.bottom + FRAME_SHADOW_REACH - tab.slopeTop - tab.stroke / 2;
    // The controls' outline runs inside the frame's wider border, along its outer edge.
    const inset = (tab.stroke - fireControlStroke(height, scale)) / 2, top = tab.slopeTop + inset, bottom = top + height;
    const lean = tab.slope.y === 0 ? 1 : Math.hypot(tab.slope.x, tab.slope.y) / tab.slope.y;
    const rise = tab.slope.y === 0 ? 0 : tab.slope.x / tab.slope.y;
    const edge = (y: number) => tab.left + rise * (y - tab.slopeTop) - inset * lean;
    const cut = height * 0.3, fireLeft = edge(top) - 30 * scale, clearLeft = fireLeft - 27 * scale;
    const controls = fireControlsGroup();
    appendFireControl(controls, 'clear', `M${clearLeft} ${top}H${fireLeft}V${bottom}H${clearLeft + cut}L${clearLeft} ${bottom - cut}Z`,
        clearLeft, fireLeft, (top + bottom) / 2, height, scale);
    appendFireControl(controls, 'fire', `M${fireLeft} ${top}H${edge(top)}L${edge(bottom)} ${bottom}H${fireLeft}Z`,
        fireLeft, (edge(top) + edge(bottom)) / 2, (top + bottom) / 2, height, scale);
    parent.appendChild(controls);
}

/**
 * The same two controls as a pair of small tabs in `box`, for a sheet with no room beside its notch: they stand on
 * the frame's top border, as its condition buttons do.
 */
export function appendFireControlTabs(parent: SVGElement, box: Box, scale = 1): void {
    const clearance = (FIRE_CONTROL_GAP + FIRE_CONTROL_STROKE / 2) * scale, cut = box.height * 0.3;
    appendFireControls(parent, {
        left: box.x - clearance, right: box.x + box.width + clearance, bottom: box.y + box.height + clearance,
        slopeTop: box.y + box.height - cut, slope: { x: cut, y: cut + clearance }, corner: { x: cut, y: cut }, stroke: 0,
    }, box.y - clearance, scale * 0.82);
}

/** The Mek template's rule, centred this far above the border of its frame's notch. */
const DATA_PANEL_RULE_ABOVE_NOTCH = 14.583;
const DATA_PANEL_RULE_WIDTH = 1.932;
const DATA_PANEL_BV_SIZE = 9.67;

/**
 * The row closing the Mek, vehicle and aero data panels, alike on each: a rule, the BV centred between it and the
 * border of the frame's bottom-left notch, and the 20-point era icon in the 158.563 column, with the fire controls
 * over it, filling the room beside the notch. `font` scales sizes and the row's height with the panel's width, as
 * every panel scales its type.
 */
export function appendDataPanelFooter(
    svg: SVGSVGElement,
    parent: SVGElement,
    unit: { readonly battleValue: number; readonly year: number },
    frame: { readonly width: number; readonly height: number; readonly options: SVGFrameOptions },
    { x, font }: { readonly x: (value: number) => number; readonly font: (value: number) => number },
    ruleRight: number,
): void {
    const notch = SvgFrameUtil.innerNotchBottom(frame.height, frame.options);
    const ruleY = notch - font(DATA_PANEL_RULE_ABOVE_NOTCH);
    addLine(parent, x(3), ruleY, ruleRight, ruleY, '#111', font(DATA_PANEL_RULE_WIDTH));
    const size = font(DATA_PANEL_BV_SIZE);
    const baseline = (ruleY + font(DATA_PANEL_RULE_WIDTH) / 2 + notch + RECORD_SHEET_CAP_HEIGHT * size) / 2;
    appendBattleValue(parent, unit.battleValue, { x: x(13.845), valueX: x(32.79), y: baseline, size });
    appendRecordSheetEraIcon(svg, parent, unit.year, { x: x(158.563), y: ruleY + font(3.107), width: x(20), height: font(20) });
    appendFireControls(parent, SvgFrameUtil.bottomTab(frame.width, frame.height, frame.options),
        ruleY + font(DATA_PANEL_RULE_WIDTH) / 2, font(1));
}

function recordSheetEraArt(year: number): EmbeddedRecordSheetRaster | null {
    // MegaMek's Age of War and earlier eras intentionally have no icon.
    if (year <= 2570) return null;
    const index = year <= 2780 ? 0
        : year <= 3049 ? 1
            : year <= 3061 ? 2
                : year <= 3067 ? 3
                    : year <= 3080 ? 4
                        : year <= 3150 ? 5 : 6;
    return RECORD_SHEET_ERA_ART[index] ?? null;
}

/** Adds one self-contained raster definition to the sheet and places a lightweight use. */
export function appendEmbeddedRasterUse(
    svg: SVGSVGElement,
    parent: SVGElement,
    asset: EmbeddedRecordSheetRaster,
    box: Box,
    className: string,
): SVGUseElement {
    ensureEmbeddedRasterSymbol(svg, asset);
    const use = svgElement('use');
    setAttributes(use, {
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        href: `#${asset.id}`,
        class: className,
    });
    use.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', `#${asset.id}`);
    parent.appendChild(use);
    return use;
}

function ensureEmbeddedRasterSymbol(
    svg: SVGSVGElement,
    asset: EmbeddedRecordSheetRaster,
): void {
    if (svg.getElementById(asset.id)) return;
    let defs = Array.from(svg.children)
        .find((child): child is SVGDefsElement => child.tagName.toLowerCase() === 'defs');
    if (!defs) {
        defs = svgElement('defs');
        svg.insertBefore(defs, svg.firstChild);
    }
    const symbol = svgElement('symbol');
    symbol.id = asset.id;
    symbol.setAttribute('viewBox', `0 0 ${asset.width} ${asset.height}`);
    symbol.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    const image = svgElement('image');
    setAttributes(image, {
        x: 0,
        y: 0,
        width: asset.width,
        height: asset.height,
        href: asset.dataUri,
        preserveAspectRatio: 'xMidYMid meet',
    });
    symbol.appendChild(image);
    defs.appendChild(symbol);
}
