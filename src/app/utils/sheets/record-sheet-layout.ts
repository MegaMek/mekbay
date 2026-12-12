// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DEFAULT_PRINT_OPTIONS, type PrintAllOptions } from '../../models/print-options.model';

export type RecordSheetPageFormat = PrintAllOptions['paperSize'];

export interface RecordSheetPageProfile {
    readonly format: RecordSheetPageFormat;
    readonly width: number;
    readonly height: number;
    readonly margin: number;
    readonly contentWidth: number;
    readonly contentHeight: number;
    readonly compactContentY: number;
    readonly compactAvailableHeight: number;
    readonly compactGap: number;
    readonly horizontalScale: number;
    readonly verticalScale: number;
}

const LETTER_WIDTH = 612;
const LETTER_HEIGHT = 792;
const A4_WIDTH = 595.276;
const A4_HEIGHT = 841.89;
const PAGE_MARGIN = 18;
const LETTER_CONTENT_WIDTH = LETTER_WIDTH - PAGE_MARGIN * 2;
const LETTER_CONTENT_HEIGHT = LETTER_HEIGHT - PAGE_MARGIN * 2;
// MML's compact-page templates place their first unit below the masthead at
// these physical page coordinates. The ISO layout is not a uniformly stretched
// US Letter layout, so keep the two values explicit.
const LETTER_COMPACT_CONTENT_Y = 74.357;
const A4_COMPACT_CONTENT_Y = 72.859;
const LETTER_COMPACT_GAP = 3;
export const COMPACT_FOOTER_SPACE = 14;

function createPageProfile(
    format: RecordSheetPageFormat,
    width: number,
    height: number,
    compactContentY: number,
): RecordSheetPageProfile {
    const contentWidth = width - PAGE_MARGIN * 2;
    const contentHeight = height - PAGE_MARGIN * 2;
    const horizontalScale = contentWidth / LETTER_CONTENT_WIDTH;
    const verticalScale = contentHeight / LETTER_CONTENT_HEIGHT;
    const compactGap = LETTER_COMPACT_GAP * horizontalScale;
    return Object.freeze({
        format,
        width,
        height,
        margin: PAGE_MARGIN,
        contentWidth,
        contentHeight,
        compactContentY,
        compactAvailableHeight: height - PAGE_MARGIN - compactContentY,
        compactGap,
        horizontalScale,
        verticalScale,
    });
}

const PAGE_PROFILES: Readonly<Record<RecordSheetPageFormat, RecordSheetPageProfile>> = Object.freeze({
    letter: createPageProfile('letter', LETTER_WIDTH, LETTER_HEIGHT, LETTER_COMPACT_CONTENT_Y),
    a4: createPageProfile('a4', A4_WIDTH, A4_HEIGHT, A4_COMPACT_CONTENT_Y),
});

/** Physical page and content geometry used by both generation and pagination. */
export function recordSheetPageProfile(format: RecordSheetPageFormat = 'letter'): RecordSheetPageProfile {
    return PAGE_PROFILES[format];
}

// Letter aliases retained for consumers which only need the canonical reference canvas.
export const RECORD_SHEET_PAGE_WIDTH = LETTER_WIDTH;
export const RECORD_SHEET_PAGE_HEIGHT = LETTER_HEIGHT;
export const RECORD_SHEET_MARGIN = PAGE_MARGIN;
export const RECORD_SHEET_CONTENT_WIDTH = LETTER_CONTENT_WIDTH;
export const RECORD_SHEET_CONTENT_HEIGHT = LETTER_CONTENT_HEIGHT;
export const RECORD_SHEET_COMPACT_GAP = LETTER_COMPACT_GAP;
export const RECORD_SHEET_COMPACT_CONTENT_Y = LETTER_COMPACT_CONTENT_Y;
export const RECORD_SHEET_COMPACT_AVAILABLE_HEIGHT = PAGE_PROFILES.letter.compactAvailableHeight;

export type CompactRecordSheetKind = 'battle-armor' | 'infantry' | 'protomek' | 'vehicle' | 'handheld-weapon';

export interface RecordSheetLayoutProfile {
    readonly kind: CompactRecordSheetKind | 'full';
    readonly compact: boolean;
    readonly width: number;
    readonly height: number;
    /** Start-to-start spacing when this compact block is followed by its family. */
    readonly stride?: number;
    /** Physical page Y at which this family's first compact block begins. */
    readonly pageContentY?: number;
}

