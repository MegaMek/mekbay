// Regenerates the pip areas of public/images/paperdolls: the blue data-fill outlines the pip layouts fill.
//
//   node scripts/paperdolls/masks.mjs                (once, and after artwork changes: needs playwright-core)
//   node scripts/paperdolls/build.mjs [outDir] [file ...]
//
// Writes <outDir>/<file>, the same on a white ground in <outDir>/preview, and report.txt; outDir defaults to
// tmp/paperdolls/out. Copy the results over public/images/paperdolls when happy, then run areas.mjs and arms.mjs.
//
// The outlines come from the MegaMekLab row rectangles, stretched out to the location outlines sampled by
// masks.mjs and trimmed by them, so every shape follows the drawn border at an even distance. The converted
// files no longer contain the rows; they are read from the last commit that had them (ROWS_COMMIT), or from
// scripts/paperdolls/sources where the artwork was edited since (ProtoMeks: the outlines of the current
// MegaMekLab templates, internal structure in an enclosed sub-area of each location).
// The bipeds (their areas are areas.mjs's and hand-made), the capital-ship grids (jumpship, warship,
// spacestation) and the damage-transfer images are left alone.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {
  ancestorMatrix, applyMatrix, elements, loopsBounds, loopsToPath, multiply, parseTransform, rectUnionLoops, round,
  erodeRects, fitToFree, insideLoops, signedArea, simplifyLoop, smoothStairs, splitSections,
} from './geom.mjs';

const { parseDocument } = createRequire(import.meta.url)('htmlparser2');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = 'public/images/paperdolls';
const ROWS_COMMIT = 'd1fd0cccc';
const MASKS = path.join(ROOT, 'tmp/paperdolls/masks');
/** Row-bearing sources whose artwork was edited after the conversion; they replace the pinned commit's. */
const SOURCES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sources');
const [outDir = path.join(ROOT, 'tmp/paperdolls/out'), ...only] = process.argv.slice(2);
const SKIP = /transfer|^biped-|^jumpship|^warship|^spacestation/;

/** Artwork the authored rows run underneath, in the coordinates of the pip group (measured in the browser). */
const OBSTACLES = {
  // The structural integrity box sits on the last nose rows of the conventional fighter.
  'fighter-conventional.svg|armor|NOS': { x0: 105.44, x1: 172.52, y0: 170.86, y1: 224.25 },
};

/**
 * Share of a row height the merged fill outlines keep clear of their authored rows, which run up to the border,
 * so a pip never sits against the drawn outline.
 */
const FILL_CLEARANCE = 0.25;
/** Share of a row height below which a part of a shape is too narrow for a pip and is left out. */
const MIN_WIDTH = 0.7;

const indentOf = (source, index) => {
  const lineStart = source.lastIndexOf('\n', index - 1) + 1;
  return /^[ \t]*/.exec(source.slice(lineStart, index))[0];
};

/** Without mirrored pairs the widest location (a torso, the legs) marks the diagram's axis: an off-centre gun does not. */
function middleOfWidest(bounds) {
  const widest = bounds.reduce((top, item) => (!top || item.x1 - item.x0 > top.x1 - top.x0 ? item : top), null);
  return widest ? (widest.x0 + widest.x1) / 2 : 0;
}

function mirrorOf(first, second, tolerance = 0.3) {
  const a = loopsBounds(first), b = loopsBounds(second);
  const axis = (a.x0 + a.x1 + b.x0 + b.x1) / 4;
  if (Math.abs((a.x0 + a.x1) / 2 - axis) < 1) return null;
  const pointsA = first.flat(), pointsB = second.flat();
  if (pointsA.length !== pointsB.length) return null;
  const matches = pointsA.every(([x, y]) => pointsB.some(([bx, by]) => Math.hypot(2 * axis - x - bx, y - by) <= tolerance));
  return matches ? axis : null;
}

