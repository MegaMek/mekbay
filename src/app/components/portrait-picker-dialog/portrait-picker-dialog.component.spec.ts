// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, Dialog, DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom, of } from 'rxjs';
import type { AiContentConsent } from '../../models/account-auth.model';
import type { PortraitManifest } from '../../models/portrait.model';
import { AiContentConsentService } from '../../services/ai-content-consent.service';
import { PortraitService } from '../../services/portrait.service';
import { DialogsService } from '../../services/dialogs.service';
import { PilotPortraitFieldComponent } from '../pilot-portrait-field/pilot-portrait-field.component';
import { CrewPortraitComponent } from '../crew-portrait/crew-portrait.component';
import { PortraitPickerDialogComponent } from './portrait-picker-dialog.component';

describe('portrait selection', () => {
    const manifest: PortraitManifest = { width: 128, height: 160, sheets: {
        'male-1': { url: 'male.webp', hash: 'male', width: 260, height: 324 },
        'female-1': { url: 'female.webp', hash: 'female', width: 130, height: 162 },
    }, portraits: {
        Administrator_M_1: { sheet: 'male-1', set: 'Male', category: 'Administrator', x: 1, y: 1 },
        Doctor_M_8: { sheet: 'male-1', set: 'Male', category: 'Doctor', x: 131, y: 1 },
        Doctor_M_2: { sheet: 'male-1', set: 'Male', category: 'Doctor', x: 1, y: 163 },
        Doctor_F_1: { sheet: 'female-1', set: 'Female', category: 'Doctor', x: 1, y: 1 },
    } };
    let service: { manifest: ReturnType<typeof signal<PortraitManifest>>; initialize: jasmine.Spy; loadSheet: jasmine.Spy;
        loadPortrait: jasmine.Spy; sheetUrl: jasmine.Spy };
    let close: jasmine.Spy;
    let dialogs: jasmine.SpyObj<DialogsService>;
    const consent = signal<AiContentConsent | undefined>(undefined);
    beforeEach(() => {
        consent.set('accepted');
        service = { manifest: signal(manifest), initialize: jasmine.createSpy().and.resolveTo(),
            loadSheet: jasmine.createSpy().and.resolveTo('blob:test'), loadPortrait: jasmine.createSpy().and.resolveTo(),
            sheetUrl: jasmine.createSpy().and.returnValue(undefined) };
        close = jasmine.createSpy('close');
        dialogs = jasmine.createSpyObj('DialogsService', ['createDialog']);
        TestBed.configureTestingModule({ providers: [
            { provide: AiContentConsentService, useValue: { consent, set: (value: AiContentConsent) => consent.set(value) } },
            { provide: PortraitService, useValue: service }, { provide: DIALOG_DATA, useValue: {} },
            { provide: DialogRef, useValue: { close } }, { provide: DialogsService, useValue: dialogs },
        ] });
    });

    it('waits for acceptance before loading portraits and showing the saved selection', async () => {
        consent.set(undefined);
        TestBed.overrideProvider(DIALOG_DATA, { useValue: { portrait: 'Doctor_F_1' } });
        const fixture = TestBed.createComponent(PortraitPickerDialogComponent);
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelector('ai-content-notice')?.textContent).toContain('pilot portraits');
        expect(root.querySelector('.portrait-choice, .portrait-tabs, .danger')).toBeNull();
        expect(service.initialize).not.toHaveBeenCalled();
        expect(service.loadSheet).not.toHaveBeenCalled();

        root.querySelector<HTMLButtonElement>('ai-content-notice button')!.click();
        await fixture.whenStable();
        expect(consent()).toBe('accepted');
        expect(root.querySelector('ai-content-notice')).toBeNull();
        expect(service.loadSheet).toHaveBeenCalledOnceWith('female-1');
        expect(root.querySelector('.portrait-choice.selected')?.getAttribute('title')).toBe('Doctor_F_1');
        expect(close).not.toHaveBeenCalled();
    });

    it('closes the picker on rejection and keeps the hidden assignment when portraits are re-enabled', async () => {
        consent.set(undefined);
        TestBed.overrideProvider(DialogsService, { useFactory: () => new DialogsService() });
        const fixture = TestBed.createComponent(PilotPortraitFieldComponent);
        fixture.componentRef.setInput('value', 'Doctor_M_8');
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        const trigger = root.querySelector('button')!;
        expect(root.querySelector('crew-portrait')).toBeNull();
        const dialog = TestBed.inject(Dialog);
        const opened = firstValueFrom(dialog.afterOpened);
        trigger.click();
        const picker = await opened;
        await fixture.whenStable();
        picker.overlayRef.overlayElement.querySelector<HTMLButtonElement>('ai-content-notice button:last-child')!.click();
        await fixture.whenStable();

        expect(consent()).toBe('rejected');
        expect(dialog.openDialogs.length).toBe(0);
        expect(trigger.disabled).toBeTrue();
        expect(root.querySelector('crew-portrait')).toBeNull();
        expect(service.loadPortrait).not.toHaveBeenCalled();
        expect(service.loadSheet).not.toHaveBeenCalled();
        expect(fixture.componentInstance.value()).toBe('Doctor_M_8');

        consent.set('accepted');
        await fixture.whenStable();
        expect(trigger.disabled).toBeFalse();
        expect(service.loadPortrait).toHaveBeenCalledOnceWith('Doctor_M_8');
    });

    it('closes an already open picker if the account rejects AI content', async () => {
        const fixture = TestBed.createComponent(PortraitPickerDialogComponent);
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('.portrait-choice')).not.toBeNull();
        consent.set('rejected');
        await fixture.whenStable();
        expect(close).toHaveBeenCalledOnceWith();
        expect(fixture.nativeElement.querySelector('.portrait-choice, .danger')).toBeNull();
    });

    it('shows folder accordions within each tab, selects a key, and distinguishes removal from cancellation', async () => {
        const fixture = TestBed.createComponent(PortraitPickerDialogComponent);
        await fixture.whenStable();
        expect(fixture.componentInstance.categories().map(category => category.name)).toEqual(['Administrator', 'Doctor']);
        expect(service.loadSheet).toHaveBeenCalledOnceWith('male-1');
        const category = [...fixture.nativeElement.querySelectorAll('.category-title')]
            .find((button: any) => button.textContent.includes('Doctor')) as HTMLButtonElement;
        category.click();
        await fixture.whenStable();
        expect(category.getAttribute('aria-expanded')).toBe('true');
        expect([...fixture.nativeElement.querySelectorAll('.portrait-choice')].map((button: any) => button.title))
            .toEqual(['Administrator_M_1', 'Doctor_M_2', 'Doctor_M_8']);
        fixture.nativeElement.querySelector('[title="Doctor_M_8"]').click();
        expect(close).toHaveBeenCalledWith('Doctor_M_8');
        fixture.nativeElement.querySelector('#portrait-tab-Female').click();
        await fixture.whenStable();
        expect(service.loadSheet).toHaveBeenCalledWith('female-1');
        expect(fixture.nativeElement.querySelector('[title="Doctor_F_1"]')).not.toBeNull();
        const actions = fixture.nativeElement.querySelectorAll('.wide-dialog-actions button');
        actions[0].click();
        expect(close.calls.mostRecent().args).toEqual([null]);
        actions[1].click();
        expect(close.calls.mostRecent().args).toEqual([]);
    });

    it('opens the selected portrait category and tab and retries failed sheet downloads', async () => {
        TestBed.overrideProvider(DIALOG_DATA, { useValue: { portrait: 'Doctor_F_1' } });
        service.loadSheet.and.rejectWith(new Error('offline'));
        const fixture = TestBed.createComponent(PortraitPickerDialogComponent);
        await fixture.whenStable();
        expect(fixture.componentInstance.activeSet()).toBe('Female');
        expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('sheet could not be loaded');
        service.loadSheet.and.resolveTo('blob:test');
        fixture.componentInstance.retrySheets();
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('[title="Doctor_F_1"]').getAttribute('aria-pressed')).toBe('true');
    });

    it('updates the editor field only when choosing or removing a portrait', async () => {
        const fixture = TestBed.createComponent(PilotPortraitFieldComponent);
        fixture.componentRef.setInput('value', 'Doctor_M_8');
        await fixture.whenStable();
        const event = { currentTarget: fixture.nativeElement.querySelector('button') } as unknown as Event;
        dialogs.createDialog.and.returnValue({ closed: of(undefined) } as never);
        await fixture.componentInstance.select(event);
        expect(fixture.componentInstance.value()).toBe('Doctor_M_8');
        dialogs.createDialog.and.returnValue({ closed: of('Doctor_F_1') } as never);
        await fixture.componentInstance.select(event);
        expect(fixture.componentInstance.value()).toBe('Doctor_F_1');
        dialogs.createDialog.and.returnValue({ closed: of(null) } as never);
        await fixture.componentInstance.select(event);
        expect(fixture.componentInstance.value()).toBeUndefined();
    });

    it('leaves missing portraits empty and crops a selected portrait at the requested size', async () => {
        const fixture = TestBed.createComponent(CrewPortraitComponent);
        await fixture.whenStable();
        expect(service.loadPortrait).not.toHaveBeenCalled();
        expect(fixture.nativeElement.querySelector('.sheet')).toBeNull();
        const imageUrl = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
        service.sheetUrl.and.returnValue(imageUrl);
        fixture.componentRef.setInput('width', 64);
        fixture.componentRef.setInput('name', 'Doctor_M_8');
        await fixture.whenStable();
        expect(fixture.componentInstance.sprite()).toEqual({ url: imageUrl, width: 130, height: 162, left: -65.5, top: -0.5 });
        fixture.nativeElement.querySelector('.sheet').dispatchEvent(new Event('load'));
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('.sheet').style.visibility).toBe('visible');
        fixture.componentRef.setInput('name', 'Missing_M_1');
        await fixture.whenStable();
        expect(fixture.nativeElement.querySelector('.sheet')).toBeNull();
    });
});
