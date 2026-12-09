// Arm forms of the 'Mech paperdolls. An arm is drawn by what it ends in: its hand, a claw (no hand actuator, a claw
// mounted), a barrel from the elbow down (no hand actuator) or, without a lower arm actuator, as one barrel with no
// elbow joint.
// This step tags the artwork of each arm with the forms it belongs to and draws the other forms from the arm itself.
//
//   node scripts/paperdolls/arms.mjs [outDir]
//
// Run it last, after build.mjs and areas.mjs; it rewrites the assets in place (or into outDir) and may be run again.
//
// What it writes:
// - `data-mekbay-arm="LA"` with `data-mekbay-arm-ends="hand claw"`: the forms an element is kept in
//   (`hand`, `claw`, `lower-arm`, `upper-arm`, the last two named by the arm's lowest actuator). The sheet removes
//   the rest.
// - Everything that is not the arm with its hand is hidden (`visibility="hidden"`), so the assets still open as the
//   full figure and masks.mjs sees only that.
// - `data-mekbay-arm-bottom-la="hand:178.2 claw:177.1 lower-arm:165.9 upper-arm:166.0"` on the root: where each form
//   of the arm ends (its lowest drawn point), for labels that sit under it.
// - `data-mekbay-arm-label="LA"` on the labels the artwork itself carries for an arm.
//
// The shapes are drawn once, for the left arm of the biped's armor diagram, in the arm's own frame (across it from
// its outer side, along it downward) and scaled to each other arm by its width and length. Each arm's pip area
// follows its form: it keeps the distance from the border that the area of the arm with its hand keeps.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import {
  ancestorMatrix, applyMatrix, boundaryDistance, elements, fitToFree, flattenPath, insideLoops, invert, multiply, parseTransform,
  round, signedArea, simplifyLoop,
} from './geom.mjs';

const { parseDocument } = createRequire(import.meta.url)('htmlparser2');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ASSETS = path.join(ROOT, 'public/images/paperdolls');
const [outDir = ASSETS] = process.argv.slice(2);

/**
 * Vertices are those of the left arm's outline, counted from its first.
 * `hand`: where the left hand and its shadow are drawn, in the diagram's own units, with room on its left for the
 * right hand's shadow: the right one mirrors it. `fist`: the hand is part of the arm's outline instead and stands
 * for a claw as well; the forearm is taken to end this far below the second of its `end` vertices, where the fist
 * begins to narrow.
 * `end`: the two corners of the forearm's end, where the hand begins. `barrel`: where the barrel arm leaves the
 * artwork, on the arm's `outer` and `inner` side (what lies between them by way of the shoulder is kept), and its
 * `lean`, sideways per unit downward. `forearm`: the same below the elbow joint, for the arm that is a barrel
 * only from there.
 */
const STRUCTURE_ARM = { fist: 1, end: [48, 53], barrel: { outer: 13, inner: 75, lean: -0.07 }, forearm: { outer: 35, inner: 60 } };
const FILES = [
  { file: 'biped-armor.svg', type: 'armor', hand: { x0: 8.5, y0: 149.5, x1: 36, y1: 179.5 },
    end: [44, 43], barrel: { outer: 9, inner: 31, lean: -0.0875 }, forearm: { outer: 46, inner: 41 } },
  { file: 'biped-structure.svg', type: 'structure', ...STRUCTURE_ARM },
  { file: 'tripod-armor.svg', type: 'armor', hand: { x0: 22, y0: 135, x1: 51, y1: 167 },
    end: [18, 19], barrel: { outer: 7, inner: 30, lean: 0.018 }, forearm: { outer: 16, inner: 21 } },
  { file: 'tripod-structure.svg', type: 'structure', ...STRUCTURE_ARM },
];
const ARMS = ['LA', 'RA'];
/** Copies of an outline (its stroke, its shadow) match it vertex for vertex, shifted as a whole. */
const COPY_TOLERANCE = 0.6;
/** The grid an area is traced on, and how closely. */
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

