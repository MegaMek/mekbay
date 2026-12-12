// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PipPoint } from './pip-renderer.types';

/**
 * The Grouped pip layout: a location's pips in straight lines of five, read off its fill area alone.
 *
 * A five is five pips at an even pitch on one line (a rail). Rails run along the location: down a limb, upright in
 * a torso, across a head. They sit on tracks a pip apart, neighbouring tracks half a pitch out of step, so two
 * rails side by side interlock into a block of ten; along a track the fives are a pip's room apart (a band of
 * rails, then a gap, then the next band).
 *
 * - A location on the diagram's axis (its area is its own mirror image) has a track on that axis and the others in
 *   mirrored pairs. It fills band by band from the top; a light count takes every other track, a lane apart.
 * - Any other location follows its own middle line, in one or two straight stretches (a thigh and a shin). Its
 *   main pair of tracks runs down the middle and fills first, top to bottom; what that pair cannot hold goes on
 *   further tracks beside it.
 *
 * The pips are as large as asked for if the count fits; otherwise the largest size at which it does.
 */
export interface GroupedPipOptions {
    /** The largest pip radius, used if the count fits. */
    readonly radius: number;
    readonly minRadius: number;
    /** A pip's outline, as a share of its radius: half of it lies outside the radius. */
    readonly strokeWidthRatio: number;
    /** The least clear space between two pips, for a pip of the given radius. */
    readonly gap: (radius: number) => number;
}

export interface GroupedPipLayout {
    readonly radius: number;
    /** The rails in the order they fill; the last one may be short. */
    readonly rails: readonly (readonly PipPoint[])[];
}

type Loop = readonly PipPoint[];

/** Pips in a full rail. */
const GROUP = 5;
/**
 * A rail's pitch, in track spacings: two interlocked rails then form even triangles. A count that does not fit that
 * way closes its rails up, down to the track spacing itself, before its pips shrink.
 */
const PITCHES = [2 / Math.sqrt(3), 1.07, 1];
/**
 * From one band of rails to the next, in pitches beyond the rail itself: about one pip left out, so two fives on one
 * track never read as a line of ten.
 */
const BAND_GAPS = [1, 1.25, 0.85];
/** A rail may start at any of this many places within a pitch (an even number: half of them is the interlock). */
const STEPS = 8;
/** The main pair of tracks may sit off the middle line by these quarters of a track spacing, the nearest first. */
const MIDDLE_SHIFTS = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6];
/** Each smaller pip size tried is this share of the one before. */
const RADIUS_STEP = 0.94;
/** Hundreds of pips are not counted in fives: beyond this the caller's plain filler serves better. */
const LARGEST_COUNT = 200;
/** Grid cells an area is read on: enough to place a pip within a small share of its radius. */
const GRID_CELLS = 60000;
const MIN_CELL = 0.12, MAX_CELL = 1;
/** A stretch of a location's middle line is straight while it stays within this share of the location's width. */
const STRAIGHT_SHARE = 0.3;
/** A stretch shorter than this share of the whole line joins its neighbour. */
const SHORT_STRETCH = 0.22;
/** A stretch is a limb, whose lean its rails follow, if it is this many times longer than wide; else they stand upright. */
const LIMB_ELONGATION = 2;
/** A limb that leans less than this (a tangent) is upright as well. */
const LEAST_LEAN = 0.05;
/** A squat stretch still follows its lean if both its borders lean that way by at least this (a tangent). */
const CLEAR_LEAN = 0.27;
/** An area less than this many times longer than wide has no line to follow: its rails stand upright or lie level. */
const SQUAT = 1.6;
/** Two stretches that turn by less than this (a cosine) are one straight limb, on the line of the longer. */
const STRAIGHT_TURN = Math.cos(25 * Math.PI / 180);

// --- The area -------------------------------------------------------------------------------------------------------

/** A fill area, read once: how far inside it any point lies, and the lines its rails follow. */
export class GroupedPipArea {
    private static readonly cache = new Map<string, GroupedPipArea | null>();

    /** The area of an SVG path (`M L H V C Q Z`); the same path is read only once. */
    public static fromPath(d: string): GroupedPipArea | null {
        let area = this.cache.get(d);
        if (area === undefined) {
            const loops = flattenPath(d);
            area = loops.length > 0 ? new GroupedPipArea(loops) : null;
            if (this.cache.size >= 512) this.cache.delete(this.cache.keys().next().value!);
            this.cache.set(d, area);
        }
        return area;
    }

    private readonly cell: number;
    private readonly columns: number;
    private readonly rows: number;
    private readonly left: number;
    private readonly top: number;
    /** Distance of each cell centre from the nearest cell outside the area, in cells. */
    private readonly depth: Float32Array;
    /** The line the area mirrors itself about, if it does. */
    public readonly axis: number | null;
    public readonly bounds: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
    /** The area's size. */
    private readonly size: number;
    private stretches: readonly Stretch[] | null = null;
    private readonly layouts = new Map<string, GroupedPipLayout | null>();

