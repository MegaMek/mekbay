// Arm variants of the 'Mech paperdolls. An arm is drawn to its lowest actuator: with its hand, to the wrist (no hand
// actuator), or with half its forearm (no lower arm actuator). This step tags the artwork of each arm with the
// forms it belongs to and builds the short form from the long one: outline, shadow and blue fill area.
//
//   node scripts/paperdolls/arms.mjs [outDir]
//
// Run it last, after build.mjs and areas.mjs; it rewrites the assets in place (or into outDir) and may be run again.
//
// What it writes:
// - `data-mekbay-arm="LA"` with `data-mekbay-arm-ends="hand lower-arm"`: the forms an element is kept in, named by
//   the arm's lowest actuator (`hand`, `lower-arm`, `upper-arm`). The sheet removes the rest.
// - The short forms are hidden (`visibility="hidden"`), so the assets still open as the full figure and masks.mjs
//   sees only that.
// - `data-mekbay-arm-bottom-la="hand:176.2 lower-arm:151.6 upper-arm:137.1"` on the root: where each form of the
//   arm ends (its lowest drawn point), for labels that sit under it.
// - `data-mekbay-arm-label="LA"` on the labels the artwork itself carries for an arm.
//
// The short arm keeps every direction of the long one: the end of the forearm (its bottom edge and corners) moves
// up along the forearm's two sides, and the bottom edge keeps its slant. The same move, read off the outline, takes
// the fill area along, so it keeps its distance from the border.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {
  ancestorMatrix, applyMatrix, boundaryDistance, elements, fitToFree, flattenPath, insideLoops, invert, multiply, parseTransform,
  pointSegmentDistance, round, signedArea, simplifyLoop,
} from './geom.mjs';

const { parseDocument } = createRequire(import.meta.url)('htmlparser2');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'public/images/paperdolls');
const [outDir = ASSETS] = process.argv.slice(2);

/**
 * `hand`: where the left hand and its shadow are drawn, in the diagram's own units, with room on its left for the
 * right hand's shadow: the right one mirrors it. `cut`: the end of the forearm,
 * as vertices of the arm's outline counted from its first: each side's `line` runs from the vertex that stays to
 * the next one toward the end, its `cap` are the vertices that move (the corner of the bottom edge last), and the
 * vertices between them go. `remove` is how much of side `a` goes: about half the forearm.
 */
const ARMOR_CUT = { remove: 14.5, a: { line: [41, 42], cap: [42, 43] }, b: { line: [46, 45], cap: [45, 44] } };
const STRUCTURE_CUT = { remove: 16, a: { line: [40, 41], cap: [48, 49] }, b: { line: [57, 56], cap: [53, 52, 51, 50] } };
const FILES = [
  { file: 'biped-armor.svg', type: 'armor', hand: { x0: 8.5, y0: 149.5, x1: 36, y1: 179.5 }, cut: ARMOR_CUT },
  { file: 'biped-structure.svg', type: 'structure', cut: STRUCTURE_CUT },
  { file: 'tripod-armor.svg', type: 'armor', hand: { x0: 22, y0: 135, x1: 51, y1: 167 },
    cut: { remove: 15, a: { line: [16, 17], cap: [17, 18] }, b: { line: [21, 20], cap: [20, 19] } } },
  { file: 'tripod-structure.svg', type: 'structure', cut: STRUCTURE_CUT },
];
const ARMS = ['LA', 'RA'];
/** Copies of an outline (its stroke, its shadow) match it vertex for vertex, shifted as a whole. */
const COPY_TOLERANCE = 0.6;
/** The grid a short area is traced on again where the cut brought it nearer its border, and how closely. */
const TRIM_CELL = 0.1, TRIM_TOLERANCE = 0.05;

// --- Paths ----------------------------------------------------------------------------------------------------------

