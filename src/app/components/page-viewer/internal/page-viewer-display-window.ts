// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { sheetMembers, type PageViewerSheet } from './page-viewer-sheets';
import type { PageViewerDisplayWindow, PageViewerForceChangePlan } from './types';

export function resolveDisplayStartIndex(totalUnits: number, visiblePages: number, currentViewStartIndex: number): number {
    if (totalUnits <= visiblePages) {
        return 0;
    }

    return ((currentViewStartIndex % totalUnits) + totalUnits) % totalUnits;
}

export function resolveDisplayedUnits(
    allUnits: readonly PageViewerSheet[],
    visiblePages: number,
    currentViewStartIndex: number
): PageViewerDisplayWindow {
    const totalUnits = allUnits.length;
    const startIndex = resolveDisplayStartIndex(totalUnits, visiblePages, currentViewStartIndex);

    if (totalUnits <= visiblePages) {
        return {
            startIndex,
            units: [...allUnits]
        };
    }

    const units: PageViewerSheet[] = [];
    for (let slotIndex = 0; slotIndex < visiblePages; slotIndex++) {
        const unitIndex = (startIndex + slotIndex) % totalUnits;
        const unit = allUnits[unitIndex];
        if (unit && !units.includes(unit)) {
            units.push(unit);
        }
    }

    return { startIndex, units };
}

export function buildForceChangePlan(options: {
    allUnits: readonly PageViewerSheet[];
    displayedUnits: readonly PageViewerSheet[];
    selectedUnitId: string | null;
    visibleCount: number;
    previousUnitCount: number;
    currentViewStartIndex: number;
}): PageViewerForceChangePlan {
    const { allUnits, displayedUnits, selectedUnitId, visibleCount, previousUnitCount, currentViewStartIndex } = options;
    const totalUnits = allUnits.length;
    let nextViewStartIndex = resolveDisplayStartIndex(totalUnits, visibleCount, currentViewStartIndex);
    let needsRedisplay = totalUnits !== previousUnitCount;
    let preserveSelectedSlot = false;

    if (selectedUnitId && displayedUnits.length > 0 && totalUnits > 0) {
        const containsSelection = (sheet: PageViewerSheet) => sheetMembers(sheet).some(member => member.id === selectedUnitId);
        const previousSlotIndex = displayedUnits.findIndex(containsSelection);
        preserveSelectedSlot = previousSlotIndex >= 0;

        if (previousSlotIndex >= 0 && totalUnits > visibleCount) {
            const newSelectedIndex = allUnits.findIndex(containsSelection);
            if (newSelectedIndex >= 0) {
                const rawStartIndex = newSelectedIndex - previousSlotIndex;
                const normalizedStartIndex = ((rawStartIndex % totalUnits) + totalUnits) % totalUnits;
                if (normalizedStartIndex !== nextViewStartIndex) {
                    nextViewStartIndex = normalizedStartIndex;
                    needsRedisplay = true;
                }
            }
        }
    }

    for (let slotIndex = 0; slotIndex < displayedUnits.length; slotIndex++) {
        const displayedUnit = displayedUnits[slotIndex];
        const expectedIndex = (nextViewStartIndex + slotIndex) % totalUnits;
        const expectedUnit = allUnits[expectedIndex];
        if (displayedUnit !== expectedUnit) {
            needsRedisplay = true;
            break;
        }
    }

    const targetDisplayCount = resolveDisplayedUnits(allUnits, visibleCount, nextViewStartIndex).units.length;
    if (displayedUnits.length !== targetDisplayCount) {
        needsRedisplay = true;
    }

    if (nextViewStartIndex >= totalUnits && totalUnits > 0) {
        nextViewStartIndex = Math.max(0, totalUnits - 1);
        needsRedisplay = true;
    }

    const wasInPaginatedMode = previousUnitCount > visibleCount;
    const nowInPaginatedMode = totalUnits > visibleCount;

    return {
        nextViewStartIndex,
        needsRedisplay,
        preserveSelectedSlot,
        targetDisplayCount,
        modeChanged: wasInPaginatedMode !== nowInPaginatedMode
    };
}
