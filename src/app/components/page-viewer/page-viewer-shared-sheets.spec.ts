// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TOTAL_WARFARE_RULESET } from '../../models/cbt-ruleset.model';
import { TestBattleArmorEntity, TestInfantryEntity, TestTankEntity } from '../../models/entity/testing/test-entities';
import type { CBTForceMember } from '../../models/force-member.model';
import { DEFAULT_PRINT_OPTIONS, type PrintAllOptions } from '../../models/print-options.model';
import { createNonMekUnit } from '../../models/runtime/cbt-non-mek-unit';
import { fixtureScenario, loadCBTForceFixture } from '../../models/runtime/testing/cbt-force-fixture';
import { AttackResolutionService } from '../../services/attack-resolution.service';
import { UnitFluffImageService } from '../../services/catalogs/unit-fluff-image.service';
import { CBTAutomationToastService } from '../../services/cbt-automation-toast.service';
import { DbService } from '../../services/db.service';
import { DialogsService } from '../../services/dialogs.service';
import { ForcePilotEditorService } from '../../services/force-pilot-editor.service';
import { ForceWorkspaceStateService } from '../../services/force-workspace-state.service';
import { GameTurnService } from '../../services/game-turn.service';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { OptionsService } from '../../services/options.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import { asUnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { PageViewerNonMekRuntimeService } from './internal/page-viewer-non-mek-runtime.service';
import { PageViewerOverlayService } from './internal/page-viewer-overlay.service';
import { PageViewerSheetSourceService } from './internal/page-viewer-sheet-source.service';
import { entryMember, sheetMembers, viewerSheets } from './internal/page-viewer-sheets';
import { PageViewerComponent } from './page-viewer.component';
import { PageViewerZoomPanService } from './page-viewer-zoom-pan.service';

