// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { Injector } from '@angular/core';
import { ASForce } from '../../../models/as-force.model';
import type { DataService } from '../../../services/data.service';
import { createEmptyUnit } from '../../../testing/unit-test-helpers';
import { AsMovementPickerDialogComponent, type AsMovementPickerDialogData } from './as-movement-picker-dialog.component';
import { AsMovementTokenComponent } from './as-movement-token.component';
import { AsTurnMarkersComponent } from './as-turn-markers.component';

describe('AsMovementTokenComponent', () => {
    it('labels the fighter modifier as incoming and displays no movement breakdown', () => {
        const fixture = TestBed.createComponent(AsMovementTokenComponent);
        fixture.componentRef.setInput('option', { mode: 'airborne', tmm: null, airborneModifier: 2, attack: 0 });
        fixture.detectChanges();
        const token: Element = fixture.nativeElement;
        expect(token.querySelector('.label')?.textContent).toBe('AIRBORNE');
        expect(token.querySelector('.value')?.textContent).toBe('+2');
        expect(token.querySelector('.attack')?.textContent).toBe('TO BE HIT');
        expect(token.querySelector('.breakdown')).toBeNull();
    });

    it('shows the incoming total and its breakdown while airborne, and the TMM alone on landing', () => {
        const fixture = TestBed.createComponent(AsMovementTokenComponent);
        const token: Element = fixture.nativeElement;
        const movement = { mode: 'ground', tmm: 3, attack: 0 } as const;
        fixture.componentRef.setInput('option', { ...movement, airborneModifier: 1 });
        fixture.detectChanges();
        expect(token.querySelector('.value')?.textContent).toBe('+4');
        expect(token.querySelector('.breakdown')?.textContent).toBe('TMM 3 +1 AIR');
        expect(token.querySelector('.attack')?.textContent).toBe('TO HIT +0');
        fixture.componentRef.setInput('cropped', true);
        fixture.detectChanges();
        expect(token.querySelector('.attack')).toBeNull();

        fixture.componentRef.setInput('option', movement);
        fixture.detectChanges();
        expect(token.querySelector('.value')?.textContent).toBe('TMM: 3');
        expect(token.querySelector('.breakdown')).toBeNull();
    });
});

describe('movement token picker', () => {
    it('shows the final TMM of a jump, with the +1 for jumping (p. 44)', () => {
        const force = new ASForce('Test', {} as DataService, TestBed.inject(Injector));
        const unit = force.addUnit(createEmptyUnit({ as: { TP: 'BM', MVm: { '': 10, j: 12 }, TMM: 2, Str: 3, specials: ['JMPS1'] } }));
        unit.setMovement('jump');
        const fixture = TestBed.createComponent(AsTurnMarkersComponent);
        fixture.componentRef.setInput('forceUnit', unit);
        fixture.detectChanges();
        const token: Element = fixture.nativeElement.querySelector('.move-token');
        expect(token.querySelector('.value')?.textContent).toBe('TMM: 4');
        expect(token.querySelector('.label')?.textContent).toBe('JUMP +1');
        expect(token.querySelector('.attack')?.textContent).toBe('TO HIT +2');
        expect(token.getAttribute('aria-label')).toBe('Jump, TMM: 4');
    });

    it('keeps every choice selectable on a mixed ground and submersible card', async () => {
        const close = jasmine.createSpy('close');
        const data: AsMovementPickerDialogData = { options: [], declared: 'ground', x: 150, y: 150 };
        TestBed.configureTestingModule({ providers: [
            { provide: DIALOG_DATA, useValue: data },
            { provide: DialogRef, useValue: { close } },
        ] });
        const force = new ASForce('Test', {} as DataService, TestBed.inject(Injector));
        const unit = force.addUnit(createEmptyUnit({ as: { TP: 'BM', MVm: { '': 10, s: 6, j: 8 }, TMM: 2, Str: 3 } }));
        data.options = unit.movementOptions();
        const fixture = TestBed.createComponent(AsMovementPickerDialogComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        const buttons = Array.from(fixture.nativeElement.querySelectorAll('button')) as HTMLButtonElement[];
        expect(buttons.length).toBe(data.options.length + 1);
        expect(new Set(buttons.map(button => {
            const { x, y } = button.getBoundingClientRect();
            return [x, y].join(',');
        })).size).toBe(buttons.length);
        buttons.find(button => button.getAttribute('aria-label') === 'sub-sprint')!.click();
        expect(close).toHaveBeenCalledOnceWith('sub-sprint');
    });

    it('keeps the AIR tab visible when a new turn clears the solid token', () => {
        const force = new ASForce('Test', {} as DataService, TestBed.inject(Injector));
        const fighter = force.addUnit(createEmptyUnit({ as: { TP: 'AF', MVm: { a: 5 }, MVp: 'a', Str: 3 } }));
        const fixture = TestBed.createComponent(AsTurnMarkersComponent);
        fixture.componentRef.setInput('forceUnit', fighter);
        fixture.componentRef.setInput('interactive', true);
        fixture.detectChanges();
        const card: Element = fixture.nativeElement;
        expect(card.querySelector('.lip-code')?.textContent).toBe('AIR');
        expect(card.querySelector('.move-token.ghost')).not.toBeNull();
        expect(card.querySelector('.token-body')).toBeNull();

        fighter.setMovement('airborne');
        fixture.detectChanges();
        expect(card.querySelector('.token-body .value')?.textContent).toBe('+2');
        fighter.endTurn();
        fixture.detectChanges();
        expect(card.querySelector('.lip-code')?.textContent).toBe('AIR');
        expect(card.querySelector('.move-token.ghost')).not.toBeNull();
        expect(card.querySelector('.token-body')).toBeNull();
    });

    it('offers both flight states and lets the player clear a declared activation', async () => {
        const close = jasmine.createSpy('close');
        const data: AsMovementPickerDialogData = {
            options: [
                { mode: 'airborne', tmm: null, airborneModifier: 2, attack: 0 },
                { mode: 'grounded', tmm: 0, attack: 0 },
            ],
            declared: 'airborne', x: 150, y: 150,
        };
        TestBed.configureTestingModule({
            providers: [{ provide: DIALOG_DATA, useValue: data }, { provide: DialogRef, useValue: { close } }],
        });
        const fixture = TestBed.createComponent(AsMovementPickerDialogComponent);
        fixture.detectChanges();
        await fixture.whenStable();
        const tray: HTMLElement = fixture.nativeElement;
        expect(tray.querySelectorAll('button').length).toBe(3);
        expect(tray.querySelector('button.current')?.getAttribute('aria-label')).toBe('airborne');
        tray.querySelector<HTMLButtonElement>('button.clear')!.click();
        expect(close).toHaveBeenCalledOnceWith(null);
        close.calls.reset();
        tray.querySelector<HTMLButtonElement>('button[aria-label="grounded"]')!.click();
        expect(close).toHaveBeenCalledOnceWith('grounded');
    });
});
