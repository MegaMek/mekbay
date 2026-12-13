// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injectable } from '@angular/core';

import { showCenterPanelArtwork } from '../../../utils/record-sheet-center-panel.util';
import { setAttributes } from '../../../utils/sheets/record-sheet-svg-rendering';
import type { PageViewerSheet } from './page-viewer-sheets';

@Injectable()
export class PageViewerPresentationService {
    updateSelectedPageHighlight(wrappers: readonly HTMLDivElement[], currentUnitId: string | null): void {
        wrappers.forEach((wrapper) => {
            const blocks = wrapper.querySelectorAll<SVGGElement>('.compact-sheet-block[data-member-id]');
            const highlight = wrapper.querySelector<SVGRectElement>('.shared-record-sheet > .sheet-unit-highlight');
            let selected = false;
            for (const [index, block] of blocks.entries()) {
                const active = block.dataset['memberId'] === currentUnitId;
                block.classList.toggle('selected-unit', active);
                const area = block.querySelector<SVGRectElement>('.sheet-unit-select')!;
                area.setAttribute('aria-pressed', String(active));
                if (active && highlight) {
                    // Leave room for the modifier badges on the left. A narrow unit shares the
                    // right-hand gap with the reference tables.
                    const side = 13;
                    const width = area.width.baseVal.value;
                    const height = area.height.baseVal.value;
                    const right = width < block.querySelector('svg')!.viewBox.baseVal.width ? 5 : side;
                    // Use the actual gaps on this page, including transitions between unit types.
                    const y = block.transform.baseVal.getItem(0).matrix.f;
                    const previous = blocks[index - 1];
                    const next = blocks[index + 1];
                    const padding = (gap: number) => Math.min(4, Math.max(0, gap / 2));
                    const above = previous ? padding(y - previous.transform.baseVal.getItem(0).matrix.f
                        - previous.querySelector<SVGRectElement>('.sheet-unit-select')!.height.baseVal.value) : 4;
                    const below = next ? padding(next.transform.baseVal.getItem(0).matrix.f - y - height) : 4;
                    setAttributes(highlight, {
                        transform: block.getAttribute('transform')!, x: -side, y: -above,
                        width: width + side + right, height: height + above + below,
                    });
                }
                selected ||= active;
            }
            wrapper.classList.toggle('selected', blocks.length ? selected : wrapper.dataset['unitId'] === currentUnitId);
        });
    }

    setDisplayedFluffImageVisibility(displayedUnits: readonly PageViewerSheet[], showFluff: boolean): void {
        displayedUnits.forEach((unit) => {
            const svg = unit.recordSheet();
            if (!svg) {
                return;
            }

            showCenterPanelArtwork(svg, showFluff);
        });
    }

    setShadowFluffImageVisibility(wrappers: readonly HTMLDivElement[], showFluff: boolean): void {
        wrappers.forEach((wrapper) => {
            const svg = wrapper.querySelector('svg');
            if (svg instanceof SVGSVGElement) {
                showCenterPanelArtwork(svg, showFluff);
            }
        });
    }
}
