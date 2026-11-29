// Repairs to the blue data-fill areas of the 'Mech and ProtoMek paperdolls, for the Distributed pip layout.
//
// 1. Regenerates the areas of the biped front armor and internal structure from the location silhouettes sampled by
// masks.mjs, clear of every drawn line (outlines, hands, transfer arrows): each area follows its location's
// drawn outline at an even distance, leaves out what is too
// narrow for a pip, and a right-hand location's area is its left-hand partner's, mirrored, so that the
// Distributed layout places the same pips on both sides.
//
//   node scripts/paperdolls/masks.mjs biped-armor.svg biped-structure.svg biped-armor-back.svg
//   ART=1 node scripts/paperdolls/masks.mjs biped-armor.svg biped-structure.svg biped-armor-back.svg
//   node scripts/paperdolls/areas.mjs
//
// 2. Gives the tripod's side torsos, whose shoulders slant, the same straight top, finer rows and exact mirror.
//
// 3. Makes every area that lies on a diagram's axis (heads, centre torsos, the tripod's centre leg) exactly its own
//    mirror image about the middle of its side torsos, with a straight top edge where the edge is nearly straight:
//    a top that slants by a fraction of a unit otherwise gives a first row of pips on one side only. Run it again
//    after build.mjs, which traces those areas without making them symmetric.
//
// 4. Reads the tripod's leaning structure legs in rows across the limb.
//
// 5. Gives the two leg areas of a ProtoMek, whose legs are not drawn alike, one shape that fits both.
//
// 6. Reads every tripod, quad and ProtoMek area in fine rows.
//
// The canon rectangles and every rail are left alone.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { fitToFree, flattenPath, insideLoops, signedArea } from './geom.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'public/images/paperdolls');
/** Free of drawn lines, for the areas; and the plain location shapes, whose bounds give each pair's axis. */
const MASKS = path.join(ROOT, 'tmp/paperdolls/masks-art');
const SHAPES = path.join(ROOT, 'tmp/paperdolls/masks');

/**
 * `clearance`: the air between a drawn line and the area, which pips fill to its edge. `minWidth`: narrower parts
 * hold no pip. `rowHeight`: the rows the Distributed layout reads these jagged areas in (`data-row-height`), about
 * a pip tall. `flat`: locations whose area starts at a straight top edge, where the outline's slanted or rounded
 * top would leave a first row of one lone pip.
 */
const FILES = [
  { file: 'biped-armor.svg', type: 'armor', clearance: 1.5, minWidth: 3.6, rowHeight: 3, flat: ['LT', 'CT', 'LA', 'LL'],
    // The shoulder spikes of the arms hold only scattered pips: the arm areas keep to the arm itself.
    widths: { LA: 11 },
    pairs: [['LT', 'RT'], ['LA', 'RA'], ['LL', 'RL']], single: ['CT'] },
  { file: 'biped-structure.svg', type: 'structure', clearance: 1.1, minWidth: 2.4, rowHeight: 2.2, flat: ['LT', 'CT', 'LA', 'LL'],
    pairs: [['LT', 'RT'], ['LA', 'RA'], ['LL', 'RL']], single: ['CT'] },
];
/** A flat top starts where the area first reaches this share of its width just below. */
const FLAT_SHARE = 0.9, FLAT_WINDOW = 4;
const CELL = 0.2, TOLERANCE = 0.12, MIN_AREA = 6;

const format = (value) => String(Math.round(value * 1000) / 1000);

