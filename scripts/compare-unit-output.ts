// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

/**
 * Unit Metadata Comparison Script
 *
 * Incrementally validates the TypeScript UnitMetadataBuilder output against
 * the Java-generated `units.json` oracle. The script:
 *
 *   1. Loads `units.json` as the source of truth
 *   2. For each oracle entry (filtered by --type / --unit):
 *      a. Finds the unit file on disk via `unitFile` path
 *      b. Parses it into an entity via `parseEntity()`
 *      c. Projects every entity through the same `UnitMetadataBuilder`
 *      d. Compares each checked field against the oracle
 *   3. Prints a summary of matches, mismatches, and errors
 *
 * Usage:
 *   npx tsx scripts/compare-unit-output.ts                          # all units
 *   npx tsx scripts/compare-unit-output.ts --type Mek               # only Meks
 *   npx tsx scripts/compare-unit-output.ts --unit "Atlas AS7-D"     # single unit
 *   npx tsx scripts/compare-unit-output.ts --unit "King*"           # glob match
 *   npx tsx scripts/compare-unit-output.ts --fields chassis,model   # check only these
 *   npx tsx scripts/compare-unit-output.ts --all-non-as             # strict non-AS parity gate
 *   npx tsx scripts/compare-unit-output.ts --verbose                # show every mismatch
 *   node --expose-gc --import tsx scripts/compare-unit-output.ts --profile # batch timing/heap
 *   npx tsx scripts/compare-unit-output.ts --fail-on-mismatch       # exit 1 on any failure
 *   npx tsx scripts/compare-unit-output.ts --output results.json   # every unit and full mismatch values
 *
 * Array order is deliberately ignored at every nesting level. Arrays are
 * compared as multisets, so duplicate values still have to match.
 */

import * as fs from 'fs';
import * as path from 'path';
import { EquipmentRegistry } from '../src/app/models/equipment-lookup';
import { createEquipment, type EquipmentMap, type RawEquipmentData } from '../src/app/models/equipment.model';
import { equipmentCatalogEntriesIncludingSupplements } from '../src/app/models/equipment-catalog-supplements';
import { parseEntity } from '../src/app/models/entity/parse-entity';
import { UnitMetadataBuilder } from '../src/app/utils/unit-metadata-builder';
import { CORE_2026_RULESET } from '../src/app/models/cbt-ruleset.model';
import type { SpriteManifest } from '../src/app/services/sprite-storage.service';
import { createUnitIconResolver } from '../src/app/utils/unit-sprite-resolver';
import type { Sourcebook } from '../src/app/models/sourcebook.model';
import type { Quirk } from '../src/app/models/quirks.model';
import { getOracleFieldName, isCalculableLoadoutTons } from './loadout-tonnage-oracle';
import {
  formatBoundedDiagnosticValue,
  unorderedStructuralEqual,
} from './lib/unordered-value-comparison';
import { nativeMulIdForComparison, nativeUnitSourceDeclaresUuid } from './lib/native-unit-source-identity';

// ═══════════════════════════════════════════════════════════════════════════
// Types
// ═══════════════════════════════════════════════════════════════════════════

type CompareType = 'exact' | 'numeric' | 'setCompare' | 'componentSet' | 'skip';
type ParityStatus = 'verified' | 'partial' | 'missing';
type IssueKind =
  | 'value-mismatch'
  | 'missing-output'
  | 'output-schema';

interface FieldCheck {
  field: string;
  compare: CompareType;
  tolerance?: number;
  parity: ParityStatus;
}

interface CompareResult {
  unitName: string;
  unitFile: string;
  status: 'match' | 'mismatch' | 'parse-error' | 'build-error' | 'file-missing';
  issues: FieldIssue[];
  error?: string;
}

interface FieldIssue {
  kind: IssueKind;
  field: string;
  expected: unknown;
  actual: unknown;
  message?: string;
}

// ═══════════════════════════════════════════════════════════════════════════
// Checked-fields registry - grows as we implement more fields
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Fields that are currently checked against the oracle.
 * Add new entries here as each field is implemented and validated.
 *
 * Parity order is intentional:
 *   1. Complete every non-`.as` property except `name`.
 *   2. Implement Alpha Strike conversion and complete every property in `.as`.
 *   3. Enable `name`, which is composite stripped metadata built from the
 *      finalized Alpha Strike TP and the unit identity fields.
 */
