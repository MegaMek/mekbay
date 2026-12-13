// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { BaseEntity } from '../../models/entity/base-entity';
import type { CBTRuleset } from '../../models/cbt-ruleset.model';
import type { RecordSheetPipLayout } from '../../models/options.model';
import { isMekEntity } from '../../models/entity/utils/entity-type-guards';
import type { PaperdollPipLayout } from './paperdoll-generator';
import { usesBipedMekPaperdoll } from './mek-paperdoll-generator';
import {
    recordSheetPageProfile,
    type RecordSheetPageFormat,
} from './record-sheet-layout';
import {
    resolveCompactRecordSheetLayout,
    resolveRecordSheetLayout,
} from './layouts/record-sheet-layout-resolver';
import {
    composeMixedCompactRecordSheetPage,
    type CompactPageMode,
    type RecordSheetSvgFormat,
} from './layouts/record-sheet-layout';
import { optimizeGeneratedSvg } from './record-sheet-svg-rendering';
import { renderGeneratedRecordSheetControls } from './generated-record-sheet-controls';

export type { RecordSheetSvgFormat } from './layouts/record-sheet-layout';

export interface RecordSheetSvgGeneratorOptions {
    readonly format?: RecordSheetSvgFormat;
    readonly pageFormat?: RecordSheetPageFormat;
    readonly ruleset: CBTRuleset;
    readonly fluffImageUrl?: string | null;
    readonly pipLayout?: RecordSheetPipLayout;
    readonly showQuirks?: boolean;
    /** Count identical weapons on one inventory row instead of printing a row each. */
    readonly groupWeapons?: boolean;
    /** Print an Ext range column: the extreme range optional rule (TO:AR p. 83). */
    readonly extremeRange?: boolean;
}

/** Thin entry point: family layout classes own all sheet composition. */
export class RecordSheetSvgGenerator {
    public static async generate(
        entity: BaseEntity,
        options: RecordSheetSvgGeneratorOptions,
    ): Promise<SVGSVGElement> {
        const pages = await this.generatePages(entity, options);
        const primary = pages[0];
        if (!primary) throw new Error(`No record sheet was generated for ${entity.displayName()}`);
        return primary;
    }

    public static async generatePages(
        entity: BaseEntity,
        options: RecordSheetSvgGeneratorOptions,
    ): Promise<readonly SVGSVGElement[]> {
        const format = options.format ?? 'letter';
        const pageFormat = options.pageFormat ?? (format === 'a4' ? 'a4' : 'letter');
        const page = recordSheetPageProfile(pageFormat);
        const layout = resolveRecordSheetLayout(entity);
        const profile = layout.profile(entity, pageFormat);
        const requestedPipLayout = options.pipLayout ?? 'classic';
        const pipLayout: PaperdollPipLayout = requestedPipLayout === 'classic'
            ? isMekEntity(entity) && usesBipedMekPaperdoll(entity.chassisConfig) && entity.tonnage() <= 100
                ? 'canon' : 'distributed'
            : requestedPipLayout;
        const request = { format, page, profile, pipLayout, ruleset: options.ruleset,
            showQuirks: options.showQuirks ?? true, groupWeapons: options.groupWeapons ?? false,
            extremeRange: options.extremeRange ?? false } as const;
        const pages = layout.generatePages
            ? [...await layout.generatePages(entity, request)]
            : [await layout.generate(entity, request)];
        const primary = pages[0];
        if (!primary) throw new Error(`No record sheet was generated for ${entity.displayName()}`);
        renderGeneratedRecordSheetControls(primary, entity, options);
        return Object.freeze(pages.map((svg, index) => {
            svg.setAttribute('data-mekbay-layout', layout.id);
            svg.setAttribute('data-mekbay-pip-layout', pipLayout);
            svg.setAttribute('data-mekbay-page-format', page.format);
            svg.setAttribute('data-mekbay-page-index', String(index));
            svg.setAttribute('data-mekbay-page-count', String(pages.length));
            svg.setAttribute('data-mekbay-page-role', index === 0 ? 'primary' : 'supplemental');
            return optimizeGeneratedSvg(svg);
        }));
    }

    /** The viewer keeps each unit's SVG live, using the same page geometry and supplements as print. */
    public static composeCompactPage(
        blocks: readonly SVGSVGElement[],
        pageFormat: RecordSheetPageFormat = 'letter',
        mode: CompactPageMode = 'print',
    ): SVGSVGElement {
        const profile = recordSheetPageProfile(pageFormat);
        const compactLayout = resolveCompactRecordSheetLayout(blocks);
        const page = compactLayout === null
            ? composeMixedCompactRecordSheetPage(blocks, profile, mode)
            : compactLayout.composePage(blocks, profile, undefined, mode);
        return mode === 'interactive' ? page : optimizeGeneratedSvg(page);
    }
}
