// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injectable } from '@angular/core';

import { showCenterPanelArtwork } from '../../../utils/record-sheet-center-panel.util';
import type { PageViewerMember } from './types';

@Injectable()
export class PageViewerPresentationService {
    updateSelectedPageHighlight(wrappers: readonly HTMLDivElement[], currentUnitId: string | null): void {
        wrappers.forEach((wrapper) => {
            wrapper.classList.toggle('selected', wrapper.dataset['unitId'] === currentUnitId);
        });
    }

    setDisplayedFluffImageVisibility(displayedUnits: readonly PageViewerMember[], showFluff: boolean): void {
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
