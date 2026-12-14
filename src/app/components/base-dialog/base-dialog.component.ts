// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TabBarComponent } from '../tab-bar/tab-bar.component';

@Component({
    selector: 'base-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [TabBarComponent],
    styleUrl: './base-dialog.component.scss',
    template: `
    <div class="modal-flex-center">
      <div class="modal tv-fade" [class.auto-height]="autoHeight()" [class]="modalClasses()">
        <div class="modal-header" [class.tabbed]="isTabbed()">
          <ng-content select="[dialog-header]"></ng-content>
          @if (isTabbed()) {
            <mb-tab-bar class="dialog-tabs" [tabs]="tabs()" [activeTab]="activeTab()"
                (activeTabChange)="activeTabChange.emit($event)">
                <ng-content select="[tab-actions]" />
            </mb-tab-bar>
          }
        </div>
        <div class="modal-body">
          <ng-content select="[dialog-body]"></ng-content>
        </div>
        <div class="modal-footer">
          <ng-content select="[dialog-footer]"></ng-content>
        </div>
      </div>
    </div>
  `
})
export class BaseDialogComponent {
    readonly tabs = input<readonly string[]>([]);
    readonly activeTab = input<string>();
    readonly autoHeight = input<boolean>(false);
    readonly modalClass = input<string>('');
    readonly isTabbed = computed(() => this.tabs().length > 0);
    readonly modalClasses = computed(() => {
        const tab = this.activeTab();
        const activeTabClass = tab ? `activetab-${tab.toLowerCase()}` : '';
        return [this.modalClass(), activeTabClass].filter(Boolean).join(' ');
    });
    readonly activeTabChange = output<string>();
}