    private constructor(loops: readonly Loop[]) {
        const xs = loops.flat().map(point => point.x), ys = loops.flat().map(point => point.y);
        const bounds = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
        this.bounds = bounds;
        const width = bounds.x1 - bounds.x0, height = bounds.y1 - bounds.y0;
        this.cell = Math.min(MAX_CELL, Math.max(MIN_CELL, Math.sqrt(width * height / GRID_CELLS)));
        // An even number of columns about the middle, so a mirrored area is sampled as its own mirror image.
        this.columns = 2 * (Math.ceil(width / 2 / this.cell) + 2);
        this.rows = Math.ceil(height / this.cell) + 4;
        this.left = (bounds.x0 + bounds.x1) / 2 - this.columns / 2 * this.cell;
        this.top = bounds.y0 - 2 * this.cell;
        const inside = this.rasterize(loops);
        this.depth = distanceToOutside(inside, this.columns, this.rows);
        let cells = 0, unmatched = 0;
        for (let row = 0; row < this.rows; row++) {
            for (let column = 0; column < this.columns; column++) {
                const here = inside[row * this.columns + column];
                cells += here;
                unmatched += here & (1 - inside[row * this.columns + this.columns - 1 - column]);
            }
        }
        this.axis = cells > 0 && unmatched <= cells * 0.01 ? (bounds.x0 + bounds.x1) / 2 : null;
        this.size = cells * this.cell * this.cell;
    }

