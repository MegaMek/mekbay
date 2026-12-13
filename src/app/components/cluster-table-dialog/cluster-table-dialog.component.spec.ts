// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { createEquipment, WeaponEquipment } from '../../models/equipment.model';
import type { UnitSummary } from '../../models/unit-summary.model';
import { CBTGameRules, CORE_2026_GAME_RULES, TW_GAME_RULES } from '../../models/rules/game-rules';
import { DiceRollerComponent } from '../dice-roller/dice-roller.component';
import { ClusterTableDialogComponent, shouldCombineReferenceTables } from './cluster-table-dialog.component';

describe('shouldCombineReferenceTables', () => {
    it('combines only when the complete intrinsic table width fits', () => {
        expect(shouldCombineReferenceTables(800, 800)).toBeTrue();
        expect(shouldCombineReferenceTables(800, 801)).toBeFalse();
        expect(shouldCombineReferenceTables(0, 0)).toBeFalse();
    });
});

describe('ClusterTableDialogComponent', () => {
    const close = jasmine.createSpy('close');

    function createFixture(unit: UnitSummary, gameRules: CBTGameRules = CORE_2026_GAME_RULES, hasHotLoadedAmmo = false) {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            imports: [ClusterTableDialogComponent],
            providers: [
                { provide: DialogRef, useValue: { close } },
                { provide: DIALOG_DATA, useValue: { unit, gameRules, hasHotLoadedAmmo } },
            ],
        });
        const fixture = TestBed.createComponent(ClusterTableDialogComponent);
        fixture.detectChanges();
        return fixture;
    }

    function unit(overrides: Partial<UnitSummary>): UnitSummary {
        return {
            type: 'Mek',
            subtype: 'BattleMek',
            weightClass: 'Medium',
            tons: 50,
            comp: [],
            ...overrides,
        } as unknown as UnitSummary;
    }

    function clusterWeaponUnit(overrides: Partial<UnitSummary> = {}): UnitSummary {
        const lrm = new WeaponEquipment({
            id: 'lrm-5',
            name: 'LRM 5',
            type: 'weapon',
            weapon: { ammoType: 'LRM', rackSize: 5 },
        });
        return unit({
            comp: [{ id: 'lrm-5', q: 1, n: 'LRM 5', t: 'M', p: 0, l: 'RA', eq: lrm }],
            ...overrides,
        });
    }

    function selectTable(fixture: ReturnType<typeof createFixture>, groupId: string, optionId: string): void {
        (fixture.nativeElement.querySelector(`[data-table-group="${groupId}"]`) as HTMLButtonElement).click();
        fixture.detectChanges();
        const option = fixture.nativeElement.querySelector(`[data-table-option="${optionId}"]`) as HTMLButtonElement | null;
        option?.click();
        fixture.detectChanges();
    }

    it('distinguishes grouped MRMs with and without Apollo in the selected ruleset', () => {
        const mrm = new WeaponEquipment({
            id: 'mrm-30', name: 'MRM 30', type: 'weapon', weapon: { ammoType: 'MRM', rackSize: 30 },
        });
        const apollo = createEquipment({ id: 'apollo', name: 'Apollo', type: 'misc', flags: ['F_APOLLO'] });
        const mixed = unit({ comp: [
            { id: mrm.id, q: 2, n: mrm.name, t: 'M', p: 0, l: 'RA', eq: mrm },
            { id: apollo.id, q: 1, n: apollo.name, t: 'E', p: 0, l: 'RA', eq: apollo },
        ] });

        expect(createFixture(mixed, CORE_2026_GAME_RULES).componentInstance.clusterNotes.map(note => note.id))
            .toEqual(['mrmWithoutApollo', 'apolloSaturation']);
        expect(createFixture(mixed, TW_GAME_RULES).componentInstance.clusterNotes.map(note => note.id))
            .toEqual(['apollo']);
    });

    it('starts on the current unit table and renders one flat control per group', () => {
        const fixture = createFixture(unit({ subtype: 'Tripod BattleMek' }));

        expect(fixture.componentInstance.selectedOptionId()).toBe('mek-tripod');
        expect(fixture.nativeElement.querySelectorAll('.table-group-button')).toHaveSize(4);
        expect(fixture.nativeElement.querySelectorAll('.table-selector select')).toHaveSize(0);
        expect(fixture.nativeElement.querySelector('[data-table-group="mek"]')?.textContent).toContain('Mek · Tripod');
        expect(fixture.nativeElement.querySelector('[data-table-key="mek-tripod-locations"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="mek-physical-locations"]')).not.toBeNull();
    });

    it('expands a multi-option group and selects its subtype', () => {
        const fixture = createFixture(unit({}));

        const vehicleButton = fixture.nativeElement.querySelector('[data-table-group="vehicle"]') as HTMLButtonElement;
        expect(vehicleButton.textContent).toContain('Vehicle');
        expect(vehicleButton.textContent).not.toContain('VTOL');

        vehicleButton.click();
        fixture.detectChanges();
        const menu = fixture.nativeElement.querySelector('.table-subtype-menu') as HTMLElement;
        expect(menu.querySelectorAll('.table-subtype-button')).toHaveSize(3);

        (fixture.nativeElement.querySelector('[data-table-option="vehicle-vtol"]') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(fixture.componentInstance.selectedOptionId()).toBe('vehicle-vtol');
        expect(fixture.componentInstance.selectedGroupId()).toBe('vehicle');
        expect(vehicleButton.textContent).toContain('Vehicle · VTOL');
        expect(fixture.nativeElement.querySelector('.table-subtype-menu')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="vehicle-vtol-locations"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="vehicle-vtol-critical"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="vehicle-motive-damage"]')).toBeNull();
    });

    it('selects a single-option group with one click', () => {
        const fixture = createFixture(unit({}));

        (fixture.nativeElement.querySelector('[data-table-group="cluster"]') as HTMLButtonElement).click();
        fixture.detectChanges();

        expect(fixture.componentInstance.selectedOptionId()).toBe('cluster-full');
        expect(fixture.nativeElement.querySelector('.table-subtype-menu')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="cluster-full"]')).not.toBeNull();
    });

    it('defaults vehicles and infantry to their own reference tables', () => {
        const ground = createFixture(unit({ type: 'Tank', subtype: 'Combat Vehicle' }));
        expect(ground.componentInstance.selectedOptionId()).toBe('vehicle-ground');
        ground.destroy();

        const superheavy = createFixture(unit({
            type: 'Tank',
            subtype: 'Support Vehicle',
            weightClass: 'Large Support Vehicle',
            tons: 180,
        }));
        expect(superheavy.componentInstance.selectedOptionId()).toBe('vehicle-ground-superheavy');
        superheavy.destroy();

        const infantry = createFixture(unit({ type: 'Infantry', subtype: 'Conventional Infantry' }));
        expect(infantry.componentInstance.selectedOptionId()).toBe('infantry-conventional');
        infantry.destroy();
    });

    it('rolls a generic table column and records its result', () => {
        const fixture = createFixture(unit({}));
        const component = fixture.componentInstance;
        const roller = fixture.debugElement
            .queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent)
            .find(candidate => candidate.diceCount() === 2)!;
        spyOn(roller, 'roll');

        const leftHeader = fixture.nativeElement
            .querySelector('[data-table-key="mek-biped-locations"] thead th:nth-child(2)') as HTMLTableCellElement;
        leftHeader.click();
        component.onRollFinished({ results: [1, 1], sum: 2 }, 2);
        fixture.detectChanges();

        expect(roller.roll).toHaveBeenCalledTimes(1);
        expect(component.rolledResult()).toEqual({
            tableKey: 'mek-biped-locations',
            columnKey: 'leftSide',
            rowKey: 'roll-2',
            roll: 2,
            value: 'LT(C)',
        });
        expect(component.rollCount()).toBe(1);
        expect(component.rollHistory()[0]).toEqual(jasmine.objectContaining({
            dice: '2d6',
            faces: [1, 1],
            table: 'Biped',
            result: 'LT(C)',
        }));
        expect(fixture.nativeElement.querySelector('td.rolled-highlight')?.textContent.trim()).toBe('LT(C)');
    });

    it('keeps the lowest two of three dice, adds signed modifiers, and bounds cluster lookup', () => {
        const fixture = createFixture(clusterWeaponUnit(), TW_GAME_RULES, true);
        const component = fixture.componentInstance;
        component.selectTableOption('cluster-full');
        fixture.detectChanges();
        const checkbox = fixture.nativeElement.querySelector('.cluster-roll-options .bt-checkbox') as HTMLInputElement;
        expect(checkbox.checked).toBeFalse();
        expect(fixture.nativeElement.textContent).toContain('This unit has ammo bins marked hot-loaded');
        checkbox.click();
        const table = component.displayedTables()[0];
        const column = table.columns[0];
        const rollers = fixture.debugElement.queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent);
        const roller = rollers.find(roller => roller.diceCount() === 3)!;
        spyOn(roller, 'roll');
        component.setClusterModifier('2');
        component.rollTableColumn(table, column);
        component.setClusterModifier('-8'); // A running roll retains the modifier it started with.
        component.onRollFinished({ results: [6, 3, 2], sum: 11 }, 3);
        expect(roller.roll).toHaveBeenCalled();
        expect(component.rolledResult()?.roll).toBe(7);
        expect(component.rollHistory()[0].dice).toBe('3d6 (lowest two) + 2');
        component.rollTableColumn(table, column);
        component.onRollFinished({ results: [2, 2, 6], sum: 10 }, 3);
        expect(component.rolledResult()?.roll).toBe(2);
        component.setClusterModifier('20');
        component.rollTableColumn(table, column);
        component.onRollFinished({ results: [2, 2, 6], sum: 10 }, 3);
        expect(component.rolledResult()?.roll).toBe(12);
    });

    it('limits hot-loading and modifiers to cluster columns in a combined table', () => {
        const fixture = createFixture(clusterWeaponUnit());
        const component = fixture.componentInstance;
        const table = component.tableView().combinedTable!;
        const location = table.columns.find(column => column.rollable && column.rollSource?.tableKey.includes('locations'))!;
        const cluster = table.columns.find(column => column.rollable && column.rollSource?.tableKey.startsWith('cluster-'))!;
        const rollers = fixture.debugElement.queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent);
        new Set(rollers).forEach(roller => spyOn(roller, 'roll'));
        component.hotLoaded.set(true);
        component.setClusterModifier('2');
        component.rollTableColumn(table, location);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        expect(component.rolledResult()?.roll).toBe(7);
        expect(component.rollHistory()[0].dice).toBe('2d6');
        component.rollTableColumn(table, cluster);
        component.onRollFinished({ results: [3, 4, 6], sum: 13 }, 3);
        expect(component.rolledResult()?.roll).toBe(9);
        component.hotLoaded.set(false);
        component.rollTableColumn(table, cluster);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        expect(component.rolledResult()?.roll).toBe(9);
    });

    it('rolls the configured one-die physical table and preserves grouped kick cells', () => {
        const fixture = createFixture(unit({}), TW_GAME_RULES);
        const component = fixture.componentInstance;
        const table = component.displayedTables().find(candidate => candidate.key === 'mek-physical-locations')!;
        const column = table.columns.find(candidate => candidate.key === 'kickFrontRear')!;
        const roller = fixture.debugElement
            .queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent)
            .find(candidate => candidate.diceCount() === 1)!;
        spyOn(roller, 'roll');

        component.rollTableColumn(table, column);
        component.onRollFinished({ results: [4], sum: 4 }, 1);
        fixture.detectChanges();

        expect(roller.roll).toHaveBeenCalledTimes(1);
        expect(component.rolledResult()?.value).toBe('LL');
        expect(fixture.nativeElement.querySelectorAll('[data-table-key="mek-physical-locations"] td[rowspan="3"]')).toHaveSize(6);
        expect(fixture.nativeElement.querySelector('[data-table-key="mek-physical-locations"] td.rolled-highlight')?.textContent.trim()).toBe('LL');
    });

    it('keeps only rollable column headers in the keyboard tab order', () => {
        const fixture = createFixture(unit({}));
        const table = fixture.nativeElement.querySelector('[data-table-key="mek-biped-locations"]') as HTMLTableElement;
        const headerButtons = table.querySelectorAll('thead .table-roll-button');
        const cellButtons = table.querySelectorAll('tbody .table-roll-button');

        expect(headerButtons).toHaveSize(3);
        expect([...headerButtons].every(button => !button.hasAttribute('tabindex'))).toBeTrue();
        expect([...headerButtons].every(button => button.classList.contains('bt-button'))).toBeTrue();
        expect([...cellButtons].every(button => button.getAttribute('tabindex') === '-1')).toBeTrue();
        expect([...cellButtons].every(button => !button.classList.contains('bt-button'))).toBeTrue();
    });

    it('does not make informational tables rollable', () => {
        const fixture = createFixture(unit({ type: 'Infantry', subtype: 'Conventional Infantry' }));

        expect(fixture.nativeElement.querySelectorAll('.reference-table .table-roll-button')).toHaveSize(0);
        expect(fixture.componentInstance.hasRollableTable()).toBeFalse();
        expect(fixture.nativeElement.querySelector('.roll-instructions')).toBeNull();

    });

    it('renders swarm modifiers with grouped attacking and friendly headers', () => {
        const fixture = createFixture(unit({ type: 'Infantry', subtype: 'Battle Armor' }));
        const table = fixture.nativeElement.querySelector(
            '[data-table-key="battle-armor-swarm-modifiers"]',
        ) as HTMLTableElement;
        const headerRows = table.querySelectorAll('thead tr');

        expect([...headerRows[0].querySelectorAll('th')].map(header => header.textContent?.trim()))
            .toEqual(['ATTACKING BA', 'FRIENDLY']);
        expect(headerRows[0].querySelectorAll('th')[1].getAttribute('colspan')).toBe('6');
        expect([...headerRows[1].querySelectorAll('th')].map(header => header.textContent?.trim()))
            .toEqual(['ACTIVE', '1', '2', '3', '4', '5', '6']);
    });

    it('marks compact and wide reference-table sections', () => {
        const fixture = createFixture(unit({ type: 'Infantry', subtype: 'Battle Armor' }));
        const legAttacks = fixture.nativeElement.querySelector(
            '[data-table-section="battle-armor-leg-attacks"]',
        ) as HTMLElement;
        const swarmAttacks = fixture.nativeElement.querySelector(
            '[data-table-section="battle-armor-swarm-attacks"]',
        ) as HTMLElement;
        const swarmModifiers = fixture.nativeElement.querySelector(
            '[data-table-section="battle-armor-swarm-modifiers"]',
        ) as HTMLElement;

        expect(legAttacks.classList).toContain('compact-table-section');
        expect(swarmAttacks.classList).toContain('compact-table-section');
        expect(swarmModifiers.classList).not.toContain('compact-table-section');
    });

    it('renders both burst-fire titles as two deliberate lines', () => {
        const fixture = createFixture(unit({ type: 'Infantry', subtype: 'Conventional Infantry' }));
        const expectedTitles = new Map([
            ['conventional-burst-fire-vehicles', "BURST-FIRE DAMAGE\n'MECHS, PROTOMECHS & VEHICLES"],
            ['conventional-burst-fire-ba', 'BURST-FIRE DAMAGE\nBATTLE ARMOR'],
        ]);

        for (const [key, title] of expectedTitles) {
            const heading = fixture.nativeElement.querySelector(
                `[data-table-section="${key}"] > h3`,
            ) as HTMLHeadingElement;
            expect(heading.textContent).toBe(title);
        }
    });

    it('merges unit cluster columns with a selected hit-location table when they fit', () => {
        const fixture = createFixture(clusterWeaponUnit());
        fixture.componentInstance.useCombinedTable.set(true);
        fixture.detectChanges();

        const table = fixture.nativeElement.querySelector('.combined-table') as HTMLTableElement;
        const headers = [...table.querySelectorAll('thead th')].map(cell => cell.textContent?.trim());
        expect(headers).toEqual(['2d6 roll', 'LS', 'F/R', 'RS', '5']);
        expect(fixture.nativeElement.querySelector('[data-table-key="cluster-unit"]')).toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="mek-physical-locations"]')).not.toBeNull();
    });

    it('attributes rolls from a merged table to their source table', () => {
        const fixture = createFixture(clusterWeaponUnit());
        const component = fixture.componentInstance;
        const table = component.displayedTables().find(candidate => candidate.key.includes('+'))!;
        const roller = fixture.debugElement
            .queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent)
            .find(candidate => candidate.diceCount() === 2)!;
        spyOn(roller, 'roll');

        component.rollTableColumn(table, table.columns.find(column => column.key === 'frontRear')!);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        component.rollTableColumn(table, table.columns.find(column => column.key === 'rack-5')!);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        fixture.detectChanges();

        expect(component.rollHistory().map(entry => entry.table)).toEqual(['Biped', 'Cluster']);
        const headerLabels = [...fixture.nativeElement.querySelectorAll('.combined-table .roll-header-button')]
            .map(button => button.getAttribute('aria-label'));
        expect(headerLabels).toContain('Roll F/R on Biped');
        expect(headerLabels).toContain('Roll 5 on Cluster');
    });

    it('shows separate hit-location and unit cluster tables when merging is disabled', () => {
        const fixture = createFixture(clusterWeaponUnit());
        fixture.componentInstance.useCombinedTable.set(false);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('[data-table-key="mek-biped-locations"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('[data-table-key="cluster-unit"]')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.combined-table')).toBeNull();
    });

    it('renders the full cluster table from the Cluster family', () => {
        const fixture = createFixture(unit({}));
        selectTable(fixture, 'cluster', 'cluster-full');

        const table = fixture.nativeElement.querySelector('[data-table-key="cluster-full"]') as HTMLTableElement;
        expect(table.querySelectorAll('thead th')).toHaveSize(22);
        expect(table.querySelectorAll('tbody tr')).toHaveSize(11);
        expect([...table.querySelectorAll('thead th')].at(-1)?.textContent?.trim()).toBe('40');
    });

    it('opens, displays, and resets roll history from the footer counter', () => {
        const fixture = createFixture(unit({}));
        const component = fixture.componentInstance;
        const table = component.displayedTables().find(candidate => candidate.key === 'mek-biped-locations')!;
        component.rollTableColumn(table, table.columns[1]);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        fixture.detectChanges();

        const footer = fixture.nativeElement.querySelector('.dialog-buttons') as HTMLElement;
        expect(footer.querySelectorAll('button')).toHaveSize(2);
        expect(footer.querySelector('.history-button')?.textContent.trim()).toBe('#1');

        (footer.querySelector('.history-button') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.history-entry strong')?.textContent).toContain('CT');

        (fixture.nativeElement.querySelector('.reset-history-button') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(component.rollCount()).toBe(0);
        expect(fixture.nativeElement.querySelector('.empty-history')?.textContent).toContain('No rolls');
    });

    it('keeps roll history when the dialog is closed and reopened', () => {
        const firstFixture = createFixture(unit({}));
        const firstComponent = firstFixture.componentInstance;
        firstComponent.resetHistory();
        const table = firstComponent.displayedTables().find(candidate => candidate.key === 'mek-biped-locations')!;
        const roller = firstFixture.debugElement
            .queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent)
            .find(candidate => candidate.diceCount() === 2)!;
        spyOn(roller, 'roll');

        firstComponent.rollTableColumn(table, table.columns[1]);
        firstComponent.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        firstComponent.close();
        firstFixture.destroy();

        const reopenedFixture = TestBed.createComponent(ClusterTableDialogComponent);
        reopenedFixture.detectChanges();

        expect(reopenedFixture.componentInstance.rollCount()).toBe(1);
        expect(reopenedFixture.componentInstance.rollHistory()[0].result).toBe('CT');
        reopenedFixture.componentInstance.resetHistory();
    });

    it('scrolls open history to the bottom when a new roll arrives', () => {
        const fixture = createFixture(unit({}));
        const component = fixture.componentInstance;
        component.resetHistory();
        component.historyOpen.set(true);
        fixture.detectChanges();

        const historyList = fixture.nativeElement.querySelector('.roll-history-list') as HTMLElement;
        let scrollTop = 0;
        Object.defineProperties(historyList, {
            scrollHeight: { configurable: true, get: () => 720 },
            scrollTop: {
                configurable: true,
                get: () => scrollTop,
                set: (value: number) => scrollTop = value,
            },
        });
        const table = component.displayedTables().find(candidate => candidate.key === 'mek-biped-locations')!;
        const roller = fixture.debugElement
            .queryAll(node => node.componentInstance instanceof DiceRollerComponent)
            .map(node => node.componentInstance as DiceRollerComponent)
            .find(candidate => candidate.diceCount() === 2)!;
        spyOn(roller, 'roll');

        component.rollTableColumn(table, table.columns[1]);
        component.onRollFinished({ results: [3, 4], sum: 7 }, 2);
        fixture.detectChanges();

        expect(scrollTop).toBe(720);
        component.resetHistory();
    });

    it('ignores invalid totals without adding a history entry', () => {
        const fixture = createFixture(unit({}));
        const component = fixture.componentInstance;
        const table = component.displayedTables().find(candidate => candidate.key === 'mek-biped-locations')!;
        component.rollTableColumn(table, table.columns[0]);

        component.onRollFinished({ results: [], sum: 1 }, 2);
        component.onRollFinished({ results: [], sum: 13 }, 2);

        expect(component.rolledResult()).toBeNull();
        expect(component.rollCount()).toBe(0);
    });

    it('highlights a rollable column for mouse hover but ignores touch hover', () => {
        const fixture = createFixture(unit({}));
        const component = fixture.componentInstance;
        const table = component.displayedTables().find(candidate => candidate.key === 'mek-biped-locations')!;
        const column = table.columns[0];

        component.setHoveredColumn(new PointerEvent('pointerenter', { pointerType: 'touch' }), table, column);
        expect(component.hoveredColumnKey()).toBeNull();

        component.setHoveredColumn(new PointerEvent('pointerenter', { pointerType: 'mouse' }), table, column);
        fixture.detectChanges();
        expect(component.hoveredColumnKey()).toBe('mek-biped-locations:leftSide');
        expect(fixture.nativeElement.querySelectorAll('[data-table-key="mek-biped-locations"] td.column-hovered')).toHaveSize(11);
    });
});