export interface RecordSheetPagePlan<T> {
    readonly compact: boolean;
    readonly items: readonly T[];
}

/** Shared physical-page primitive. Unit-family layouts still own when it applies. */
export function fullRecordSheetLayoutProfile(
    pageFormat: RecordSheetPageFormat = 'letter',
): RecordSheetLayoutProfile {
    const page = recordSheetPageProfile(pageFormat);
    return Object.freeze({
        kind: 'full',
        compact: false,
        width: page.width,
        height: page.height,
    });
}

/** Group compact sheets in order of first appearance, keeping force order within each type. */
export function planRecordSheetPages<T>(
    items: readonly T[],
    profileFor: (item: T) => RecordSheetLayoutProfile,
    pageFormat: RecordSheetPageFormat = DEFAULT_PRINT_OPTIONS.paperSize,
    layout: PrintAllOptions['recordSheetPageLayout'] = DEFAULT_PRINT_OPTIONS.recordSheetPageLayout,
): readonly RecordSheetPagePlan<T>[] {
    const page = recordSheetPageProfile(pageFormat);
    const entries = items.map(item => ({ item, profile: profileFor(item) }));
    if (layout === 'single') {
        return Object.freeze(entries.map(({ item, profile }) =>
            Object.freeze({ compact: profile.compact, items: Object.freeze([item]) })));
    }
    if (layout === 'mixed') return packRecordSheetPages(entries, page);

    // Full sheets (including supplemental pages) keep their own place in the print order.
    const groups = new Map<CompactRecordSheetKind | number, typeof entries>();
    for (const [index, entry] of entries.entries()) {
        const kind = entry.profile.kind;
        const key = kind === 'full' ? index : kind;
        const group = groups.get(key);
        if (group) group.push(entry);
        else groups.set(key, [entry]);
    }
    return Object.freeze([...groups.values()].flatMap(group => packRecordSheetPages(group, page)));
}

/** Fill pages in order, breaking at full sheets and when the next compact block won't fit. */
function packRecordSheetPages<T>(
    entries: readonly { item: T; profile: RecordSheetLayoutProfile }[],
    page: RecordSheetPageProfile,
): readonly RecordSheetPagePlan<T>[] {
    const pages: RecordSheetPagePlan<T>[] = [];
    let compactItems: T[] = [];
    let compactKinds: CompactRecordSheetKind[] = [];
    let compactContentYs: number[] = [];
    let lastStart = 0;
    let lastHeight = 0;
    let lastStride = 0;

    const flushCompact = (): void => {
        if (compactItems.length === 0) return;
        pages.push(Object.freeze({ compact: true, items: Object.freeze(compactItems) }));
        compactItems = [];
        compactKinds = [];
        compactContentYs = [];
        lastStart = 0;
        lastHeight = 0;
        lastStride = 0;
    };

    for (const { item, profile } of entries) {
        const kind = profile.kind;
        if (kind === 'full') {
            flushCompact();
            pages.push(Object.freeze({ compact: false, items: Object.freeze([item]) }));
            continue;
        }

        const pageContentY = profile.pageContentY ?? page.compactContentY;
        const height = Math.min(Math.max(profile.height, 0), page.contentHeight);
        const previousKind = compactKinds[compactKinds.length - 1];
        const candidateStart = compactItems.length === 0
            ? 0
            : kind === previousKind
                ? lastStart + lastStride
                : lastStart + lastHeight + page.compactGap;
        const candidateBottom = candidateStart + height;
        const candidateContentY = Math.max(pageContentY, ...compactContentYs);
        // Family templates account for their own footer; mixed runs need a shared gutter.
        const mixedFamilies = compactKinds.some(previous => previous !== kind);
        const availableHeight = page.height - page.margin - candidateContentY
            - (mixedFamilies ? COMPACT_FOOTER_SPACE : 0);
        if (compactItems.length > 0 && candidateBottom > availableHeight + 0.001) {
            flushCompact();
        }

        lastStart = compactItems.length === 0 ? 0 : candidateStart;
        compactItems.push(item);
        compactKinds.push(kind);
        compactContentYs.push(pageContentY);
        lastHeight = height;
        lastStride = profile.stride ?? height + page.compactGap;
    }

    flushCompact();
    return Object.freeze(pages);
}