    /** Which cell centres lie inside the loops (even-odd). */
    private rasterize(loops: readonly Loop[]): Uint8Array {
        const inside = new Uint8Array(this.columns * this.rows);
        const crossings: number[] = [];
        for (let row = 0; row < this.rows; row++) {
            const y = this.top + (row + 0.5) * this.cell;
            crossings.length = 0;
            for (const loop of loops) {
                for (let index = 0, previous = loop.length - 1; index < loop.length; previous = index++) {
                    const a = loop[index], b = loop[previous];
                    if ((a.y > y) !== (b.y > y)) crossings.push(a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y));
                }
            }
            crossings.sort((first, second) => first - second);
            for (let index = 0; index + 1 < crossings.length; index += 2) {
                const from = Math.max(0, Math.ceil((crossings[index] - this.left) / this.cell - 0.5));
                const to = Math.min(this.columns - 1, Math.floor((crossings[index + 1] - this.left) / this.cell - 0.5));
                for (let column = from; column <= to; column++) inside[row * this.columns + column] = 1;
            }
        }
        return inside;
    }

    /** How far inside the area a point lies; negative outside it. */
    public depthAt(x: number, y: number): number {
        const gx = (x - this.left) / this.cell - 0.5, gy = (y - this.top) / this.cell - 0.5;
        const column = Math.floor(gx), row = Math.floor(gy);
        if (column < 0 || row < 0 || column >= this.columns - 1 || row >= this.rows - 1) return -this.cell;
        const tx = gx - column, ty = gy - row, at = row * this.columns + column;
        const value = (this.depth[at] * (1 - tx) + this.depth[at + 1] * tx) * (1 - ty)
            + (this.depth[at + this.columns] * (1 - tx) + this.depth[at + this.columns + 1] * tx) * ty;
        return (value - 0.5) * this.cell;
    }

    /** The pips of a count, or null if the area cannot hold them in fives at any allowed size. */
    public layout(count: number, options: GroupedPipOptions): GroupedPipLayout | null {
        const pips = Math.floor(count);
        if (!(pips > 0) || pips > LARGEST_COUNT || !(options.radius > 0)) return null;
        const key = `${pips}|${options.radius}|${options.minRadius}|${options.strokeWidthRatio}|${options.gap(1)}`;
        let layout = this.layouts.get(key);
        if (layout === undefined) {
            layout = this.createLayout(pips, options);
            if (this.layouts.size >= 64) this.layouts.delete(this.layouts.keys().next().value!);
            this.layouts.set(key, layout);
        }
        return layout;
    }

    private createLayout(count: number, options: GroupedPipOptions): GroupedPipLayout | null {
        const least = Math.min(options.radius, Math.max(options.minRadius, 0.05));
        // Up to five pips are one rail. Six to nine are a five and the rest, or two even rails if those leave the
        // pips larger (three and three where five and one would not fit at full size).
        const groups = count <= GROUP ? [count] : count < 2 * GROUP ? [GROUP, Math.ceil(count / 2)] : [GROUP];
        let best: GroupedPipLayout | null = null;
        for (const group of groups) {
            for (let radius = options.radius; radius >= least - 1e-9 && !(best && radius <= best.radius + 1e-9); radius *= RADIUS_STEP) {
                // Of the pitches that hold the count at this size, the tidiest layout; the widest pitch of those.
                let tidiest: Filled | null = null;
                for (const pitch of PITCHES) {
                    const filled = this.railsAt(count, group, radius, pitch, options);
                    if (filled && (!tidiest || filled.cost < tidiest.cost)) tidiest = filled;
                }
                if (tidiest) { best = { radius, rails: tidiest.rails }; break; }
            }
        }
        return best;
    }

    private railsAt(count: number, group: number, radius: number, pitch: number, options: GroupedPipOptions): Filled | null {
        const footprint = radius * (1 + options.strokeWidthRatio / 2);
        const spacing = 2 * footprint + options.gap(radius);
        const metrics: Metrics = { group, footprint, spacing, pitch: spacing * pitch };
        // Not even a solid block of pips this size would fit.
        if (count * spacing * metrics.pitch > this.size) return null;
        if (this.axis === null) {
            const parts = this.limbSites(metrics);
            return parts && fillLimb(parts, count, group);
        }
        // On the axis: upright rails in bands in an area taller than wide, rails lying across it in rows in one wider
        // than tall (a head); the other way where that does not hold the count.
        const upright = () => fillAxial(this.uprightBands(metrics), count, group);
        const lying = () => { const rows = this.lyingRows(metrics); return rows && fillRows(rows, count, group); };
        return this.bounds.x1 - this.bounds.x0 > this.bounds.y1 - this.bounds.y0 ? lying() ?? upright() : upright() ?? lying();
    }

    private fits(x: number, y: number, footprint: number): boolean {
        return this.depthAt(x, y) >= footprint;
    }

    /** Whether every pip of a rail fits: `count` pips from a point, `step` apart. */
    private railFits(x: number, y: number, stepX: number, stepY: number, metrics: Metrics): boolean {
        for (let pip = 0; pip < metrics.group; pip++) {
            if (!this.fits(x + stepX * pip, y + stepY * pip, metrics.footprint)) return false;
        }
        return true;
    }

    // --- A location on the axis -------------------------------------------------------------------------------------

    /** Upright rails on tracks mirrored about the axis, in bands from the top. */
    private uprightBands(metrics: Metrics): Site[][] {
        const { spacing, pitch, group } = metrics, axis = this.axis!;
        const reach = Math.floor((this.bounds.x1 - this.bounds.x0) / 2 / spacing);
        const height = this.bounds.y1 - this.bounds.y0;
        let best: { score: number[]; bands: Site[][] } | null = null;
        BAND_GAPS.forEach((gap, choice) => {
            const period = (group + gap) * pitch;
            for (let phase = 0; phase < period; phase += pitch / 8) {
                const bands: Site[][] = [];
                for (let top = this.bounds.y0 + phase; top + (group - 1) * pitch <= this.bounds.y1; top += period) {
                    const band: Site[] = [];
                    for (let track = -reach; track <= reach; track++) {
                        const x = axis + track * spacing, y = top + (Math.abs(track) % 2) * pitch / 2;
                        if (this.railFits(x, y, 0, pitch, metrics)) band.push({ x, y, stepX: 0, stepY: pitch, track });
                    }
                    if (band.length > 0) bands.push(band);
                }
                if (bands.length === 0) continue;
                const capacity = bands.reduce((sum, band) => sum + band.length, 0);
                const first = bands[0][0].y - this.bounds.y0;
                const last = this.bounds.y1 - Math.max(...bands[bands.length - 1].map(site => site.y + (group - 1) * pitch));
                // The most rails; then bands that sit evenly between top and bottom.
                const score = [-capacity, Math.round(Math.abs(first - last) / height * 16), choice];
                if (!best || lexicographic(score, best.score) < 0) best = { score, bands };
            }
        });
        return best ? (best as { bands: Site[][] }).bands : [];
    }

    /** Rails lying across the area in rows, each row centred on the axis. */
    private lyingRows(metrics: Metrics): Rows | null {
        const { spacing, pitch, group } = metrics, axis = this.axis!;
        const period = (group + BAND_GAPS[0]) * pitch;
        // A row of rails end to end, centred on the axis as a whole: each rail's pips, or null if one does not fit.
        const row = (y: number, lengths: readonly number[]): PipPoint[][] | null => {
            const rails = lengths.map((length, index) => {
                const centre = axis + (index - (lengths.length - 1) / 2) * period;
                return Array.from({ length }, (_, pip) => ({ x: centre + (pip - (length - 1) / 2) * pitch, y }));
            });
            return rails.every(rail => rail.every(point => this.fits(point.x, point.y, metrics.footprint))) ? rails : null;
        };
        const most = Math.max(1, Math.floor((this.bounds.x1 - this.bounds.x0) / period) + 1);
        const widest = (y: number): PipPoint[][] | null => {
            for (let rails = most; rails >= 1; rails--) {
                const found = row(y, Array<number>(rails).fill(group));
                if (found) return found;
            }
            return null;
        };
        // Rows a track apart; of the places to start them, the one that holds the most.
        let best: { ys: number[]; capacity: number } | null = null;
        for (let phase = 0; phase < spacing; phase += spacing / 8) {
            const ys: number[] = [];
            let capacity = 0;
            for (let y = this.bounds.y0 + phase; y <= this.bounds.y1; y += spacing) {
                const found = widest(y);
                if (found) { ys.push(y); capacity += found.length; }
            }
            if (capacity > (best?.capacity ?? 0)) best = { ys, capacity };
        }
        return best ? { ys: best.ys, widest, row } : null;
    }

    // --- Any other location -----------------------------------------------------------------------------------------

    /** The straight stretches of the area's middle line, from its upper end. */
    private middleLine(): readonly Stretch[] {
        return this.stretches ??= this.createMiddleLine();
    }

    /**
     * The middle line of an area that is not its own mirror image, as straight stretches from its upper end: the middle
     * of the area across its long direction, cut where it bends by more than a share of the area's width.
     */
    private createMiddleLine(): Stretch[] {
        const { columns, rows, left, top, cell, depth } = this;
        // The long direction: the principal axis of the cells inside, pointing down (or right, if it lies flat).
        let cells = 0, sumX = 0, sumY = 0, sumXX = 0, sumYY = 0, sumXY = 0;
        for (let row = 0; row < rows; row++) {
            for (let column = 0; column < columns; column++) {
                if (depth[row * columns + column] <= 0) continue;
                const x = left + (column + 0.5) * cell, y = top + (row + 0.5) * cell;
                cells++; sumX += x; sumY += y; sumXX += x * x; sumYY += y * y; sumXY += x * y;
            }
        }
        const base = { x: sumX / cells, y: sumY / cells };
        const varX = sumXX / cells - base.x * base.x, varY = sumYY / cells - base.y * base.y, varXY = sumXY / cells - base.x * base.y;
        const reach = Math.hypot(this.bounds.x1 - this.bounds.x0, this.bounds.y1 - this.bounds.y0);
        const spread = Math.hypot((varX - varY) / 2, varXY);
        if ((varX + varY) / 2 + spread < SQUAT * SQUAT * ((varX + varY) / 2 - spread)) {
            const along = this.bounds.y1 - this.bounds.y0 >= 0.8 * (this.bounds.x1 - this.bounds.x0) ? { x: 0, y: 1 } : { x: 1, y: 0 };
            return [{ origin: base, along, across: { x: -along.y, y: along.x }, start: -reach, end: reach, halfWidth: reach / 2,
                base, spine: along, from: -reach, to: reach }];
        }
        const angle = 0.5 * Math.atan2(2 * varXY, varX - varY);
        let spine = { x: Math.cos(angle), y: Math.sin(angle) };
        if (spine.y < -1e-9 || (Math.abs(spine.y) <= 1e-9 && spine.x < 0)) spine = { x: -spine.x, y: -spine.y };
        const side = { x: -spine.y, y: spine.x };
        // The area's middle and width at stations along that direction.
        const extent = Math.hypot(this.bounds.x1 - this.bounds.x0, this.bounds.y1 - this.bounds.y0);
        const step = cell * 2, stations: { s: number; middle: number; width: number }[] = [];
        for (let s = -extent; s <= extent; s += step) {
            let from = NaN, widest = 0, middle = 0;
            for (let t = -extent; t <= extent + step; t += cell) {
                const inside = t <= extent && this.depthAt(base.x + spine.x * s + side.x * t, base.y + spine.y * s + side.y * t) > 0;
                if (inside && Number.isNaN(from)) from = t;
                if (!inside && !Number.isNaN(from)) {
                    if (t - from > widest) { widest = t - from; middle = (from + t - cell) / 2; }
                    from = NaN;
                }
            }
            if (widest > 0) stations.push({ s, middle, width: widest });
        }
        if (stations.length < 2) return [];
        const widths = stations.map(station => station.width).sort((a, b) => a - b);
        const tolerance = widths[widths.length >> 1] * STRAIGHT_SHARE;
        // Cut where the line strays furthest from the chord, as long as it strays too far.
        const cuts = [0, stations.length - 1];
        for (let changed = true; changed;) {
            changed = false;
            for (let index = 0; index + 1 < cuts.length; index++) {
                const a = stations[cuts[index]], b = stations[cuts[index + 1]];
                let worst = 0, at = -1;
                for (let k = cuts[index] + 1; k < cuts[index + 1]; k++) {
                    const chord = a.middle + (b.middle - a.middle) * (stations[k].s - a.s) / (b.s - a.s);
                    const stray = Math.abs(stations[k].middle - chord);
                    if (stray > worst) { worst = stray; at = k; }
                }
                if (worst > tolerance) { cuts.splice(index + 1, 0, at); changed = true; break; }
            }
        }
        // A short stretch joins a neighbour: the cut that leaves the shortest stretch goes, while one is too short.
        const length = stations[stations.length - 1].s - stations[0].s;
        for (;;) {
            let shortest = Infinity, drop = -1;
            for (let index = 0; index + 1 < cuts.length; index++) {
                const span = stations[cuts[index + 1]].s - stations[cuts[index]].s;
                if (span < shortest && cuts.length > 2) { shortest = span; drop = index === 0 ? 1 : index + 1 === cuts.length - 1 ? index : (stations[cuts[index]].s - stations[cuts[index - 1]].s < stations[cuts[index + 2]].s - stations[cuts[index + 1]].s ? index : index + 1); }
            }
            if (drop < 0 || shortest >= length * SHORT_STRETCH) break;
            cuts.splice(drop, 1);
        }
        const stretches: Stretch[] = cuts.slice(0, -1).map((cut, index) => {
            const part = stations.slice(cut, cuts[index + 1] + 1);
            const n = part.length;
            const partWidths = part.map(p => p.width).sort((a, b) => a - b);
            // The stretch's own line: least squares through its stations, without the ends where it tapers off.
            const body = part.filter(p => p.width >= partWidths[n >> 1] * 0.85);
            const meanS = body.reduce((sum, p) => sum + p.s, 0) / body.length, meanM = body.reduce((sum, p) => sum + p.middle, 0) / body.length;
            const slope = body.reduce((sum, p) => sum + (p.s - meanS) * (p.middle - meanM), 0) / (body.reduce((sum, p) => sum + (p.s - meanS) ** 2, 0) || 1);
            const norm = Math.hypot(1, slope);
            let along = { x: (spine.x + side.x * slope) / norm, y: (spine.y + side.y * slope) / norm };
            const elongation = (part[n - 1].s - part[0].s) * norm / partWidths[n >> 1];
            // Only a limb gives its rails a lean: a stretch much longer than wide, or one whose two borders both lean
            // clearly the same way (a thigh). A squat stretch, or one that barely leans, has them upright or level.
            const upright = Math.abs(along.y) >= Math.abs(along.x) ? { x: 0, y: 1 } : { x: 1, y: 0 };
            const leanOf = (direction: PipPoint) => (direction.x * upright.y - direction.y * upright.x) / (direction.x * upright.x + direction.y * upright.y);
            const borders = [-1, 1].map(edge => {
                const mean = meanM + edge * body.reduce((sum, p) => sum + p.width, 0) / body.length / 2;
                const rise = body.reduce((sum, p) => sum + (p.s - meanS) * (p.middle + edge * p.width / 2 - mean), 0)
                    / (body.reduce((sum, p) => sum + (p.s - meanS) ** 2, 0) || 1);
                return leanOf({ x: spine.x + side.x * rise, y: spine.y + side.y * rise });
            });
            const clear = Math.sign(borders[0]) === Math.sign(borders[1]) && Math.min(Math.abs(borders[0]), Math.abs(borders[1])) >= CLEAR_LEAN;
            if (Math.abs(leanOf(along)) < LEAST_LEAN || (elongation < LIMB_ELONGATION && !clear)) along = upright;
            const origin = { x: base.x + spine.x * meanS + side.x * meanM, y: base.y + spine.y * meanS + side.y * meanM };
            return {
                origin, along, across: { x: -along.y, y: along.x },
                start: -reach, end: reach,
                halfWidth: Math.max(...part.map(p => p.width)) / 2,
                base, spine, from: part[0].s, to: part[n - 1].s,
            };
        });
        for (let index = 0; index + 1 < stretches.length;) {
            const first = stretches[index], second = stretches[index + 1];
            if (first.along.x * second.along.x + first.along.y * second.along.y < STRAIGHT_TURN) { index++; continue; }
            const longer = first.to - first.from >= second.to - second.from ? first : second;
            stretches.splice(index, 2, { ...longer, halfWidth: Math.max(first.halfWidth, second.halfWidth), from: first.from, to: second.to });
        }
        return stretches;
    }

    private limbSites(metrics: Metrics): Site[][] | null {
        const stretches = this.middleLine();
        const parts = stretches.map((stretch, index) => this.stretchSites(stretch, metrics,
            index > 0 ? stretch.from : -Infinity, index < stretches.length - 1 ? stretch.to : Infinity));
        return parts.some(part => part.length > 0) ? parts : null;
    }

    /**
     * The rails of one stretch: tracks parallel to it, a main pair astride its middle and further ones beside;
     * bands from its upper end. `from` and `to` bound it where it meets another stretch.
     */
    private stretchSites(stretch: Stretch, metrics: Metrics, from: number, to: number): Site[] {
        const { spacing, pitch, group } = metrics;
        const { along, across, origin } = stretch;
        const reach = Math.ceil(stretch.halfWidth / spacing) + 1;
        // A rail keeps half a track clear of the line where its stretch meets the next.
        const owned = (x: number, y: number) => {
            const station = (x - stretch.base.x) * stretch.spine.x + (y - stretch.base.y) * stretch.spine.y;
            return station >= from + spacing / 2 && station <= to - spacing / 2;
        };
        // Along the stretch a pip may sit at any eighth of a pitch: which of those places hold one, track by track.
        const step = pitch / STEPS, places = Math.floor((stretch.end - stretch.start) / step) + 1;
        const point = (u: number, place: number): PipPoint => {
            const v = stretch.start + place * step;
            return { x: origin.x + across.x * u + along.x * v, y: origin.y + across.y * u + along.y * v };
        };
        let best: { score: number[]; sites: Site[] } | null = null;
        for (const shift of MIDDLE_SHIFTS) {
            const middle = shift * spacing / 4;
            const tracks = new Map<number, Uint8Array>();
            for (let track = -reach; track <= reach + 1; track++) {
                const free = new Uint8Array(places), u = middle + (track - 0.5) * spacing;
                let any = 0;
                for (let place = 0; place < places; place++) {
                    const { x, y } = point(u, place);
                    any |= free[place] = Number(owned(x, y) && this.fits(x, y, metrics.footprint));
                }
                if (any) tracks.set(track, free);
            }
            BAND_GAPS.forEach((gap, choice) => {
                const period = Math.round((group + gap) * STEPS);
                for (let phase = 0; phase < period; phase++) {
                    const sites: Site[] = [];
                    let pairs = 0, main = 0;
                    for (let start = phase, band = 0; start + (group - 1) * STEPS < places; start += period, band++) {
                        let both = 0;
                        for (const [track, free] of tracks) {
                            const first = start + (Math.abs(track) % 2) * STEPS / 2;
                            let fits = first + (group - 1) * STEPS < places;
                            for (let pip = 0; fits && pip < group; pip++) fits = free[first + pip * STEPS] === 1;
                            if (!fits) continue;
                            const from = point(middle + (track - 0.5) * spacing, first);
                            sites.push({ ...from, stepX: along.x * pitch, stepY: along.y * pitch, track, band });
                            if (track === 0 || track === 1) { main++; both++; }
                        }
                        if (both === 2) pairs++;
                    }
                    if (sites.length === 0) continue;
                    // The most whole pairs on the main run; then its rails, all rails, the pair nearest the middle, the
                    // run from the top.
                    const score = [-pairs, -main, -sites.length, Math.abs(shift), sites[0].band!, choice, phase];
                    if (!best || lexicographic(score, best.score) < 0) best = { score, sites };
                }
            });
        }
        return best ? (best as { sites: Site[] }).sites : [];
    }
}

