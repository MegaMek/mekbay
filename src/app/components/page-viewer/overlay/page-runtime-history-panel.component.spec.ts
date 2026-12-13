// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import type { CBTForce } from '../../../models/cbt-force.model';
import { RUNTIME_HISTORY_MESSAGE } from '../../../models/runtime/runtime-history';
import { DialogsService } from '../../../services/dialogs.service';
import { OverlayManagerService } from '../../../services/overlay-manager.service';
import { ForceWorkspaceStateService } from '../../../services/force-workspace-state.service';
import { ToastService } from '../../../services/toast.service';
import { PageRuntimeHistoryPanelComponent } from './page-runtime-history-panel.component';

describe('PageRuntimeHistoryPanelComponent', () => {
    const turnOneRows = [{
        event: {
            turn: 1,
            phase: 1,
            message: [RUNTIME_HISTORY_MESSAGE.DAMAGE_ARMOR, 'unit:first', 'f:lt', 6, 'pending'],
        },
        applied: true,
    }, {
        event: {
            turn: 1,
            phase: 1,
            message: [
                RUNTIME_HISTORY_MESSAGE.WEAPONS_FIRED,
                'unit:first',
                'c:ac20',
                'ISAC20PrecisionAmmo',
            ],
        },
        applied: true,
    }, {
        event: {
            turn: 1,
            phase: 2,
            message: [RUNTIME_HISTORY_MESSAGE.DAMAGE_CRITICAL, 'unit:second', 's:ra:7', 1, 'pending'],
        },
        applied: true,
    }, {
        event: {
            turn: 1,
            phase: 2,
            message: [RUNTIME_HISTORY_MESSAGE.TURN_ENDED],
        },
        applied: true,
    }];

    function setup(history: () => readonly unknown[], undoState = { canUndo: true, canRedo: false }, readOnly = false) {
        const changed = new Subject<void>();
        const choose = jasmine.createSpy('choose').and.resolveTo(false);
        const overlays = jasmine.createSpyObj<OverlayManagerService>('overlays', ['blockCloseUntil', 'unblockClose']);
        const close = jasmine.createSpy('close');
        const selectUnit = jasmine.createSpy('selectUnit');
        const members = { 'unit:second': { id: 'unit:second' } } as Record<string, unknown>;
        const force = {
            changed,
            instanceId: () => 'force-1',
            displayName: () => 'First Lance',
            readOnly: () => readOnly,
            canClearRuntimeHistory: () => !readOnly && history().length > 0,
            clearRuntimeHistory: jasmine.createSpy('clearHistory').and.resolveTo(true),
            getRuntimeHistory: history,
            getRuntimeUndoState: () => undoState,
            undoRuntimeCommand: jasmine.createSpy('undo').and.resolveTo({ accepted: true, changed: true }),
            redoRuntimeCommand: jasmine.createSpy('redo').and.resolveTo({ accepted: true, changed: true }),
            getCBTMember: (instanceId: string) => members[instanceId] ?? null,
            runtimeHistoryLabels: {
                unitLabel: (instanceId: string) => instanceId === 'unit:first'
                    ? 'King Crab KGC-000'
                    : 'Awesome AWS-8Q',
                targetLabel: (_instanceId: string, kind: string) => kind === 'critical'
                    ? 'PPC at Right Arm slot 8'
                    : kind === 'component'
                        ? 'Autocannon/20'
                    : 'Left Torso (front)',
                crewLabel: () => 'Pilot',
                ammoLabel: () => 'Precision AC/20 Ammo',
            },
        };
        TestBed.configureTestingModule({
            imports: [PageRuntimeHistoryPanelComponent],
            providers: [
                { provide: DialogsService, useValue: { choose } },
                { provide: OverlayManagerService, useValue: overlays },
                { provide: ForceWorkspaceStateService, useValue: { selectUnit } },
                { provide: ToastService, useValue: { showToast: () => '' } },
            ],
        });
        const fixture = TestBed.createComponent(PageRuntimeHistoryPanelComponent);
        fixture.componentRef.setInput('force', force as unknown as CBTForce);
        fixture.componentRef.setInput('activeUnitId', 'unit:first');
        fixture.componentRef.setInput('close', close);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        // Buttons by their visible text, or by their label when they show only an icon.
        const button = (text: string) => [...element.querySelectorAll('button')]
            .find(candidate => candidate.textContent?.includes(text) || candidate.getAttribute('aria-label') === text) as HTMLButtonElement;
        return { fixture, element, force, changed, close, selectUnit, button, choose, overlays };
    }

    it('defaults to readable unit history, names phases and offers clickable force-wide unit names', () => {
        const { fixture, element, close, selectUnit, button } = setup(() => turnOneRows);

        let text = element.textContent ?? '';
        expect(text).toContain('TURN 1');
        expect([...element.querySelectorAll('h4')].map(header => header.textContent?.trim()))
            .toEqual(['Movement', 'Weapons']);
        expect(text).toContain('6 armor damage at Left Torso (front) (pending)');
        expect(text).toContain('Fired Autocannon/20 using Precision AC/20 Ammo');
        expect(text).not.toContain('King Crab KGC-000:');
        expect(text).not.toContain('PPC at Right Arm slot 8');
        expect(text).toContain('Ended turn');
        expect(element.querySelectorAll('li')).toHaveSize(3);

        button('Force-wide').click();
        fixture.detectChanges();

        text = element.textContent ?? '';
        expect(text).toContain('King Crab KGC-000');
        expect(text).toContain('Awesome AWS-8Q');
        expect(text).toContain('Critical hit on PPC at Right Arm slot 8 (pending)');
        expect(element.querySelectorAll('li')).toHaveSize(4);

        button('Awesome').click();
        expect(selectUnit).toHaveBeenCalledOnceWith(jasmine.objectContaining({ id: 'unit:second' }));
        expect(close).toHaveBeenCalledTimes(1);

        button('Close log').click();
        expect(close).toHaveBeenCalledTimes(2);
    });

    it('grays out undone entries and undoes and redoes through the force session', async () => {
        const rows = [turnOneRows[0], { ...turnOneRows[1], applied: false }];
        const { fixture, element, force, button } = setup(() => rows, { canUndo: true, canRedo: true });

        expect(element.querySelectorAll('li.undone')).toHaveSize(1);
        expect(button('UNDO').disabled).toBeFalse();
        expect(button('REDO').disabled).toBeFalse();
        button('UNDO').click();
        button('REDO').click();
        await fixture.whenStable();
        expect(force.undoRuntimeCommand).toHaveBeenCalledTimes(1);
        expect(force.redoRuntimeCommand).toHaveBeenCalledTimes(1);
    });

    it('confirms the entire force from This Unit, even when only another unit has saved rows', async () => {
        let rows = [turnOneRows[2]];
        const { fixture, button, force, changed, element, choose, overlays, close } = setup(
            () => rows, { canUndo: false, canRedo: false });
        expect(element.querySelectorAll('li')).toHaveSize(0);
        expect(button('CLEAR').disabled).toBeFalse();
        button('CLEAR').click();
        await fixture.whenStable();
        expect(choose).toHaveBeenCalledWith('Clear force history?', jasmine.stringMatching(/every unit.*First Lance/),
            jasmine.any(Array), false);
        expect(force.clearRuntimeHistory).not.toHaveBeenCalled();
        expect(overlays.blockCloseUntil).toHaveBeenCalledOnceWith('runtime-history-force-1');
        expect(overlays.unblockClose).toHaveBeenCalledOnceWith('runtime-history-force-1');

        button('Force-wide').click();
        fixture.detectChanges();
        expect(element.querySelectorAll('li')).toHaveSize(1);
        choose.and.resolveTo(true);
        force.clearRuntimeHistory.and.callFake(async () => {
            rows = [];
            changed.next();
            return true;
        });
        button('CLEAR').click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(force.clearRuntimeHistory).toHaveBeenCalledTimes(1);
        expect(element.textContent).toContain('No actions in the log yet.');
        expect(button('CLEAR')).toBeUndefined();
        expect(close).not.toHaveBeenCalled();

        rows = [turnOneRows[0]];
        changed.next();
        fixture.detectChanges();
        expect(button('CLEAR')).toBeDefined();
    });

    it('hides Clear for a read-only force with history', () => {
        const { button } = setup(() => turnOneRows, { canUndo: false, canRedo: false }, true);
        expect(button('CLEAR')).toBeUndefined();
    });

    it('shows one turn at a time, opening on the latest and following it until an older turn is picked', () => {
        let rows = [
            { event: { turn: 1, phase: 1, message: [RUNTIME_HISTORY_MESSAGE.TURN_ENDED] }, applied: true },
            { event: { turn: 2, phase: 1, message: [RUNTIME_HISTORY_MESSAGE.PHASE_DISCARDED] }, applied: true },
        ];
        const { fixture, element, changed, button } = setup(() => rows);
        const chips = () => [...element.querySelectorAll('.turn-chip')].map(chip => chip.textContent?.trim());
        const shown = () => element.querySelector('.turn-chip.active')?.textContent?.trim();

        expect(chips()).toEqual(['TURN 1', 'TURN 2']);
        expect(shown()).toBe('TURN 2');
        expect(element.textContent).not.toContain('Ended turn');

        rows = [...rows, { event: { turn: 3, phase: 1, message: [RUNTIME_HISTORY_MESSAGE.TURN_ENDED] }, applied: true }];
        changed.next();
        fixture.detectChanges();
        expect(shown()).toBe('TURN 3');

        button('TURN 1').click();
        fixture.detectChanges();
        expect(shown()).toBe('TURN 1');
        expect(element.textContent).toContain('Ended turn');

        rows = [...rows, { event: { turn: 4, phase: 1, message: [RUNTIME_HISTORY_MESSAGE.TURN_ENDED] }, applied: true }];
        changed.next();
        fixture.detectChanges();
        expect(shown()).toBe('TURN 1');
    });
});