/** A path as subpaths of absolute segments: `{ type: 'M' | 'L' | 'C' | 'Q', points }`, the end point last. */
function parsePath(d) {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) ?? [];
  const subpaths = [];
  let x = 0, y = 0, startX = 0, startY = 0, command = '', index = 0, lastControl = null;
  const number = () => Number(tokens[index++]);
  const add = (type, points) => {
    subpaths[subpaths.length - 1].segments.push({ type, points });
    [x, y] = points[points.length - 1];
  };
  while (index < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[index])) command = tokens[index++];
    const relative = command === command.toLowerCase(), ox = relative ? x : 0, oy = relative ? y : 0;
    let control = null;
    switch (command.toUpperCase()) {
      case 'M':
        subpaths.push({ segments: [], closed: false });
        add('M', [[ox + number(), oy + number()]]);
        startX = x; startY = y;
        command = relative ? 'l' : 'L';
        break;
      case 'L': add('L', [[ox + number(), oy + number()]]); break;
      case 'H': add('L', [[ox + number(), y]]); break;
      case 'V': add('L', [[x, oy + number()]]); break;
      case 'C': {
        const points = [[ox + number(), oy + number()], [ox + number(), oy + number()], [ox + number(), oy + number()]];
        control = points[1];
        add('C', points);
        break;
      }
      case 'S': {
        const first = lastControl ? [2 * x - lastControl[0], 2 * y - lastControl[1]] : [x, y];
        const points = [first, [ox + number(), oy + number()], [ox + number(), oy + number()]];
        control = points[1];
        add('C', points);
        break;
      }
      case 'Q': add('Q', [[ox + number(), oy + number()], [ox + number(), oy + number()]]); break;
      case 'Z':
        subpaths[subpaths.length - 1].closed = true;
        x = startX; y = startY;
        break;
      default: throw new Error(`Unsupported path command ${command} in ${d.slice(0, 60)}`);
    }
    lastControl = control;
  }
  // A closing segment back onto the first vertex is the Z itself.
  for (const subpath of subpaths) {
    const { segments } = subpath, last = segments[segments.length - 1], [fx, fy] = segments[0].points[0];
    const [lx, ly] = last.points[last.points.length - 1];
    if (subpath.closed && segments.length > 2 && last.type === 'L' && Math.hypot(lx - fx, ly - fy) < 1e-6) segments.pop();
  }
  return subpaths;
}

const formatPath = (subpaths, digits = 3) => subpaths.map(({ segments, closed }) =>
  `${segments.map(({ type, points }) => `${type}${points.map(([x, y]) => `${round(x, digits)} ${round(y, digits)}`).join(' ')}`).join('')}${closed ? 'Z' : ''}`)
  .join(' ');

