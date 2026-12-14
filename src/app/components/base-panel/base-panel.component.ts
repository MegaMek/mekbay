// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TabBarComponent } from '../tab-bar/tab-bar.component';

@Component({
    selector: 'base-panel',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TabBarComponent],
    styleUrl: './base-panel.component.scss',
    template: `
        <div class="panel" [class]="panelClasses()">
            <div class="panel-header" [class.tabbed]="isTabbed()">
                <ng-content select="[panel-header]"></ng-content>
                @if (isTabbed()) {
                    <mb-tab-bar class="panel-tabs" [tabs]="tabs()" [activeTab]="activeTab()"
                        (activeTabChange)="activeTabChange.emit($event)">
                        <ng-content select="[tab-actions]" />
                    </mb-tab-bar>
                }
            </div>
            <div class="panel-body">
                <ng-content select="[panel-body]"></ng-content>
            </div>
            <div class="panel-footer">
                <ng-content select="[panel-footer]"></ng-content>
            </div>
        </div>
    `
})
export class BasePanelComponent {
    readonly tabs = input<readonly string[]>([]);
    readonly activeTab = input<string>();
    readonly panelClass = input<string>('');
    readonly activeTabChange = output<string>();

    readonly isTabbed = computed(() => this.tabs().length > 0);
    readonly panelClasses = computed(() => {
        const tab = this.activeTab();
        const activeTabClass = tab ? `activetab-${tab.toLowerCase()}` : '';
        return [this.panelClass(), activeTabClass].filter(Boolean).join(' ');
    });
}
