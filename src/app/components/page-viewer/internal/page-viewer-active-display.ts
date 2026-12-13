// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { PageViewerSheet } from './page-viewer-sheets';
import { resolveDisplayedUnits } from './page-viewer-display-window';

export interface PageViewerActiveDisplayPreparation {
    canRender: boolean;
    displayedUnits: PageViewerSheet[];
    loadError: string | null;
}

export function clearActivePageElements(content: HTMLDivElement, pageElements: readonly HTMLDivElement[]): HTMLDivElement[] {
    pageElements.forEach((element) => {
        if (element.dataset['renderMode'] !== 'declarative' && element.parentElement === content) {
            content.removeChild(element);
        }
        element.innerHTML = '';
    });

    return [];
}

export function prepareActiveDisplay(options: {
    currentUnit: PageViewerSheet | null | undefined;
    allUnits: readonly PageViewerSheet[];
    visiblePages: number;
    viewStartIndex: number;
}): PageViewerActiveDisplayPreparation {
    const { currentUnit, allUnits, visiblePages, viewStartIndex } = options;

    if (!currentUnit) {
        return {
            canRender: false,
            displayedUnits: [],
            loadError: null
        };
    }

    if (!currentUnit.recordSheet()) {
        return {
            canRender: false,
            displayedUnits: [],
            loadError: 'Loading record sheet...'
        };
    }

    return {
        canRender: true,
        displayedUnits: resolveDisplayedUnits(allUnits, visiblePages, viewStartIndex).units,
        loadError: null
    };
}