/** The vertices of a subpath: the end point of each segment. */
const vertices = (subpath, matrix) => subpath.segments.map(({ points }) => applyMatrix(matrix, points[points.length - 1]));
const boundsOf = (points) => {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const within = (bounds, box) => bounds.x0 >= box.x0 && bounds.x1 <= box.x1 && bounds.y0 >= box.y0 && bounds.y1 <= box.y1;
const subtract = ([ax, ay], [bx, by]) => [ax - bx, ay - by];
const cross = ([ax, ay], [bx, by]) => ax * by - ay * bx;

// --- The cut --------------------------------------------------------------------------------------------------------

/**
 * How each vertex of an outline moves when its forearm is shortened: `null` for a vertex that goes, else its shift.
 * Each cap slides along its side's line; side `b` goes as far as keeps the bottom edge, between the last vertex of
 * each cap, at its slant.
 */
function cutMoves(points, cut) {
  const side = ({ line, cap }) => {
    const anchor = points[line[0]], toward = subtract(points[line[1]], anchor), length = Math.hypot(...toward);
    const direction = [toward[0] / length, toward[1] / length], first = points[cap[0]];
    const along = (first[0] - anchor[0]) * direction[0] + (first[1] - anchor[1]) * direction[1];
    // The first vertex of the cap, set on the line at `distance` from the anchor.
    const shift = (distance) => [anchor[0] + direction[0] * distance - first[0], anchor[1] + direction[1] * distance - first[1]];
    return { anchor, direction, along, shift, cap, line };
  };
  const a = side(cut.a), b = side(cut.b);
  const shiftA = a.shift(a.along - cut.remove);
  const cornerA = points[a.cap[a.cap.length - 1]], cornerB = points[b.cap[b.cap.length - 1]];
  const bottom = subtract(cornerB, cornerA);
  // cross(cornerB + shiftB(s) - cornerA - shiftA, bottom) = 0, and shiftB is linear in s.
  const fixed = subtract(subtract([cornerB[0] + b.shift(0)[0], cornerB[1] + b.shift(0)[1]], cornerA), shiftA);
  const distanceB = -cross(fixed, bottom) / cross(b.direction, bottom);
  const shiftB = b.shift(distanceB);
  if (distanceB <= 0 || distanceB >= b.along) throw new Error('the cut leaves no forearm on one side');
  const moves = points.map(() => [0, 0]);
  for (const [sideOf, shift] of [[a, shiftA], [b, shiftB]]) {
    for (const index of sideOf.cap) moves[index] = shift;
    // What lay between the anchor and the cap is gone: on the way there, each vertex closes up onto the new edge.
    const step = sideOf.cap[0] > sideOf.line[0] ? 1 : -1;
    const between = [];
    for (let index = sideOf.line[0] + step; index !== sideOf.cap[0]; index += step) between.push(index);
    const chain = [sideOf.line[0], ...between, sideOf.cap[0]];
    const lengths = chain.slice(1).map((index, at) => Math.hypot(...subtract(points[index], points[chain[at]])));
    const total = lengths.reduce((sum, value) => sum + value, 0);
    const end = [points[sideOf.cap[0]][0] + shift[0], points[sideOf.cap[0]][1] + shift[1]];
    let run = 0;
    between.forEach((index, at) => {
      run += lengths[at];
      const share = run / total;
      const target = [sideOf.anchor[0] + (end[0] - sideOf.anchor[0]) * share, sideOf.anchor[1] + (end[1] - sideOf.anchor[1]) * share];
      moves[index] = Object.assign(subtract(target, points[index]), { gone: true });
    });
  }
  return moves;
}

/** The subpath with its forearm shortened by `moves`, which are in the coordinates `matrix` leads to. */
function cutSubpath(subpath, matrix, moves) {
  const back = invert(matrix);
  const segments = [];
  subpath.segments.forEach((segment, index) => {
    const move = moves[index], next = moves[(index + 1) % moves.length];
    const moved = move[0] !== 0 || move[1] !== 0;
    if ((moved || move.gone || next.gone) && segment.type !== 'L' && segment.type !== 'M') throw new Error('a curve in the forearm');
    if (move.gone) return;
    if (!moved) { segments.push(segment); return; }
    const [x, y] = applyMatrix(matrix, segment.points[0]);
    segments.push({ type: segment.type, points: [applyMatrix(back, [x + move[0], y + move[1]])] });
  });
  return { segments, closed: subpath.closed };
}

/** A point carried along by the cut: it moves as the nearest point of the outline does. */
function carried(point, outline, moves) {
  let nearest = Infinity, shift = [0, 0];
  for (let index = 0; index < outline.length; index++) {
    const next = (index + 1) % outline.length, a = outline[index], b = outline[next];
    const distance = pointSegmentDistance(point, a, b);
    if (distance >= nearest) continue;
    nearest = distance;
    const dx = b[0] - a[0], dy = b[1] - a[1], lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / lengthSquared));
    shift = [moves[index][0] + (moves[next][0] - moves[index][0]) * t, moves[index][1] + (moves[next][1] - moves[index][1]) * t];
  }
  return [point[0] + shift[0], point[1] + shift[1]];
}

// --- The document ---------------------------------------------------------------------------------------------------

const parse = (source) => parseDocument(source, { xmlMode: true, withStartIndices: true, withEndIndices: true });
const rootMatrix = (node) => multiply(ancestorMatrix(node), parseTransform(node.attribs.transform));
const hasAncestor = (node, test) => {
  for (let current = node; current && current.type === 'tag'; current = current.parent) if (test(current)) return true;
  return false;
};
const tagText = (source, node) => source.slice(node.startIndex, node.endIndex + 1);
const setAttribute = (tag, name, value) => {
  const pattern = new RegExp(`\\s${name}="[^"]*"`);
  const attribute = ` ${name}="${value}"`;
  return pattern.test(tag) ? tag.replace(pattern, () => attribute) : tag.replace(/^<([\w:-]+)/, (match) => `${match}${attribute}`);
};
const tagged = (tag, arm, ends, hidden = false) => {
  const marked = setAttribute(setAttribute(tag, 'data-mekbay-arm-ends', ends), 'data-mekbay-arm', arm);
  return hidden ? setAttribute(marked, 'visibility', 'hidden') : marked;
};

/** The source without anything an earlier run added. */
function clean(source) {
  const added = elements(parse(source)).filter((node) => node.attribs['data-mekbay-arm'] && node.attribs.visibility === 'hidden');
  let text = source;
  for (const node of added.filter((node) => !hasAncestor(node.parent, (parent) => added.includes(parent))).sort((a, b) => b.startIndex - a.startIndex)) {
    // With the line break and indent that set it apart.
    const start = /\n[ \t]*$/.exec(text.slice(0, node.startIndex))?.index ?? node.startIndex;
    text = text.slice(0, start) + text.slice(node.endIndex + 1);
  }
  return text.replace(/\sdata-mekbay-arm(?:-ends|-label|-bottom-[a-z]+)?="[^"]*"/g, '');
}

