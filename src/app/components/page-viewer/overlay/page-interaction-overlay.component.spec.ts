// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Overlay } from '@angular/cdk/overlay';
import { Subject } from 'rxjs';
import { AmmoLoadoutDialogComponent } from '../../unit-equipment/ammo-loadout-dialog.component';
import { TestBipedMekEntity,TestTankEntity } from '../../../models/entity/testing/test-entities';
import type { CBTForceMember,CBTMekForceMember } from '../../../models/force-member.model';
import type { CBTUnitViewMode } from '../../../models/options.model';
import type { MekTurnPanelSnapshot } from '../../../models/runtime/mek-turn-panel';
import {
    createNonMekRuntimeBinding,
    createPristineNonMekUnitState,
    queryNonMekRuntime,
    reduceNonMekRuntime,
} from '../../../models/runtime/non-mek-unit-instance';
import { BOUND_OPTIONAL_RULE_DEFAULTS } from '../../../models/runtime/bound-optional-rules';
import type { CBTUnitCommand } from '../../../models/runtime/unit-command';
import { UnitBlockComponent } from '../../unit-block/unit-block.component';
import { PageTurnSummaryPanelComponent } from './page-turn-summary-panel.component';
import { PageInteractionOverlayComponent } from './page-interaction-overlay.component';
import { CBTAutomationToastService } from '../../../services/cbt-automation-toast.service';
import { DialogsService } from '../../../services/dialogs.service';
import { ForceWorkspaceStateService } from '../../../services/force-workspace-state.service';
import { OptionsService } from '../../../services/options.service';
import { OverlayManagerService } from '../../../services/overlay-manager.service';
import { ToastService } from '../../../services/toast.service';
import { PageViewerStateService } from '../internal/page-viewer-state.service';

