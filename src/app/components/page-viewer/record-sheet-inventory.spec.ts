// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { appendFireControls } from '../../utils/sheets/record-sheet-embedded-art';
import { SvgFrameUtil } from '../../utils/sheets/svg-frame.util';
import { createRecordSheetBind } from './record-sheet-dom';
import {
    NO_INVENTORY_SELECTION, renderRecordSheetFireControls, renderRecordSheetInventorySelection,
    type RecordSheetInventorySource,
} from './record-sheet-inventory';
import type { RecordSheetInteraction } from './record-sheet-interaction';

describe('record sheet fire controls', () => {
    /** A sheet with the generated controls, and a panel of one laser: selected or not, fired this turn or not. */
    function sheet(): SVGSVGElement {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        appendFireControls(svg, SvgFrameUtil.bottomTab(220, 300, { bottomLeftNotchWidth: 100 }), 276);
        return svg;
    }
    function source(selected: boolean, canFire = true, resolvesAttacks = false, printed = false): RecordSheetInventorySource {
        return {
            panel: {
                components: [{ status: 'available', weapon: {
                    selectable: canFire, firingHeat: 3, ...(selected ? { selection: { kind: 'selected' } } : {}) } }],
                physicalAttacks: [],
            },
            attack: null, resolvesAttacks, ...(printed ? { printed: true } : {}),
        } as unknown as RecordSheetInventorySource;
    }
    const shown = (svg: SVGSVGElement, selector: string) => svg.querySelector(selector)!.getAttribute('display') !== 'none';
    const context = () => ({}) as never;

    it('shows both controls only while a weapon is selected, and fires or unselects through the sheet', () => {
        const svg = sheet(), interactions: RecordSheetInteraction[] = [];
        const bind = createRecordSheetBind(new AbortController().signal, interaction => interactions.push(interaction));
        expect(shown(svg, '.fireControls')).toBeFalse();

        renderRecordSheetFireControls(svg, source(false), bind, context);
        expect(shown(svg, '.fireControls')).toBeFalse();

        renderRecordSheetFireControls(svg, source(true), bind, context);
        expect(shown(svg, '.fireControls')).toBeTrue();
        expect(shown(svg, '[data-mekbay-fire-control="fire"]')).toBeTrue();
        const click = (kind: string) => svg.querySelector(`[data-mekbay-fire-control="${kind}"]`)!
            .dispatchEvent(new MouseEvent('click', { bubbles: true, button: 0 }));
        click('fire');
        click('clear');
        expect(interactions.map(interaction => interaction.kind)).toEqual(['fire-selected-weapons', 'clear-weapon-selections']);
    });

    it('names the control FIRE where attacks are resolved and FIRED where they are only booked', () => {
        const svg = sheet(), bind = createRecordSheetBind(new AbortController().signal, undefined);
        const label = () => svg.querySelector('[data-mekbay-fire-control="fire"] text')!.textContent;
        renderRecordSheetFireControls(svg, source(true, true, false), bind, context);
        expect(label()).toBe('FIRED');
        renderRecordSheetFireControls(svg, source(true, true, true), bind, context);
        expect(label()).toBe('FIRE');
    });

    it('keeps only the unselect control for a selection that cannot fire, and none on a printed sheet', () => {
        const svg = sheet(), bind = createRecordSheetBind(new AbortController().signal, undefined);
        renderRecordSheetFireControls(svg, source(true, false), bind, context);
        expect(shown(svg, '.fireControls')).toBeTrue();
        expect(shown(svg, '[data-mekbay-fire-control="fire"]')).toBeFalse();
        renderRecordSheetFireControls(svg, source(true, true, false, true), bind, context);
        expect(shown(svg, '.fireControls')).toBeFalse();
    });
});

describe('record sheet inventory selection', () => {
    function row(): SVGGElement {
        const namespace = 'http://www.w3.org/2000/svg';
        const group = document.createElementNS(namespace, 'g');
        const button = document.createElementNS(namespace, 'rect');
        for (const [name, value] of Object.entries({ x: 10, y: 20, width: 100, height: 8, class: 'inventoryEntryButton mainButton' })) {
            button.setAttribute(name, String(value));
        }
        const name = document.createElementNS(namespace, 'text');
        name.textContent = 'Medium Laser';
        group.append(name, button);
        return group;
    }

    it('stamps a row whose weapons fired this turn over the end of its name, moving nothing', () => {
        const element = row();
        const before = element.querySelector('text')!.outerHTML;

        renderRecordSheetInventorySelection(element, { selected: true, fired: true });
        const stamp = element.querySelector(':scope > .firedStamp')!;
        expect(element.classList.contains('fired')).toBeTrue();
        expect(stamp.querySelector('text')!.textContent).toBe('FIRED');
        // The stamp ends flush with the row's name area and stays inside it.
        const rect = stamp.querySelector('rect')!;
        expect(Number(rect.getAttribute('x')) + Number(rect.getAttribute('width'))).toBe(110);
        expect(Number(rect.getAttribute('x'))).toBeGreaterThan(10);
        expect(element.querySelector('text')!.outerHTML).toBe(before);

        // Rendering again adds no second stamp; End Turn clears the mark.
        renderRecordSheetInventorySelection(element, { selected: true, fired: true });
        expect(element.querySelectorAll('.firedStamp').length).toBe(1);
        renderRecordSheetInventorySelection(element, NO_INVENTORY_SELECTION);
        expect(element.classList.contains('fired')).toBeFalse();
    });
});