const CHECKED_FIELDS: FieldCheck[] = [
  // ── Phase 0: Identity ──────────────────────────────────────────────
  { field: 'uuid',          compare: 'exact', parity: 'verified' },
  { field: 'chassis',       compare: 'exact', parity: 'verified' },
  { field: 'model',         compare: 'exact', parity: 'verified' },
  { field: 'year',          compare: 'exact', parity: 'verified' },
  { field: 'tons',          compare: 'exact', parity: 'verified' },
  { field: 'loadoutTonnage', compare: 'numeric', tolerance: 0, parity: 'verified' },
  { field: 'omni',          compare: 'exact', parity: 'verified' },
  { field: 'role',          compare: 'exact', parity: 'verified' },
  { field: 'source',        compare: 'setCompare', parity: 'verified' },
  { field: 'published',     compare: 'setCompare', parity: 'verified' },
  { field: 'rulesRefs',     compare: 'exact', parity: 'verified' },
  // Legacy compatibility mirror; as.PV is authoritative.
  { field: 'pv',            compare: 'skip', parity: 'missing' },
  { field: 'type',          compare: 'exact', parity: 'verified' },
  { field: 'mul1id',        compare: 'exact', parity: 'verified' },
  { field: 'engine',        compare: 'exact', parity: 'verified' },
  { field: 'engineRating',  compare: 'exact', parity: 'verified' },
  { field: 'armorType',     compare: 'exact', parity: 'verified' },
  { field: 'structureType', compare: 'exact', parity: 'verified' },
  { field: 'patchworkLayout', compare: 'exact', parity: 'verified' },
  { field: 'hybridLayout',  compare: 'exact', parity: 'verified' },
  { field: 'armor',         compare: 'exact', parity: 'verified' },
  { field: 'techBase',      compare: 'exact', parity: 'verified' },
  { field: 'mixed',      compare: 'exact', parity: 'verified' },

  // ── Phase 1: Movement ──────────────────────────────────────────────
  { field: 'walk',          compare: 'exact', parity: 'verified' },
  { field: 'run',           compare: 'exact', parity: 'verified' },
  { field: 'jump',          compare: 'exact', parity: 'verified' },
  { field: 'walk2',         compare: 'exact', parity: 'verified' },
  { field: 'run2',          compare: 'exact', parity: 'verified' },
  { field: 'jump2',         compare: 'exact', parity: 'verified' },

  // ── Remaining non-Alpha Strike fields ──────────────────────────────
  { field: 'armorPer',       compare: 'exact', parity: 'verified' },
  { field: 'bv',             compare: 'numeric', tolerance: 0, parity: 'verified' },
  { field: 'c3',             compare: 'exact', parity: 'verified' },
  { field: 'canon',          compare: 'exact', parity: 'verified' },
  { field: 'canAntiMech',    compare: 'exact', parity: 'verified' },
  { field: 'capital',        compare: 'exact', parity: 'verified' },
  { field: 'cargo',          compare: 'exact', parity: 'verified' },
  { field: 'comp',           compare: 'componentSet', parity: 'verified' },
  { field: 'cost',           compare: 'numeric', tolerance: 0, parity: 'verified' },
  { field: 'crewSize',       compare: 'exact', parity: 'verified' },
  { field: 'diss',           compare: 'exact', parity: 'verified' },
  { field: 'dissipation',    compare: 'numeric', tolerance: 0, parity: 'verified' },
  { field: 'dpt',            compare: 'numeric', tolerance: 0, parity: 'missing' },
  { field: 'engineHS',       compare: 'exact', parity: 'verified' },
  { field: 'engineHSType',   compare: 'exact', parity: 'verified' },
  { field: 'features',       compare: 'setCompare', parity: 'verified' },
  { field: 'fluff',          compare: 'exact', parity: 'missing' },
  { field: 'heat',           compare: 'numeric', tolerance: 0, parity: 'verified' },
  { field: 'icon',           compare: 'exact', parity: 'verified' },
  { field: 'internal',       compare: 'exact', parity: 'verified' },
  { field: 'level',          compare: 'exact', parity: 'verified' },
  { field: 'moveType',       compare: 'exact', parity: 'verified' },
  { field: 'offSpeedFactor', compare: 'exact', parity: 'verified' },
  { field: 'quirks',         compare: 'setCompare', parity: 'verified' },
  { field: 'sheets',         compare: 'exact', parity: 'missing' },
  { field: 'squadSize',      compare: 'exact', parity: 'verified' },
  { field: 'squads',         compare: 'exact', parity: 'verified' },
  { field: 'su',             compare: 'exact', parity: 'verified' },
  { field: 'subtype',        compare: 'exact', parity: 'verified' },
  { field: 'techRating',     compare: 'exact', parity: 'verified' },
  { field: 'umu',            compare: 'exact', parity: 'verified' },
  { field: 'weightClass',    compare: 'exact', parity: 'verified' },
  { field: 'unitFile',       compare: 'exact', parity: 'verified' },

  // ── Phase 2: Alpha Strike ──────────────────────────────────────────
  { field: 'as.Arm',       compare: 'exact', parity: 'verified' },
  { field: 'as.MV',        compare: 'exact', parity: 'verified' },
  { field: 'as.MVm',       compare: 'exact', parity: 'verified' },
  { field: 'as.MVp',       compare: 'exact', parity: 'verified' },
  { field: 'as.OV',        compare: 'exact', parity: 'verified' },
  { field: 'as.PV',        compare: 'exact', parity: 'verified' },
  { field: 'as.SZ',        compare: 'exact', parity: 'verified' },
  { field: 'as.Str',       compare: 'exact', parity: 'verified' },
  { field: 'as.TMM',       compare: 'exact', parity: 'verified' },
  { field: 'as.TP',        compare: 'exact', parity: 'verified' },
  { field: 'as.Th',        compare: 'exact', parity: 'verified' },
  { field: 'as.dmg',       compare: 'exact', parity: 'verified' },
  { field: 'as.frontArc',  compare: 'exact', parity: 'verified' },
  { field: 'as.leftArc',   compare: 'exact', parity: 'verified' },
  { field: 'as.rearArc',   compare: 'exact', parity: 'verified' },
  { field: 'as.rightArc',  compare: 'exact', parity: 'verified' },
  { field: 'as.specials',  compare: 'setCompare', parity: 'verified' },
  { field: 'as.usesArcs',  compare: 'exact', parity: 'verified' },
  { field: 'as.usesE',     compare: 'exact', parity: 'verified' },
  { field: 'as.usesOV',    compare: 'exact', parity: 'verified' },
  { field: 'as.usesTh',    compare: 'exact', parity: 'verified' },

  // ── Phase 3: Composite name (only after complete `.as` parity) ─────
  { field: 'name', compare: 'exact', parity: 'verified' },
];

// ═══════════════════════════════════════════════════════════════════════════
// CLI argument parsing
// ═══════════════════════════════════════════════════════════════════════════

const args = process.argv.slice(2);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const WORKSPACE_ROOT = path.resolve(PROJECT_ROOT, '..');
function getArg(name: string, defaultValue: string): string {
  const idx = args.indexOf(`--${name}`);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defaultValue;
}
const hasFlag = (name: string) => args.includes(`--${name}`);