describe('PageInteractionOverlay phase controls', () => {
    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [PageInteractionOverlayComponent, UnitBlockComponent, PageTurnSummaryPanelComponent],
            providers: [
                PageViewerStateService,
                { provide: OptionsService, useValue: {
                    options: signal({ cbtUnitViewMode: 'sheet', trackPhaseAndTurn: true }),
                    cbtAutomationMode: () => 'no',
                } },
                { provide: DialogsService, useValue: {} },
                { provide: ForceWorkspaceStateService, useValue: {} },
                { provide: Overlay, useValue: {} },
                { provide: OverlayManagerService, useValue: {
                    closeAllManagedOverlays: () => {}, closeManagedOverlay: () => {},
                } },
                { provide: ToastService, useValue: {} },
                { provide: CBTAutomationToastService, useValue: {
                    setVisibleUnitIds: () => {}, clearVisibleUnitIds: () => {},
                } },
            ],
        });
    });

    it('removes inactive toolbars from the DOM and restores them independently of end-phase controls', () => {
        const fixture = TestBed.createComponent(PageInteractionOverlayComponent);
        fixture.componentInstance.dirtyPhase = signal(true);
        const element: HTMLElement = fixture.nativeElement;

        for (const mode of ['page', 'fixed']) {
            fixture.componentRef.setInput('mode', mode);
            fixture.componentRef.setInput('showTopRightControls', true);
            fixture.detectChanges();
            expect(element.querySelector('button[aria-label="Open tactical view"]')).not.toBeNull();
            expect(element.querySelector('button[aria-label="Weapons and equipment"]')).toBeNull();
            fixture.componentRef.setInput('showTopRightControls', false);
            fixture.detectChanges();
            expect(element.querySelector('.top-right-controls')).toBeNull();
            expect(element.querySelector('.end-phase-button')).not.toBeNull();
        }

        fixture.componentRef.setInput('showTopRightControls', true);
        TestBed.inject(PageViewerStateService).beginAmmoLoadoutDialog();
        fixture.detectChanges();
        expect(element.querySelector('.top-right-controls')).toBeNull();
        expect(element.querySelector('.end-phase-button')).toBeNull();
    });

    it('shows the shared target count on the sheet only while the list is nonempty', () => {
        const fixture = TestBed.createComponent(PageInteractionOverlayComponent);
        const targets = signal<string[]>([]);
        fixture.componentRef.setInput('member', {
            kind: 'cbt', id: 'tank-1', entity: new TestTankEntity(),
            force: {
                changed: new Subject<void>(),
                sessionChanged: new Subject<void>(),
                getUnitSnapshot: () => null,
                getAttackerTargeting: () => ({ state: { targets: new Map() } }),
                queryInventoryControlTargetRegistry: () => ({ targets: targets() }),
            },
        });
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector('.targets-button') as HTMLButtonElement;
        expect(button.querySelector('.target-count')).toBeNull();

        targets.set(['A']);
        fixture.detectChanges();
        expect(button.textContent?.trim()).toBe('1');

        targets.set(['A', 'B']);
        fixture.detectChanges();
        expect(button.textContent?.trim()).toBe('2');
        expect(button.getAttribute('aria-label')).toBe('Targets (2)');

        targets.set([]);
        fixture.detectChanges();
        expect(button.querySelector('.target-count')).toBeNull();
        expect(button.getAttribute('aria-label')).toBe('Targets');
    });

    it('opens one ammo loadout for the sheet unit and restores the sheet controls when it closes', () => {
        const closed = new Subject<void>();
        const createDialog = jasmine.createSpy('createDialog').and.returnValue({ closed });
        TestBed.overrideProvider(DialogsService, { useValue: { createDialog } });
        const fixture = TestBed.createComponent(PageInteractionOverlayComponent);
        const member = { id: 'ammo-unit' } as CBTForceMember;
        fixture.componentRef.setInput('member', member);
        const event = new MouseEvent('click');

        fixture.componentInstance.openAmmoLoadoutDialog(event);
        fixture.componentInstance.openAmmoLoadoutDialog(event);
        expect(createDialog).toHaveBeenCalledOnceWith(AmmoLoadoutDialogComponent, jasmine.objectContaining({
            data: jasmine.objectContaining({ member }),
        }));
        expect(fixture.componentInstance.turnTrackerVisible()).toBeFalse();
        closed.next();
        expect(fixture.componentInstance.turnTrackerVisible()).toBeTrue();
    });

    it('keeps the card, overlay and turn summary aligned for non-Mek movement edits and End Phase', () => {
        const entity = new TestTankEntity();
        const prepared = createNonMekRuntimeBinding(entity, 'core-2026', createPristineNonMekUnitState(entity),
            BOUND_OPTIONAL_RULE_DEFAULTS);
        const state = signal(prepared.state);
        const member = {
            kind: 'cbt', id: 'tank-phase', entity,
            force: {
                getUnitSnapshot: () => ({
                    entity, state: state(),
                    query: queryNonMekRuntime(prepared.binding, state()),
                }),
            },
        } as unknown as CBTForceMember;
        const overlay = TestBed.createComponent(PageInteractionOverlayComponent);
        const card = TestBed.createComponent(UnitBlockComponent);
        const summary = TestBed.createComponent(PageTurnSummaryPanelComponent);
        overlay.componentRef.setInput('member', member);
        card.componentRef.setInput('forceUnit', member);
        summary.componentRef.setInput('member', member);
        const phaseFlags = () => [
            card.componentInstance.dirty(),
            overlay.componentInstance.dirtyPhase(),
            summary.componentInstance.phaseDirty(),
        ];
        const dispatch = (command: CBTUnitCommand) => {
            const result = reduceNonMekRuntime(prepared.binding, state(), command);
            expect(result.accepted).toBeTrue();
            if (!result.accepted) throw new Error('Test phase command was rejected');
            state.set(result.state);
        };

        expect(phaseFlags()).toEqual([false, false, false]);
        dispatch({ type: 'set-movement', movement: { mode: 'walk', distance: 0, boosterComponentIds: [] } });
        expect(phaseFlags()).toEqual([true, true, true]);
        dispatch({ type: 'end-phase' });
        expect(state().turn.movement?.mode).toBe('walk');
        expect(phaseFlags()).toEqual([false, false, false]);
        overlay.destroy();
        card.destroy();
        summary.destroy();
    });
});

describe('PageInteractionOverlay view selection', () => {
    it('writes toolbar changes to the persisted view option and closes overlays', () => {
        const options = signal({ cbtUnitViewMode: 'tactical' as CBTUnitViewMode });
        const setOption = jasmine.createSpy('setOption').and.callFake(
            (_key: string, cbtUnitViewMode: CBTUnitViewMode) => options.set({ cbtUnitViewMode }),
        );
        const closeAllOverlays = jasmine.createSpy('closeAllOverlays');
        const component = Object.create(PageInteractionOverlayComponent.prototype) as PageInteractionOverlayComponent;
        Object.assign(component, { optionsService: { options, setOption }, closeAllOverlays });
        const event = { stopPropagation: jasmine.createSpy('stopPropagation') } as unknown as Event;

        component.toggleUnitView(event);

        expect(setOption).toHaveBeenCalledOnceWith('cbtUnitViewMode', 'sheet');
        expect(options().cbtUnitViewMode).toBe('sheet');
        expect(closeAllOverlays).toHaveBeenCalledTimes(1);
        expect(event.stopPropagation).toHaveBeenCalledTimes(1);

        component.toggleUnitView(event);

        expect(setOption).toHaveBeenCalledWith('cbtUnitViewMode', 'tactical');
        expect(options().cbtUnitViewMode).toBe('tactical');
    });
});

