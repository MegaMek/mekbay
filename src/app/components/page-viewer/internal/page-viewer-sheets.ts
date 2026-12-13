// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTForceMember as PageViewerMember } from '../../../models/force-member.model';
import type { PrintAllOptions } from '../../../models/print-options.model';
import { recordSheetLayoutProfile } from '../../../utils/sheets/layouts/record-sheet-layout-resolver';
import { planRecordSheetPages, type RecordSheetPageFormat } from '../../../utils/sheets/record-sheet-layout';
import { RecordSheetSvgGenerator } from '../../../utils/sheets/record-sheet-svg-generator';
import { setAttributes, svgElement } from '../../../utils/sheets/record-sheet-svg-rendering';

/** Navigation moves between sheets. Selection and all gameplay still belong to individual force members. */
export type PageViewerSheet = PageViewerMember | SharedRecordSheet;

export function viewerSheets(
    members: readonly PageViewerMember[],
    format: RecordSheetPageFormat,
    layout: PrintAllOptions['recordSheetPageLayout'],
): PageViewerSheet[] {
    return planRecordSheetPages(members, member => recordSheetLayoutProfile(member.entity, format), format, layout)
        .map(page => page.items.length === 1 ? page.items[0] : new SharedRecordSheet(page.items, format));
}

export function sheetMembers(sheet: PageViewerSheet): readonly PageViewerMember[] {
    return sheet instanceof SharedRecordSheet ? sheet.members : [sheet];
}

export function sheetForMember(sheets: readonly PageViewerSheet[], member: PageViewerMember): PageViewerSheet {
    return sheets.find(sheet => sheet instanceof SharedRecordSheet && sheet.members.includes(member)) ?? member;
}

/** Arriving from the following page by keyboard should land on the last unit, so no unit is skipped. */
export function entryMember(sheet: PageViewerSheet, direction: 'left' | 'right'): PageViewerMember {
    const members = sheetMembers(sheet);
    return members[direction === 'left' ? members.length - 1 : 0];
}

export class SharedRecordSheet {
    readonly id: string;
    private svg: SVGSVGElement | null = null;

    constructor(readonly members: readonly PageViewerMember[], private readonly format: RecordSheetPageFormat) {
        this.id = members[0].id;
    }

    /** Compose only on demand, after generation. A superseded load must never move a live block to an old page. */
    recordSheet(): SVGSVGElement | null {
        const blocks: SVGSVGElement[] = [];
        for (const member of this.members) {
            const block = member.recordSheet();
            if (!block?.hasAttribute('data-mekbay-compact') || block.dataset['mekbayPageFormat'] !== this.format) return null;
            blocks.push(block);
        }
        if (this.svg && blocks.every(block => block.ownerSVGElement === this.svg)) return this.svg;
        const page = RecordSheetSvgGenerator.composeCompactPage(blocks, this.format, 'interactive');
        page.classList.add('shared-record-sheet', 'interactive-sheet');
        page.setAttribute('role', 'group');
        const table = page.querySelector(':scope > [data-mekbay-reference="cluster-hits"]');
        if (table) {
            table.classList.add('interactive', 'shared-reference-table');
            table.setAttribute('tabindex', '0');
            table.setAttribute('role', 'button');
            table.setAttribute('aria-label', 'Open Cluster Hits Table');
        }
        blocks.forEach((block, index) => {
            const member = this.members[index];
            const group = block.parentElement!;
            group.dataset['memberId'] = member.id;
            const column = block.querySelector<SVGGElement>(':scope > .compact-battle-armor-frame');
            const { width, height } = block.viewBox.baseVal;
            // Battle Armor keeps a column for shared reference tables to the right.
            const hitWidth = column ? Number(column.dataset['mekbayFrameWidth']) : width;
            const hit = svgElement('rect');
            setAttributes(hit, {
                class: 'sheet-unit-select screen-only', x: 0, y: 0, width: hitWidth, height,
                fill: 'transparent', tabindex: 0, role: 'button', 'aria-label': `Select ${member.entity.displayName()}`,
            });
            group.prepend(hit);
        });
        // SVG paints in document order. Keep one outline above every unit and reference table.
        const highlight = svgElement('rect');
        setAttributes(highlight, {
            class: 'sheet-unit-highlight screen-only', fill: 'none', 'pointer-events': 'none', 'aria-hidden': 'true',
        });
        page.append(highlight);
        this.svg = page;
        return page;
    }
}
