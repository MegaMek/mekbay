// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { NgTemplateOutlet } from '@angular/common';
import { NO_ERRORS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EMPTY } from 'rxjs';
import { TestDropShipEntity } from '../../models/entity/testing/test-entities';
import { systemDamageDefinitions, systemDamageId } from '../../models/rules/system-damage-rules';
import { systemDamagePresentation } from '../../models/runtime/system-damage-presentation';
import { AttackResolutionService } from '../../services/attack-resolution.service';
import { CBTAutomationToastService } from '../../services/cbt-automation-toast.service';
import { DialogsService } from '../../services/dialogs.service';
import { ForcePilotEditorService } from '../../services/force-pilot-editor.service';
import { ForceWorkspaceCommandsService } from '../../services/force-workspace-commands.service';
import { ForceWorkspaceStateService } from '../../services/force-workspace-state.service';
import { InventoryControlOpforService } from '../../services/inventory-control-opfor.service';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { OptionsService } from '../../services/options.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import { ToastService } from '../../services/toast.service';
import { UnitNameService } from '../../services/unit-name.service';
import { PageViewerMekInteractionService } from '../page-viewer/internal/page-viewer-mek-interaction.service';
import { PageViewerNonMekRuntimeService } from '../page-viewer/internal/page-viewer-non-mek-runtime.service';
import { PageViewerOverlayService } from '../page-viewer/internal/page-viewer-overlay.service';
import { TacticalViewComponent } from './tactical-view.component';

describe('Tactical View', () => {
    function setup() {
        const entity = new TestDropShipEntity();
        const bay = { kind: 'bay', omni: false, capacity: 1, doors: 1 } as const;
        entity.transporters.set([
            { ...bay, id: 'craft', bayNumber: 1, configuration: { type: 'small-craft', arts: false } },
            { ...bay, id: 'foot-a', bayNumber: 2, configuration: { type: 'infantry', infantryType: 'Foot' } },
            { ...bay, id: 'foot-b', bayNumber: 3, configuration: { type: 'infantry', infantryType: 'Foot' } },
            { ...bay, id: 'transporter-14', bayNumber: 4, doors: 2, configuration: { type: 'cargo' } },
            { ...bay, id: 'hold', bayNumber: 5, doors: 2, configuration: { type: 'cargo' } },
            { ...bay, id: 'sealed', bayNumber: 6, doors: 0, configuration: { type: 'cargo' } },
        ]);
        const damageTracks = systemDamageDefinitions(entity).map(track => ({
            ...track, ...systemDamagePresentation(entity, track), damageTrackId: track.id, committedHits: 0,
            previewHits: track.scope === 'foot-a' || track.scope === 'transporter-14' ? 1 : 0,
        }));
        const readOnly = signal(false);
        const options = signal({ trackPhaseAndTurn: false });
        const handle = jasmine.createSpy('handle');
        const openReferenceTable = jasmine.createSpy('openReferenceTable');
        const member = {
            entity, kind: 'cbt', id: 'czar',
            nonMekRecordSheetSnapshot: () => ({ damageTracks, locations: [], crew: [], conditions: [], conditionControlKeys: [] }),
            force: {
                readOnly, members: () => [member], changed: EMPTY, sessionChanged: EMPTY,
                getEquipmentPanelSnapshot: () => ({ components: [], physicalAttacks: [] }),
                getEquipmentInteractions: () => [], getAttackerTargeting: () => null,
            },
        };
        TestBed.overrideComponent(TacticalViewComponent, { set: {
            imports: [NgTemplateOutlet], schemas: [NO_ERRORS_SCHEMA],
            providers: [
                { provide: ForceWorkspaceStateService, useValue: { selectedUnit: () => member } },
                { provide: OptionsService, useValue: { options } },
                { provide: UnitNameService, useValue: { name: () => 'Czar', chassis: () => '' } },
                { provide: AttackResolutionService, useValue: { artilleryArrival: () => null } },
                { provide: KeyboardShortcutService, useValue: { register() {} } },
                { provide: OverlayManagerService, useValue: { closeManagedOverlay() {}, closeAllManagedOverlays() {} } },
                { provide: PageViewerOverlayService, useValue: { openReferenceTable } },
                { provide: CBTAutomationToastService, useValue: { setVisibleUnitIds() {}, clearVisibleUnitIds() {} } },
                { provide: PageViewerNonMekRuntimeService, useValue: { handle, clear() {} } },
                ...[ForceWorkspaceCommandsService, InventoryControlOpforService, ToastService, DialogsService,
                    ForcePilotEditorService, PageViewerMekInteractionService].map(provide => ({ provide, useValue: {} })),
            ],
        } });
        const fixture = TestBed.createComponent(TacticalViewComponent);
        fixture.detectChanges();
        const panel = fixture.nativeElement.querySelector('#tactical-criticals') as HTMLElement;
        const details = panel.querySelector('details')!;
        const summary = details.querySelector('summary')!;
        const rows = [...details.querySelectorAll('button')];
        return { fixture, panel, details, summary, rows, options, readOnly, handle, member, openReferenceTable };
    }

    it('opens reference tables for the displayed unit even in read-only mode without targeting', () => {
        const { fixture, readOnly, member, openReferenceTable } = setup();
        readOnly.set(true);
        fixture.detectChanges();

        fixture.nativeElement.querySelector('.tactical-toolbar button[aria-label="Reference Tables"]').click();

        expect(openReferenceTable).toHaveBeenCalledOnceWith(member);
    });

    it('counts individual doors, keeps ordinary systems visible and routes each cargo bay independently', () => {
        const { panel, details, summary, rows, handle, member } = setup();
        expect(details.open).toBeFalse();
        expect(summary.textContent).toContain('7/7 working');
        expect(panel.textContent).not.toContain('transporter-');
        expect(panel.querySelectorAll('[aria-label="Engine"] button').length).toBe(6);
        summary.click();
        expect(rows.length).toBe(5);
        expect(rows[3].textContent).toContain('Bay 4 · Cargo');
        expect(rows[4].textContent).toContain('Bay 5 · Cargo');
        expect(rows[3].getAttribute('aria-label')).toBe('Bay 4 · Cargo, 2 of 2 doors working');
        rows[3].click();
        expect(handle).toHaveBeenCalledOnceWith(member, jasmine.objectContaining({
            kind: 'damage-track', damageTrackId: systemDamageId('bay-door', undefined, 'transporter-14'),
        }), jasmine.any(MouseEvent));
    });

    it('previews blocked and partially working bays and allows read-only inspection at phone width', () => {
        const { fixture, panel, details, summary, rows, options, readOnly, handle } = setup();
        options.set({ trackPhaseAndTurn: true });
        readOnly.set(true);
        fixture.detectChanges();
        expect(summary.textContent).toContain('5/7 working');
        expect(summary.textContent).toContain('1 bay blocked');
        summary.click();
        expect(details.open).toBeTrue();
        expect(rows[1].textContent).toContain('0/1');
        expect(rows[3].textContent).toContain('1/2');
        expect(rows.every(row => row.disabled)).toBeTrue();
        rows[3].click();
        expect(handle).not.toHaveBeenCalled();
        for (const width of [380, 280]) {
            panel.style.width = width + 'px';
            expect(panel.clientWidth).toBeGreaterThan(0);
            expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
        }
    });
});
