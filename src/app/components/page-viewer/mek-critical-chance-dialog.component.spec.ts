// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ComponentFixture, TestBed } from '@angular/core/testing';

import { MekCriticalChanceDialogComponent } from './mek-critical-chance-dialog.component';

describe('MekCriticalChanceDialogComponent', () => {
    let fixture: ComponentFixture<MekCriticalChanceDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [MekCriticalChanceDialogComponent],
            providers: [
                { provide: DialogRef, useValue: { close: jasmine.createSpy('close') } },
                {
                    provide: DIALOG_DATA,
                    useValue: { subject: 'Timber Wolf Prime', queuePosition: '2/3', locationLabel: 'Left Torso', canBlowOff: false },
                },
            ],
        }).compileComponents();
        jasmine.clock().install();
        fixture = TestBed.createComponent(MekCriticalChanceDialogComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        jasmine.clock().uninstall();
    });

    const optionLabels = (): string[] => [...fixture.nativeElement.querySelectorAll(
        '.critical-chance-options .bt-button',
    )].map((button: HTMLButtonElement) => button.textContent!.trim());

    it('offers every table result until the dice are rolled, then the rolled result', () => {
        const close = TestBed.inject(DialogRef).close as jasmine.Spy;
        expect(optionLabels()).toEqual(['NO CRITICAL', '1', '2', '3']);

        fixture.componentInstance.roller()!.roll([1, 1]);
        jasmine.clock().tick(500);
        fixture.detectChanges();
        expect(optionLabels()).toEqual(['NO CRITICAL HITS']);

        // Confirming "no critical" is a result, unlike closing the dialog.
        fixture.nativeElement.querySelector('.critical-result-action').click();
        expect(close).toHaveBeenCalledOnceWith({ kind: 'none' });
    });

    it('names the unit and its place among the queued checks', () => {
        expect(fixture.nativeElement.querySelector('.critical-subject').textContent).toBe('Timber Wolf Prime');
        expect(fixture.nativeElement.querySelector('.critical-queue-position').textContent.trim()).toBe('2/3');
    });

    it('recomputes a completed roll when situational modifiers change', () => {
        const roller = fixture.componentInstance.roller()!;
        const checkbox = fixture.nativeElement.querySelector(
            '.other-modifier input[type="checkbox"]',
        ) as HTMLInputElement;

        roller.roll([4, 5]);
        jasmine.clock().tick(500);
        fixture.detectChanges();
        expect(fixture.componentInstance.result()).toEqual({ kind: 'critical-hits', count: 1 });

        checkbox.click();
        fixture.detectChanges();
        const increase = fixture.nativeElement.querySelectorAll(
            '.critical-modifier-step',
        )[1] as HTMLButtonElement;
        increase.click();
        fixture.detectChanges();

        expect(roller.diceResults()).toEqual([4, 5]);
        expect(roller.diceSum()).toBe(10);
        expect(fixture.componentInstance.result()).toEqual({ kind: 'critical-hits', count: 2 });
    });
});

describe('MekCriticalChanceDialogComponent optional modifiers', () => {
    let fixture: ComponentFixture<MekCriticalChanceDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [MekCriticalChanceDialogComponent],
            providers: [
                { provide: DialogRef, useValue: { close: jasmine.createSpy('close') } },
                {
                    provide: DIALOG_DATA,
                    useValue: {
                        locationLabel: 'Left Arm',
                        canBlowOff: true,
                        modifiers: [{
                            label: 'Hardened armor in damaged facing',
                            value: -2,
                            optional: true,
                            enabled: true,
                        }],
                    },
                },
            ],
        }).compileComponents();
        jasmine.clock().install();
        fixture = TestBed.createComponent(MekCriticalChanceDialogComponent);
        fixture.detectChanges();
    });

    afterEach(() => {
        fixture.destroy();
        jasmine.clock().uninstall();
    });

    it('keeps the optional checkbox and applied modifier synchronized', () => {
        const roller = fixture.componentInstance.roller()!;
        const hardened = fixture.nativeElement.querySelector(
            '.critical-modifier.optional input[type="checkbox"]',
        ) as HTMLInputElement;

        expect(hardened.checked).toBeTrue();
        expect(fixture.componentInstance.modifierTotal()).toBe(-2);
        roller.roll([4, 5]);
        jasmine.clock().tick(500);
        fixture.detectChanges();
        expect(fixture.componentInstance.result()).toEqual({ kind: 'none' });

        hardened.click();
        fixture.detectChanges();
        expect(hardened.checked).toBeFalse();
        expect(fixture.componentInstance.modifierTotal()).toBe(0);
        expect(roller.diceSum()).toBe(9);
        expect(fixture.componentInstance.result()).toEqual({ kind: 'critical-hits', count: 1 });
    });
});