interface Metrics {
    readonly group: number;
    /** A pip's radius with the outer half of its outline. */
    readonly footprint: number;
    /** From one track to the next. */
    readonly spacing: number;
    /** From one pip of a rail to the next. */
    readonly pitch: number;
}

/** The rails of a count, in the order they fill, and how untidy the layout is: a count prefers the tidiest it fits. */
interface Filled {
    readonly rails: PipPoint[][];
    readonly cost: number;
}

/** A place for one rail: its first pip and the step to the next. */
interface Site {
    readonly x: number;
    readonly y: number;
    readonly stepX: number;
    readonly stepY: number;
    /** Tracks count from the axis (0 on it) or from the main pair (0 and 1). */
    readonly track: number;
    readonly band?: number;
}

/** Rows of lying rails: the rows from the top, the most full rails a row holds, and a row of rails of given lengths. */
interface Rows {
    readonly ys: readonly number[];
    readonly widest: (y: number) => PipPoint[][] | null;
    readonly row: (y: number, lengths: readonly number[]) => PipPoint[][] | null;
}

/** A straight stretch of a middle line, with the frame its rails are laid out in. */
interface Stretch {
    /** A point on the stretch's line, and the directions along and across it. */
    readonly origin: PipPoint;
    readonly along: PipPoint;
    readonly across: PipPoint;
    /** Where the stretch runs from and to along its own line, and half its width. */
    readonly start: number;
    readonly end: number;
    readonly halfWidth: number;
    /** The whole area's long direction and a point on it: where the stretch meets its neighbours along that. */
    readonly base: PipPoint;
    readonly spine: PipPoint;
    readonly from: number;
    readonly to: number;
}