/** Whether the mask shows a location, free of artwork, at a point of the diagram. */
function maskReader(mask, key) {
  const index = mask.keys.indexOf(key);
  if (index < 0) return null;
  const code = String.fromCharCode(48 + index + 1);
  return ([x, y]) => {
    const px = Math.floor((x - mask.viewBox[0]) * mask.scale), py = Math.floor((y - mask.viewBox[1]) * mask.scale);
    return py >= 0 && py < mask.height && px >= 0 && px < mask.width && mask.rows[py][px] === code;
  };
}

/**
 * The authored rows stop short of much of their location (a strip in a wide box, stair steps in a
 * corner). Each row runs out sideways to the location's outline, and the top and bottom rows take up
 * to a row of free height, so fill areas use the room the artwork gives.
 * Mirrored locations stretch as one: the left one against both outlines, the right one as its mirror;
 * a location on the axis only where both of its halves are free.
 */
function stretchRows(file, entries, mask) {
  const plain = (entry) => entry.frames.get('')?.rects ?? [];
  const outlineOf = (entry) => (plain(entry).length ? rectUnionLoops(plain(entry)) : null);
  const reader = (entry, matrix) => {
    const read = maskReader(mask, `${entry.type}:${entry.location}`);
    if (!read) console.error(`${file}: no outline sampled for ${entry.type} ${entry.location}`);
    return read ? (x, y) => read(applyMatrix(matrix, [x, y])) : null;
  };
  // Rows the sampled outline does not cover at all stay as authored.
  const stretch = (rects, rowHeight, free) => {
    const authored = rects.map((rect) => ({ ...rect }));
    fitRows(rects, rowHeight, free);
    if (rects.length === 0) {
      console.error(`${file}: rows left as authored, the sampled outline does not cover them`);
      rects.push(...authored);
      return false;
    }
    return true;
  };
  const fitRows = (rects, rowHeight, free) => {
    const step = rowHeight / 8;
    const freeColumn = (x, rect) => [0.2, 0.5, 0.8].every((share) => free(x, rect.y0 + (rect.y1 - rect.y0) * share));
    const freeRow = (y, rect) => {
      for (let x = rect.x0 + step / 2; x < rect.x1; x += step) if (!free(x, y)) return false;
      return true;
    };
    // An edge whose middle lies over the outline first draws back onto free ground; then it runs
    // outward while its whole length stays free. With a limited reach the edge only moves if the
    // outline is that near: open room beyond the rows was left free on purpose (the sheet prints a
    // label there).
    const settle = (value, outward, reach, isFree, middleFree) => {
      let edge = value;
      for (let back = 0; !middleFree(edge - outward * step / 2); back += step) {
        if (back >= rowHeight) return value;
        edge -= outward * step;
      }
      const drawnBack = edge;
      for (let out = 0; isFree(edge + outward * step / 2); out += step) {
        if (out + step > reach + 1e-6) return round(drawnBack);
        edge += outward * step;
      }
      return round(edge);
    };
    const rows = new Map();
    for (const rect of rects) {
      const key = `${round(rect.y0)}|${round(rect.y1)}`;
      if (!rows.has(key)) rows.set(key, []);
      rows.get(key).push(rect);
    }
    for (const row of rows.values()) {
      row.sort((a, b) => a.x0 - b.x0);
      // A gap inside a row closes only if nothing is drawn in it.
      for (let index = 0; index + 1 < row.length; index++) {
        if (row[index].fixed === 'x1') continue;
        let clear = true;
        for (let x = row[index].x1 + step / 2; x < row[index + 1].x0 && clear; x += step) clear = freeColumn(x, row[index]);
        if (clear) row[index].x1 = row[index + 1].x0;
      }
      // A row keeps the stretches whose middle is free: it ends where it hangs over the outline, and
      // artwork lying across it (a head over a torso) cuts it in two.
      const kept = [];
      for (const rect of row) {
        const y = (rect.y0 + rect.y1) / 2;
        let start = null;
        for (let x = rect.x0; ; x += step) {
          const inside = x < rect.x1 - 1e-9 && free(Math.min(x + step / 2, (x + rect.x1) / 2), y);
          if (inside && start === null) start = x;
          if (!inside && start !== null) {
            const end = Math.min(x, rect.x1);
            if (end - start >= rowHeight / 2) kept.push({ ...rect, x0: round(start), x1: round(end) });
            start = null;
          }
          if (x >= rect.x1) break;
        }
        rect.x1 = rect.x0; // replaced by its stretches
      }
      // Every end runs on to the outline while the whole row height stays free.
      for (const rect of kept) {
        while (rect.fixed !== 'x0' && freeColumn(rect.x0 - step / 2, rect)) rect.x0 = round(rect.x0 - step);
        while (rect.fixed !== 'x1' && freeColumn(rect.x1 + step / 2, rect)) rect.x1 = round(rect.x1 + step);
      }
      rects.push(...kept);
    }
    for (let index = rects.length - 1; index >= 0; index--) {
      if (rects[index].x1 - rects[index].x0 <= 1e-6) rects.splice(index, 1);
    }
    const covered = (rect, y) => rects.some((other) => other !== rect && Math.abs(y - (y === rect.y0 ? other.y1 : other.y0)) < 0.01
      && Math.min(rect.x1, other.x1) - Math.max(rect.x0, other.x0) > 1e-6);
    for (const rect of rects) {
      const middle = (y) => free((rect.x0 + rect.x1) / 2, y);
      if (!covered(rect, rect.y0)) rect.y0 = settle(rect.y0, -1, rowHeight, (y) => freeRow(y, rect), middle);
      if (!covered(rect, rect.y1)) rect.y1 = settle(rect.y1, 1, rowHeight, (y) => freeRow(y, rect), middle);
    }
    for (let index = rects.length - 1; index >= 0; index--) {
      if (rects[index].y1 - rects[index].y0 <= 1e-6) rects.splice(index, 1);
    }
  };
  const toRoot = (entry) => ancestorMatrix([...entry.profiles][0]);
  const done = new Set();
  for (const type of ['armor', 'structure']) {
    const group = entries.filter((entry) => entry.type === type);
    const pairs = [];
    for (const left of group) {
      for (const right of group) {
        if (left === right || done.has(left) || done.has(right)) continue;
        const a = outlineOf(left), b = outlineOf(right);
        const axis = a && b && left.frames.size === 1 && right.frames.size === 1 ? mirrorOf(a, b, 0.6) : null;
        if (axis === null || loopsBounds(a).x0 > loopsBounds(b).x0) continue;
        pairs.push({ left, right, axis });
        done.add(left).add(right);
      }
    }
    const bounds = group.map(outlineOf).filter(Boolean).map(loopsBounds);
    const axis = pairs.length ? pairs.reduce((sum, pair) => sum + pair.axis, 0) / pairs.length : middleOfWidest(bounds);
    // Limbs authored a little differently on each side, or in turned rows, still mirror: the left
    // one's rows serve both.
    const only = (entry) => (entry.frames.size === 1 ? [...entry.frames.values()][0] : null);
    const parentBounds = (frame) => loopsBounds([frame.rects.flatMap((rect) =>
      [[rect.x0, rect.y0], [rect.x1, rect.y0], [rect.x1, rect.y1], [rect.x0, rect.y1]]
        .map((point) => (frame.matrix ? applyMatrix(frame.matrix, point) : point)))]);
    for (const left of group) {
      for (const right of group) {
        if (left === right || done.has(left) || done.has(right) || !only(left)?.rects.length || !only(right)?.rects.length) continue;
        const a = parentBounds(only(left)), b = parentBounds(only(right)), slack = left.rowHeight;
        if ((a.x0 + a.x1) / 2 > axis - slack || Math.abs(a.x0 - (2 * axis - b.x1)) > slack || Math.abs(a.x1 - (2 * axis - b.x0)) > slack
          || Math.abs(a.y0 - b.y0) > slack || Math.abs(a.y1 - b.y1) > slack) continue;
        // Their own middle, which the artwork may place a little off the diagram's.
        pairs.push({ left, right, axis: (a.x0 + a.x1 + b.x0 + b.x1) / 4 });
        done.add(left).add(right);
      }
    }
    for (const { left, right, axis: pairAxis } of pairs) {
      const readLeft = maskReader(mask, `${left.type}:${left.location}`), readRight = maskReader(mask, `${right.type}:${right.location}`);
      if (!readLeft || !readRight) {
        console.error(`${file}: no outline sampled for ${left.type} ${left.location} or ${right.location}`);
        continue;
      }
      const frame = only(left), rootLeft = toRoot(left), rootRight = toRoot(right);
      frame.free = (x, y) => {
        const [px, py] = frame.matrix ? applyMatrix(frame.matrix, [x, y]) : [x, y];
        return readLeft(applyMatrix(rootLeft, [px, py])) && readRight(applyMatrix(rootRight, [2 * pairAxis - px, py]));
      };
      if (!stretch(frame.rects, left.rowHeight, frame.free)) delete frame.free;
      right.mirrorOf = { entry: left, axis: pairAxis };
      right.frames = frame.matrix
        ? new Map([['mirrored', { matrix: multiply([-1, 0, 0, 1, 2 * pairAxis, 0], frame.matrix), rects: frame.rects.map((rect) => ({ ...rect })) }]])
        : new Map([['', { matrix: null, rects: frame.rects.map((rect) => ({ ...rect, x0: round(2 * pairAxis - rect.x1), x1: round(2 * pairAxis - rect.x0) })) }]]);
    }
    for (const entry of group) {
      if (done.has(entry)) continue;
      for (const [name, frame] of entry.frames) {
        const free = reader(entry, name === '' ? toRoot(entry) : multiply(toRoot(entry), frame.matrix));
        if (!free) continue;
        const outline = name === '' ? loopsBounds(rectUnionLoops(frame.rects)) : null;
        const onAxis = outline && Math.abs((outline.x0 + outline.x1) / 2 - axis) <= entry.rowHeight;
        frame.free = onAxis ? (x, y) => free(x, y) && free(2 * axis - x, y) : free;
        if (!stretch(frame.rects, entry.rowHeight, frame.free)) delete frame.free;
      }
    }
  }
}