const FIXTURE_ROOT = path.join(PROJECT_ROOT, 'scripts', 'fixtures');
const UNITS_JSON_PATH = path.resolve(getArg('oracle', path.join(FIXTURE_ROOT, 'units.json')));
const UNIT_FILES_DIR = path.resolve(getArg('unitfiles', path.join(WORKSPACE_ROOT, 'mm-data', 'data', 'mekfiles')));
const SPRITE_MANIFEST_PATH = path.join(PROJECT_ROOT, 'public', 'online-assets', 'generated', 'sprites', 'unit-icons.json');
const TYPE_FILTER = getArg('type', '');
const UNIT_FILTER = getArg('unit', '');
const FIELDS_FILTER = getArg('fields', '');
const EXCLUDE_FIELDS = getArg('exclude-fields', '');
const OUTPUT_PATH = getArg('output', '');
const VERBOSE = hasFlag('verbose');
const FAIL_ON_MISMATCH = hasFlag('fail-on-mismatch');
const ALL_NON_AS = hasFlag('all-non-as');
const PROFILE = hasFlag('profile');
const STRICT = FAIL_ON_MISMATCH || ALL_NON_AS;

type ProfileStage =
  | 'read'
  | 'parse'
  | 'summary'
  | 'compare';
const PROFILE_TOTALS = new Map<ProfileStage, { calls: number; elapsedMs: number }>();

const VALUE_OPTIONS = new Set([
  'oracle', 'unitfiles', 'type', 'unit', 'fields', 'exclude-fields', 'output',
]);
const FLAG_OPTIONS = new Set(['verbose', 'fail-on-mismatch', 'all-non-as', 'profile']);