// --- Filling --------------------------------------------------------------------------------------------------------

const railOf = (site: Site, pips: number): PipPoint[] =>
    Array.from({ length: pips }, (_, pip) => ({ x: site.x + site.stepX * pip, y: site.y + site.stepY * pip }));

/**
 * Band by band from the top. A light count takes every other track, a lane apart. The band it fills only in part
 * stays its own mirror image: whole pairs from the axis outward and the rest as a short rail on the axis (5 1 5);
 * or, where that does not come out, shared evenly by the next pair out (3 and 3, or 2 5 2).
 */
function fillAxial(bands: Site[][], count: number, group: number): Filled | null {
    const lanes = bands.map(band => band.filter(site => site.track % 2 === 0));
    const capacity = (some: Site[][]) => some.reduce((sum, band) => sum + band.length, 0) * group;
    const used = capacity(lanes) >= count ? lanes : bands;
    if (capacity(used) < count) return null;
    const rails: PipPoint[][] = [];
    let remaining = count;
    for (const band of used) {
        if (remaining <= 0) break;
        const filled = remaining >= band.length * group ? band.map(site => railOf(site, group)) : partBand(band, remaining, group);
        rails.push(...filled);
        remaining -= filled.reduce((sum, rail) => sum + rail.length, 0);
    }
    return { rails, cost: used === lanes ? 0 : 1 };
}