/** The fill areas of each location, from its authored rows. */
function collectLocations(file, document, mask) {
  const locations = [];
  const all = elements(document);
  const byKey = new Map();
  const profiles = all.filter((node) => node.name === 'g' && /(^|\s)paperdoll-pip-profile(\s|$)/.test(node.attribs.class ?? ''));
  for (const profile of profiles) {
    for (const rect of elements(profile)) {
      if (rect.name !== 'rect') continue;
      const type = rect.attribs['data-fill'];
      if (type !== 'armor' && type !== 'structure') throw new Error(`${file}: unexpected rect in profile`);
      const location = rect.attribs['data-location'];
      const key = `${profile.parent.startIndex}|${type}|${location}`;
      if (!byKey.has(key)) byKey.set(key, { type, location, frames: new Map(), profiles: new Set(), heights: [] });
      const entry = byKey.get(key);
      entry.profiles.add(profile);
      const matrix = multiply(ancestorMatrix(rect, profile.parent), parseTransform(rect.attribs.transform));
      const x = Number(rect.attribs.x), y = Number(rect.attribs.y), w = Number(rect.attribs.width), h = Number(rect.attribs.height);
      const spans = [[x, x + w]];
      // data-split is a gap that stays open: a location bridged across the axis (the hips of a ProtoMek's
      // legs) keeps one pip area per side, though nothing is drawn between them.
      const split = rect.attribs['data-split'];
      if (rect.attribs['data-gap'] ?? split) {
        const [left, right] = (rect.attribs['data-gap'] ?? split).split(',').map(Number);
        spans.splice(0, 1, [x, left], [right, x + w]);
      }
      // Rows of a rotated group are merged in the group's own axes, then rotated as one outline.
      const rotated = Math.abs(matrix[1]) > 1e-9 || Math.abs(matrix[2]) > 1e-9;
      const frame = rotated ? matrix.map((value) => round(value, 6)).join(',') : '';
      if (!entry.frames.has(frame)) entry.frames.set(frame, { matrix: rotated ? matrix : null, rects: [] });
      for (const [from, to] of spans) {
        if (to - from <= 1e-6) continue;
        const [ax, ay] = rotated ? [from, y] : applyMatrix(matrix, [from, y]);
        const [bx, by] = rotated ? [to, y + h] : applyMatrix(matrix, [to, y + h]);
        // The end of a stretch on a split stays where it was authored.
        const inner = from === x ? bx : ax;
        entry.frames.get(frame).rects.push({
          x0: Math.min(ax, bx), x1: Math.max(ax, bx), y0: Math.min(ay, by), y1: Math.max(ay, by),
          ...(split && { fixed: inner === Math.min(ax, bx) ? 'x0' : 'x1' }),
        });
      }
      entry.heights.push(h);
    }
  }
  // Armor rows that run into structure rows (ProtoMek main gun) end where those begin.
  const subtract = (rect, hole) => {
    if (hole.x1 <= rect.x0 + 1e-6 || hole.x0 >= rect.x1 - 1e-6 || hole.y1 <= rect.y0 + 1e-6 || hole.y0 >= rect.y1 - 1e-6) return [rect];
    return [
      { ...rect, y1: Math.min(rect.y1, hole.y0) },
      { ...rect, y0: Math.max(rect.y0, hole.y1) },
      { ...rect, y0: Math.max(rect.y0, hole.y0), y1: Math.min(rect.y1, hole.y1), x1: Math.min(rect.x1, hole.x0) },
      { ...rect, y0: Math.max(rect.y0, hole.y0), y1: Math.min(rect.y1, hole.y1), x0: Math.max(rect.x0, hole.x1) },
    ].filter((part) => part.x1 - part.x0 > 1e-6 && part.y1 - part.y0 > 1e-6);
  };
  const structureRows = [...byKey.values()].filter((entry) => entry.type === 'structure')
    .flatMap((entry) => entry.frames.get('')?.rects ?? []);
  for (const entry of byKey.values()) {
    const frame = entry.frames.get('');
    if (entry.type !== 'armor' || !frame) continue;
    for (const hole of structureRows) frame.rects = frame.rects.flatMap((rect) => subtract(rect, hole));
  }
  for (const entry of byKey.values()) {
    const counts = new Map();
    entry.heights.forEach((height) => counts.set(height, (counts.get(height) ?? 0) + 1));
    entry.rowHeight = [...counts].sort((a, b) => b[1] - a[1])[0][0];
    const { rowHeight } = entry;
    const frames = [...entry.frames.values()];
    const obstacle = OBSTACLES[`${file}|${entry.type}|${entry.location}`];
    if (obstacle) {
      for (const frame of frames) {
        frame.rects = frame.rects.flatMap((rect) => (rect.y1 <= obstacle.y0 + rowHeight * 0.1 || rect.y0 >= obstacle.y1
          ? [rect]
          : [{ ...rect, x1: Math.min(rect.x1, obstacle.x0) }, { ...rect, x0: Math.max(rect.x0, obstacle.x1) }]
            .filter((part) => part.x1 - part.x0 > 1e-6)));
      }
    }
    // Rows authored a hair apart (6.15 high, 6.2 pitch) are one stack: close gaps under a tenth of a row.
    for (const frame of frames) {
      const bottoms = [...new Set(frame.rects.map((rect) => rect.y1))];
      for (const rect of frame.rects) {
        const above = bottoms.find((bottom) => rect.y0 > bottom && rect.y0 - bottom < rowHeight * 0.1);
        if (above !== undefined) rect.y0 = above;
      }
    }
  }
  stretchRows(file, [...byKey.values()], mask);
  const usedProfiles = new Set();
  const cell = 1 / mask.scale;
  const shapes = new Map();
  /** The fill areas of one location's rows. */
  const shapeOf = (entry) => {
    if (shapes.has(entry)) return shapes.get(entry);
    shapes.set(entry, entry.mirrorOf ? mirroredShape(entry) : rowShape(entry));
    return shapes.get(entry);
  };
  // The right one of a mirrored pair is the left one's image, point for point.
  const mirroredShape = (entry) => {
    const { axis } = entry.mirrorOf, source = shapeOf(entry.mirrorOf.entry);
    return {
      // The filler reads each area on its own: the same outline, placed by a mirror, gives both sides the same pips.
      areas: source.areas.map((area) => {
        const mirror = [-1, 0, 0, 1, 2 * axis, 0];
        return { loops: area.loops, matrix: area.matrix ? multiply(mirror, area.matrix) : mirror };
      }),
      droppedShare: source.droppedShare,
    };
  };
  const rowShape = (entry) => {
    const { rowHeight } = entry;
    const local = (rects) => rectUnionLoops(rects).map((loop) => simplifyLoop(smoothStairs(loop, rowHeight), 0.08));
    const frames = [...entry.frames.values()];
    // A row ends where its middle meets the outline, so beside a slanted or bumpy border it stops short
    // or hangs over. Each row is widened sideways (up to the next stretch of its own row) and the
    // outline itself then trims the shape, at an even distance all along.
    const widened = frames.map((frame) => (frame.free ? { ...frame, rects: frame.rects.map((rect) => {
      const beside = frame.rects.filter((other) => other !== rect && Math.min(rect.y1, other.y1) - Math.max(rect.y0, other.y0) > 1e-6);
      const gap = (gaps) => Math.min(Infinity, ...gaps.filter((value) => value >= -1e-6));
      const left = gap(beside.map((other) => rect.x0 - other.x1)), right = gap(beside.map((other) => other.x0 - rect.x1));
      // Short of the middle of a gap, so two stretches of one row never join across what parts them.
      const reach = (room) => Math.max(0, Math.min(rowHeight, room * 0.45));
      return { ...rect, x0: round(rect.x0 - reach(left)), x1: round(rect.x1 + reach(right)) };
    }) } : frame));
    // Only what holds some of the location's own rows: not a pocket beyond a drawn line.
    const fitted = (index, rects, clearance) => {
      const loops = local(rects), frame = frames[index];
      if (!frame.free || loops.length === 0) return loops;
      const samples = frame.rects.flatMap((rect) => [0.1, 0.3, 0.5, 0.7, 0.9]
        .map((share) => [rect.x0 + (rect.x1 - rect.x0) * share, (rect.y0 + rect.y1) / 2]));
      // Nothing narrower than a pip, unless the whole shape is (a rotor blade): then it stays as it is.
      for (const minWidth of [rowHeight * MIN_WIDTH, 0]) {
        const all = fitToFree(loops, frame.free, clearance, cell, Math.max(0.15, rowHeight * 0.03), rowHeight * rowHeight / 4, minWidth);
        const outers = all.filter((loop) => signedArea(loop) > 0 && samples.some((point) => insideLoops(point, [loop])));
        if (outers.length > 0 || minWidth === 0) {
          return [...outers, ...all.filter((loop) => signedArea(loop) <= 0 && outers.some((outer) => insideLoops(loop[0], [outer])))];
        }
      }
      return [];
    };
    // The shapes keep clear of the location border by a share of the row height.
    const erode = (share) => widened.map((frame) => ({ ...frame, rects: erodeRects(frame.rects, share * rowHeight) }));
    // The filler needs each notch-free piece as its own area.
    const areasAt = (share) => {
      const pieces = erode(share).flatMap((frame, index) => splitSections(frame.rects)
        .flatMap((section) => fitted(index, section, share * rowHeight).filter((loop) => signedArea(loop) > 0))
        .map((loop) => ({ loops: [loop], matrix: frame.matrix, area: signedArea(loop) })));
      if (pieces.length === 0) return null;
      // Slivers beside a main body (a row split by a cockpit, a corner tab) stay out of the filler's
      // outline; only pieces of comparable size remain separate areas.
      const largest = Math.max(...pieces.map((piece) => piece.area));
      const total = pieces.reduce((sum, piece) => sum + piece.area, 0);
      // A rotated stack keeps its own axes (rows stay rows for the filler) and carries the rotation.
      return {
        areas: pieces.filter((piece) => piece.area >= largest * 0.25).map(({ loops, matrix }) => ({ loops, matrix })),
        droppedShare: pieces.filter((piece) => piece.area < largest * 0.25).reduce((sum, piece) => sum + piece.area, 0) / total,
      };
    };
    // The most air that leaves the location in as few areas as it can be: air that closes a neck parts the
    // location in two, and the filler would scatter its pips between the parts.
    const choices = [FILL_CLEARANCE, FILL_CLEARANCE / 2, 0].map(areasAt).filter(Boolean);
    if (choices.length === 0) throw new Error(`${file}: ${entry.type} ${entry.location} has no fill area`);
    const fewest = Math.min(...choices.map((choice) => choice.areas.length));
    return choices.find((choice) => choice.areas.length === fewest);
  };
  for (const entry of byKey.values()) {
    const { areas, droppedShare } = shapeOf(entry);
    const ordered = [...entry.profiles].sort((a, b) => a.startIndex - b.startIndex);
    const replacements = ordered.map((profile, index) => {
      if (usedProfiles.has(profile)) throw new Error(`${file}: profile shared by several locations`);
      usedProfiles.add(profile);
      return { start: profile.startIndex, end: profile.endIndex + 1, first: index === 0 };
    });
    locations.push({ type: entry.type, location: entry.location, rowHeight: entry.rowHeight, areas, replacements, droppedShare });
  }
  return locations;
}

