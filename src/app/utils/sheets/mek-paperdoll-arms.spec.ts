// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBipedMekEntity, TestTripodMekEntity } from '../../models/entity/testing/test-entities';
import { addTestEquipmentWithFlags } from '../../models/entity/testing/test-mounted-equipment';
import { mekPaperdollArmEnds } from './mek-paperdoll-generator';
import type { PaperdollArmEnd } from './paperdoll-generator';
import { RecordSheetSvgGenerator } from './record-sheet-svg-generator';

describe('generated Mek paperdoll arms', () => {
    let mounted: SVGSVGElement | undefined;

    afterEach(() => {
        mounted?.remove();
        mounted = undefined;
    });

    /** A 100-ton Mek with full armor, its arms ending as given: a claw takes the place of a missing hand. */
    function mek(chassis: 'biped' | 'tripod', left: PaperdollArmEnd, right: PaperdollArmEnd) {
        const entity = chassis === 'biped' ? new TestBipedMekEntity() : new TestTripodMekEntity();
        entity.setTonnage(100);
        for (const location of entity.armorLocations) {
            entity.setArmorValue(location, 'front', entity.maxArmorValues().get(location) ?? 0);
        }
        entity.hasLowerArmActuator.set({ left: left !== 'upper-arm', right: right !== 'upper-arm' });
        entity.hasHandActuator.set({ left: left === 'hand', right: right === 'hand' });
        for (const [arm, end] of [['LA', left], ['RA', right]] as const) {
            if (end === 'claw') addTestEquipmentWithFlags(entity, ['F_HAND_WEAPON', 'S_CLAW'], { location: arm });
        }
        return entity;
    }

    function mount(svg: SVGSVGElement): void {
        const viewBox = svg.viewBox.baseVal;
        const scale = Math.min((window.innerWidth - 20) / viewBox.width, (window.innerHeight - 20) / viewBox.height);
        svg.classList.add('mekbay-sheet', 'interactive-sheet');
        Object.assign(svg.style, {
            position: 'fixed', left: '10px', top: '10px', zIndex: '2147483647',
            width: `${viewBox.width * scale}px`, height: `${viewBox.height * scale}px`,
        });
        document.body.appendChild(svg);
        mounted = svg;
    }

    const ends: readonly PaperdollArmEnd[] = ['hand', 'claw', 'lower-arm', 'upper-arm'];
    for (const chassis of ['biped', 'tripod'] as const) {
        for (const end of ends) {
            for (const pipLayout of ['classic', 'distributed', 'grouped'] as const) {
                it(`draws ${chassis} arms that end in a ${end} with every ${pipLayout} pip on them`, async () => {
                    const entity = mek(chassis, end, end);
                    const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', pipLayout });
                    mount(svg);
                    const points = new Map(entity.damageLocations().map(location => [location.code, location]));
                    for (const [view, type] of [['front', 'armor'], ['structure', 'structure']] as const) {
                        const doll = svg.querySelector<SVGGElement>(`.mek-paperdoll-${view}`)!;
                        for (const arm of ['LA', 'RA']) {
                            const context = `${view} ${arm}`;
                            const art = [...doll.querySelectorAll<SVGElement>(`[data-mekbay-arm="${arm}"]`)];
                            expect(art.length).withContext(context).toBeGreaterThan(0);
                            expect(art.every(element => element.getAttribute('data-mekbay-arm-ends')!.split(' ').includes(end)
                                && getComputedStyle(element).visibility === 'visible'))
                                .withContext(`${context}: only the art of this form, shown`).toBeTrue();
                            const pips = [...doll.querySelectorAll<SVGGraphicsElement>(`.pip.${type}[data-loc="${arm}"]`)];
                            expect(pips.length).withContext(context)
                                .toBe(type === 'armor' ? points.get(arm)!.armor.front : points.get(arm)!.internalPoints);
                            for (const pip of pips) {
                                const bounds = pip.getBBox();
                                const centre = new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
                                    .matrixTransform(pip.getScreenCTM()!);
                                const hit = document.elementFromPoint(centre.x, centre.y)?.closest('.unitLocation');
                                expect(hit?.getAttribute('data-loc')).withContext(`${context} pip on its arm`).toBe(arm);
                            }
                        }
                    }
                });
            }
        }
    }

    it('moves the label of a biped arm up with the end of the arm', async () => {
        const svg = await RecordSheetSvgGenerator.generate(mek('biped', 'hand', 'upper-arm'), { ruleset: 'total-warfare' });
        mount(svg);
        const front = svg.querySelector<SVGGElement>('.mek-paperdoll-front')!;
        const bottom = (arm: string) => Math.max(...[...front.querySelectorAll<SVGElement>(`[data-mekbay-arm="${arm}"]`)]
            .map(element => element.getBoundingClientRect().bottom));
        const label = (arm: string) => front.querySelector<SVGElement>(`[data-counter-id="textArmor_${arm}"]`)!.getBoundingClientRect();
        // Each label hangs the same distance under its arm, whatever the arm ends in.
        expect(label('RA').top).toBeLessThan(label('LA').top);
        expect(label('RA').top).toBeGreaterThan(bottom('RA'));
        expect(label('RA').top - bottom('RA')).toBeCloseTo(label('LA').top - bottom('LA'), 0);
    });

    it('ends an arm in its hand, its claw or at its lowest actuator', () => {
        expect(mekPaperdollArmEnds(mek('biped', 'hand', 'lower-arm'))).toEqual({ LA: 'hand', RA: 'lower-arm' });
        expect(mekPaperdollArmEnds(mek('tripod', 'upper-arm', 'hand'))).toEqual({ LA: 'upper-arm', RA: 'hand' });
        expect(mekPaperdollArmEnds(mek('biped', 'claw', 'hand'))).toEqual({ LA: 'claw', RA: 'hand' });
    });

    for (const chassis of ['biped', 'tripod'] as const) {
        for (const end of ends) {
            it(`draws a large shield behind a ${chassis} arm that ends at the ${end}, both with every pip in view`, async () => {
                const entity = mek(chassis, end, end);
                for (const arm of ['LA', 'RA']) addTestEquipmentWithFlags(entity, ['F_SHIELD', 'S_SHIELD_LARGE'], { location: arm });
                const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', pipLayout: 'distributed' });
                mount(svg);
                const front = svg.querySelector<SVGGElement>('.mek-paperdoll-front')!;
                const armor = new Map(entity.damageLocations().map(location => [location.code, location.armor.front]));
                const hit = (pip: SVGGraphicsElement, contour: string): string | null | undefined => {
                    const bounds = pip.getBBox();
                    const centre = new DOMPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
                        .matrixTransform(pip.getScreenCTM()!);
                    return document.elementFromPoint(centre.x, centre.y)?.closest(contour)?.getAttribute('data-loc');
                };
                for (const arm of ['LA', 'RA']) {
                    // The arm is drawn in its own form, with all its armor on it, in front of the shield.
                    expect([...front.querySelectorAll<SVGElement>(`[data-mekbay-arm="${arm}"]`)]
                        .every(element => element.getAttribute('data-mekbay-arm-ends')!.split(' ').includes(end)))
                        .withContext(`${arm} form`).toBeTrue();
                    const armPips = [...front.querySelectorAll<SVGGraphicsElement>(`.pip.armor[data-loc="${arm}"]`)];
                    expect(armPips.length).withContext(`${arm} armor`).toBe(armor.get(arm)!);
                    for (const pip of armPips) expect(hit(pip, '.unitLocation')).withContext(`${arm} armor pip on the arm`).toBe(arm);
                    for (const [track, count] of [['DC', 25], ['DA', 7]] as const) {
                        const pips = [...front.querySelectorAll<SVGGraphicsElement>(`.pip.shield[data-loc="${track}${arm}"]`)];
                        expect(pips.length).withContext(`${track}${arm}`).toBe(count);
                        for (const pip of pips) {
                            expect(hit(pip, '.unitLocation')).withContext(`${track}${arm} pip on the plate, clear of the arm`).toBe(`${track}${arm}`);
                        }
                    }
                }
            });
        }
    }
});