/** Whether the mask shows a location at a point of the diagram, and the location's bounds. */
function silhouette(mask, key) {
  const code = String.fromCharCode(48 + mask.keys.indexOf(key) + 1);
  if (code === '0') throw new Error(`no silhouette for ${key}`);
  const { width, height, scale, viewBox } = mask;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let y = 0; y < height; y++) {
    const row = mask.rows[y];
    for (let x = 0; x < width; x++) {
      if (row[x] !== code) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1);
    }
  }
  return {
    bounds: { x0: viewBox[0] + x0 / scale, x1: viewBox[0] + x1 / scale, y0: viewBox[1] + y0 / scale, y1: viewBox[1] + y1 / scale },
    has: (ux, uy) => {
      const x = Math.floor((ux - viewBox[0]) * scale), y = Math.floor((uy - viewBox[1]) * scale);
      return x >= 0 && y >= 0 && x < width && y < height && mask.rows[y][x] === code;
    },
  };
}

/** The outer loop of the area inside `free`, in coordinates measured from the axis (x' = x - axis). */
function trace(free, bounds, axis, clearance, minWidth) {
  const box = [[bounds.x0 - axis - 1, bounds.y0 - 1], [bounds.x1 - axis + 1, bounds.y0 - 1],
    [bounds.x1 - axis + 1, bounds.y1 + 1], [bounds.x0 - axis - 1, bounds.y1 + 1]];
  const loops = fitToFree([box], (x, y) => free(x + axis, y), clearance, CELL, TOLERANCE, MIN_AREA, minWidth);
  const outer = loops.filter((loop) => signedArea(loop) > 0 === signedArea(box) > 0)
    .sort((left, right) => Math.abs(signedArea(right)) - Math.abs(signedArea(left)))[0];
  if (!outer) throw new Error('no area');
  return outer;
}

/** A loop that is its own mirror image: its left half and that half reflected. */
function symmetric(loop) {
  const half = [];
  for (let index = 0; index < loop.length; index++) {
    const [ax, ay] = loop[index], [bx, by] = loop[(index + 1) % loop.length];
    if (ax <= 0) half.push([ax, ay]);
    if ((ax < 0) !== (bx < 0) && ax !== 0 && bx !== 0) half.push([0, ay + (by - ay) * (-ax) / (bx - ax)]);
  }
  // Start on the axis so the chain runs from one crossing to the other.
  const start = half.findIndex((point, index) => point[0] === 0 && half[(index + 1) % half.length][0] < 0);
  const chain = [...half.slice(start), ...half.slice(0, start)];
  const mirrored = chain.filter((point) => point[0] < 0).reverse().map(([x, y]) => [-x, y]);
  return [...chain, ...mirrored];
}

/** The area's width along a horizontal line. */
function widthAt(loop, y) {
  const crossings = [];
  for (let index = 0, previous = loop.length - 1; index < loop.length; previous = index++) {
    const [ax, ay] = loop[index], [bx, by] = loop[previous];
    if ((ay > y) !== (by > y)) crossings.push(ax + (bx - ax) * (y - ay) / (by - ay));
  }
  crossings.sort((left, right) => left - right);
  let width = 0;
  for (let index = 0; index + 1 < crossings.length; index += 2) width += crossings[index + 1] - crossings[index];
  return width;
}

/**
 * The loop below a straight top edge: cut where it first is nearly as wide as it gets within `reach` below its top.
 * A loop that needs a deeper cut than that has no straight top and is left as it is.
 */
function flatTop(loop, reach) {
  const top = Math.min(...loop.map(([, y]) => y)), step = 0.1;
  let widest = 0;
  for (let y = top + step; y <= top + reach; y += step) widest = Math.max(widest, widthAt(loop, y));
  let cut = top;
  while (cut < top + reach && widthAt(loop, cut + step) < FLAT_SHARE * widest) cut += step;
  if (cut === top || cut >= top + reach) return loop;
  const clipped = [];
  for (let index = 0; index < loop.length; index++) {
    const [ax, ay] = loop[index], [bx, by] = loop[(index + 1) % loop.length];
    if (ay >= cut) clipped.push([ax, ay]);
    if ((ay >= cut) !== (by >= cut)) clipped.push([ax + (bx - ax) * (cut - ay) / (by - ay), cut]);
  }
  return clipped;
}