/** The rails of a band that holds only `count` pips, the short ones last. */
function partBand(band: Site[], count: number, group: number): PipPoint[][] {
    const onAxis = band.find(site => site.track === 0);
    const pairs = [...new Set(band.map(site => Math.abs(site.track)))].filter(track => track > 0).sort((a, b) => a - b)
        .map(track => band.filter(site => Math.abs(site.track) === track)).filter(pair => pair.length === 2);
    let best: { rails: number; short: number; filled: PipPoint[][] } | null = null;
    const offer = (rails: number, short: number, filled: () => PipPoint[][]) => {
        if (!best || rails < best.rails || (rails === best.rails && short < best.short)) best = { rails, short, filled: filled() };
    };
    for (let whole = 0; whole <= pairs.length; whole++) {
        const inner = pairs.slice(0, whole).flat().map(site => railOf(site, group));
        // Whole pairs and the rest on the axis.
        const rest = count - 2 * group * whole;
        if (onAxis && rest >= 1 && rest <= group) offer(2 * whole + 1, rest < group ? 1 : 0, () => [...inner, railOf(onAxis, rest)]);
        // Whole pairs, the rail on the axis whole as well or left free, and the rest shared by the next pair out.
        for (const middle of onAxis ? [onAxis, null] : [null]) {
            const shared = (rest - (middle ? group : 0)) / 2;
            if (whole >= pairs.length || shared < 1 || shared > group || !Number.isInteger(shared)) continue;
            offer(2 * whole + (middle ? 1 : 0) + 2, shared < group ? 2 : 0,
                () => [...inner, ...(middle ? [railOf(middle, group)] : []), ...pairs[whole].map(site => railOf(site, shared))]);
        }
    }
    if (best) return (best as { filled: PipPoint[][] }).filled;
    // No mirrored way (an odd count and no rail on the axis): from the axis outward, the last rail short.
    const order = [...band].sort((a, b) => Math.abs(a.track) - Math.abs(b.track) || a.track - b.track);
    return order.slice(0, Math.ceil(count / group)).map((site, index) => railOf(site, Math.min(group, count - index * group)));
}