/**
 * A painted location contour drawn after the pip groups (a VTOL's rotor tips, a boat's turret box)
 * would cover its own pips: there the pip groups move behind the last artwork of their parent.
 */
function drawPipsLast(text) {
  const tags = elements(parseDocument(text, { xmlMode: true, withStartIndices: true, withEndIndices: true }));
  const groups = [...new Set(tags.filter((node) => node.attribs['data-fill']).map((node) => node.parent))]
    .sort((a, b) => a.startIndex - b.startIndex);
  if (groups.length === 0) return text;
  const last = groups[groups.length - 1].endIndex;
  const painted = (node) => !['', 'none', 'transparent'].includes((node.attribs.fill ?? '').trim().toLowerCase());
  const covers = (node) => (node.attribs.class ?? '').split(/\s+/).includes('unitLocation') && painted(node);
  if (!tags.some((node) => node.startIndex > last && covers(node))) return text;
  const parent = groups[0].parent;
  if (groups.some((group) => group.parent !== parent)) throw new Error('pip groups do not share a parent');
  // Whole lines move: each group's, to just above its parent's closing tag.
  const lines = groups.map((group) => [text.lastIndexOf('\n', group.startIndex - 1) + 1, text.indexOf('\n', group.endIndex) + 1]);
  const closing = text.lastIndexOf('\n', parent.endIndex - '</g>'.length) + 1;
  let result = '', at = 0;
  for (const [from, to] of lines) {
    result += text.slice(at, from);
    at = to;
  }
  return result + text.slice(at, closing) + lines.map(([from, to]) => text.slice(from, to)).join('') + text.slice(closing);
}