const pathData = (loop, axis) => `${loop.map(([x, y], index) => `${index ? 'L' : 'M'} ${format(x + axis)} ${format(y)}`).join(' ')} Z`;

function replaceArea(source, type, location, d, rowHeight, transform) {
  const pattern = new RegExp(`<path\\b(?=[^>]*\\bdata-fill="${type}")(?=[^>]*\\bdata-location="${location}")[^>]*/>`);
  if (!pattern.test(source)) throw new Error(`no ${type} area for ${location}`);
  return source.replace(pattern, `<path d="${d}" style="fill: none; stroke: rgb(0, 0, 255); stroke-width: 0.5; stroke-dasharray: 2, 1;"`
    + ` data-fill="${type}" data-location="${location}" data-row-height="${rowHeight}"${transform ? ` transform="${transform}"` : ''}/>`);
}

for (const { file, type, clearance, minWidth, rowHeight, flat, widths = {}, pairs, single } of FILES) {
  const mask = JSON.parse(fs.readFileSync(path.join(MASKS, `${file}.json`), 'utf8'));
  const shapes = JSON.parse(fs.readFileSync(path.join(SHAPES, `${file}.json`), 'utf8'));
  const shape = (location) => silhouette(mask, `${type}:${location}`);
  const outline = (location) => silhouette(shapes, `${type}:${location}`).bounds;
  let source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  const report = [file];
  // Each pair mirrors about its own middle, and a location on the axis about its own: the drawn limbs and torsos
  // are not centred on exactly the same line.
  for (const [left, right] of pairs) {
    const a = shape(left), b = shape(right), axis = (outline(left).x0 + outline(right).x1) / 2;
    // Inside the left location and, mirrored, inside the right one: the same shape fits both.
    const traced = trace((x, y) => a.has(x, y) && b.has(2 * axis - x, y), a.bounds, axis, clearance, widths[left] ?? minWidth);
    const loop = flat.includes(left) ? flatTop(traced, FLAT_WINDOW * rowHeight) : traced;
    const d = pathData(loop, axis);
    source = replaceArea(source, type, left, d, rowHeight);
    source = replaceArea(source, type, right, d, rowHeight, `matrix(-1 0 0 1 ${format(2 * axis)} 0)`);
    report.push(`  ${left}/${right}: axis ${format(axis)}, ${loop.length} points, area ${format(Math.abs(signedArea(loop)))}`);
  }
  for (const location of single) {
    const a = shape(location), axis = (outline(location).x0 + outline(location).x1) / 2;
    const traced = symmetric(trace((x, y) => a.has(x, y) && a.has(2 * axis - x, y), a.bounds, axis, clearance, minWidth));
    const loop = flat.includes(location) ? flatTop(traced, FLAT_WINDOW * rowHeight) : traced;
    source = replaceArea(source, type, location, pathData(loop, axis), rowHeight);
    report.push(`  ${location}: axis ${format(axis)}, ${loop.length} points, area ${format(Math.abs(signedArea(loop)))}`);
  }
  fs.writeFileSync(path.join(ASSETS, file), source);
  console.log(report.join('\n'));
}

// --- 3. Areas on the axis ---------------------------------------------------------------------------------------

/** The diagrams and the pair of side torsos that marks their axis. */
const ON_AXIS = [
  { file: 'biped-armor.svg', type: 'armor', pair: ['LT', 'RT'], locations: ['HD'] },
  { file: 'biped-armor-back.svg', type: 'armor', pair: ['LT_R', 'RT_R'], locations: ['CT_R'] },
  { file: 'tripod-armor.svg', type: 'armor', pair: ['LT', 'RT'], locations: ['HD', 'CT', 'CL'] },
  { file: 'tripod-armor-back.svg', type: 'armor', pair: ['LT_R', 'RT_R'], locations: ['CT_R'] },
  { file: 'tripod-structure.svg', type: 'structure', pair: ['LT', 'RT'], locations: ['CT', 'CL'] },
  { file: 'quad-armor.svg', type: 'armor', pair: ['LT', 'RT'], locations: ['HD', 'CT'] },
  { file: 'quad-armor-back.svg', type: 'armor', pair: ['LT_R', 'RT_R'], locations: ['CT_R'] },
  { file: 'quad-structure.svg', type: 'structure', pair: ['LT', 'RT'], locations: ['CT'] },
];
/** A top edge counts as nearly straight when the area reaches its width within this far below its highest point. */
const NEARLY_STRAIGHT = 1;

