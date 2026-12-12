// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { GroupedPipArea } from './grouped-pip-layout';
import { PipRendererShared } from './pip-renderer.shared';
import type { PipRenderOptions } from './pip-renderer.types';

/** Draws a fill area's pips in fives (see `grouped-pip-layout`). */
export class GroupedPipRenderer {

    /** The pips of a count in an area, or null if the area cannot hold them in fives at an allowed size. */
    public static createPips(
        area: SVGGeometryElement,
        count: number,
        options: PipRenderOptions = {},
        type = 'armor',
        location = '',
    ): SVGGElement | null {
        const outline = this.pathData(area);
        const strokeWidthRatio = PipRendererShared.getStrokeWidthRatio(options);
        const layout = outline === null ? null : GroupedPipArea.fromPath(outline)?.layout(count, {
            radius: PipRendererShared.getRequestedPipRadius(options),
            minRadius: PipRendererShared.getMinimumPipRadius(options),
            strokeWidthRatio,
            gap: () => PipRendererShared.getPipGap(options),
        });
        if (!layout) return null;
        const group = PipRendererShared.createGroup(options, type, location, Math.floor(count), 'grouped');
        for (const rail of layout.rails) {
            for (const point of rail) {
                group.appendChild(PipRendererShared.createPipElement(point, layout.radius, options, layout.radius * strokeWidthRatio));
            }
        }
        return group;
    }

    /** The outline of an area as path data, in the area's own coordinates. */
    private static pathData(area: SVGGeometryElement): string | null {
        if (area instanceof SVGPathElement) return area.getAttribute('d');
        if (area instanceof SVGRectElement) {
            const { x, y, width, height } = area;
            return `M${x.baseVal.value} ${y.baseVal.value}h${width.baseVal.value}v${height.baseVal.value}h${-width.baseVal.value}Z`;
        }
        return null;
    }
}