async function processFile(file) {
  const source = fs.existsSync(path.join(SOURCES, file)) ? fs.readFileSync(path.join(SOURCES, file), 'utf8')
    : execFileSync('git', ['show', `${ROWS_COMMIT}:${ASSETS}/${file}`], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const document = parseDocument(source, { xmlMode: true, withStartIndices: true, withEndIndices: true });
  const mask = JSON.parse(fs.readFileSync(path.join(MASKS, `${file}.json`), 'utf8'));
  const locations = collectLocations(file, document, mask);
  const report = [];

  // How the outlines of each kind are written: by the row height most of its locations have.
  const formats = new Map();
  for (const type of ['armor', 'structure']) {
    const heights = new Map();
    for (const location of locations) if (location.type === type) heights.set(location.rowHeight, (heights.get(location.rowHeight) ?? 0) + 1);
    if (heights.size === 0) continue;
    const height = [...heights].sort((a, b) => b[1] - a[1])[0][0];
    formats.set(type, { digits: height < 4.5 ? 3 : 2, strokeWidth: round(Math.max(0.3, Math.min(1.5, height / 6)), 2) });
  }

  const edits = [];
  for (const location of locations) {
    const { digits, strokeWidth } = formats.get(location.type);
    report.push(`${file} ${location.type} ${location.location}: areas ${location.areas.length} dropped ${round(location.droppedShare * 100, 0)}%`);
    location.replacements.forEach((replacement) => {
      if (!replacement.first) {
        // Drop the whole line of a profile group merged into an earlier one.
        edits.push({ start: source.lastIndexOf('\n', replacement.start - 1), end: replacement.end, text: '' });
        return;
      }
      const indent = indentOf(source, replacement.start);
      const fill = location.areas.map((area) =>
        `<path data-fill="${location.type}" data-location="${location.location}" d="${loopsToPath(area.loops, digits)}"${area.matrix ? ` transform="matrix(${area.matrix.map((value) => round(value, 6)).join(' ')})"` : ''} style="fill: none; stroke: rgb(0, 0, 255); stroke-width: ${strokeWidth}; stroke-dasharray: ${round(strokeWidth * 2, 2)};"/>`)
        .join(`\n${indent}`);
      edits.push({ start: replacement.start, end: replacement.end, text: fill });
    });
  }
  const result = drawPipsLast([...edits].sort((a, b) => b.start - a.start)
    .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source));
  fs.mkdirSync(path.join(outDir, 'preview'), { recursive: true });
  fs.writeFileSync(path.join(outDir, file), result);

  // The preview: the same, sized for the screen on a white ground.
  const viewBox = /viewBox="([^"]+)"/.exec(source)[1].split(/[\s,]+/).map(Number);
  const zoom = Math.min(6, 1400 / Math.max(viewBox[2], viewBox[3]));
  fs.writeFileSync(path.join(outDir, 'preview', file), result.replace(/<svg\b([^>]*)>/, (match, attributes) =>
    `<svg${attributes.replace(/\s(width|height)="[^"]*"/g, '')} width="${Math.round(viewBox[2] * zoom)}" height="${Math.round(viewBox[3] * zoom)}"><rect x="${viewBox[0]}" y="${viewBox[1]}" width="${viewBox[2]}" height="${viewBox[3]}" fill="#fff"/>`));
  return report;
}

const files = fs.readdirSync(path.join(ROOT, ASSETS)).filter((file) => file.endsWith('.svg') && !SKIP.test(file))
  .filter((file) => only.length === 0 || only.includes(file));
const reports = [];
for (const file of files) {
  const started = Date.now();
  try {
    reports.push(...await processFile(file));
    console.error(`${file}: ${Date.now() - started} ms`);
  } catch (error) {
    console.error(`${file}: FAILED ${error.stack}`);
  }
}
fs.writeFileSync(path.join(outDir, 'report.txt'), reports.join('\n'));