const applyEdits = (source, edits) => [...edits].sort((a, b) => b.start - a.start || b.order - a.order)
  .reduce((text, edit) => text.slice(0, edit.start) + edit.text + text.slice(edit.end), source);

/** Drawn paths: not definitions, pip placeholders or shield artwork. */
function drawnPaths(document) {
  return elements(document).filter((node) => node.name === 'path' && node.attribs.d
    && !hasAncestor(node, (current) => ['defs', 'clipPath'].includes(current.name) || current.attribs['data-mekbay-shield'] !== undefined
      || current.attribs['data-fill'] !== undefined || current.attribs['data-canon'] !== undefined))
    .map((node) => {
      const matrix = rootMatrix(node), subpaths = parsePath(node.attribs.d);
      return { node, matrix, subpaths, points: subpaths.map((subpath) => vertices(subpath, matrix)) };
    });
}

/** The outline of an arm: the largest subpath among the location's own contours. */
function findOutline(paths, type, arm) {
  let best = null;
  for (const entry of paths) {
    const classes = (entry.node.attribs.class ?? '').split(/\s+/);
    if (!classes.includes('unitLocation') || !classes.includes(type) || entry.node.attribs['data-loc'] !== arm) continue;
    entry.points.forEach((points, sub) => {
      const bounds = boundsOf(points), size = (bounds.x1 - bounds.x0) * (bounds.y1 - bounds.y0);
      if (!best || size > best.size) best = { entry, sub, size, points };
    });
  }
  if (!best) throw new Error(`no ${type} outline for ${arm}`);
  return best;
}

/** Whether a subpath is the outline again, shifted as a whole (its stroke, its shadow). */
function isCopy(entry, sub, outline) {
  const points = entry.points[sub], source = outline.entry.subpaths[outline.sub].segments, segments = entry.subpaths[sub].segments;
  if (points.length !== outline.points.length || segments.some((segment, index) => segment.type !== source[index].type)) return false;
  const shift = subtract(points[0], outline.points[0]);
  return points.every((point, index) => Math.hypot(point[0] - outline.points[index][0] - shift[0], point[1] - outline.points[index][1] - shift[1]) <= COPY_TOLERANCE);
}

/** Where an arm's hand is drawn: the left one as given, the right one its mirror image. */
const handBox = (hand, arm, axis) => (!hand || arm === 'LA' ? hand : { ...hand, x0: 2 * axis - hand.x1, x1: 2 * axis - hand.x0 });
const armsAxis = (outlines) => (boundsOf(outlines.LA.points).x0 + boundsOf(outlines.RA.points).x1) / 2;

/**
 * A path that draws one arm together with something else (the shadows of both arms, a hand's shadow with a
 * torso's) becomes one path for each arm's share and one for the rest, so each arm's artwork can go on its own.
 */
function splitShared(source, type, hand) {
  const paths = drawnPaths(parse(source));
  const outlines = Object.fromEntries(ARMS.map((arm) => [arm, findOutline(paths, type, arm)]));
  const axis = armsAxis(outlines);
  const edits = [];
  for (const entry of paths) {
    const owners = entry.subpaths.map((_, sub) => ARMS.find((arm) => isCopy(entry, sub, outlines[arm])
      || (hand && within(boundsOf(entry.points[sub]), handBox(hand, arm, axis)))) ?? '');
    const shares = [...new Set(owners)];
    if (shares.length < 2) continue;
    const tag = tagText(source, entry.node), indent = /[ \t]*$/.exec(source.slice(0, entry.node.startIndex))[0];
    const parts = shares.map((owner) => {
      const own = setAttribute(tag, 'd', formatPath(entry.subpaths.filter((_, sub) => owners[sub] === owner)));
      return entry.node.attribs.id && owner ? setAttribute(own, 'id', `${entry.node.attribs.id}-${owner}`) : own;
    });
    edits.push({ start: entry.node.startIndex, end: entry.node.endIndex + 1, text: parts.join(`\n${indent}`), order: 0 });
  }
  return applyEdits(source, edits);
}

/** The placeholders of one arm: its canon rectangle and fill areas. */
function placeholders(document, type, arm) {
  const all = elements(document).filter((node) => node.attribs['data-location'] === arm);
  return {
    canon: all.filter((node) => node.attribs['data-canon'] === type && node.attribs['data-fill'] === undefined),
    fills: all.filter((node) => node.attribs['data-fill'] === type),
  };
}

