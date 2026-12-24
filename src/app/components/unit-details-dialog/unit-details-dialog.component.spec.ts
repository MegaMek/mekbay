// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Dialog } from '@angular/cdk/dialog';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { GameSystem } from '../../models/common.model';
import { loadCBTForceFixture } from '../../models/runtime/testing/cbt-force-fixture';
import { createDirectMekRuntimeFixture } from '../../models/runtime/testing/direct-mek-runtime-fixture';
import { AsAbilityLookupService } from '../../services/as-ability-lookup.service';
import { UnitFluffImageService } from '../../services/catalogs/unit-fluff-image.service';
import { CustomUnitsService } from '../../services/custom-units.service';
import { DataService } from '../../services/data.service';
import { FloatingOverlayService } from '../../services/floating-overlay.service';
import { ForceWorkspaceCommandsService } from '../../services/force-workspace-commands.service';
import { ForceWorkspaceStateService } from '../../services/force-workspace-state.service';
import { GameService } from '../../services/game.service';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { LayoutService } from '../../services/layout.service';
import { OptionsService } from '../../services/options.service';
import { TaggingService } from '../../services/tagging.service';
import { ToastService } from '../../services/toast.service';
import { UnitDetailsSummaryService } from '../../services/unit-details-summary.service';
import { UnitAvailabilitySourceService } from '../../services/unit-availability-source.service';
import { UrlService } from '../../services/url.service';
import { createEmptyUnit } from '../../testing/unit-test-helpers';
import { BaseDialogComponent } from '../base-dialog/base-dialog.component';
import { UnitCardExpandedComponent } from '../unit-card-expanded/unit-card-expanded.component';
import { UnitDetailsFooterComponent } from '../unit-details-footer/unit-details-footer.component';
import { UnitDetailsFactionTabComponent } from './tabs/unit-details-factions-tab.component';
import { UnitDetailsVariantsTabComponent } from './tabs/unit-details-variants-tab.component';
import { UnitDetailsDialogComponent, type UnitDetailsDialogData } from './unit-details-dialog.component';

describe('UnitDetailsDialogComponent', () => {
    const mek = createDirectMekRuntimeFixture();
    const original = createEmptyUnit({ uuid: mek.identity, model: 'DF-1' });
    const variant = createEmptyUnit({ model: 'DF-2' });
    const changeVariant = jasmine.createSpy('changeVariant');
    const options = signal({ factionAvailabilityViewMode: 'list' });

    beforeEach(() => {
        changeVariant.calls.reset();
        TestBed.configureTestingModule({ providers: [
            { provide: ForceWorkspaceCommandsService, useValue: { changeVariant } },
            { provide: ForceWorkspaceStateService, useValue: {} },
            { provide: GameService, useValue: { currentGameSystem: () => GameSystem.CBT, isAlphaStrike: () => false } },
            { provide: DataService, useValue: { getUnits: () => [original, variant] } },
            { provide: UnitDetailsSummaryService, useValue: { resolveForceMember: () => original, resolve: async (unit: unknown) => unit } },
            { provide: UnitFluffImageService, useValue: { resolveUrl: () => null } },
            { provide: UrlService, useValue: { setQueryParams: () => {} } },
            { provide: KeyboardShortcutService, useValue: { register: () => {} } },
            { provide: FloatingOverlayService, useValue: { hide: () => {} } },
            { provide: LayoutService, useValue: { windowWidth: () => 1000, windowHeight: () => 800 } },
            { provide: OptionsService, useValue: { options } },
            { provide: ToastService, useValue: { showToast: () => {} } },
            { provide: TaggingService, useValue: {} },
            { provide: AsAbilityLookupService, useValue: {} },
            { provide: CustomUnitsService, useValue: {} },
            { provide: UnitAvailabilitySourceService, useValue: {} },
        ] }).overrideComponent(UnitDetailsDialogComponent, { set: {
            imports: [BaseDialogComponent, UnitDetailsFactionTabComponent, UnitDetailsVariantsTabComponent, UnitDetailsFooterComponent],
            schemas: [NO_ERRORS_SCHEMA],
        } }).overrideComponent(UnitCardExpandedComponent, { set: {
            imports: [], template: '<button (click)="onCardClick()">View variant</button>',
        } }).overrideComponent(UnitDetailsFactionTabComponent, { set: { imports: [], template: '' } });
    });

    async function openVariant(owned: boolean) {
        const { force } = await loadCBTForceFixture([mek.instance], 'core-2026', { owned });
        const dialog = TestBed.inject(Dialog);
        const parent = dialog.open(UnitDetailsDialogComponent, {
            data: { unitList: force.members, unitIndex: 0, hideAddButton: true } satisfies UnitDetailsDialogData,
        });
        TestBed.tick();
        const root = parent.overlayRef.overlayElement;
        Array.from(root.querySelectorAll('button')).find(button => button.textContent.trim() === 'Variants')!.click();
        TestBed.tick();
        root.querySelectorAll<HTMLButtonElement>('unit-card-expanded button')[1].click();
        TestBed.tick();
        const child = dialog.openDialogs[1].overlayRef.overlayElement;
        const change = Array.from(child.querySelectorAll('button')).find(button => button.textContent.trim() === 'CHANGE')!;
        return { force, dialog, child, change };
    }

    it('offers CHANGE for another Classic variant and closes both dialogs only on success', async () => {
        const { force, dialog, child, change } = await openVariant(true);
        expect(change.disabled).toBeFalse();
        child.querySelector<HTMLButtonElement>('.footer-nav-left')!.click();
        TestBed.tick();
        expect(change.disabled).toBeTrue();
        child.querySelector<HTMLButtonElement>('.footer-nav-right')!.click();
        TestBed.tick();

        changeVariant.and.resolveTo(null);
        change.click();
        await Promise.resolve();
        expect(changeVariant).toHaveBeenCalledOnceWith(force.members()[0], variant);
        expect(dialog.openDialogs.length).toBe(2);

        changeVariant.and.resolveTo(force.members()[0]);
        const closed = firstValueFrom(dialog.afterAllClosed);
        change.click();
        await closed;
        expect(dialog.openDialogs.length).toBe(0);
    });

    it('does not allow a variant change on a read-only force', async () => {
        const { change } = await openVariant(false);
        expect(change.disabled).toBeTrue();
        change.click();
        expect(changeVariant).not.toHaveBeenCalled();
    });

    it('swipes between units on the faction list but leaves sideways drags to the faction grid', () => {
        const ref = TestBed.inject(Dialog).open(UnitDetailsDialogComponent, {
            data: { unitList: [original, variant], unitIndex: 0, hideAddButton: true } satisfies UnitDetailsDialogData,
        });
        const component = ref.componentInstance!;
        const body = () => ref.overlayRef.overlayElement.querySelector('.dialog-body')!;
        component.activeTab.set('Factions');
        TestBed.tick();
        expect(component.shouldBlockSwipe()).toBeFalse();
        expect(body()).not.toHaveClass('pans-sideways');

        options.set({ factionAvailabilityViewMode: 'grid' });
        TestBed.tick();
        expect(component.shouldBlockSwipe()).toBeTrue();
        expect(body()).toHaveClass('pans-sideways');
        ref.close();
    });
});