function validateArguments(): void {
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (!argument.startsWith('--')) {
      throw new Error(`Unexpected argument: ${argument}`);
    }

    const name = argument.slice(2);
    if (FLAG_OPTIONS.has(name)) continue;
    if (!VALUE_OPTIONS.has(name)) throw new Error(`Unknown option: --${name}`);

    const value = args[index + 1];
    if (!value || value.startsWith('--')) {
      throw new Error(`Option --${name} requires a value.`);
    }
    index++;
  }

  if (ALL_NON_AS && (FIELDS_FILTER || EXCLUDE_FIELDS)) {
    throw new Error('--all-non-as cannot be combined with --fields or --exclude-fields.');
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Equipment database loading
// ═══════════════════════════════════════════════════════════════════════════

function loadEquipmentRegistry(): EquipmentRegistry {
  const fixturesPath = path.join(__dirname, 'fixtures', 'equipment2.json');
  if (!fs.existsSync(fixturesPath)) {
    console.error(`Equipment file not found: ${fixturesPath}`);
    console.error('Copy equipment2.json into scripts/fixtures/');
    process.exit(1);
  }

  const raw: RawEquipmentData = JSON.parse(fs.readFileSync(fixturesPath, 'utf-8'));
  const equipmentDb: EquipmentMap = {};
  let loaded = 0;
  let failed = 0;

  for (const [internalName, rawEquipment] of equipmentCatalogEntriesIncludingSupplements(raw.equipment)) {
    try {
      equipmentDb[internalName] = createEquipment(rawEquipment);
      loaded++;
    } catch {
      failed++;
    }
  }

  const registry = new EquipmentRegistry(equipmentDb);
  console.log(`Equipment DB: ${loaded} loaded, ${failed} failed, ${registry.lookupKeyCount} lookup keys`);
  return registry;
}

function loadSourcebooks(): ReadonlyMap<string, Sourcebook> {
  const sourcebooksPath = path.join(__dirname, '..', 'public', 'online-assets', 'generated', 'sourcebooks.json');
  const sourcebooks: Sourcebook[] = JSON.parse(fs.readFileSync(sourcebooksPath, 'utf-8'));
  return new Map(sourcebooks.map(sourcebook => [sourcebook.abbrev, sourcebook]));
}

function loadQuirks(): ReadonlyMap<string, Quirk> {
  const quirksPath = path.join(__dirname, 'fixtures', 'quirks.json');
  const data = JSON.parse(fs.readFileSync(quirksPath, 'utf-8')) as { quirks: Quirk[] };
  return new Map(data.quirks.map(quirk => [quirk.key, quirk]));
}

// ═══════════════════════════════════════════════════════════════════════════
// Oracle loading & filtering
// ═══════════════════════════════════════════════════════════════════════════

interface OracleEntry {
  [key: string]: unknown;
  name: string;
  chassis: string;
  model: string;
  type: string;
  unitFile: string;
}

interface OracleDocument {
  version: number;
  units: OracleEntry[];
}

type PlainObject = Record<string, unknown>;

const OPTIONAL_FIELDS = new Set([
  'capital', 'cargo', 'diss', 'fluff', 'hybridLayout', 'patchworkLayout',
]);
const BOOLEAN_FIELDS = new Set(['canAntiMech', 'canon', 'mixed']);
const STRING_FIELDS = new Set([
  'uuid', 'armorType', 'c3', 'chassis', 'icon', 'level', 'model', 'moveType', 'name',
  'role', 'subtype', 'techBase', 'techRating', 'type', 'unitFile', 'weightClass',
]);
const NULLABLE_STRING_FIELDS = new Set(['engine', 'engineHSType', 'structureType']);
const NULLABLE_NUMBER_FIELDS = new Set(['dissipation', 'heat', 'mul1id']);
const NUMBER_FIELDS = new Set([
  'armor', 'armorPer', 'bv', 'cost', 'crewSize', 'dpt', 'engineHS', 'engineRating',
  'mul1id', 'internal', 'jump', 'jump2', 'offSpeedFactor', 'omni',
  'loadoutTons', 'pv', 'run', 'run2', 'squadSize', 'squads', 'su', 'tons', 'umu', 'walk', 'walk2', 'year',
]);
const STRING_ARRAY_FIELDS = new Set(['features', 'published', 'quirks', 'sheets', 'source']);
const COMPONENT_REQUIRED_FIELDS = new Set(['id', 'n', 'p', 'q', 't']);
const COMPONENT_OPTIONAL_FIELDS = new Set([
  'bay', 'c', 'cw', 'd', 'l', 'm', 'md', 'os', 'q2', 'r', 'rear',
]);
const MATERIAL_LAYOUT_ENTRY_FIELDS = new Set(['clan', 'type']);

function isPlainObject(value: unknown): value is PlainObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(value: PlainObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function validateFiniteNumber(value: unknown): string | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? null
    : `expected a finite number, received ${describeValue(value)}`;
}

function validateStringArray(value: unknown): string | null {
  if (!Array.isArray(value)) return `expected an array, received ${describeValue(value)}`;
  const invalidIndex = value.findIndex(item => typeof item !== 'string');
  return invalidIndex < 0
    ? null
    : `expected a string at index ${invalidIndex}, received ${describeValue(value[invalidIndex])}`;
}

function validateRulesRefs(value: unknown): string | null {
  if (!Array.isArray(value)) return `expected an array, received ${describeValue(value)}`;
  for (let combinationIndex = 0; combinationIndex < value.length; combinationIndex += 1) {
    const combination = value[combinationIndex];
    if (!Array.isArray(combination) || combination.length === 0) {
      return `rulesRefs[${combinationIndex}] must be a nonempty array`;
    }
    const invalidBook = combination.findIndex(book => typeof book !== 'string' || book.length === 0);
    if (invalidBook >= 0) {
      return `rulesRefs[${combinationIndex}][${invalidBook}] must be a nonempty string`;
    }
  }
  return null;
}

function validateNumberArray(value: unknown): string | null {
  if (!Array.isArray(value)) return `expected an array, received ${describeValue(value)}`;
  const invalidIndex = value.findIndex(item => typeof item !== 'number' || !Number.isFinite(item));
  return invalidIndex < 0
    ? null
    : `expected a finite number at index ${invalidIndex}, received ${describeValue(value[invalidIndex])}`;
}

function validateKnownKeys(
  value: PlainObject,
  required: ReadonlySet<string>,
  optional: ReadonlySet<string>,
): string | null {
  const missing = [...required].filter(key => !hasOwn(value, key));
  if (missing.length > 0) return `missing required properties: ${missing.join(', ')}`;

  const unknown = Object.keys(value).filter(key => !required.has(key) && !optional.has(key));
  return unknown.length > 0 ? `unknown properties: ${unknown.join(', ')}` : null;
}

function validateComponent(value: unknown, location = 'component'): string | null {
  if (!isPlainObject(value)) return `${location} must be an object, received ${describeValue(value)}`;

  const keysError = validateKnownKeys(value, COMPONENT_REQUIRED_FIELDS, COMPONENT_OPTIONAL_FIELDS);
  if (keysError) return `${location}: ${keysError}`;

  for (const field of ['id', 'n', 't']) {
    if (typeof value[field] !== 'string') {
      return `${location}.${field} must be a string, received ${describeValue(value[field])}`;
    }
  }
  for (const field of ['p', 'q', 'q2', 'os', 'cw']) {
    if (hasOwn(value, field)) {
      const error = validateFiniteNumber(value[field]);
      if (error) return `${location}.${field}: ${error}`;
    }
  }
  for (const field of ['c', 'd', 'l', 'm', 'md', 'r']) {
    if (hasOwn(value, field) && typeof value[field] !== 'string') {
      return `${location}.${field} must be a string, received ${describeValue(value[field])}`;
    }
  }
  if (hasOwn(value, 'rear') && typeof value['rear'] !== 'boolean') {
    return `${location}.rear must be a boolean, received ${describeValue(value['rear'])}`;
  }
  if (hasOwn(value, 'bay')) {
    if (!Array.isArray(value['bay'])) return `${location}.bay must be an array`;
    for (let index = 0; index < value['bay'].length; index++) {
      const error = validateComponent(value['bay'][index], `${location}.bay[${index}]`);
      if (error) return error;
    }
  }
  return null;
}

function validateComponents(value: unknown): string | null {
  if (!Array.isArray(value)) return `expected an array, received ${describeValue(value)}`;
  for (let index = 0; index < value.length; index++) {
    const error = validateComponent(value[index], `comp[${index}]`);
    if (error) return error;
  }
  return null;
}

function validateCargo(value: unknown): string | null {
  if (!Array.isArray(value)) return `expected an array, received ${describeValue(value)}`;
  const required = new Set(['capacity', 'doors', 'n', 'type']);
  for (let index = 0; index < value.length; index++) {
    const cargo = value[index];
    if (!isPlainObject(cargo)) return `cargo[${index}] must be an object`;
    const keysError = validateKnownKeys(cargo, required, new Set());
    if (keysError) return `cargo[${index}]: ${keysError}`;
    if (typeof cargo['capacity'] !== 'string' || typeof cargo['type'] !== 'string') {
      return `cargo[${index}].capacity and .type must be strings`;
    }
    for (const field of ['doors', 'n']) {
      const error = validateFiniteNumber(cargo[field]);
      if (error) return `cargo[${index}].${field}: ${error}`;
    }
  }
  return null;
}

function validateCapital(value: unknown): string | null {
  if (!isPlainObject(value)) return `expected an object, received ${describeValue(value)}`;
  const fields = new Set([
    'dropshipCapacity', 'escapePods', 'gravDecks', 'kfIntegrity', 'lifeBoats', 'sailIntegrity',
  ]);
  const keysError = validateKnownKeys(value, fields, new Set());
  if (keysError) return keysError;
  for (const field of fields) {
    const error = field === 'gravDecks'
      ? validateNumberArray(value[field])
      : validateFiniteNumber(value[field]);
    if (error) return `${field}: ${error}`;
  }
  return null;
}

function validateFluff(value: unknown): string | null {
  if (!isPlainObject(value)) return `expected an object, received ${describeValue(value)}`;
  const keysError = validateKnownKeys(value, new Set(['img']), new Set());
  if (keysError) return keysError;
  return typeof value['img'] === 'string'
    ? null
    : `img must be a string, received ${describeValue(value['img'])}`;
}

function validateMaterialLayout(value: unknown): string | null {
  if (!isPlainObject(value)) return `expected an object, received ${describeValue(value)}`;
  const locations = Object.entries(value);
  if (locations.length === 0) return 'expected at least one location';

  for (const [location, material] of locations) {
    if (location.length === 0) return 'location names must be nonempty';
    if (!isPlainObject(material)) {
      return `${location} must be an object, received ${describeValue(material)}`;
    }
    const keysError = validateKnownKeys(material, MATERIAL_LAYOUT_ENTRY_FIELDS, new Set());
    if (keysError) return `${location}: ${keysError}`;
    if (!Number.isInteger(material['type'])) return `${location}.type must be an integer`;
    if (typeof material['clan'] !== 'boolean') return `${location}.clan must be a boolean`;
  }
  return null;
}

function validateNonAsField(field: string, value: unknown): string | null {
  if (STRING_FIELDS.has(field)) {
    if (typeof value !== 'string') return `expected a string, received ${describeValue(value)}`;
    if (field === 'unitFile') {
      if (value.length === 0 || path.isAbsolute(value)) return 'expected a nonempty relative path';
      const relative = path.relative(UNIT_FILES_DIR, path.resolve(UNIT_FILES_DIR, value));
      if (relative.startsWith('..') || path.isAbsolute(relative)) return 'path escapes the unit-files directory';
    }
    return null;
  }
  if (NULLABLE_STRING_FIELDS.has(field)) {
    return value === null || typeof value === 'string'
      ? null
      : `expected a string or null, received ${describeValue(value)}`;
  }
  if (NULLABLE_NUMBER_FIELDS.has(field)) {
    return value === null ? null : validateFiniteNumber(value);
  }
  if (NUMBER_FIELDS.has(field)) return validateFiniteNumber(value);
  if (STRING_ARRAY_FIELDS.has(field)) return validateStringArray(value);
  if (BOOLEAN_FIELDS.has(field)) {
    return typeof value === 'boolean' ? null : `expected a boolean, received ${describeValue(value)}`;
  }
  if (field === 'diss') return validateNumberArray(value);
  if (field === 'comp') return validateComponents(value);
  if (field === 'cargo') return validateCargo(value);
  if (field === 'capital') return validateCapital(value);
  if (field === 'fluff') return validateFluff(value);
  if (field === 'patchworkLayout' || field === 'hybridLayout') return validateMaterialLayout(value);
  if (field === 'rulesRefs') return validateRulesRefs(value);
  return `no runtime schema is registered for ${field}`;
}

function validateOracleDocument(value: unknown): OracleDocument {
  const errors: string[] = [];
  if (!isPlainObject(value)) throw new Error('Oracle root must be an object.');
  if (validateFiniteNumber(value['version'])) errors.push('version must be a finite number');
  if (!Array.isArray(value['units'])) errors.push('units must be an array');
  if (errors.length > 0) throw new Error(`Invalid oracle document: ${errors.join('; ')}`);

  const units = value['units'] as unknown[];
  const activeChecks = getActiveChecks();
  const fieldsToCheck = activeChecks.filter(check => !check.field.startsWith('as.'));
  const requiresAlphaStrike = activeChecks.some(check => check.field.startsWith('as.'));
  for (let index = 0; index < units.length; index++) {
    const unit = units[index];
    if (!isPlainObject(unit)) {
      errors.push(`units[${index}] must be an object`);
      continue;
    }

    for (const check of fieldsToCheck) {
      const oracleField = getOracleFieldName(check.field);
      if (!hasOwn(unit, oracleField)) {
        if (!OPTIONAL_FIELDS.has(oracleField)) {
          errors.push(`units[${index}].${oracleField} is required`);
        }
        continue;
      }
      const error = validateNonAsField(oracleField, unit[oracleField]);
      if (error) errors.push(`units[${index}].${oracleField}: ${error}`);
    }

    if (requiresAlphaStrike && (!hasOwn(unit, 'as') || !isPlainObject(unit['as']))) {
      errors.push(`units[${index}].as must be an object`);
    }
    if (errors.length >= 20) break;
  }

  if (errors.length > 0) {
    throw new Error(`Oracle schema validation failed:\n  ${errors.join('\n  ')}`);
  }
  return value as unknown as OracleDocument;
}

function loadOracle(): OracleEntry[] {
  if (!fs.existsSync(UNITS_JSON_PATH)) {
    throw new Error(`units.json not found: ${UNITS_JSON_PATH}`);
  }

  console.log(`Loading oracle: ${UNITS_JSON_PATH}`);
  const data = validateOracleDocument(JSON.parse(fs.readFileSync(UNITS_JSON_PATH, 'utf-8')) as unknown);
  const units = data.units;
  console.log(`Oracle contains ${units.length} units`);
  return units;
}

/**
 * Converts a user glob pattern (e.g. "King*") to a RegExp for matching
 * against chassis + model display names.
 */
function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}