const areaPattern = (type, location) =>
  new RegExp(`<path\\b(?=[^>]*\\bdata-fill="${type}")(?=[^>]*\\bdata-location="${location}")[^>]*/>`);

/** The horizontal extent of an area as drawn, through its own mirror or shift if it has one. */
function extent(source, type, location) {
  const element = areaPattern(type, location).exec(source)?.[0];
  if (!element) throw new Error(`no ${type} area for ${location}`);
  const xs = flattenPath(/\bd="([^"]*)"/.exec(element)[1]).flat().map(([x]) => x);
  const matrix = /\btransform="matrix\(([^)]*)\)"/.exec(element)?.[1].trim().split(/[\s,]+/).map(Number);
  // Only a mirror or shift along x keeps a left-right extent: that is all the paired torsos carry.
  if (matrix && (matrix[1] !== 0 || matrix[2] !== 0)) throw new Error(`${location}: unsupported transform`);
  const placed = matrix ? xs.map((x) => matrix[0] * x + matrix[4]) : xs;
  return [Math.min(...placed), Math.max(...placed)];
}

/** Paired areas kept as drawn, but cut to a straight top, read in finer rows, and the right one the left one mirrored. */
const SLANTED_PAIRS = [
  { file: 'tripod-armor.svg', type: 'armor', pair: ['LT', 'RT'], rowHeight: 3 },
  { file: 'tripod-structure.svg', type: 'structure', pair: ['LT', 'RT'], rowHeight: 3 },
];

for (const { file, type, pair: [left, right], rowHeight } of SLANTED_PAIRS) {
  let source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  const axis = (extent(source, type, left)[0] + extent(source, type, right)[1]) / 2;
  const element = areaPattern(type, left).exec(source)[0];
  if (/\btransform=/.test(element)) throw new Error(`${left}: unexpected transform`);
  const drawn = flattenPath(/\bd="([^"]*)"/.exec(element)[1])[0].map(([x, y]) => [x - axis, y]);
  const d = pathData(flatTop(drawn, FLAT_WINDOW * rowHeight), axis);
  source = replaceArea(source, type, left, d, rowHeight);
  source = replaceArea(source, type, right, d, rowHeight, `matrix(-1 0 0 1 ${format(2 * axis)} 0)`);
  fs.writeFileSync(path.join(ASSETS, file), source);
  console.log(`${file}: ${left}/${right} axis ${format(axis)}, straight top, rows of ${rowHeight}`);
}

for (const { file, type, pair, locations } of ON_AXIS) {
  let source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  const axis = (extent(source, type, pair[0])[0] + extent(source, type, pair[1])[1]) / 2;
  const report = [`${file}: axis ${format(axis)}`];
  for (const location of locations) {
    const pattern = areaPattern(type, location);
    const element = pattern.exec(source)?.[0];
    if (!element) { report.push(`  ${location}: not a path, left alone`); continue; }
    if (/\btransform=/.test(element)) throw new Error(`${location}: an area on the axis has a transform`);
    const loop = flattenPath(/\bd="([^"]*)"/.exec(element)[1])[0].map(([x, y]) => [x - axis, y]);
    const tidy = flatTop(symmetric(loop), NEARLY_STRAIGHT);
    source = source.replace(pattern, element.replace(/\bd="[^"]*"/, `d="${pathData(tidy, axis)}"`));
    report.push(`  ${location}: ${loop.length} -> ${tidy.length} points`);
  }
  fs.writeFileSync(path.join(ASSETS, file), source);
  console.log(report.join('\n'));
}

