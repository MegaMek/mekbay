// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

const CENTER_TABLES = '.referenceTable[data-mekbay-region="center-panel"]';
const ARTWORK_ID = 'fluff-image-injected';

/** Returns the reference tables the sheet marks as its center panel: the ones the artwork replaces. */
export function resolveCenterPanelTables(svg: SVGSVGElement): readonly SVGGraphicsElement[] {
    return [...svg.querySelectorAll<SVGGraphicsElement>(CENTER_TABLES)];
}

/** Returns everything the center panel can show: its tables and the artwork that replaces them. */
export function resolveCenterPanelElements(svg: SVGSVGElement): readonly SVGGraphicsElement[] {
    const artwork = svg.getElementById(ARTWORK_ID);
    return artwork instanceof SVGGraphicsElement
        ? [...resolveCenterPanelTables(svg), artwork]
        : resolveCenterPanelTables(svg);
}

/** Shows the center panel's artwork in place of its tables; a sheet without artwork keeps its tables. */
export function showCenterPanelArtwork(svg: SVGSVGElement, show: boolean): void {
    const artwork = svg.getElementById(ARTWORK_ID) as SVGElement | null;
    const showArtwork = show && artwork !== null;
    artwork?.style.setProperty('display', showArtwork ? 'block' : 'none');
    for (const table of resolveCenterPanelTables(svg)) table.style.display = showArtwork ? 'none' : 'block';
}

/** Restores the reference tables when the artwork cannot be loaded for print or export. */
export function fallbackRecordSheetFluffImage(image: Element): void {
    const svg = image.closest('svg');
    if (image.id === ARTWORK_ID && svg) showCenterPanelArtwork(svg, false);
}

/** Tests whether an event target belongs to the center panel. */
export function isCenterPanelTarget(svg: SVGSVGElement, target: EventTarget | null): boolean {
    if (!(target instanceof Node)) return false;
    return resolveCenterPanelElements(svg)
        .some(element => element === target || element.contains(target));
}

/** Tests whether a pointer location is inside the center panel, including the empty space of a table. */
export function isPointInCenterPanel(svg: SVGSVGElement, clientX: number, clientY: number): boolean {
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
    return resolveCenterPanelElements(svg).some(element => {
        const bounds = elementClientBounds(element);
        return bounds ? containsPoint(bounds, clientX, clientY) : false;
    });
}

function containsPoint(bounds: DOMRect, clientX: number, clientY: number): boolean {
    return clientX >= bounds.left && clientX <= bounds.right
        && clientY >= bounds.top && clientY <= bounds.bottom;
}

function elementClientBounds(element: SVGGraphicsElement): DOMRect | null {
    const bounds = element.getBoundingClientRect();
    if (bounds.width > 0 && bounds.height > 0) return bounds;

    try {
        const box = element.getBBox();
        const matrix = element.getScreenCTM();
        if (matrix && box.width > 0 && box.height > 0) {
            const points = [
                new DOMPoint(box.x, box.y),
                new DOMPoint(box.x + box.width, box.y),
                new DOMPoint(box.x, box.y + box.height),
                new DOMPoint(box.x + box.width, box.y + box.height),
            ].map(point => point.matrixTransform(matrix));
            const left = Math.min(...points.map(point => point.x));
            const top = Math.min(...points.map(point => point.y));
            const right = Math.max(...points.map(point => point.x));
            const bottom = Math.max(...points.map(point => point.y));
            return new DOMRect(left, top, right - left, bottom - top);
        }

    } catch {
        // Some SVG implementations throw when getBBox() is called on hidden nodes.
    }

    return null;
}