function filterOracle(entries: OracleEntry[]): OracleEntry[] {
  let filtered = entries;

  if (TYPE_FILTER) {
    filtered = filtered.filter(e => e.type.toLowerCase() === TYPE_FILTER.toLowerCase());
    console.log(`Filtered to type "${TYPE_FILTER}": ${filtered.length} units`);
  }

  if (UNIT_FILTER) {
    const regex = globToRegex(UNIT_FILTER);
    filtered = filtered.filter(e => {
      const displayName = `${e.chassis} ${e.model}`.trim();
      return regex.test(displayName) || regex.test(e.name);
    });
    console.log(`Filtered to unit "${UNIT_FILTER}": ${filtered.length} units`);
  }

  return filtered;
}

// ═══════════════════════════════════════════════════════════════════════════
// Field selection
// ═══════════════════════════════════════════════════════════════════════════

function getActiveChecks(): FieldCheck[] {
  let checks = ALL_NON_AS
    ? CHECKED_FIELDS.filter(check => !check.field.startsWith('as.'))
    : FIELDS_FILTER
      ? [...CHECKED_FIELDS]
      : CHECKED_FIELDS.filter(check => check.parity === 'verified');

  // --fields filter: only check these specific fields
  if (FIELDS_FILTER) {
    const allowed = new Set(FIELDS_FILTER.split(',').map(f => f.trim()));
    const unknown = [...allowed].filter(field => !CHECKED_FIELDS.some(check => check.field === field));
    if (unknown.length > 0) throw new Error(`Unknown fields: ${unknown.join(', ')}`);
    checks = checks.filter(c => allowed.has(c.field));
  }

  // --exclude-fields filter: check all except these
  if (EXCLUDE_FIELDS) {
    const excluded = new Set(EXCLUDE_FIELDS.split(',').map(f => f.trim()));
    const unknown = [...excluded].filter(field => !CHECKED_FIELDS.some(check => check.field === field));
    if (unknown.length > 0) throw new Error(`Unknown excluded fields: ${unknown.join(', ')}`);
    checks = checks.filter(c => !excluded.has(c.field));
  }

  if (checks.length === 0) throw new Error('No fields were selected for comparison.');
  return checks;
}

