// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { BaseDialogComponent } from '../base-dialog/base-dialog.component';
import { BasePanelComponent } from '../base-panel/base-panel.component';

@Component({
    imports: [BaseDialogComponent, BasePanelComponent],
    template: `
        <base-dialog [tabs]="tabs()" [(activeTab)]="selected">
            <button tab-actions>Dialog action</button>
        </base-dialog>
        <base-panel [tabs]="tabs()" [(activeTab)]="selected">
            <button tab-actions>Panel action</button>
        </base-panel>
    `,
})
class TabHost {
    tabs = signal(['General', 'Details']);
    selected = signal('General');
}

describe('Dialog and panel tabs', () => {
    it('projects each action and forwards tab changes in both directions', () => {
        const fixture = TestBed.createComponent(TabHost);
        const root: HTMLElement = fixture.nativeElement;
        fixture.detectChanges();

        expect(root.querySelector('base-dialog .tab-actions')?.textContent).toContain('Dialog action');
        expect(root.querySelector('base-panel .tab-actions')?.textContent).toContain('Panel action');
        root.querySelectorAll<HTMLButtonElement>('base-dialog .tab-button')[1].click();
        fixture.detectChanges();
        expect(root.querySelector('.panel.activetab-details .tab-button.active')?.textContent).toBe('Details');

        root.querySelector<HTMLButtonElement>('base-panel .tab-button')!.click();
        fixture.detectChanges();
        expect(root.querySelector('.modal.activetab-general .tab-button.active')?.textContent).toBe('General');

        fixture.componentInstance.tabs.set([]);
        fixture.detectChanges();
        expect(root.querySelector('mb-tab-bar')).toBeNull();
    });
});