// --- 4. Leaning limbs ---------------------------------------------------------------------------------------------

/**
 * Paired limbs that lean: read in rows across the limb instead of across the page, which would cut a leaning limb
 * into short diagonal slices and cram its pips into its widest part. The area is written upright, with the rotation
 * that puts it back; the right limb is the left one mirrored.
 */
const LEANING_PAIRS = [
  { file: 'tripod-structure.svg', type: 'structure', pair: ['LL', 'RL'], rowHeight: 3 },
];

/** How far an area's long axis leans from the vertical, in radians (clockwise on the page), and its centre. */
function lean(loop) {
  const xs = loop.map(([x]) => x), ys = loop.map(([, y]) => y), step = 0.5;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  for (let y = Math.min(...ys); y <= Math.max(...ys); y += step) {
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += step) {
      if (!insideLoops([x, y], [loop])) continue;
      n++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
    }
  }
  const cx = sx / n, cy = sy / n;
  const along = 0.5 * Math.atan2(2 * (sxy / n - cx * cy), (sxx / n - cx * cx) - (syy / n - cy * cy));
  const down = Math.sin(along) < 0 ? -1 : 1;
  return { angle: Math.atan2(down * Math.cos(along), down * Math.sin(along)), cx, cy };
}

for (const { file, type, pair: [left, right], rowHeight } of LEANING_PAIRS) {
  let source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  const axis = (extent(source, type, left)[0] + extent(source, type, right)[1]) / 2;
  const element = areaPattern(type, left).exec(source)[0];
  if (/\btransform=/.test(element)) throw new Error(`${left}: unexpected transform`);
  const drawn = flattenPath(/\bd="([^"]*)"/.exec(element)[1])[0];
  const { angle, cx, cy } = lean(drawn);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  // Upright: turned by the lean about the centre. The transform turns it back.
  const upright = drawn.map(([x, y]) => [cx + (x - cx) * cos - (y - cy) * sin, cy + (x - cx) * sin + (y - cy) * cos]);
  const d = pathData(flatTop(upright, FLAT_WINDOW * rowHeight), 0);
  const back = [cos, -sin, sin, cos, cx - cos * cx - sin * cy, cy + sin * cx - cos * cy];
  const mirrored = [-back[0], back[1], -back[2], back[3], 2 * axis - back[4], back[5]];
  const matrix = (values) => `matrix(${values.map((value) => Math.round(value * 1e6) / 1e6).join(' ')})`;
  source = replaceArea(source, type, left, d, rowHeight, matrix(back));
  source = replaceArea(source, type, right, d, rowHeight, matrix(mirrored));
  fs.writeFileSync(path.join(ASSETS, file), source);
  console.log(`${file}: ${left}/${right} lean ${format(angle * 180 / Math.PI)} degrees, rows across the limb`);
}

// --- 5. One location in two areas -------------------------------------------------------------------------------

/**
 * A location drawn as two limbs (the ProtoMek's legs) has an area in each. The limbs are not drawn alike, so both
 * get one shape: what lies inside the left area and, mirrored, inside the right one. It stays clear of both
 * borders, and the Distributed layout places the same pips in each limb.
 */
const TWIN_AREAS = [
  { file: 'protomek-biped.svg', location: 'L' },
  { file: 'protomek-glider.svg', location: 'L' },
  { file: 'protomek-quad.svg', location: 'L' },
];
/** Finer than the other steps: these areas are a few units across. */
const TWIN_CELL = 0.05;