function validateRegistry(entries: OracleEntry[]): void {
  const oracleFields = new Set(entries.flatMap(entry => Object.keys(entry)));
  const oracleAsFields = new Set(entries.flatMap(entry => Object.keys(entry.as ?? {})));
  const registryFields = new Set(CHECKED_FIELDS.map(check => check.field));
  const coveredTopLevel = new Set(
    CHECKED_FIELDS
      .map(check => {
        if (check.field.startsWith('as.')) return 'as';
        return getOracleFieldName(check.field);
      }),
  );

  const missingTopLevel = [...oracleFields].filter(field => !coveredTopLevel.has(field));
  const missingAs = [...oracleAsFields].filter(field => !registryFields.has(`as.${field}`));
  if (missingTopLevel.length > 0 || missingAs.length > 0) {
    throw new Error(
      `CHECKED_FIELDS is incomplete. Missing top-level: ${missingTopLevel.join(', ') || 'none'}; `
      + `missing as: ${missingAs.join(', ') || 'none'}`,
    );
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// Comparison logic
// ═══════════════════════════════════════════════════════════════════════════

function compareField(check: FieldCheck, expected: any, actual: any): boolean {
  switch (check.compare) {
    case 'skip':
      return true;

    case 'exact':
      return unorderedStructuralEqual(expected, actual);

    case 'numeric': {
      const tolerance = check.tolerance ?? 0;
      if (expected === null || actual === null) return expected === actual;
      if (typeof expected !== 'number' || typeof actual !== 'number') return false;
      return Math.abs(expected - actual) <= tolerance;
    }

    case 'setCompare': {
      return unorderedStructuralEqual(expected, actual);
    }

    case 'componentSet':
      return unorderedStructuralEqual(normaliseComponentSet(expected), normaliseComponentSet(actual));

    default:
      return unorderedStructuralEqual(expected, actual);
  }
}

function normaliseComponentSet(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map(component => normaliseComponent(component));
}

function normaliseComponent(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;

  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, fieldValue]) => fieldValue !== undefined)
      .map(([key, fieldValue]) => [
        key,
        key === 'bay' ? normaliseComponentSet(fieldValue) : fieldValue,
      ]),
  );
}