/** The part of a subpath that runs through the given vertices, in their order: along the path or against it. */
function chain(subpath, indices) {
  const { segments } = subpath, count = segments.length;
  const vertex = (index) => segments[index].points[segments[index].points.length - 1];
  const result = [{ type: 'M', points: [vertex(indices[0])] }];
  for (let at = 1; at < indices.length; at++) {
    const from = indices[at - 1], to = indices[at];
    if (to === (from + 1) % count) {
      // Along the path: its own segment, or the closing line back to the first vertex.
      result.push(to === 0 ? { type: 'L', points: [vertex(0)] } : segments[to]);
    } else {
      // Against it: the segment that ends at `from`, turned round.
      const { type, points } = from === 0 ? { type: 'L', points: [vertex(0)] } : segments[from];
      result.push({ type, points: [...points.slice(0, -1).reverse(), vertex(to)] });
    }
  }
  return result;
}

/** The vertices of a subpath: the end point of each segment. */
const vertices = (subpath, matrix) => subpath.segments.map(({ points }) => applyMatrix(matrix, points[points.length - 1]));
const boundsOf = (points) => {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const within = (bounds, box) => bounds.x0 >= box.x0 && bounds.x1 <= box.x1 && bounds.y0 >= box.y0 && bounds.y1 <= box.y1;
const subtract = ([ax, ay], [bx, by]) => [ax - bx, ay - by];

// --- The shapes -----------------------------------------------------------------------------------------------------

/** The biped armor arm the shapes were drawn on: its width where the barrel begins, and from there to its wrist. */
const DRAWN = { width: 24.68, length: 60.87 };
/**
 * The barrel arm below its shoulder, as [across, along] from the outer side; `W` is the arm's width, `L` its end.
 * The outer side takes a small jog inward halfway, and the last stretch steps in on both sides to a slim muzzle.
 */
const barrelSides = (W, L, s, t) => [
  [W, L - 13 * t], [W - 3 * s, L - 11 * t], [W - 3 * s, L],
  [5.6 * s, L], [5.6 * s, L - 11 * t], [2.6 * s, L - 13 * t], [2.6 * s, 31 * t], [s, 27.5 * t],
];
/** The same from the elbow down: straight sides, and the same slim muzzle. */
const forearmSides = (W, L, s, t) => [
  [W, L - 13 * t], [W - 3 * s, L - 11 * t], [W - 3 * s, L], [3 * s, L], [3 * s, L - 11 * t], [0, L - 13 * t],
];
/** How far past the wrist a barrel runs. */
const BARREL_REACH = 12;
/**
 * The claw, as [across, along] from the middle of the forearm's end, drawn back to front: a long hook outside, a short thumb inside, and the wrist cuff over their roots.
 * Each leaves the cuff at one of its lower corners and runs on along the cuff's side.
 */
const CLAW = [
  [[-8.48, 4], [-9.6, 7.5], [-11.6, 13], [-8.6, 20.5], [-0.5, 24], [-4.6, 18], [-5.6, 12.5], [-3, 8.5], [-3, 4]],
  [[8.48, 4], [9.6, 7.5], [9.8, 12.5], [4.2, 17.5], [5, 11.5], [3.2, 8.5], [3.2, 4]],
  [[-6.4, -2.5], [6.4, -2.5], [9.6, 7.5], [-9.6, 7.5]],
];

/** The forms of one arm, as outlines in the diagram's units, from the vertices of its outline. */
function armShapes(points, { fist, end, barrel, forearm }) {
  const outer = points[barrel.outer], inner = points[barrel.inner];
  // The right arm is the left one mirrored: its inner side lies to its left.
  const side = Math.sign(inner[0] - outer[0]), norm = Math.hypot(barrel.lean, 1);
  const along = [barrel.lean * side / norm, 1 / norm], across = [along[1] * side, -along[0] * side];
  const at = (origin, a, b) => [origin[0] + across[0] * a + along[0] * b, origin[1] + across[1] * a + along[1] * b];
  const coordinates = (origin, [x, y]) => [(x - origin[0]) * across[0] + (y - origin[1]) * across[1], (x - origin[0]) * along[0] + (y - origin[1]) * along[1]];
  const [width] = coordinates(outer, inner);

  // Of the two ways round the outline between two vertices, the one by the top of the arm.
  const count = points.length;
  const walk = (from, to, step) => {
    const indices = [from];
    while (indices[indices.length - 1] !== to) indices.push((indices[indices.length - 1] + step + count) % count);
    return indices;
  };
  const top = points.reduce((best, point, index) => (point[1] < points[best][1] ? index : best), 0);
  const byTop = (from, to) => {
    const forward = walk(from, to, 1);
    return forward.includes(top) ? forward : walk(from, to, -1);
  };
  // Where the hand begins: at the forearm's end or, for a fist, a little below where it starts to narrow.
  const endCentre = [(points[end[0]][0] + points[end[1]][0]) / 2, (points[end[0]][1] + points[end[1]][1]) / 2];
  const wrist = fist === undefined ? coordinates(outer, endCentre)[1] : coordinates(outer, points[end[1]])[1] + fist;
  const s = width / DRAWN.width, t = wrist / DRAWN.length;
  // A claw hangs square from the forearm's end, as the hand does: turned inward where that end is slanted.
  const edge = [points[end[1]][0] - points[end[0]][0], points[end[1]][1] - points[end[0]][1]], length = Math.hypot(...edge);
  const inward = Math.sign(edge[0] * across[0] + edge[1] * across[1]);
  const handAcross = [edge[0] * inward / length, edge[1] * inward / length], handAlong = [-handAcross[1] * side, handAcross[0] * side];
  const hand = (shape) => shape.map(([a, b]) => [endCentre[0] + (handAcross[0] * a + handAlong[0] * b) * s, endCentre[1] + (handAcross[1] * a + handAlong[1] * b) * s]);
  // A barrel from two vertices of the outline down: what lies above them stays, by way of the shoulder.
  const reach = wrist + BARREL_REACH * t;
  const barrelFrom = (from, to, sidesOf) => {
    const kept = byTop(from, to), [span] = coordinates(points[from], points[to]), [, begins] = coordinates(outer, points[from]);
    const sides = sidesOf(span, reach - begins, s, t).map(([a, b]) => at(points[from], a, b));
    return { kept, sides, outline: [...kept.map((index) => points[index]), ...sides], begins };
  };
  return {
    /** How far down the arm a point lies, and the scale of the arm's length. */
    along: (point) => coordinates(outer, point)[1], t,
    /** The arm as a barrel from its shoulder, and from its elbow: the vertices kept, the sides added, the outline. */
    barrels: { 'upper-arm': barrelFrom(barrel.outer, barrel.inner, barrelSides), 'lower-arm': barrelFrom(forearm.outer, forearm.inner, forearmSides) },
    /** The claw of an arm whose hand is drawn on its own. */
    claw: fist === undefined ? CLAW.map(hand) : [],
  };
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

function processFile({ file, type, hand, fist, end, barrel, forearm }) {
  const source = splitShared(clean(fs.readFileSync(path.join(ASSETS, file), 'utf8')), type, hand);
  const document = parse(source);
  const paths = drawnPaths(document);
  const outlines = Object.fromEntries(ARMS.map((arm) => [arm, findOutline(paths, type, arm)]));
  const axis = armsAxis(outlines);
  const edits = [], report = [file], bottoms = {};
  let order = 0;
  const indentOf = (node) => /[ \t]*$/.exec(source.slice(0, node.startIndex))[0];
  const after = (node, text) => edits.push({ start: node.endIndex + 1, end: node.endIndex + 1, text: `\n${indentOf(node)}${text}`, order: order++ });
  // Written before the element, whatever else is done to it: applied last of the edits at its start.
  const before = (node, text) => edits.push({ start: node.startIndex, end: node.startIndex, text: `${text}\n${indentOf(node)}`, order: -1 });
  const retag = (node, arm, ends) => edits.push({ start: node.startIndex, end: source.indexOf('>', node.startIndex) + 1,
    text: tagged(source.slice(node.startIndex, source.indexOf('>', node.startIndex) + 1), arm, ends), order: order++ });
  const cloneId = (tag, node, ends) => (node.attribs.id ? setAttribute(tag, 'id', `${node.attribs.id}-${ends}`) : tag);
  const shapes = {};

  for (const arm of ARMS) {
    const outline = outlines[arm];
    const box = handBox(hand, arm, axis);
    const inHand = (points) => Boolean(box) && within(boundsOf(points), box);
    const shape = shapes[arm] = armShapes(outline.points, { fist, end, barrel, forearm });

    // The copies of the outline: what fills and strokes the arm, and its shadow, which lies shifted.
    const bodies = [];
    let shadow = null, hands = 0, handBottom = -Infinity, shift = [0, 0];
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
      const offset = subtract(entry.points[copy][0], outline.points[0]), back = invert(entry.matrix);
      /** Points of the diagram as this copy draws them, and an outline of such points. */
      const local = ([x, y]) => applyMatrix(back, [x + offset[0], y + offset[1]]);
      const lines = (points, first = 'M') => points.map((point, index) => ({ type: index ? 'L' : first, points: [local(point)] }));
      const drawn = (points) => formatPath([{ segments: lines(points), closed: true }]);
      const subpath = entry.subpaths[copy];
      const barrelOf = ({ kept, sides }) => formatPath([{ segments: [...chain(subpath, kept), ...lines(sides, 'L')], closed: true }]);
      const item = { node: entry.node, tag, drawn };
      if (Math.hypot(...offset) > 1) { shadow = item; shift = offset; } else bodies.push(item);
      handBottom = Math.max(handBottom, boundsOf(entry.points.flat()).y1);

      // With its hand; without it, for the claw; and as a barrel from the elbow or from the shoulder.
      if (handSubs.some(Boolean)) {
        // The outline with its hand: one contour per form, so each form has a single location contour.
        retag(entry.node, arm, 'hand');
        after(entry.node, tagged(cloneId(setAttribute(tag, 'd', formatPath([entry.subpaths[copy]])), entry.node, 'claw'), arm, 'claw', true));
      } else {
        retag(entry.node, arm, 'hand claw');
      }
      for (const [ends, form] of Object.entries(shape.barrels)) {
        after(entry.node, tagged(cloneId(setAttribute(tag, 'd', barrelOf(form)), entry.node, ends), arm, ends, true));
      }
    }
    if (!shadow || bodies.length === 0) throw new Error(`${file}: ${arm} outline has no stroke or shadow of its own`);
    if (hand && hands === 0) throw new Error(`${file}: no hand found for ${arm}`);

    // The claw lies behind the arm, painted as the arm is; its shadow with the arm's own.
    const plain = (tag) => tag.replace(/\s(?:id|class|data-loc)="[^"]*"/g, '');
    const pieces = shape.claw, ends = 'claw';
    if (pieces.length) {
      before(shadow.node, pieces.map((piece) => tagged(plain(setAttribute(shadow.tag, 'd', shadow.drawn(piece))), arm, ends, true)).join(`\n${indentOf(shadow.node)}`));
      before(bodies[0].node, pieces.flatMap((piece) => bodies.map((body) => tagged(plain(setAttribute(body.tag, 'd', body.drawn(piece))), arm, ends, true)))
        .join(`\n${indentOf(bodies[0].node)}`));
    }

    // Where each form of the arm ends: its lowest drawn point, shadow included.
    const lowest = (...outlinesDrawn) => round(Math.max(...outlinesDrawn.flat().map(([, y]) => y)) + Math.max(0, shift[1]), 2);
    const clawBottom = shape.claw.length ? lowest(outline.points, ...shape.claw) : round(handBottom, 2);
    bottoms[arm] = `hand:${round(handBottom, 2)} claw:${clawBottom} lower-arm:${lowest(shape.barrels['lower-arm'].outline)} upper-arm:${lowest(shape.barrels['upper-arm'].outline)}`;
    report.push(`  ${arm}: ${bodies.length + 1} outline paths, ${hands} hand paths, ends at ${bottoms[arm]}`);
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
      const tagEnd = source.indexOf('>', node.startIndex) + 1;
      edits.push({ start: node.startIndex, end: tagEnd, text: setAttribute(source.slice(node.startIndex, tagEnd), 'data-mekbay-arm-label', arm), order: order++ });
    }
    report.push(`  ${arm}: ${names.length + 1} label texts`);
  }

  // The pip placeholders. The canon map ends above the hand, so it serves every arm with a forearm; the area is the
  // arm's own, drawn again for each outline that differs.
  const areas = {};
  for (const arm of ARMS) {
    const { canon, fills } = placeholders(document, type, arm);
    if (fills.length !== 1) throw new Error(`${file}: ${arm} needs one fill area`);
    for (const node of canon) retag(node, arm, 'hand claw lower-arm');
    const [fill] = fills;
    retag(fill, arm, 'hand claw');
    if (/transform-origin/.test(fill.attribs.style ?? '')) throw new Error(`${file}: the ${arm} area turns about a CSS origin`);
    areas[arm] = { fill, toRoot: rootMatrix(fill), d: fill.attribs.d };
  }
  // A right arm written as the left one's area, mirrored, stays that: both sides then get the same pips.
  const twins = areas.LA.d === areas.RA.d;
  for (const arm of ARMS) {
    const entry = areas[arm], outline = outlines[arm].points, shape = shapes[arm];
    const fromRoot = invert(entry.toRoot);
    const whole = flattenPath(entry.d).map((loop) => loop.map((point) => applyMatrix(entry.toRoot, point)));
    const clearance = (loops, border) => Math.min(...loops.flat().map((point) => boundaryDistance(point, [border])));
    const kept = clearance(whole, outline);
    if (arm === 'RA' && twins) {
      entry.forms = areas.LA.forms;
    } else {
      // One outline again: the largest loop, turning the way the area did.
      const turn = Math.sign(signedArea(whole[0]));
      const largest = (loops) => {
        const [loop] = [...loops].sort((first, second) => Math.abs(signedArea(second)) - Math.abs(signedArea(first)));
        return Math.sign(signedArea(loop)) === turn ? loop : loop.slice().reverse();
      };
      const fit = (loops, free, distance) => fitToFree(loops, free, distance, TRIM_CELL, TRIM_TOLERANCE, 1);
      const inside = (border) => (x, y) => insideLoops([x, y], [border]);
      const forms = [];
      // A barrel: all of it at that distance, but above where it begins the area the arm already had.
      for (const [ends, { outline: border, begins }] of Object.entries(shape.barrels)) {
        const below = begins + 2 * shape.t;
        forms.push([ends, largest(fit(fit([border], inside(border), kept), (x, y) => shape.along([x, y]) > below || insideLoops([x, y], whole), 0)), border]);
      }
      entry.forms = forms.map(([ends, loop, border]) => {
        const now = clearance([loop], border);
        if (now < kept - 0.3) throw new Error(`${file}: the ${ends} area of ${arm} comes within ${round(now, 2)} of its border (with its hand: ${round(kept, 2)})`);
        report.push(`  ${arm} ${ends} area: ${round(now, 2)} from the border (with its hand: ${round(kept, 2)})`);
        return [ends, simplifyLoop(loop.map((point) => applyMatrix(fromRoot, point)), 0.02)];
      });
    }
    for (const [ends, loop] of entry.forms) {
      const d = `M ${loop.map(([x, y]) => `${round(x, 3)} ${round(y, 3)}`).join(' L ')} Z`;
      after(entry.fill, tagged(setAttribute(tagText(source, entry.fill), 'd', d), arm, ends, true));
    }
  }

  let result = applyEdits(source, edits);
  result = result.replace(/<svg\b/, (match) => `${match}${ARMS.map((arm) => ` data-mekbay-arm-bottom-${arm.toLowerCase()}="${bottoms[arm]}"`).join('')}`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, file), result);
  return report;
}

for (const entry of FILES) console.log(processFile(entry).join('\n'));
