// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
    selector: 'mb-tab-bar',
    changeDetection: ChangeDetectionStrategy.OnPush,
    styleUrl: './tab-bar.component.scss',
    template: `
        <div class="tab-buttons">
            @for (tab of tabs(); track tab) {
                <button type="button" class="tab-button" [class.active]="tab === activeTab()"
                    (click)="activeTabChange.emit(tab)">{{ tab }}</button>
            }
        </div>
        <div class="tab-actions"><ng-content /></div>
    `,
})
export class TabBarComponent {
    readonly tabs = input.required<readonly string[]>();
    readonly activeTab = input<string>();
    readonly activeTabChange = output<string>();
}
