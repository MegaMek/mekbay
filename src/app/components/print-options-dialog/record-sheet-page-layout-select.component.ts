// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { PrintAllOptions } from '../../models/print-options.model';
import { OptionsService } from '../../services/options.service';

/** Both dialogs edit the page layout used by the viewer and the printer. */
@Component({
    selector: 'select[recordSheetPageLayout]',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { '(change)': 'changeLayout($event)' },
    template: `
        @let layout = options.options().printAllOptions.recordSheetPageLayout;
        <option value="single" [selected]="layout === 'single'">One unit per page</option>
        <option value="grouped" [selected]="layout === 'grouped'">Group by unit type</option>
        <option value="mixed" [selected]="layout === 'mixed'">Mix unit types</option>
    `,
})
export class RecordSheetPageLayoutSelectComponent {
    readonly description = 'Give each unit its own page, group units by type, or fill each page in force order with any mix of unit types.';
    protected readonly options = inject(OptionsService);

    protected changeLayout(event: Event): void {
        const layout = (event.target as HTMLSelectElement).value as PrintAllOptions['recordSheetPageLayout'];
        void this.options.setPrintOption('recordSheetPageLayout', layout);
    }
}