describe('PageInteractionOverlay turn boundaries', () => {
    it('resumes a notification chain without committing a phase or turn', async () => {
        const resume = jasmine.createSpy('resolvePendingUnitAutomation').and.resolveTo(true);
        const member = {
            id: 'mek-1',
            force: { resolvePendingUnitAutomation: resume },
        } as unknown as CBTMekForceMember;
        const component: PageInteractionOverlayComponent = Object.create(
            PageInteractionOverlayComponent.prototype,
        );
        const closeAllOverlays = jasmine.createSpy('closeAllOverlays');
        Object.assign(component as unknown as Record<string, unknown>, {
            member: () => member,
            turnTrackerVisible: () => true,
            closeAllOverlays,
        });
        const event = { stopPropagation: jasmine.createSpy('stopPropagation') } as unknown as Event;

        await component.openNotification({ kind: 'psr', event });

        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(closeAllOverlays).toHaveBeenCalledTimes(1);
        expect(resume).toHaveBeenCalledOnceWith('mek-1');
    });

    it('keeps the unnumbered automatic-fall icon routed to its explanation panel', async () => {
        const component: PageInteractionOverlayComponent = Object.create(
            PageInteractionOverlayComponent.prototype,
        );
        Object.assign(component as unknown as Record<string, unknown>, {
            notificationSnapshot: () => ({
                pendingEvents: [],
                automaticFallTooltip: [{ label: 'Automatic fall', value: 'Gyro destroyed' }],
            }),
        });
        const openPsrWarning = spyOn(component, 'openPsrWarning');
        const event = {} as Event;

        await component.openNotification({ kind: 'fall', event });

        expect(openPsrWarning).toHaveBeenCalledOnceWith(event);
    });

    it('dispatches End Phase through the admitted V2 member', async () => {
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({
            accepted: true,
            changed: true,
            revision: 13,
        });
        const component = componentForMember(dispatch, 12);
        const event = { stopPropagation: jasmine.createSpy('stopPropagation') } as unknown as MouseEvent;

        await component.endPhase(event);

        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledOnceWith('mek-1', jasmine.objectContaining({
            type: 'end-phase',
        }));
    });

    it('commits pending non-Mek Entity damage through the same End Phase button', async () => {
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({
            accepted: true,
            changed: true,
            currentRevision: 13,
        });
        const entity = new TestTankEntity();
        const force = {
            getUnitSnapshot: () => ({
                entity,
                state: { stateRevision: 12 },
            }),
            dispatchUnitCommand: dispatch,
        };
        const member = {
            kind: 'cbt',
            id: 'tank-1',
            force,
            entity,
        } as unknown as CBTForceMember;
        const component = Object.create(PageInteractionOverlayComponent.prototype) as PageInteractionOverlayComponent;
        Object.assign(component as unknown as Record<string, unknown>, {
            member: () => member,
            turn: () => null,
            toastService: { showToast: jasmine.createSpy('showToast') },
            closeAllOverlays: jasmine.createSpy('closeAllOverlays'),
        });
        const event = { stopPropagation: jasmine.createSpy('stopPropagation') } as unknown as MouseEvent;

        await component.endPhase(event);

        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(dispatch).toHaveBeenCalledOnceWith('tank-1', {
            type: 'end-phase',
            policy: 'automatic',
        });
    });

    it('dispatches End Turn with the configured heat policy and surfaces read-only rejection', async () => {
        const dispatch = jasmine.createSpy('dispatchUnitCommand').and.resolveTo({
            accepted: false,
            changed: false,
            reason: 'READ_ONLY',
            revision: 12,
        });
        const component = componentForMember(dispatch, 12, true);
        const toast = componentServiceSpy(component, 'toastService', 'showToast');

        await component.endTurn({ stopPropagation: () => undefined } as unknown as MouseEvent);

        expect(dispatch).toHaveBeenCalledOnceWith('mek-1', jasmine.objectContaining({
            type: 'end-turn',
            policy: 'automatic',
        }));
        expect(toast).toHaveBeenCalledOnceWith('This force is read-only.', 'error');
    });
});

function componentForMember(
    dispatch: jasmine.Spy,
    revision: number,
    automated = false,
): PageInteractionOverlayComponent {
    const component = Object.create(PageInteractionOverlayComponent.prototype) as PageInteractionOverlayComponent;
    const force = { dispatchUnitCommand: dispatch };
    const entity = new TestBipedMekEntity();
    const member = {
        kind: 'cbt',
        id: 'mek-1',
        force,
        entity,
    } as unknown as CBTMekForceMember;
    Object.assign(component as unknown as Record<string, unknown>, {
        member: () => member,
        turn: () => ({ stateRevision: revision } as MekTurnPanelSnapshot),
        optionsService: { cbtAutomationMode: () => automated ? 'yes' : 'no' },
        toastService: { showToast: jasmine.createSpy('showToast') },
        closeAllOverlays: jasmine.createSpy('closeAllOverlays'),
    });
    return component;
}

function componentServiceSpy(
    component: PageInteractionOverlayComponent,
    service: 'toastService',
    method: 'showToast',
): jasmine.Spy {
    return ((component as unknown as Record<string, Record<string, jasmine.Spy>>)[service])[method];
}