for (const { file, location } of TWIN_AREAS) {
  let source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  const report = [file];
  for (const type of ['armor', 'structure']) {
    const pattern = new RegExp(areaPattern(type, location).source, 'g');
    const elements = source.match(pattern) ?? [];
    if (elements.length !== 2) throw new Error(`${file}: ${type} ${location} is not in two areas`);
    if (elements.some((element) => /\btransform=/.test(element))) throw new Error(`${file}: ${type} ${location} has a transform`);
    const loops = elements.map((element) => flattenPath(/\bd="([^"]*)"/.exec(element)[1])[0]);
    const middle = (loop) => loop.reduce((sum, [x]) => sum + x, 0) / loop.length;
    const [left, right] = middle(loops[0]) < middle(loops[1]) ? loops : [loops[1], loops[0]];
    const xs = (loop) => loop.map(([x]) => x), ys = left.map(([, y]) => y);
    const axis = (Math.min(...xs(left)) + Math.max(...xs(right))) / 2;
    const box = [
      [Math.min(...xs(left)) - 1, Math.min(...ys) - 1], [Math.max(...xs(left)) + 1, Math.min(...ys) - 1],
      [Math.max(...xs(left)) + 1, Math.max(...ys) + 1], [Math.min(...xs(left)) - 1, Math.max(...ys) + 1],
    ];
    const shared = fitToFree([box], (x, y) => insideLoops([x, y], [left]) && insideLoops([2 * axis - x, y], [right]),
      TWIN_CELL, TWIN_CELL, TWIN_CELL / 2, 1)
      .filter((loop) => signedArea(loop) > 0 === signedArea(box) > 0)
      .sort((first, second) => Math.abs(signedArea(second)) - Math.abs(signedArea(first)))[0];
    if (!shared) throw new Error(`${file}: the two ${type} ${location} areas share no shape`);
    const d = pathData(shared, 0);
    const leftElement = middle(loops[0]) < middle(loops[1]) ? elements[0] : elements[1];
    source = source.replace(pattern, (element) => {
      const drawn = element.replace(/\bd="[^"]*"/, `d="${d}"`);
      return element === leftElement ? drawn : drawn.replace(/\s*\/>$/, ` transform="matrix(-1 0 0 1 ${format(2 * axis)} 0)"/>`);
    });
    const share = (loop) => Math.round(100 * Math.abs(signedArea(shared)) / Math.abs(signedArea(loop)));
    report.push(`  ${type} ${location}: axis ${format(axis)}, ${share(left)}% of the left area, ${share(right)}% of the right`);
  }
  fs.writeFileSync(path.join(ASSETS, file), source);
  console.log(report.join('\n'));
}

// --- 6. Finer rows ------------------------------------------------------------------------------------------------

/**
 * These areas are read in rows finer than their sheet's own, like the biped's: such rows follow the jags and the
 * rounded ends of an outline, where coarse rows lose a whole row to each and leave pips detached or bunched.
 * ProtoMek locations are small against their pips and have slanted sides, where a row counts at its narrowest:
 * their rows are finer still.
 */
const FINE_ROWS = {
  'tripod-armor.svg': 3, 'tripod-armor-back.svg': 3, 'tripod-structure.svg': 3,
  'quad-armor.svg': 3, 'quad-armor-back.svg': 3, 'quad-structure.svg': 3,
  'protomek-biped.svg': 0.5, 'protomek-quad.svg': 0.5, 'protomek-glider.svg': 0.5,
};

for (const [file, rowHeight] of Object.entries(FINE_ROWS)) {
  const source = fs.readFileSync(path.join(ASSETS, file), 'utf8');
  let marked = 0;
  const result = source.replace(/<path[^>]* data-fill="(?:armor|structure)"[^>]*>/g, (element) => {
    if (element.includes(' data-row-height=')) return element;
    marked++;
    return element.replace(' data-fill=', ` data-row-height="${rowHeight}" data-fill=`);
  });
  fs.writeFileSync(path.join(ASSETS, file), result);
  console.log(`${file}: ${marked} more areas in rows of ${rowHeight}`);
}
