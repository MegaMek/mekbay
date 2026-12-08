// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTForce } from './cbt-force.model';
import { computed } from '@angular/core';
import { CBTForceMember } from './force-member.model';
import { TestBipedMekEntity } from './entity/testing/test-entities';

function createMember(id: string): CBTForceMember {
    return new CBTForceMember(
        id,
        {} as CBTForce,
        new TestBipedMekEntity(),
    );
}

describe('CBTForceMember tactical presentation memory', () => {
    it('reads formation skill from current crew without calculating battle value', () => {
        let gunnery = 4;
        const force = { getUnitCrewProfile: () => ({ positions: [{ gunnery, piloting: 5 }] }) } as unknown as CBTForce;
        const member = new CBTForceMember('unit', force, new TestBipedMekEntity());
        const skill = computed(() => member.gunnerySkill());
        expect(skill()).toBe(4);
        gunnery = 2;
        member.bindRuntime({}, 1);
        expect(skill()).toBe(2);
    });
    it('defaults every inventory row to collapsed and remembers expansion per unit', () => {
        const first = createMember('first');
        const second = createMember('second');

        expect(first.isTacticalInventoryRowExpanded('weapon-1')).toBeFalse();

        first.setTacticalInventoryRowExpanded('weapon-1', true);

        expect(first.isTacticalInventoryRowExpanded('weapon-1')).toBeTrue();
        expect(second.isTacticalInventoryRowExpanded('weapon-1')).toBeFalse();
    });

    it('keeps presentation memory when gameplay runtime is rebound', () => {
        const member = createMember('unit');
        member.setTacticalInventoryRowsExpanded(['weapon-1', 'equipment-1']);

        member.bindRuntime({}, 1);
        member.bindRuntime({}, 2);

        expect(member.isTacticalInventoryRowExpanded('weapon-1')).toBeTrue();
        expect(member.isTacticalInventoryRowExpanded('equipment-1')).toBeTrue();
        member.setTacticalInventoryRowsExpanded([]);
        expect(member.isTacticalInventoryRowExpanded('weapon-1')).toBeFalse();
    });
});

describe('CBTForceMember record-sheet ownership', () => {
    it('invalidates sheets for an admitted ruleset change and ignores late results for the old ruleset', async () => {
        const member = createMember('unit');
        let finishOld!: (pages: readonly SVGSVGElement[]) => void;
        const older = member.loadRecordSheets(() => new Promise(resolve => finishOld = resolve), 'classic', 'letter', true, null, 'total-warfare');
        const core = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const generateCore = jasmine.createSpy('generateCore').and.resolveTo([core]);
        await member.loadRecordSheets(generateCore, 'classic', 'letter', true, null, 'core-2026');
        finishOld([document.createElementNS('http://www.w3.org/2000/svg', 'svg')]);
        await older;
        await member.loadRecordSheets(generateCore, 'classic', 'letter', true, null, 'core-2026');
        expect(generateCore).toHaveBeenCalledTimes(1);
        expect(member.recordSheet()).toBe(core);
    });

    it('regenerates after toggling quirks and ignores pending sheets using the old option', async () => {
        const member = createMember('unit');
        let finishEnabled!: (pages: readonly SVGSVGElement[]) => void;
        const older = member.loadRecordSheets(() => new Promise(resolve => finishEnabled = resolve), 'classic', 'letter', true);
        const withoutQuirks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const generateDisabled = jasmine.createSpy('generateDisabled').and.resolveTo([withoutQuirks]);
        await member.loadRecordSheets(generateDisabled, 'classic', 'letter', false);
        finishEnabled([document.createElementNS('http://www.w3.org/2000/svg', 'svg')]);
        await older;
        await member.loadRecordSheets(generateDisabled, 'classic', 'letter', false);
        expect(generateDisabled).toHaveBeenCalledTimes(1);
        expect(member.recordSheet()).toBe(withoutQuirks);
        const withQuirks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        await member.loadRecordSheets(async () => [withQuirks], 'classic', 'letter', true);
        expect(member.recordSheet()).toBe(withQuirks);
    });

    it('invalidates the paper-format cache and ignores late results for the old format', async () => {
        const member = createMember('unit');
        let finishLetter!: (pages: readonly SVGSVGElement[]) => void;
        const older = member.loadRecordSheets(() => new Promise(resolve => finishLetter = resolve), 'classic', 'letter');
        const a4 = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const generateA4 = jasmine.createSpy('generateA4').and.resolveTo([a4]);
        await member.loadRecordSheets(generateA4, 'classic', 'a4');
        finishLetter([document.createElementNS('http://www.w3.org/2000/svg', 'svg')]);
        await older;
        await member.loadRecordSheets(generateA4, 'classic', 'a4');
        expect(generateA4).toHaveBeenCalledTimes(1);
        expect(member.recordSheet()).toBe(a4);
        const letter = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        await member.loadRecordSheets(async () => [letter], 'classic', 'letter');
        expect(member.recordSheet()).toBe(letter);
    });

    it('regenerates sheets when the selected pip layout changes', async () => {
        const member = createMember('unit');
        const canon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const grouped = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        await member.loadRecordSheets(async () => [canon], 'classic');
        await member.loadRecordSheets(async () => [grouped], 'grouped');
        expect(member.recordSheet()).toBe(grouped);
    });

    it('does not replace a newer pip layout when an older generation finishes last', async () => {
        const member = createMember('unit');
        let finishOld!: (pages: readonly SVGSVGElement[]) => void;
        const older = member.loadRecordSheets(() => new Promise(resolve => finishOld = resolve), 'classic');
        const current = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        await member.loadRecordSheets(async () => [current], 'distributed');
        finishOld([document.createElementNS('http://www.w3.org/2000/svg', 'svg')]);
        await older;
        expect(member.recordSheet()).toBe(current);
    });

    it('retains every generated page and cycles presentation without regenerating', async () => {
        const member = createMember('unit');
        const front = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const reverse = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const create = jasmine.createSpy('create').and.resolveTo([front, reverse]);

        await member.loadRecordSheets(create);

        expect(member.recordSheets()).toEqual([front, reverse]);
        expect(member.recordSheet()).toBe(front);

        expect(member.showNextRecordSheet()).toBe(reverse);
        expect(member.showNextRecordSheet()).toBe(front);

        await member.loadRecordSheets(create);
        expect(create).toHaveBeenCalledTimes(1);
    });

    it('coalesces concurrent generation and permits a retry after failure', async () => {
        const member = createMember('unit');
        const failure = jasmine.createSpy('failure').and.rejectWith(new Error('generation failed'));

        await expectAsync(member.loadRecordSheets(failure)).toBeRejectedWithError('generation failed');

        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const create = jasmine.createSpy('create').and.resolveTo([svg]);
        await Promise.all([
            member.loadRecordSheets(create),
            member.loadRecordSheets(create),
            member.loadRecordSheets(create),
        ]);

        expect(create).toHaveBeenCalledTimes(1);
        expect(member.recordSheet()).toBe(svg);
    });

    it('retains at most the two supported record-sheet pages', async () => {
        const member = createMember('unit');
        const pages = Array.from({ length: 3 }, () =>
            document.createElementNS('http://www.w3.org/2000/svg', 'svg'));

        await member.loadRecordSheets(async () => pages);

        expect(member.recordSheets()).toEqual(pages.slice(0, 2));
    });
});