function getFieldValue(value: unknown, field: string): unknown {
  return field.split('.').reduce<unknown>((current, key) => {
    if (current === null || typeof current !== 'object') return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

function hasOwnPath(value: unknown, field: string): boolean {
  const keys = field.split('.');
  let current = value;
  for (const key of keys) {
    if (!isPlainObject(current) || !hasOwn(current, key)) return false;
    current = current[key];
  }
  return true;
}

function validateOutputField(check: FieldCheck, value: unknown): string | null {
  return check.field.startsWith('as.') ? null : validateNonAsField(getOracleFieldName(check.field), value);
}

// ═══════════════════════════════════════════════════════════════════════════
// Single-unit processing
// ═══════════════════════════════════════════════════════════════════════════

function processUnit(
  oracle: OracleEntry,
  checks: FieldCheck[],
  equipmentRegistry: EquipmentRegistry,
  builder: UnitMetadataBuilder,
  sourcebooks: ReadonlyMap<string, Sourcebook>,
  quirks: ReadonlyMap<string, Quirk>,
): Omit<CompareResult, 'unitFile'> {
  const unitName = `${oracle.chassis} ${oracle.model}`.trim();

  // Resolve unit file path
  const unitFilePath = path.join(UNIT_FILES_DIR, oracle.unitFile);
  if (!fs.existsSync(unitFilePath)) {
    return { unitName, status: 'file-missing', issues: [], error: `File not found: ${unitFilePath}` };
  }

  // Parse entity
  let entity;
  let sourceDeclaresUuid = false;
  try {
    const readStartedAt = profileNow();
    const content = fs.readFileSync(unitFilePath, 'utf-8');
    sourceDeclaresUuid = nativeUnitSourceDeclaresUuid(content, unitFilePath);
    recordProfileStage('read', readStartedAt);
    const fileName = path.basename(unitFilePath);
    const parseStartedAt = profileNow();
    const parsed = parseEntity(content, fileName, equipmentRegistry, {
      sourcebookResolver: source => sourcebooks.get(source),
      quirkResolver: key => quirks.get(key),
    });
    recordProfileStage('parse', parseStartedAt);
    entity = parsed.entity;
    const errors = parsed.diagnostics.filter(diagnostic => diagnostic.severity === 'error');
    if (STRICT && errors.length > 0) {
      return {
        unitName,
        status: 'parse-error',
        issues: [],
        error: errors.map(error => `${error.field}: ${error.message}`).join('; '),
      };
    }
  } catch (err: any) {
    return {
      unitName,
      status: 'parse-error',
      issues: [],
      error: err.message || String(err),
    };
  }

  try {
    const summaryStartedAt = profileNow();
    const { comp, ...fields } = builder.build(entity, CORE_2026_RULESET, oracle.unitFile);
    // The native export groups catalog components without record-sheet inventory names.
    const metadata = { ...fields, comp: comp.map(({ inventoryNames, ...component }) => component) };
    recordProfileStage('summary', summaryStartedAt);

    // Compare fields
    const compareStartedAt = profileNow();
    const issues: FieldIssue[] = [];
    for (const check of checks) {
      // MegaMek generates a fresh UUID when the native source omits one. The
      // oracle then contains generation-time noise that cannot be reproduced.
      if (check.field === 'uuid' && !sourceDeclaresUuid) continue;
      if (check.field === 'loadoutTonnage') {
        const expected = oracle.loadoutTons;
        if (!isCalculableLoadoutTons(expected)) continue;
        const actual = metadata.loadoutTons;
        if (!compareField(check, expected, actual)) {
          issues.push(fieldIssue('value-mismatch', check.field, expected, actual));
        }
        continue;
      }
      const oracleField = getOracleFieldName(check.field);
      const rawExpected = getFieldValue(oracle, oracleField);
      const expected = check.field === 'mul1id' ? nativeMulIdForComparison(rawExpected) : rawExpected;
      const rawActual = getFieldValue(metadata, check.field);
      const actual = check.field === 'mul1id' ? nativeMulIdForComparison(rawActual) : rawActual;

      if (hasOwnPath(oracle, oracleField) && (!hasOwnPath(metadata, check.field) || actual === undefined)) {
        issues.push(fieldIssue(
          'missing-output', check.field, expected, actual,
          'required oracle field is absent from generated metadata',
        ));
        continue;
      }

      if (actual !== undefined) {
        const schemaError = validateOutputField(check, rawActual);
        if (schemaError) {
          issues.push(fieldIssue('output-schema', check.field, expected, actual, schemaError));
          continue;
        }
      }

      if (!compareField(check, expected, actual)) {
        issues.push(check.compare === 'componentSet'
          ? componentSetIssue(check.field, expected, actual)
          : fieldIssue('value-mismatch', check.field, expected, actual));
      }
    }
    recordProfileStage('compare', compareStartedAt);

    return {
      unitName,
      status: issues.length > 0 ? 'mismatch' : 'match',
      issues,
    };
  } catch (err: any) {
    return {
      unitName,
      status: 'build-error',
      issues: [],
      error: err.message || String(err),
    };
  }
}

function componentSetIssue(field: string, expected: unknown, actual: unknown): FieldIssue {
  if (!Array.isArray(expected) || !Array.isArray(actual)) {
    return fieldIssue('value-mismatch', field, expected, actual);
  }
  const unmatchedActual = [...actual];
  const unmatchedExpected: unknown[] = [];
  for (const component of expected) {
    const index = unmatchedActual.findIndex(candidate => unorderedStructuralEqual(
      normaliseComponent(component), normaliseComponent(candidate),
    ));
    if (index < 0) unmatchedExpected.push(component);
    else unmatchedActual.splice(index, 1);
  }
  return fieldIssue(
    'value-mismatch', field,
    unmatchedExpected, unmatchedActual,
    `${unmatchedExpected.length} missing, ${unmatchedActual.length} unexpected; `
      + `missing=${formatBoundedDiagnosticValue(unmatchedExpected, 1_000)}; `
      + `unexpected=${formatBoundedDiagnosticValue(unmatchedActual, 1_000)}`,
  );
}

function fieldIssue(
  kind: IssueKind,
  field: string,
  expected: unknown,
  actual: unknown,
  message?: string,
): FieldIssue {
  return {
    kind,
    field,
    expected,
    actual,
    ...(message === undefined ? {} : { message }),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// Reporting
// ═══════════════════════════════════════════════════════════════════════════

function printResults(
  results: CompareResult[],
  selectedChecks: FieldCheck[],
  comparedChecks: FieldCheck[],
): void {
  const matches = results.filter(r => r.status === 'match');
  const mismatches = results.filter(r => r.status === 'mismatch');
  const parseErrors = results.filter(r => r.status === 'parse-error');
  const buildErrors = results.filter(r => r.status === 'build-error');
  const fileMissing = results.filter(r => r.status === 'file-missing');
  const unimplemented = selectedChecks.filter(check => check.parity === 'missing');

  if (unimplemented.length > 0) {
    console.log(`\n═══ UNIMPLEMENTED FIELDS (${unimplemented.length}) ═══\n`);
    console.log(`  ${unimplemented.map(check => check.field).join(', ')}`);
  }

  // Print mismatches
  if (mismatches.length > 0) {
    console.log(`\n═══ MISMATCHES (${mismatches.length}) ═══\n`);

    const issueCounts = new Map<string, number>();
    for (const r of mismatches) {
      for (const issue of r.issues) {
        const key = `${issue.kind}:${issue.field}`;
        issueCounts.set(key, (issueCounts.get(key) ?? 0) + 1);
      }
    }

    console.log('  Per-field issue counts:');
    for (const [issue, count] of [...issueCounts.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${issue}: ${count}`);
    }

    if (VERBOSE) {
      console.log('');
      for (const r of mismatches) {
        console.log(`  ${r.unitName}:`);
        for (const issue of r.issues) {
          const message = issue.message ? ` (${issue.message})` : '';
          console.log(
            `    ${issue.kind}:${issue.field}${message}: `
            + `expected=${formatBoundedDiagnosticValue(issue.expected)} actual=${formatBoundedDiagnosticValue(issue.actual)}`,
          );
        }
      }
    } else if (mismatches.length <= 20) {
      console.log('');
      for (const r of mismatches) {
        console.log(`  ${r.unitName}:`);
        for (const issue of r.issues) {
          const message = issue.message ? ` (${issue.message})` : '';
          console.log(
            `    ${issue.kind}:${issue.field}${message}: `
            + `expected=${formatBoundedDiagnosticValue(issue.expected)} actual=${formatBoundedDiagnosticValue(issue.actual)}`,
          );
        }
      }
    } else {
      console.log('\n  First mismatching units:');
      for (const r of mismatches.slice(0, 20)) console.log(`    ${r.unitName}`);
      console.log(`\n  Use --verbose to see all mismatch details.`);
    }
  }

  if (buildErrors.length > 0) {
    console.log(`\n═══ BUILD ERRORS (${buildErrors.length}) ═══\n`);
    for (const r of buildErrors.slice(0, VERBOSE ? buildErrors.length : 10)) {
      console.log(`  ${r.unitName}: ${r.error}`);
    }
    if (!VERBOSE && buildErrors.length > 10) {
      console.log(`  ... and ${buildErrors.length - 10} more. Use --verbose to see all.`);
    }
  }

  // Print parse errors
  if (parseErrors.length > 0) {
    console.log(`\n═══ PARSE ERRORS (${parseErrors.length}) ═══\n`);
    for (const r of parseErrors.slice(0, VERBOSE ? parseErrors.length : 10)) {
      console.log(`  ${r.unitName}: ${r.error}`);
    }
    if (!VERBOSE && parseErrors.length > 10) {
      console.log(`  ... and ${parseErrors.length - 10} more. Use --verbose to see all.`);
    }
  }

  // Print file-missing
  if (fileMissing.length > 0) {
    console.log(`\n═══ FILE MISSING (${fileMissing.length}) ═══\n`);
    for (const r of fileMissing.slice(0, 5)) {
      console.log(`  ${r.unitName}: ${r.error}`);
    }
    if (fileMissing.length > 5) {
      console.log(`  ... and ${fileMissing.length - 5} more.`);
    }
  }

  // Summary
  console.log(`\n═══ SUMMARY ═══`);
  console.log(`  Selected fields: ${selectedChecks.length}`);
  console.log(`  Compared fields: ${comparedChecks.length}`);
  console.log(`  Unimplemented:   ${unimplemented.length}`);
  console.log(`  Total units:     ${results.length}`);
  console.log(`  Match:           ${matches.length}`);
  console.log(`  Mismatch:        ${mismatches.length}`);
  console.log(`  Parse errors:    ${parseErrors.length}`);
  console.log(`  Build errors:    ${buildErrors.length}`);
  console.log(`  Missing files:   ${fileMissing.length}`);

  const passRate = results.length > 0
    ? ((matches.length / results.length) * 100).toFixed(1)
    : '0.0';
  console.log(`  Unit pass:       ${passRate}%`);
}

// ═══════════════════════════════════════════════════════════════════════════
// Main
// ═══════════════════════════════════════════════════════════════════════════

function main(): void {
  console.log('Unit Metadata Comparison Script\n');
  validateArguments();

  // Load dependencies
  const equipmentRegistry = loadEquipmentRegistry();
  const sourcebooks = loadSourcebooks();
  const quirks = loadQuirks();
  const spriteManifest = JSON.parse(fs.readFileSync(SPRITE_MANIFEST_PATH, 'utf8')) as SpriteManifest;
  const resolveIcon = createUnitIconResolver(spriteManifest.assignments);
  const builder = new UnitMetadataBuilder(resolveIcon);
  const selectedChecks = getActiveChecks().map(check =>
    TYPE_FILTER === 'Mek' && check.field === 'dpt'
      ? { ...check, parity: 'verified' as const }
      : check);
  const comparedChecks = selectedChecks.filter(check => check.parity !== 'missing');
  console.log(`Selected checks: ${selectedChecks.map(c => c.field).join(', ')}`);
  if (selectedChecks.length !== comparedChecks.length) {
    console.log(`Implemented checks: ${comparedChecks.map(c => c.field).join(', ')}`);
  }
  console.log('');

  // Load and filter oracle
  const allEntries = loadOracle();
  validateRegistry(allEntries);
  const entries = filterOracle(allEntries);

  if (entries.length === 0) {
    throw new Error('No units matched the filter criteria.');
  }

  console.log(`\nProcessing ${entries.length} units...\n`);

  // Process each unit
  const results: CompareResult[] = [];
  let processed = 0;
  let batchStartedAt = performance.now();

  for (const entry of entries) {
    const result = processUnit(
      entry, comparedChecks, equipmentRegistry, builder, sourcebooks, quirks,
    );
    results.push({ ...result, unitFile: entry.unitFile });
    processed++;

    // Progress indicator
    if (processed % 500 === 0) {
      if (PROFILE) {
        const elapsedSeconds = (performance.now() - batchStartedAt) / 1_000;
        const beforeGc = process.memoryUsage();
        const collectGarbage = (globalThis as typeof globalThis & { gc?: () => void }).gc;
        collectGarbage?.();
        const afterGc = process.memoryUsage();
        const heap = collectGarbage
          ? `heap ${megabytes(beforeGc.heapUsed)} MB -> ${megabytes(afterGc.heapUsed)} MB after GC`
          : `heap ${megabytes(afterGc.heapUsed)} MB`;
        console.log(
          `  ${processed}/${entries.length} [${entry.type}]: ${elapsedSeconds.toFixed(1)}s/500, `
          + `${heap}, `
          + `rss ${megabytes(afterGc.rss)} MB`,
        );
        batchStartedAt = performance.now();
      } else {
        process.stdout.write(`  ${processed}/${entries.length}...\r`);
      }
    }
  }

  // Report
  printResults(results, selectedChecks, comparedChecks);
  if (OUTPUT_PATH) {
    fs.writeFileSync(path.resolve(OUTPUT_PATH), JSON.stringify({
      oracle: UNITS_JSON_PATH,
      unitFiles: UNIT_FILES_DIR,
      comparedFields: comparedChecks.map(check => check.field),
      results,
    }, null, 2) + '\n');
  }
  if (PROFILE) printProfileStages();

  // Exit code
  if (STRICT) {
    const hasUnimplemented = selectedChecks.some(check => check.parity === 'missing');
    const hasFailures = results.some(result => result.status !== 'match');
    if (hasUnimplemented || hasFailures) process.exitCode = 1;
  }
}

function megabytes(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1);
}

function profileNow(): number {
  return PROFILE ? performance.now() : 0;
}

function recordProfileStage(stage: ProfileStage, startedAt: number): void {
  if (!PROFILE) return;
  const total = PROFILE_TOTALS.get(stage) ?? { calls: 0, elapsedMs: 0 };
  total.calls += 1;
  total.elapsedMs += performance.now() - startedAt;
  PROFILE_TOTALS.set(stage, total);
}

function printProfileStages(): void {
  console.log('\n═══ PROFILE STAGES ═══\n');
  for (const [stage, total] of PROFILE_TOTALS) {
    console.log(
      `  ${stage.padEnd(14)} ${total.elapsedMs.toFixed(1).padStart(9)} ms total, `
      + `${(total.elapsedMs / total.calls).toFixed(3).padStart(7)} ms/call`,
    );
  }
}

try {
  main();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
}
