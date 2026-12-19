// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { ComponentTechLevel, EntityType, MoveType, UnitSubtype, UnitType } from './entity/types';
import type { ParseSeverity } from './entity/parsers/parse-context';
import type { Equipment } from './equipment.model';
import type { Era } from './eras.model';
import type { Quirk } from './quirks.model';
import type { TechBase, UnitTechBaseDisplay } from './tech.model';
import type { WeaponType } from './weapon-types.model';
import type { SourceHashCanary } from './source-hash-canary';
import type { CatalogEntryOrigin, UnitProviderId, UnitUuid } from '../services/unit-catalog/unit-catalog.types';

/** Bump when generated UnitSummary fields or their meaning change. */
export const UNIT_SUMMARY_VERSION = 50 as const;

/** Design ratings at the distances used by Campaign Operations pp. 61–66. */
export function emptyClassicFormationStats() {
  return {
    damageAt6: 0, damageAt7: 0, damageAt9: 0, damageAt18: 0,
    singleWeaponAt15: 0, singleWeaponAt18: 0,
    autocannon: false, antiAirAutocannon: false, artillery: false,
    lrmOrSrm: false, indirectFire: false, electronicWarfare: false,
  };
}

/** One distinct parse or validation issue, with how many times the unit has it. */
export interface UnitIssue {
  readonly code: string;
  readonly severity: ParseSeverity;
  readonly message: string;
  readonly count: number;
}

/** The illegal_design quirk marks a unit's issues as known and accepted; they stay listed. Takes applicable quirks. */
export function hasAcceptedIssues(quirks: readonly (Quirk | undefined)[]): boolean {
  return quirks.some((quirk) => quirk?.key === 'illegal_design');
}

export type { MoveType, UnitSubtype, UnitType } from './entity/types';

export const CBT_WEIGHT_CLASSES = [
  'Ultra Light/PA(L)/Exoskeleton',
  'Light',
  'Medium',
  'Heavy',
  'Assault',
  'Colossal/Super-Heavy',
  'Small Craft',
  'Small DropShip',
  'Small JumpShip',
  'Small Space Station',
  'Small Support Vehicle',
  'Small WarShip',
  'Medium DropShip',
  'Medium Support Vehicle',
  'Large DropShip',
  'Large JumpShip',
  'Large Space Station',
  'Large Support Vehicle',
  'Large WarShip',
] as const;

export type WeightClass = (typeof CBT_WEIGHT_CLASSES)[number];

export const CBT_WEIGHT_CLASS_ORDINALS = new Map<WeightClass, number>(
  CBT_WEIGHT_CLASSES.map((weightClass, index) => [weightClass, index] as const),
);

export interface UnitComponent {
  id: string;
  q: number;
  q2?: number;
  n: string;
  /** Counts by record-sheet inventory name when mounts in this group need more than the catalog name. */
  inventoryNames?: Record<string, number>;
  t: 'E' | 'M' | 'B' | 'A' | 'X' | 'P' | 'O' | 'C' | 'S' | 'HIDDEN';
  p: number;
  l: string;
  rear?: boolean;
  r?: string;
  m?: string;
  d?: string;
  md?: string;
  c?: string;
  os?: number;
  cw?: number;
  bay?: UnitComponent[];
  /** Runtime-only linked equipment. Persisted summary validators reject it. */
  eq?: Equipment;
}

export interface UnitTagEntry {
  tag: string;
  quantity: number;
}

export interface PublicTagInfo {
  tag: string;
  publicId: string;
  subscribed: boolean;
}

export type ASUnitTypeCode =
  | 'BM'
  | 'IM'
  | 'CV'
  | 'SV'
  | 'PM'
  | 'BA'
  | 'CI'
  | 'AF'
  | 'CF'
  | 'SC'
  | 'WS'
  | 'SS'
  | 'JS'
  | 'DA'
  | 'DS'
  | 'MS'
  | 'BD'
  | 'XX';

