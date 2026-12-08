// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { GroupedPipArea, type GroupedPipLayout, type GroupedPipOptions } from './grouped-pip-layout';
import type { PipPoint } from './pip-renderer.types';

describe('grouped pip layout', () => {
    const OPTIONS: GroupedPipOptions = { radius: 2, minRadius: 0.8, strokeWidthRatio: 0.2, gap: () => 0.2 };
    /** A pip's radius with the outer half of its outline, and the least distance between two pip centres. */
    const footprint = (radius: number) => radius * 1.1;
    const spacing = (radius: number) => 2 * footprint(radius) + 0.2;
    const rectangle = (x: number, y: number, width: number, height: number) => `M${x} ${y}h${width}v${height}h${-width}Z`;
    const layout = (path: string, count: number): GroupedPipLayout => {
        const found = GroupedPipArea.fromPath(path)?.layout(count, OPTIONS);
        if (!found) throw new Error(`no layout for ${count} pips`);
        return found;
    };
    const step = (rail: readonly PipPoint[], pip: number): PipPoint =>
        ({ x: rail[pip + 1].x - rail[pip].x, y: rail[pip + 1].y - rail[pip].y });

    it('lays a count out in straight, evenly pitched fives that keep inside the area and clear of each other', () => {
        const found = layout(rectangle(10, 20, 30, 100), 47);
        expect(found.radius).toBe(2);
        expect(found.rails.map(rail => rail.length)).toEqual([...Array<number>(9).fill(5), 2]);
        for (const rail of found.rails) {
            for (let pip = 0; pip + 2 < rail.length; pip++) {
                expect(step(rail, pip + 1).x).toBeCloseTo(step(rail, pip).x, 6);
                expect(step(rail, pip + 1).y).toBeCloseTo(step(rail, pip).y, 6);
            }
        }
        const pips = found.rails.flat(), room = footprint(found.radius) - 0.25;
        for (const pip of pips) {
            expect(pip.x - 10 >= room && 40 - pip.x >= room && pip.y - 20 >= room && 120 - pip.y >= room)
                .withContext(`pip at ${pip.x}, ${pip.y}`).toBeTrue();
        }
        for (let first = 0; first < pips.length; first++) {
            for (let second = first + 1; second < pips.length; second++) {
                expect(Math.hypot(pips[first].x - pips[second].x, pips[first].y - pips[second].y))
                    .toBeGreaterThan(spacing(found.radius) - 1e-6);
            }
        }
    });

    it('keeps two fives on one track apart, so that they never read as a line of ten', () => {
        const found = layout(rectangle(0, 0, 6, 110), 15);
        expect(found.rails.map(rail => rail.length)).toEqual([5, 5, 5]);
        const rails = [...found.rails].sort((first, second) => first[0].y - second[0].y);
        for (let rail = 0; rail + 1 < rails.length; rail++) {
            const pitch = Math.hypot(step(rails[rail], 0).x, step(rails[rail], 0).y);
            expect(rails[rail + 1][0].y - rails[rail][4].y).toBeGreaterThan(pitch * 1.8);
        }
    });

    it('mirrors a location on the axis about that axis at every count', () => {
        // Three tracks wide: one band of up to fifteen pips.
        for (let count = 1; count <= 15; count++) {
            const pips = layout(rectangle(0, 0, 20, 40), count).rails.flat();
            expect(pips.length).toBe(count);
            for (const pip of pips) {
                expect(pips.some(other => Math.abs(other.x - (20 - pip.x)) < 1e-6 && Math.abs(other.y - pip.y) < 1e-6))
                    .withContext(`${count} pips: mirror of ${pip.x}, ${pip.y}`).toBeTrue();
            }
        }
        // Whole pairs and the rest on the axis; or the rest shared by the outer pair.
        const lengths = (count: number) => layout(rectangle(0, 0, 20, 40), count).rails.map(rail => rail.length).sort();
        expect(lengths(11)).toEqual([1, 5, 5]);
        expect(lengths(9)).toEqual([2, 2, 5]);
        expect(lengths(8)).toEqual([4, 4]);
    });

    it('runs the rails of a leaning limb along it', () => {
        // A limb 20 wide that leans thirty degrees.
        const found = layout('M0 0L20 0L80 104L60 104Z', 20);
        expect(found.rails.length).toBe(4);
        for (const rail of found.rails) {
            expect(Math.atan2(step(rail, 0).x, step(rail, 0).y) * 180 / Math.PI).toBeCloseTo(30, 0);
        }
    });

    it('lays six to nine pips as two even rails where a five would need smaller pips', () => {
        const found = layout(rectangle(0, 0, 16, 11), 6);
        expect(found.radius).toBe(2);
        expect(found.rails.map(rail => rail.length)).toEqual([3, 3]);
        expect(layout(rectangle(0, 0, 40, 11), 6).rails.map(rail => rail.length)).toEqual([5, 1]);
    });

    it('shrinks the pips only when the count needs it, and never below the least size', () => {
        expect(layout(rectangle(0, 0, 30, 60), 20).radius).toBe(2);
        const crowded = layout(rectangle(0, 0, 30, 60), 70);
        expect(crowded.radius).toBeLessThan(2);
        expect(crowded.radius).toBeGreaterThanOrEqual(0.8);
        expect(crowded.rails.flat().length).toBe(70);
        expect(GroupedPipArea.fromPath(rectangle(0, 0, 12, 12))!.layout(60, OPTIONS)).toBeNull();
    });

    it('leaves counts in the hundreds to the plain filler', () => {
        expect(GroupedPipArea.fromPath(rectangle(0, 0, 400, 400))!.layout(201, OPTIONS)).toBeNull();
    });
});
