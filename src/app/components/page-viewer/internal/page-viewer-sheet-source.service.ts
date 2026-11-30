// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injectable, inject } from '@angular/core';

import { RecordSheetSourceService } from '../../../services/record-sheet-source.service';
import { OptionsService } from '../../../services/options.service';
import { UnitFluffImageService } from '../../../services/catalogs/unit-fluff-image.service';
import type { PageViewerMember } from './types';
import { addRecordSheetPageFlipControls } from './record-sheet-page-flip';

/** Lazily generates a member-owned sheet. Runtime state is bound separately. */
@Injectable()
export class PageViewerSheetSourceService {
    private readonly source = inject(RecordSheetSourceService);
    private readonly fluffImages = inject(UnitFluffImageService);
    private readonly options = inject(OptionsService);

    async load(member: PageViewerMember): Promise<void> {
        await this.fluffImages.initialize();
        const fluffImageUrl = await this.fluffImages.loadEntityUrl(member.entity);
        const pipLayout = this.options.options().recordSheetPipLayout;
        const pageFormat = this.options.options().printAllOptions.paperSize;
        const showQuirks = this.options.options().CBTOptionalRules?.quirks !== false;
        const groupWeapons = this.options.options().recordSheetGroupWeapons === 'enabled';
        // The source prints the Ext column from the options; the cached sheets are keyed by it.
        const extremeRange = this.options.options().CBTOptionalRules?.extremeRange === true;
        const unit = member.force.getUnitSnapshot(member.id);
        if (!unit) throw new Error('The selected CBT unit is no longer admitted');
        const pages = await member.loadRecordSheets(async () => {
            const result = await this.source.load(unit.entity, { pipLayout, showQuirks, groupWeapons, format: pageFormat, pageFormat, fluffImageUrl, ruleset: unit.ruleset });
            if (result.svgs.length === 0) {
                throw new Error(`No record sheet is available for ${member.entity.displayName()}`);
            }
            if (document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
            const svgs = result.svgs.map(svg => {
                svg.removeAttribute('id');
                return svg;
            });
            return svgs;
        }, pipLayout, pageFormat, showQuirks, fluffImageUrl, unit.ruleset, groupWeapons, extremeRange);
        addRecordSheetPageFlipControls(pages);
    }
}
