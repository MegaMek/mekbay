// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';
import { GameSystem } from '../../models/common.model';
import { GameSystemSelectorComponent } from './game-system-selector.component';

describe('GameSystemSelectorComponent', () => {
    it('keeps both logos and the switch inactive until data is ready', () => {
        const fixture = TestBed.createComponent(GameSystemSelectorComponent);
        fixture.componentRef.setInput('isAlphaStrike', false);
        fixture.componentRef.setInput('disabled', true);
        const changes: GameSystem[] = [];
        fixture.componentInstance.systemChange.subscribe(system => changes.push(system));
        fixture.detectChanges();

        const host = fixture.nativeElement as HTMLElement;
        const alphaStrike = host.querySelector<HTMLElement>('.as-logo')!;
        const classic = host.querySelector<HTMLElement>('.battletech-logo')!;
        const toggle = host.querySelector('button')!;
        alphaStrike.click();
        classic.click();
        toggle.click();
        expect(changes).toEqual([]);

        fixture.componentRef.setInput('disabled', false);
        fixture.detectChanges();
        alphaStrike.click();
        fixture.componentRef.setInput('isAlphaStrike', true);
        fixture.detectChanges();
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        toggle.click();
        expect(changes).toEqual([GameSystem.AS, GameSystem.CBT]);
    });
});
