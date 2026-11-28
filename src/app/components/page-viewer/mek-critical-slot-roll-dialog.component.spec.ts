// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import {
    MekCriticalSlotRollDialogComponent,
    type MekCriticalSlotRollDialogData,
} from './mek-critical-slot-roll-dialog.component';

describe('MekCriticalSlotRollDialogComponent', () => {
    let fixture: ComponentFixture<MekCriticalSlotRollDialogComponent>;
    let close: jasmine.Spy;
    const element = (): HTMLElement => fixture.nativeElement;
    const primary = () => element().querySelector('.actions .bt-button') as HTMLButtonElement;

    beforeEach(async () => {
        close = jasmine.createSpy('close');
        await TestBed.configureTestingModule({
            imports: [MekCriticalSlotRollDialogComponent],
            providers: [
                { provide: DialogRef, useValue: { close } },
                {
                    provide: DIALOG_DATA,
                    useValue: {
                        subject: 'Timber Wolf Prime',
                        locationLabel: 'Left Torso',
                        remainingHits: 2,
                        locationDestroyed: true,
                        explosionProtection: 'none',
                        explosionProtectionNote: null,
                        diceCount: 2,
                        // Slot 4 is destroyed, slot 5 empty, slots 7–12 cannot be hit.
                        slots: Array.from({ length: 12 }, (_, index) => index < 3
                            ? { option: { dice: [1, index + 1], label: `LRM ${index + 1}`, explosive: index === 2 }, destroyed: false }
                            : { destroyed: index === 3 }),
                        roll: () => [1, 2],
                        describe: results => ({
                            applies: results[1] !== 6,
                            slotNumber: results[1]!,
                            lines: [`Slot ${results[1]}`],
                        }),
                    } satisfies MekCriticalSlotRollDialogData,
                },
            ],
        }).compileComponents();
        jasmine.clock().install();
        fixture = TestBed.createComponent(MekCriticalSlotRollDialogComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        jasmine.clock().uninstall();
    });

    it('counts only the critical hits still owed after the one being resolved', () => {
        expect(element().querySelector('.guided-progress')?.textContent?.trim()).toBe('1 more critical hit to resolve');
    });

    it('lists the table by first die, marking explosive and destroyed slots', () => {
        expect([...element().querySelectorAll('.critical-slot-first-die')].map(die => die.textContent))
            .toEqual(['1–3', '4–6']);
        expect(element().querySelectorAll('.critical-slot-option').length).toBe(3);
        expect(element().querySelectorAll('.critical-slot-explosion-icon').length).toBe(1);
        expect(element().querySelectorAll('.critical-slot-unavailable').length).toBe(9);
        expect(element().querySelectorAll('.critical-slot-destroyed').length).toBe(1);
    });

    it('stages a slot picked from the list, which can be undone before it is applied', () => {
        const hit = () => [...element().querySelectorAll<HTMLButtonElement>('.critical-slot-hit-button')];
        expect(primary().disabled).toBeTrue();

        hit()[2]!.click();
        fixture.detectChanges();
        expect(element().querySelector('.critical-slot-hit .critical-slot-name')?.textContent).toContain('LRM 3');
        expect(element().querySelector('.critical-random-row')).toBeNull();
        expect(hit().map(button => button.textContent?.trim())).toEqual(['UNDO']);

        hit()[0]!.click();
        fixture.detectChanges();
        expect(primary().disabled).toBeTrue();

        hit()[0]!.click();
        fixture.detectChanges();
        primary().click();
        expect(close).toHaveBeenCalledOnceWith([1, 1]);
    });

    it('stages the rolled dice and returns them', () => {
        (element().querySelector('.critical-random-row') as HTMLElement).click();
        jasmine.clock().tick(500);
        fixture.detectChanges();

        expect(element().querySelector('.critical-slot-hit .critical-slot-name')?.textContent).toContain('LRM 2');
        expect(primary().textContent?.trim()).toBe('NEXT');
        primary().click();
        expect(close).toHaveBeenCalledOnceWith([1, 2]);
    });

    it('discards a physical roll that hit no explosive slot of a destroyed location', () => {
        (element().querySelector('.critical-non-explosive-action') as HTMLButtonElement).click();
        expect(close).toHaveBeenCalledOnceWith('discard');
    });
});