export interface AlphaStrikeArcStats {
  STD: { dmgM: string; dmgL: string; dmgE: string; dmgS: string };
  CAP: { dmgM: string; dmgL: string; dmgE: string; dmgS: string };
  MSL: { dmgM: string; dmgL: string; dmgE: string; dmgS: string };
  SCAP: { dmgM: string; dmgL: string; dmgE: string; dmgS: string };
  specials: string[];
}

export interface AlphaStrikeUnitStats {
  TP: ASUnitTypeCode;
  PV: number;
  SZ: number;
  TMM: number | null | undefined;
  usesOV: boolean;
  OV: number;
  MV: string;
  MVm: Record<string, number>;
  MVp: string;
  usesTh: boolean;
  Th: number;
  Arm: number;
  Str: number;
  specials: string[];
  dmg: {
    dmgS: string;
    dmgM: string;
    dmgL: string;
    dmgE: string;
    _dmgS?: number;
    _dmgM?: number;
    _dmgL?: number;
    _dmgE?: number;
  };
  usesE: boolean;
  usesArcs: boolean;
  frontArc?: AlphaStrikeArcStats;
  rearArc?: AlphaStrikeArcStats;
  leftArc?: AlphaStrikeArcStats;
  rightArc?: AlphaStrikeArcStats;
}

/** Serialized component projection: database Equipment objects never leak in. */
export type UnitSummaryComponent = Omit<UnitComponent, 'bay'> & {
  bay?: UnitSummaryComponent[];
};

/** Physical equipment quantities that differ from the record-sheet inventory. */
export interface UnitEquipmentSearchFacts {
  counts?: Record<string, number>;
  /** Alternative equipment label to its counted inventory name. */
  aliases?: Record<string, string>;
}

export function* flattenComponents(components: readonly UnitComponent[]): Generator<UnitComponent> {
  for (const component of components) {
    yield component;
    if (component.bay) yield* flattenComponents(component.bay);
  }
}

/** Bay quantities count containers, and each nested row counts its own weapons. */
export function countComponentNames(components: readonly UnitComponent[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { n, q } of flattenComponents(components)) {
    if (q > 0) counts.set(n, (counts.get(n) ?? 0) + q);
  }
  return counts;
}

/** Canonical MegaMek material code and technology base at one unit location. */
export interface UnitMaterialLayoutEntry {
  readonly type: number;
  readonly clan: boolean;
}

export type UnitMaterialLayout = Readonly<Record<string, UnitMaterialLayoutEntry>>;

/**
 * The complete lightweight, serializable projection used by catalog/search UI.
 * Runtime indexes, linked Equipment objects, and native-source prose/system
 * fluff are deliberately absent. Consumers that need fluff must load the
 * referenced MTF/BLK or blueprint on demand.
 */
export interface UnitSummary {
  uuid: UnitUuid;
  provider: UnitProviderId;
  origin: CatalogEntryOrigin;
  /** Locally constructed native design, independent of the core catalog. */
  isCustom?: boolean;
  originalUnitUuid?: UnitUuid;
  /** Supplier-provided source revision; native core rows use the MTF/BLK SHA-1. */
  hash: string;
  /** Normalized native-source canary for save warnings; hash remains the byte checksum. */
  sourceHashCanary?: SourceHashCanary;
  /** Pre-MUL2 fingerprint reconstructed for loading old forces. Never written to a force. */
  legacySourceHashCanary?: SourceHashCanary;
  /** Projection revision used to decide whether this row must be regenerated. */
  summaryVersion: number;
  /** Distinct source parsing diagnostics and construction validation errors, exposed by the semantic issues filter. */
  loadIssues: readonly UnitIssue[];