/**
 * Rows from the top, each as many rails end to end as it holds, centred on the axis. What is left at the end stays
 * centred too: a short rail sits between an even number of full ones, or alone in the row below an odd number.
 */
function fillRows(sites: Rows, count: number, group: number): Filled | null {
    const rails: PipPoint[][] = [];
    let remaining = count;
    for (const y of sites.ys) {
        if (remaining <= 0) break;
        const full = sites.widest(y)!;
        if (remaining >= full.length * group) {
            rails.push(...full);
            remaining -= full.length * group;
            continue;
        }
        const whole = Math.floor(remaining / group), short = remaining % group;
        const below = whole % 2 === 1 && short > 0 && y !== sites.ys[sites.ys.length - 1];
        const lengths = Array<number>(whole).fill(group);
        if (short > 0 && !below) lengths.splice(whole % 2 === 0 ? whole / 2 : whole, 0, short);
        const last = sites.row(y, lengths);
        if (!last) return null;
        // The short rail fills last.
        rails.push(...last.filter(rail => rail.length === group), ...last.filter(rail => rail.length < group));
        remaining = below ? short : 0;
    }
    return remaining <= 0 ? { rails, cost: 0 } : null;
}

/**
 * The main pair of every stretch first, from the top; then, if those cannot hold the count, further whole pairs a
 * lane from them; and only if those cannot either, every track, the nearest first. The tidiest layout is whole
 * pairs down the main run; a lone rail on that run is tidier than one beside it.
 */
