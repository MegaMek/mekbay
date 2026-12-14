// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
    calculateDataTableMinWidth,
    DataTableComponent,
    serializeDataTableTrack,
    type DataTableColumn,
} from './data-table.component';

interface TestRow {
    id: string;
    text: string;
}

const textColumn: DataTableColumn<TestRow> = {
    id: 'text',
    header: 'Text',
    track: 90,
    value: row => row.text,
};

describe('DataTableComponent', () => {
    let fixture: ComponentFixture<DataTableComponent<TestRow>>;
    let component: DataTableComponent<TestRow>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [DataTableComponent],
            providers: [provideZonelessChangeDetection()],
        }).compileComponents();

        fixture = TestBed.createComponent(DataTableComponent<TestRow>);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('columns', [textColumn]);
        fixture.componentRef.setInput('rows', []);
        fixture.nativeElement.style.cssText = 'display:flex;width:160px;height:320px;font-size:24px;';
    });

    afterEach(() => fixture.destroy());

    it('uses explicit stable row keys for variable-height measurements', () => {
        const rows = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];
        fixture.componentRef.setInput('rows', rows);
        fixture.componentRef.setInput('rowKeys', ['unit-a', 'unit-b']);
        fixture.detectChanges();

        expect(component.virtualRowKeys()).toEqual(['unit-a', 'unit-b']);
    });

    it('serializes fixed and flexible tracks', () => {
        expect(serializeDataTableTrack(90)).toBe('90px');
        expect(serializeDataTableTrack({ minPx: 320, flex: 1.35 })).toBe('minmax(320px, 1.35fr)');
    });

    it('derives minimum width from tracks, gaps, and padding', () => {
        const columns: DataTableColumn<TestRow>[] = [
            textColumn,
            { id: 'details', header: 'Details', track: { minPx: 220, flex: 1 }, value: row => row.text },
        ];

        expect(calculateDataTableMinWidth(columns)).toBe(350);

        fixture.componentRef.setInput('columns', columns);
        fixture.detectChanges();
        expect(component.gridTemplate()).toBe('90px minmax(220px, 1fr)');
        expect(component.tableWidth()).toBe('max(350px, 100%)');
    });

    it('uses only table padding when there are no columns', () => {
        expect(calculateDataTableMinWidth([])).toBe(32);
    });

    it('derives measurement keys from rowTrackBy when explicit keys are absent or invalid', () => {
        const rows = [{ id: 'a', text: 'A' }, { id: 'b', text: 'B' }];
        fixture.componentRef.setInput('rows', rows);
        fixture.componentRef.setInput('rowTrackBy', (_index: number, row: TestRow) => row.id);
        fixture.componentRef.setInput('rowKeys', ['wrong-length']);
        fixture.detectChanges();

        expect(component.virtualRowKeys()).toEqual(['a', 'b']);
    });

});