  /** Legacy key for V1 decoding, old URL fallback and unit tags. Use UnitNameService/formatUnitName for display. */
  name: string;
  /** Legacy numeric Master Unit List reference used by the availability data. */
  mul1id: number | null;
  /** Current alphanumeric Master Unit List reference, or null for an unlisted unit. */
  mul2id: string | null;
  chassis: string;
  baseChassis: string;
  clanName?: string;
  model: string;
  year: number;
  weightClass: WeightClass;
  tons: number;
  loadoutTons: number;
  offSpeedFactor: number;
  bv: number;
  pv: number;
  cost: number;
  level: ComponentTechLevel;
  techBase: TechBase;
  mixed: boolean;
  techRating: string;
  type: UnitType;
  subtype: UnitSubtype;
  /** Exact parsed family discriminant; presentation code must not infer it from labels. */
  entityType: EntityType;
  omni: number;
  engine: string | null;
  engineRating: number;
  engineHS: number;
  engineHSType: string | null;
  source: string[];
  published: string[];
  /** Inclusion-minimal sourcebook combinations covering the unit's referenced rules. */
  rulesRefs: string[][];
  canon: boolean;
  canAntiMech: boolean;
  role: string;
  armorType: string;
  structureType: string | null;
  patchworkLayout?: UnitMaterialLayout;
  hybridLayout?: UnitMaterialLayout;
  armor: number;
  armorPer: number;
  internal: number;
  squads: number;
  squadSize: number;
  /** Null when the native construction does not track heat; zero is a measured value. */
  heat: number | null;
  dissipation: number | null;
  diss?: number[];
  moveType: MoveType;
  walk: number;
  walk2: number;
  run: number;
  run2: number;
  /** Jumping MP of the better jump system: what search, sorting and statistics read. */
  jump: number;
  /** Jumping MP from the jump jets alone. */
  jumpJet: number;
  /** Jumping MP from mechanical jump boosters; a unit that also has jump jets uses one system a turn. */
  jumpBooster: number;
  umu: number;
  c3: string;
  /** Ten-turn Core design rating shared by search and every force ruleset. */
  dpt: number;
  classicFormation: ReturnType<typeof emptyClassicFormationStats>;
  comp: UnitSummaryComponent[];
  equipmentSearch?: UnitEquipmentSearchFacts;
  su: number;
  crewSize: number;
  /** Applicable quirks for display and search. */
  quirks: string[];
  /** All assigned quirks, including suppressed ones, for export. */
  assignedQuirks: string[];
  features: string[];
  icon: string;
  /** Needed to select the same vehicle default without the native chassis and equipment. */
  vehicleSpriteRole?: 'tractor' | 'trailer';
  cargo?: {
    n: number;
    type: string;
    capacity: string;
    doors: number;
  }[];
  capital?: {
    dropshipCapacity: number;
    escapePods: number;
    lifeBoats: number;
    gravDecks: number[];
    sailIntegrity: number;
    kfIntegrity: number;
  };
  as: AlphaStrikeUnitStats;

  /** Transient presentation/search overlay; never serialized in summary stores. */
  unitFile?: string;
  /** Stable position in the active search corpus. */
  _searchOrdinal?: number;
  /** Stable natural-name order, prepared once per catalog activation. */
  _searchNameRank?: number;
  _searchKey?: string;
  _searchKeyAlphanumeric?: string;
  _searchChassisLength?: number;
  _searchChassisAlphanumericLength?: number;
  _displayType?: string;
  _techBaseDisplay?: UnitTechBaseDisplay;
  _maxRange?: number;
  _weightedMaxRange?: number;
  _dissipationEfficiency?: number;
  _mdSumNoPhysical?: number;
  _mdSumNoPhysicalNoOneshots?: number;
  _weaponTypes?: WeaponType[];
  _weaponTypeCounts?: Partial<Record<WeaponType, number>>;
  _era?: Era;
  _nameTags?: UnitTagEntry[];
  _chassisTags?: UnitTagEntry[];
  _publicTags?: PublicTagInfo[];
}