function fillLimb(parts: Site[][], count: number, group: number): Filled | null {
    const main = (site: Site) => site.track === 0 || site.track === 1;
    // Pairs keep one track free between them: tracks 0 and 1, 3 and 4, -3 and -2, and so on.
    const slot = (site: Site) => ((site.track % 3) + 3) % 3;
    const partnered = (part: Site[], site: Site) => slot(site) !== 2
        && part.some(other => other.band === site.band && other.track === site.track + (slot(site) === 0 ? 1 : -1));
    const order = (sites: Site[], rank: (site: Site) => number) =>
        sites.sort((a, b) => rank(a) - rank(b) || a.band! - b.band! || a.track - b.track);
    const pairRank = (site: Site) => Math.abs(Math.floor(site.track / 3));
    const trackRank = (site: Site) => Math.abs(site.track - 0.5);
    const mains = parts.flatMap(part => order(part.filter(main), () => 0));
    const choices = [
        mains,
        [...mains, ...parts.flatMap(part => order(part.filter(site => !main(site) && partnered(part, site)), pairRank))],
        [...mains, ...parts.flatMap(part => order(part.filter(site => !main(site)), trackRank))],
    ];
    const chosen = choices.find(sites => sites.length * group >= count);
    if (!chosen) return null;
    const used = chosen.slice(0, Math.ceil(count / group));
    const paired = (site: Site) => used.some(other => other !== site && other.band === site.band && main(other)
        && parts.some(part => part.includes(site) && part.includes(other)));
    const cost = used.reduce((sum, site) => sum + (!main(site) ? 2 : paired(site) ? 0 : 1), 0);
    return { rails: used.map((site, index) => railOf(site, Math.min(group, count - index * group))), cost };
}

// --- Geometry -------------------------------------------------------------------------------------------------------

function lexicographic(first: readonly number[], second: readonly number[]): number {
    for (let index = 0; index < first.length; index++) {
        if (first[index] !== second[index]) return first[index] - second[index];
    }
    return 0;
}

/** Flattens an SVG path (`M L H V C Q Z`, absolute or relative) into closed loops. */
export function flattenPath(d: string, curveSteps = 12): PipPoint[][] {
    const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
    const loops: PipPoint[][] = [];
    let loop: PipPoint[] = [], x = 0, y = 0, startX = 0, startY = 0, command = '', index = 0;
    const number = () => Number(tokens[index++]);
    const push = (nextX: number, nextY: number) => { x = nextX; y = nextY; loop.push({ x, y }); };
    const close = () => { if (loop.length > 2) loops.push(loop); loop = []; };
    while (index < tokens.length) {
        if (/[a-zA-Z]/.test(tokens[index])) command = tokens[index++];
        const relative = command === command.toLowerCase(), ox = relative ? x : 0, oy = relative ? y : 0;
        switch (command.toUpperCase()) {
            case 'M':
                close();
                push(ox + number(), oy + number());
                startX = x; startY = y;
                command = relative ? 'l' : 'L';
                break;
            case 'L': push(ox + number(), oy + number()); break;
            case 'H': push(ox + number(), y); break;
            case 'V': push(x, oy + number()); break;
            case 'C': case 'Q': {
                const cubic = command.toUpperCase() === 'C', x0 = x, y0 = y;
                const x1 = ox + number(), y1 = oy + number();
                const x2 = cubic ? ox + number() : x1, y2 = cubic ? oy + number() : y1;
                const x3 = ox + number(), y3 = oy + number();
                for (let step = 1; step <= curveSteps; step++) {
                    const t = step / curveSteps, u = 1 - t;
                    if (cubic) {
                        push(u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
                            u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3);
                    } else {
                        push(u * u * x0 + 2 * u * t * x1 + t * t * x3, u * u * y0 + 2 * u * t * y1 + t * t * y3);
                    }
                }
                break;
            }
            case 'Z': x = startX; y = startY; break;
            default: return [];
        }
    }
    close();
    return loops;
}

/** For every cell inside (1), its distance in cells from the nearest cell outside (0); zero outside. */
function distanceToOutside(inside: Uint8Array, columns: number, rows: number): Float32Array {
    const far = 1e12, size = Math.max(columns, rows);
    const squared = new Float64Array(columns * rows);
    const line = new Float64Array(size), result = new Float64Array(size);
    const vertex = new Int32Array(size), bound = new Float64Array(size + 1);
    // One pass of the squared distance transform along a line of `length` cells.
    const pass = (length: number) => {
        let last = 0;
        vertex[0] = 0; bound[0] = -far; bound[1] = far;
        for (let q = 1; q < length; q++) {
            let s: number;
            do {
                const p = vertex[last];
                s = (line[q] + q * q - line[p] - p * p) / (2 * q - 2 * p);
            } while (s <= bound[last] && --last >= 0);
            last++;
            vertex[last] = q; bound[last] = s; bound[last + 1] = far;
        }
        for (let q = 0, k = 0; q < length; q++) {
            while (bound[k + 1] < q) k++;
            const p = vertex[k];
            result[q] = (q - p) * (q - p) + line[p];
        }
    };
    for (let column = 0; column < columns; column++) {
        for (let row = 0; row < rows; row++) line[row] = inside[row * columns + column] ? far : 0;
        pass(rows);
        for (let row = 0; row < rows; row++) squared[row * columns + column] = result[row];
    }
    const depth = new Float32Array(columns * rows);
    for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) line[column] = squared[row * columns + column];
        pass(columns);
        for (let column = 0; column < columns; column++) depth[row * columns + column] = Math.sqrt(result[column]);
    }
    return depth;
}