describe('Shared record sheets', () => {
    async function forceWith(entities: (TestTankEntity | TestBattleArmorEntity | TestInfantryEntity)[]) {
        const units = entities.map((entity, index) => {
            entity.uuid.set(asUnitUuid(`019f6767-0dcb-7bb8-992f-aef08202f5e${index}`));
            if (entity instanceof TestBattleArmorEntity) {
                entity.chassis.set('Battle Armor');
                entity.trooperCount.set(5);
                entity.setArmorValue('Squad', 'front', 10);
                entity.originalWalkMP.set(3);
            }
            if (entity instanceof TestInfantryEntity) {
                entity.chassis.set('Foot Platoon');
                entity.squadSize.set(7);
                entity.squadCount.set(4);
                entity.originalWalkMP.set(1);
            }
            return createNonMekUnit(entity, {
                instanceId: `unit-${index}`, uuid: entity.uuid(), deployment: { id: 'default' },
                scenario: fixtureScenario(TOTAL_WARFARE_RULESET), initialStateProfileId: 'pristine-non-mek',
            });
        });
        return (await loadCBTForceFixture(units, TOTAL_WARFARE_RULESET)).force;
    }

    it('uses printed order and page breaks, including non-adjacent units of a family', async () => {
        const force = await forceWith([new TestBattleArmorEntity(), new TestTankEntity(), new TestBattleArmorEntity()]);
        const members = force.getCBTMembers();
        const [a, b, c] = members;
        const pages = (layout: PrintAllOptions['recordSheetPageLayout']) => viewerSheets(members, 'letter', layout);
        expect(pages('single')).toEqual([a, b, c]);
        expect(pages('grouped').map(sheetMembers)).toEqual([[a, c], [b]]);
        expect(pages('mixed').map(sheetMembers)).toEqual([[a, b, c]]);
        expect(entryMember(pages('grouped')[0], 'left')).toBe(c);
    });

    async function mountViewer(initial: CBTForceMember) {
        const selectedUnit = signal(initial);
        const options = signal({
            printAllOptions: { ...DEFAULT_PRINT_OPTIONS }, recordSheetPipLayout: 'classic',
            allowMultipleActiveSheets: false, cbtUnitViewMode: 'sheet', displayUnitNameFormat: 'innerSphereClan',
        });
        TestBed.configureTestingModule({ imports: [PageViewerComponent], providers: [
            { provide: OptionsService, useValue: { options, cbtAutomationMode: () => 'no' } },
            { provide: ForceWorkspaceStateService, useValue: { selectedUnit, selectUnit: selectedUnit.set.bind(selectedUnit) } },
            { provide: UnitFluffImageService, useValue: { revision: () => 0, initialize: async () => {}, loadEntityUrl: async () => null } },
            { provide: DbService, useValue: { getCanvasData: async () => null } },
            { provide: KeyboardShortcutService, useValue: { register() {} } },
            { provide: AttackResolutionService, useValue: { declaresAimedShots: () => false, resolvesAttacks: () => false } },
            { provide: GameTurnService, useValue: { enabled: () => false } },
            { provide: CBTAutomationToastService, useValue: { setVisibleUnitIds() {}, clearVisibleUnitIds() {} } },
            { provide: OverlayManagerService, useValue: { closeAllManagedOverlays() {}, closeManagedOverlay() {} } },
            { provide: DialogsService, useValue: {} }, { provide: ForcePilotEditorService, useValue: {} },
        ] });
        const fixture = TestBed.createComponent(PageViewerComponent);
        const viewer = fixture.componentInstance;
        const host: HTMLElement = fixture.nativeElement;
        host.style.cssText = 'position: fixed; inset: 0; z-index: 9999; width: min(660px, 100vw); height: min(850px, 100vh)';
        fixture.componentRef.setInput('shadowPages', false);
        const runtime = fixture.debugElement.injector.get(PageViewerNonMekRuntimeService);
        const handle = spyOn(runtime, 'handle');
        const zoom = fixture.debugElement.injector.get(PageViewerZoomPanService);
        const load = spyOn(fixture.debugElement.injector.get(PageViewerSheetSourceService), 'load').and.callThrough();
        async function settle() {
            fixture.detectChanges();
            await fixture.whenStable();
            while (load.calls.any()) {
                const pending = load.calls.all().map(call => call.returnValue);
                load.calls.reset();
                await Promise.all(pending);
                await Promise.resolve(); // Queue the viewer's afterNextRender after all slots have loaded.
                TestBed.tick();
                await fixture.whenStable();
            }
            TestBed.tick();
            await fixture.whenStable();
            expect(viewer.loadError()).toBeNull();
        }
        await settle();
        const current = () => host.querySelector('.selected-unit')?.getAttribute('data-member-id');
        const clickAt = (element: Element, x = .5, y = .5) => {
            const box = element.getBoundingClientRect();
            const clientX = box.left + box.width * x;
            const clientY = box.top + box.height * y;
            const target = document.elementFromPoint(clientX, clientY)!;
            expect(target.closest('[data-member-id]')).toBe(element.closest('[data-member-id]'));
            target.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX, clientY }));
        };
        return { fixture, viewer, host, handle, selectedUnit, zoom, options, current, clickAt, settle };
    }

    it('switches the frame, runtime and controls in place and keeps the selected unit across layout changes', async () => {
        const force = await forceWith([new TestBattleArmorEntity(), new TestBattleArmorEntity(), new TestInfantryEntity()]);
        const [first, second, third] = force.getCBTMembers();
        const { fixture, viewer, host, handle, selectedUnit, zoom, options, current, clickAt, settle } = await mountViewer(second);
        const svg = viewer.currentSvg()!;
        expect(viewer.displayedUnitIds()).toEqual([first.id, second.id]);
        expect(current()).toBe(second.id);
        expect(host.querySelectorAll('.top-right-controls').length).toBe(1);
        expect(second.recordSheet()?.querySelector('.svg-frame-title')?.textContent).toContain('POINT 2');
        expect(first.recordSheet()?.ownerSVGElement).toBe(svg);
        expect(second.recordSheet()?.ownerSVGElement).toBe(svg);
        const view = { scale: zoom.scale(), translate: zoom.translate() };
        const openTable = spyOn(fixture.debugElement.injector.get(PageViewerOverlayService), 'openReferenceTable');
        svg.querySelector('.shared-reference-table')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(openTable.calls.mostRecent()?.args[0]?.id).toBe(second.id);
        const highlight = svg.querySelector<SVGRectElement>(':scope > .sheet-unit-highlight')!;
        expect(getComputedStyle(highlight).stroke).not.toBe('none');
        const firstArea = svg.querySelector('.sheet-unit-select')!;
        clickAt(firstArea, .32, .57);
        await settle();
        expect(current()).withContext('empty area of first unit').toBe(first.id);
        expect(highlight.getBoundingClientRect().top).toBeLessThan(firstArea.getBoundingClientRect().top);
        clickAt(second.recordSheet()!.querySelector('.svg-frame-title')!);
        await settle();
        expect(current()).withContext('second unit title').toBe(second.id);
        clickAt(first.recordSheet()!.getElementById('gunnerySkill0')!);
        await settle();
        expect(handle.calls.mostRecent()?.args[0]?.id).toBe(first.id);
        expect(selectedUnit().id).toBe(first.id);
        expect(current()).toBe(first.id);
        expect(viewer.currentSvg()).toBe(svg);
        expect({ scale: zoom.scale(), translate: zoom.translate() }).toEqual(view);
        expect(host.querySelectorAll('.top-right-controls').length).toBe(1);
        viewer['handleArrowNavigation']('right');
        await settle();
        expect(current()).toBe(second.id);
        options.update(value => ({ ...value, printAllOptions: { ...value.printAllOptions, recordSheetPageLayout: 'mixed' } }));
        await settle();
        expect(viewer.displayedUnitIds()).toEqual([first.id, second.id, third.id]);
        expect(current()).toBe(second.id);
        expect(viewer.currentSvg()?.querySelectorAll('.compact-sheet-block').length).toBe(3);
        options.update(value => ({ ...value, printAllOptions: { ...value.printAllOptions, recordSheetPageLayout: 'single' } }));
        await settle();
        expect(viewer.displayedUnitIds()).toEqual([second.id]);
        expect(viewer.currentSvg()).toBe(second.recordSheet());
        expect(second.recordSheet()?.querySelector('.svg-frame-title')?.textContent).toContain('POINT 1');
    });

    it('keeps a single gold outline above the whole sheet and between adjacent Battle Armor frames', async () => {
        const units = (await forceWith(Array.from({ length: 5 }, () => new TestBattleArmorEntity()))).getCBTMembers();
        const { viewer, current, clickAt, settle } = await mountViewer(units[1]);
        const page = viewer.currentSvg()!;
        const areas = Array.from(page.querySelectorAll('.sheet-unit-select'), area => area.getBoundingClientRect());
        expect(areas.length).toBe(5);
        expect(page.querySelectorAll('.sheet-unit-highlight').length).toBe(1);
        const outline = page.querySelector('.sheet-unit-highlight')!;
        expect(page.lastElementChild).toBe(outline);
        expect(getComputedStyle(outline).pointerEvents).toBe('none');
        const table = Array.from(page.querySelectorAll(':scope > g[data-mekbay-frame-width]'))
            .find(frame => frame.querySelector('.svg-frame-title')?.textContent === 'LEG ATTACKS TABLE')!;
        const border = outline.getBoundingClientRect();
        expect(border.top).toBeGreaterThan(areas[0].bottom);
        expect(border.top).toBeLessThan(areas[1].top);
        expect(border.bottom).toBeGreaterThan(areas[1].bottom);
        expect(border.bottom).toBeLessThan(areas[2].top);
        expect(border.right).toBeGreaterThan(areas[1].right);
        expect(border.right).toBeLessThan(table.getBoundingClientRect().left);
        clickAt(units[4].recordSheet()!.querySelector('.svg-frame-title')!);
        await settle();
        expect(current()).toBe(units[4].id);
        expect(outline.getBoundingClientRect().bottom).toBeGreaterThan(areas[4].bottom);
    });

    it('separates all four platoons and keeps the rectangle clear of both adjacent units', async () => {
        const infantry = (await forceWith(Array.from({ length: 4 }, () => new TestInfantryEntity()))).getCBTMembers();
        const { host, current, clickAt, settle } = await mountViewer(infantry[1]);
        expect(current()).toBe(infantry[1].id);
        const blocks = Array.from(host.querySelectorAll('.sheet-unit-select'), area => area.getBoundingClientRect());
        const frame = host.querySelector('.shared-record-sheet > .sheet-unit-highlight')!.getBoundingClientRect();
        expect(blocks.length).toBe(4);
        expect(frame.top).toBeGreaterThan(blocks[0].bottom);
        expect(frame.top).toBeLessThan(blocks[1].top);
        expect(frame.bottom).toBeGreaterThan(blocks[1].bottom);
        expect(frame.bottom).toBeLessThan(blocks[2].top);
        clickAt(infantry[2].recordSheet()!.querySelector('.svg-frame-title')!);
        await settle();
        expect(current()).toBe(infantry[2].id);
    });

    it('extends the vehicle selection beyond the printed frame and movement badges', async () => {
        const vehicles = (await forceWith([new TestTankEntity(), new TestTankEntity()])).getCBTMembers();
        const { host } = await mountViewer(vehicles[0]);
        const vehicle = vehicles[0].recordSheet()!;
        const border = host.querySelector('.shared-record-sheet > .sheet-unit-highlight')!.getBoundingClientRect();
        const badge = vehicle.querySelector('.movementModifier rect')!.getBoundingClientRect();
        expect(badge.width).toBeGreaterThan(0);
        expect(border.left).toBeLessThan(badge.left);
        const printedArea = vehicle.querySelector(':scope > .record-sheet-background')!.getBoundingClientRect();
        expect(border.right).toBeGreaterThan(printedArea.right);
    });
});