function processFile({ file, type, hand, cut }) {
  const source = splitShared(clean(fs.readFileSync(path.join(ASSETS, file), 'utf8')), type, hand);
  const document = parse(source);
  const paths = drawnPaths(document);
  const outlines = Object.fromEntries(ARMS.map((arm) => [arm, findOutline(paths, type, arm)]));
  const axis = armsAxis(outlines);
  const edits = [], report = [file], bottoms = {};
  let order = 0;
  const after = (node, text) => {
    const indent = /[ \t]*$/.exec(source.slice(0, node.startIndex))[0];
    edits.push({ start: node.endIndex + 1, end: node.endIndex + 1, text: `\n${indent}${text}`, order: order++ });
  };
  const retag = (node, arm, ends) => edits.push({ start: node.startIndex, end: source.indexOf('>', node.startIndex) + 1,
    text: tagged(source.slice(node.startIndex, source.indexOf('>', node.startIndex) + 1), arm, ends), order: order++ });
  const cloneId = (tag, node, ends) => (node.attribs.id ? setAttribute(tag, 'id', `${node.attribs.id}-${ends}`) : tag);
  const stubs = {};

  for (const arm of ARMS) {
    const outline = outlines[arm];
    const box = handBox(hand, arm, axis);
    const inHand = (points) => Boolean(box) && within(boundsOf(points), box);
    const moves = cutMoves(outline.points, cut);
    // The outline after the cut, for the distance checks.
    const stubOutline = outline.points.flatMap((point, index) => (moves[index].gone ? [] : [[point[0] + moves[index][0], point[1] + moves[index][1]]]));
    stubs[arm] = { outline: outline.points, moves, stubOutline };

    // Where each form of the arm ends: its lowest drawn point, shadow included.
    let copies = 0, hands = 0, handBottom = -Infinity, longBottom = -Infinity, shortBottom = -Infinity;
    for (const entry of paths) {
      const tag = tagText(source, entry.node);
      const copy = entry.subpaths.findIndex((_, sub) => isCopy(entry, sub, outline));
      const handSubs = entry.subpaths.map((_, sub) => sub !== copy && inHand(entry.points[sub]));
      if (copy < 0) {
        if (!handSubs.every(Boolean)) continue;
        // Drawn only with a hand.
        retag(entry.node, arm, 'hand');
        handBottom = Math.max(handBottom, boundsOf(entry.points.flat()).y1);
        hands++;
        continue;
      }
      if (entry.subpaths.some((_, sub) => sub !== copy && !handSubs[sub])) throw new Error(`${file}: ${arm} shares a path with other artwork`);
      copies++;
      const short = cutSubpath(entry.subpaths[copy], entry.matrix, moves);
      longBottom = Math.max(longBottom, boundsOf(entry.points[copy]).y1);
      shortBottom = Math.max(shortBottom, boundsOf(vertices(short, entry.matrix)).y1);
      const shortTag = cloneId(setAttribute(tag, 'd', formatPath([short])), entry.node, 'upper-arm');
      if (handSubs.some(Boolean)) {
        // The outline with its hand: one contour per form, so each form has a single location contour.
        handBottom = Math.max(handBottom, ...entry.points.filter((_, sub) => handSubs[sub]).map((points) => boundsOf(points).y1));
        retag(entry.node, arm, 'hand');
        after(entry.node, tagged(cloneId(setAttribute(tag, 'd', formatPath([entry.subpaths[copy]])), entry.node, 'lower-arm'), arm, 'lower-arm', true));
      } else {
        retag(entry.node, arm, 'hand lower-arm');
      }
      after(entry.node, tagged(shortTag, arm, 'upper-arm', true));
    }
    if (copies < 2) throw new Error(`${file}: ${arm} outline has no stroke or shadow of its own`);
    if (hand && hands === 0) throw new Error(`${file}: no hand found for ${arm}`);
    bottoms[arm] = [...(hands ? [`hand:${round(handBottom, 2)}`] : []), `lower-arm:${round(longBottom, 2)}`, `upper-arm:${round(shortBottom, 2)}`].join(' ');
    report.push(`  ${arm}: ${copies} outline paths, ${hands} hand paths, arm ends at ${round(longBottom, 2)}, short at ${round(shortBottom, 2)}`);
  }

  // Labels the artwork carries for an arm (its name above its counter, in one column) are marked, so the sheet can
  // move them with the end of the arm.
  const texts = elements(document).filter((node) => node.name === 'text');
  for (const arm of ARMS) {
    const counter = texts.find((node) => node.attribs.id === `${type === 'armor' ? 'textArmor' : 'textIS'}_${arm}`);
    if (!counter) continue;
    const x = Number(counter.attribs.x), y = Number(counter.attribs.y);
    const names = texts.filter((node) => hasAncestor(node, (parent) => parent.attribs.class === 'diagram-location-label')
      && Math.abs(Number(node.attribs.x) - x) <= 0.5 && y - Number(node.attribs.y) > 0 && y - Number(node.attribs.y) <= 20);
    if (names.length === 0) throw new Error(`${file}: no name above the ${arm} counter`);
    for (const node of [counter, ...names]) {
      const end = source.indexOf('>', node.startIndex) + 1;
      edits.push({ start: node.startIndex, end, text: setAttribute(source.slice(node.startIndex, end), 'data-mekbay-arm-label', arm), order: order++ });
    }
    report.push(`  ${arm}: ${names.length + 1} label texts`);
  }

  // The pip placeholders: the long arm's are kept as they are, the short arm's follow the cut.
  const short = {};
  for (const arm of ARMS) {
    const { canon, fills } = placeholders(document, type, arm);
    if (fills.length !== 1) throw new Error(`${file}: ${arm} needs one fill area`);
    for (const node of [...canon, ...fills]) retag(node, arm, 'hand lower-arm');
    const [fill] = fills;
    if (/transform-origin/.test(fill.attribs.style ?? '')) throw new Error(`${file}: the ${arm} area turns about a CSS origin`);
    const toRoot = rootMatrix(fill), fromRoot = invert(toRoot);
    short[arm] = { fill, toRoot, fromRoot, d: fill.attribs.d };
  }
  // A right arm written as the left one's area, mirrored, stays that: both sides then get the same pips.
  const twins = short.LA.d === short.RA.d;
  for (const arm of ARMS) {
    const entry = short[arm], { outline, moves, stubOutline } = stubs[arm];
    const loops = flattenPath(entry.d);
    const clearance = (areas, border) => Math.min(...areas.flat().map((point) => boundaryDistance(applyMatrix(entry.toRoot, point), [border])));
    const before = clearance(loops, outline);
    if (arm === 'RA' && twins) {
      entry.loops = short.LA.loops;
    } else {
      let moved = loops.map((loop) => loop.map((point) => carried(applyMatrix(entry.toRoot, point), outline, moves)));
      // A jagged outline closes up unevenly: the area then draws back to the long arm's distance from the new border.
      if (Math.min(...moved.flat().map((point) => boundaryDistance(point, [stubOutline]))) < before - 0.02) {
        // One outline again: the largest loop, turning the way the area did.
        const turn = Math.sign(signedArea(moved[0]));
        const [largest] = fitToFree(moved, (x, y) => insideLoops([x, y], [stubOutline]), before, TRIM_CELL, TRIM_TOLERANCE, 1)
          .sort((first, second) => Math.abs(signedArea(second)) - Math.abs(signedArea(first)));
        moved = [Math.sign(signedArea(largest)) === turn ? largest : largest.slice().reverse()];
      }
      entry.loops = moved.map((loop) => simplifyLoop(loop.map((point) => applyMatrix(entry.fromRoot, point)), 0.02));
    }
    const now = clearance(entry.loops, stubOutline);
    if (now < before - 0.3) throw new Error(`${file}: the short ${arm} area comes within ${round(now, 2)} of its border (long arm: ${round(before, 2)})`);
    const d = entry.loops.map((loop) => `M ${loop.map(([x, y]) => `${round(x, 3)} ${round(y, 3)}`).join(' L ')} Z`).join(' ');
    after(entry.fill, tagged(setAttribute(tagText(source, entry.fill), 'd', d), arm, 'upper-arm', true));
    report.push(`  ${arm} area: ${entry.loops.flat().length} points, ${round(now, 2)} from the border (long arm: ${round(before, 2)})`);
  }

  let result = applyEdits(source, edits);
  result = result.replace(/<svg\b/, (match) => `${match}${ARMS.map((arm) => ` data-mekbay-arm-bottom-${arm.toLowerCase()}="${bottoms[arm]}"`).join('')}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, file), result);
  return report;
}

for (const entry of FILES) console.log(processFile(entry).join('\n'));
