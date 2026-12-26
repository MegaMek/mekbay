// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { APP_VERSION_STRING } from '../../../build-meta';
import { formatForceGeneratorAvailability } from '../types/force-generator-availability';
import { MekEntity } from '../entities/mek/mek-entity';
import { QuadMekEntity } from '../entities/mek/quad-mek-entity';
import { TripodMekEntity } from '../entities/mek/tripod-mek-entity';
import { QuadVeeEntity } from '../entities/mek/quad-vee-entity';
import { LamEntity } from '../entities/mek/lam-entity';
import {
  CriticalSlotView,
  EntityMountedEquipment,
  formatCriticalSlotEquipment,
  MEK_SLOTS_PER_LOCATION,
} from '../types';
import { isTargetingComputerEquipment } from '../utils/targeting-computer';
import { isStandardCaseEquipment } from '../../case-equipment.model';
import { isJumpJetEquipment } from '../../jump-equipment.model';
import {
  encodeMtfArmor,
  encodeMtfEngine,
  encodeMtfFullHeadEjectionSystem,
  encodeMtfHeatSinkType,
  encodeMtfRiscHeatSinkOverrideKit,
  encodeMtfStructure,
  mtfCriticalSectionOrder,
  mtfListedWeapons,
  mtfMountKey,
} from '../parsers/mtf-codec';

// ============================================================================
// Location → MTF display names & ordering
// ============================================================================

const LOC_DISPLAY_NAMES: Record<string, string> = {
  HD: 'Head',
  CT: 'Center Torso',
  LT: 'Left Torso',
  RT: 'Right Torso',
  LA: 'Left Arm',
  RA: 'Right Arm',
  LL: 'Left Leg',
  RL: 'Right Leg',
  FLL: 'Front Left Leg',
  FRL: 'Front Right Leg',
  RLL: 'Rear Left Leg',
  RRL: 'Rear Right Leg',
  CL: 'Center Leg',
};

// ============================================================================
// Armor output order
// ============================================================================

interface ArmorOutputEntry {
  label: string;
  loc: string;
  face: 'front' | 'rear';
}

const ARMOR_ORDER_BIPED: ArmorOutputEntry[] = [
  { label: 'LA armor', loc: 'LA', face: 'front' },
  { label: 'RA armor', loc: 'RA', face: 'front' },
  { label: 'LT armor', loc: 'LT', face: 'front' },
  { label: 'RT armor', loc: 'RT', face: 'front' },
  { label: 'CT armor', loc: 'CT', face: 'front' },
  { label: 'HD armor', loc: 'HD', face: 'front' },
  { label: 'LL armor', loc: 'LL', face: 'front' },
  { label: 'RL armor', loc: 'RL', face: 'front' },
  { label: 'RTL armor', loc: 'LT', face: 'rear' },
  { label: 'RTR armor', loc: 'RT', face: 'rear' },
  { label: 'RTC armor', loc: 'CT', face: 'rear' },
];

const ARMOR_ORDER_QUAD: ArmorOutputEntry[] = [
  { label: 'FLL armor', loc: 'FLL', face: 'front' },
  { label: 'FRL armor', loc: 'FRL', face: 'front' },
  { label: 'LT armor', loc: 'LT', face: 'front' },
  { label: 'RT armor', loc: 'RT', face: 'front' },
  { label: 'CT armor', loc: 'CT', face: 'front' },
  { label: 'HD armor', loc: 'HD', face: 'front' },
  { label: 'RLL armor', loc: 'RLL', face: 'front' },
  { label: 'RRL armor', loc: 'RRL', face: 'front' },
  { label: 'RTL armor', loc: 'LT', face: 'rear' },
  { label: 'RTR armor', loc: 'RT', face: 'rear' },
  { label: 'RTC armor', loc: 'CT', face: 'rear' },
];

const ARMOR_ORDER_TRIPOD: ArmorOutputEntry[] = [
  { label: 'LA armor', loc: 'LA', face: 'front' },
  { label: 'RA armor', loc: 'RA', face: 'front' },
  { label: 'LT armor', loc: 'LT', face: 'front' },
  { label: 'RT armor', loc: 'RT', face: 'front' },
  { label: 'CT armor', loc: 'CT', face: 'front' },
  { label: 'HD armor', loc: 'HD', face: 'front' },
  { label: 'LL armor', loc: 'LL', face: 'front' },
  { label: 'RL armor', loc: 'RL', face: 'front' },
  { label: 'CL armor', loc: 'CL', face: 'front' },
  { label: 'RTL armor', loc: 'LT', face: 'rear' },
  { label: 'RTR armor', loc: 'RT', face: 'rear' },
  { label: 'RTC armor', loc: 'CT', face: 'rear' },
];

// ============================================================================
// Public API
// ============================================================================

/**
 * Serialize a MekEntity to MTF format.
 *
 * Reads the derived `criticalSlotGrid` computed to output critical slots,
 * and the structured `armorValues` (LocationArmor) for armor output.
 */
export function writeMtf(entity: MekEntity): string {
  // MegaMek keeps one blank row between its ignored license header and MTF data.
  const lines: string[] = [''];
  const isQuad = entity instanceof QuadMekEntity;
  const isTripod = entity instanceof TripodMekEntity;

  writeIdentity(entity, lines);
  writeConfig(entity, lines);
  writeQuirks(entity, lines);
  writePhysical(entity, lines);
  writeMovement(entity, lines);
  writeArmor(entity, lines, isQuad, isTripod);
  writeWeapons(entity, lines);
  writeCriticals(entity, lines);
  writeFluff(entity, lines);

  while (lines.at(-1) === '') lines.pop();
  return `${lines.join('\n')}${'\n'.repeat(entity.nativeSourceTrailingNewlines || 1)}`;
}

// ============================================================================
// Section writers (internal)
// ============================================================================

function writeIdentity(entity: MekEntity, lines: string[]): void {
  lines.push(`uuid:${entity.uuid()}`);
  if (entity.refitFromUUID() && entity.refitFromUUID() != entity.uuid()) {
    lines.push(`refitfromuuid:${entity.refitFromUUID()}`);
  }
  lines.push(`generator:MekBay ${APP_VERSION_STRING}`);
  lines.push(`chassis:${entity.chassis()}`);
  if (entity.clanName()) lines.push(`clanname:${entity.clanName()}`);
  lines.push(`model:${entity.model()}`);
  if ((entity.mulId() ?? 0) > 0) lines.push(`mul id:${entity.mulId()}`);
  if (entity.mul2Id()) lines.push(`mul2_id:${entity.mul2Id()}`);
  lines.push('');
}

function writeConfig(entity: MekEntity, lines: string[]): void {
  lines.push(`Config:${getConfigString(entity)}`);
  lines.push(`techbase:${formatTechBase(entity)}`);
  lines.push(`era:${entity.year()}`);
  if (entity.originalBuildYear() > 0 && entity.originalBuildYear() !== entity.year())
    lines.push(`original era:${entity.originalBuildYear()}`);
  if (entity.source().length > 0)
    lines.push(
      `source:${entity
        .source()
        .map((source) => source.abbrev)
        .join(',')}`,
    );
  if (entity.published().length > 0)
    lines.push(
      `published:${entity
        .published()
        .map((source) => source.abbrev)
        .join(',')}`,
    );
  lines.push(`rules level:${entity.rulesLevel()}`);
  if (entity.role()) lines.push(`role:${entity.role()}`);
  for (const availability of entity.forceGeneratorAvailability()) {
    lines.push(`availability:${formatForceGeneratorAvailability(availability)}`);
  }
  if (entity.missionRoles()) lines.push(`missionroles:${entity.missionRoles()}`);
  if (entity.faction() !== 'None') lines.push(`faction:${entity.faction()}`);
  lines.push('');
}

function writePhysical(entity: MekEntity, lines: string[]): void {
  lines.push(`mass:${entity.tonnage()}`);
  const engine = entity.mountedEngine();
  lines.push(
    `engine:${encodeMtfEngine(
      engine
        ? {
            rating: engine.rating,
            type: engine.type(),
            techBase: engine.techBase,
            mixedTech: entity.mixedTech(),
          }
        : null,
    )}`,
  );
  lines.push(`structure:${getStructureString(entity)}`);
  if (entity.hasHybridStructure()) {
    for (const location of mtfCriticalSectionOrder(entity)) {
      const structure = entity.structureAt(location);
      const structurePrefix = entity.hasMixedStructureMaterials()
        ? `${encodeMtfStructure(
            structure.structure.name,
            structure.techBase === 'All' ? null : structure.techBase,
            false,
          )}:`
        : '';
      lines.push(`${location} structure:${structurePrefix}${structure.tonnage}`);
    }
  }
  lines.push(`myomer:${entity.myomerType()}`);

  if (entity instanceof LamEntity && entity.lamType()) {
    lines.push(`lam:${entity.lamType()}`);
  }
  if (entity instanceof QuadVeeEntity && entity.motiveType()) {
    lines.push(`motive:${entity.motiveType()}`);
  }

  // MegaMek only omits both lines when cockpit AND gyro are both Standard
  const standard = entity.cockpitType() === 'Standard' && entity.gyroType() === 'Standard';
  if (!standard) {
    lines.push(`cockpit:${entity.mountedCockpit().fullName}`);
    lines.push(`gyro:${entity.mountedGyro().fullName}`);
  }
  const ejection = encodeMtfFullHeadEjectionSystem(entity.hasFullHeadEjectionSystem());
  if (ejection) lines.push(`ejection:${ejection}`);
  const heatSinkKit = encodeMtfRiscHeatSinkOverrideKit(entity.hasRiscHeatSinkOverrideKit());
  if (heatSinkKit) lines.push(`heat sink kit:${heatSinkKit}`);
  const clanCaseOptOut = entity.clanCaseOptOutLocations();
  if (clanCaseOptOut.size > 0) {
    lines.push(`clancaseoptedoutlocs:${[...clanCaseOptOut].join(',')}`);
  }
  lines.push('');
}

function writeMovement(entity: MekEntity, lines: string[]): void {
  lines.push(`heat sinks:${entity.totalHeatSinks()} ${encodeMtfHeatSinkType(entity.heatSinkEquipment())}`);
  if (entity.omni()) {
    // MTF records the integral count here. Fixed sinks outside the engine have their own critical slots.
    lines.push(`base chassis heat sinks:${entity.integralHeatSinks()?.count ?? 0}`);
  }
  // Slotless mounts, including off-platform weapons and ammo, have no critical row to load them from.
  // Exclude armor, structure, and Clan CASE that every loader regenerates (Clan chassis with Clan structure).
  // A Clan chassis on IS structure must keep its Clan CASE explicit.
  const nocritMounts = entity.equipment().filter((m) => {
    if (m.allocation.kind !== 'location') return false;
    const eq = m.equipment;
    if (!eq || eq.type === 'armor' || eq.type === 'structure' || m.placedCriticalSlotCount) return false;
    // A computer can temporarily occupy no rows while the player replaces the last applicable weapon.
    if (isTargetingComputerEquipment(eq)) return m.getNumCriticalSlots(entity) === 0;
    if (eq.critSlots !== 0) return false;
    if (isStandardCaseEquipment(eq) && entity.techBase() === 'Clan' && entity.supportsAutomaticClanCaseAt(m.location))
      return false;
    return true;
  });
  for (const m of nocritMounts) {
    lines.push(`nocrit:${m.equipmentId}:${m.location}`);
  }
  lines.push(`walk mp:${entity.originalWalkMP()}`);
  // MegaMek reads this as the number of jump jets, which TechManual prices (200 × jets² × tons);
  // UMUs, partial wings, boosters, shields and modular armor are counted from their own equipment.
  lines.push(`jump mp:${entity.equipment().filter((mount) => isJumpJetEquipment(mount.equipment)).length}`);
  lines.push('');
}

function writeArmor(entity: MekEntity, lines: string[], isQuad: boolean, isTripod: boolean): void {
  const uniformArmor = entity.uniformArmor();
  const armorDisplayName = uniformArmor?.armor.name ?? 'Standard';
  lines.push(`armor:${encodeMtfArmor(armorDisplayName, uniformArmor?.techBase ?? entity.techBase(), !uniformArmor)}`);

  const order = isTripod ? ARMOR_ORDER_TRIPOD : isQuad ? ARMOR_ORDER_QUAD : ARMOR_ORDER_BIPED;
  const armorMap = entity.armorValues();
  for (const entry of order) {
    const la = armorMap.get(entry.loc);
    const value = la ? la[entry.face] : 0;
    // For patchwork armor, front-facing entries include per-location armor type
    if (!uniformArmor && entry.face === 'front') {
      const armor = entity.armorAt(entry.loc);
      const locType =
        `${armor.techBase === 'Clan' ? 'Clan' : 'IS'} ${armor.armor.name}` +
        `(${armor.techBase === 'Clan' ? 'Clan' : 'Inner Sphere'})`;
      lines.push(`${entry.label}:${locType}:${value}`);
    } else {
      lines.push(`${entry.label}:${value}`);
    }
  }
  lines.push('');
}

/**
 * Location order for sorting weapons - matches MegaMek's descending location-
 * index order (LOC_LLEG=7 first … LOC_HEAD=0 last).
 */
const WEAPON_LOC_ORDER: Record<string, number> = {
  CL: 0,
  LL: 1,
  RL: 2,
  LA: 3,
  RA: 4,
  LT: 5,
  RT: 6,
  CT: 7,
  HD: 8,
  RLL: 1,
  RRL: 2,
  FLL: 3,
  FRL: 4,
};

/** The mounts an MTF `Weapons:` block lists. */
function writeWeapons(entity: MekEntity, lines: string[]): void {
  const mounts = mtfListedWeapons(entity);

  // Sort by first crit-slot appearance: location order, then slot index
  mounts.sort((a, b) => {
    const aFirst = a.placements?.[0];
    const bFirst = b.placements?.[0];
    const aLoc = aFirst?.location ?? a.location;
    const bLoc = bFirst?.location ?? b.location;
    const locDiff = (WEAPON_LOC_ORDER[aLoc] ?? 99) - (WEAPON_LOC_ORDER[bLoc] ?? 99);
    if (locDiff !== 0) return locDiff;
    return (aFirst?.slotIndex ?? 0) - (bFirst?.slotIndex ?? 0);
  });

  lines.push(`Weapons:${mounts.length}`);
  for (const m of mounts) {
    // mount.location is the primary location (torso for split weapons)
    const locName = LOC_DISPLAY_NAMES[m.location] ?? m.location;
    const displayName = m.equipment?.name ?? m.equipmentId;
    lines.push(`${displayName}, ${locName}`);
  }
  lines.push('');
}

function writeCriticals(entity: MekEntity, lines: string[]): void {
  const grid = entity.criticalSlotGrid();
  const rowTags = mtfRowTags(entity, grid);

  for (const loc of mtfCriticalSectionOrder(entity)) {
    const header = LOC_DISPLAY_NAMES[loc];
    if (!header) continue;
    lines.push(`${header}:`);

    const slots = grid.get(loc) ?? [];

    for (let i = 0; i < MEK_SLOTS_PER_LOCATION; i++) {
      const slot = slots[i];
      if (!slot || slot.type === 'empty') {
        lines.push('-Empty-');
      } else if (slot.type === 'system') {
        const name = slot.systemType === 'Engine' ? 'Fusion Engine' : slot.systemType!;
        lines.push(slot.armored ? `${name} (ARMORED)` : name);
      } else {
        lines.push(formatEquipmentSlot(slot, rowTags));
      }
    }
    const donor = entity.hasHybridStructure() ? entity.structureDonorAt(loc) : null;
    if (donor) {
      lines.push(`donor: ${donor.name}`);
      if (donor.unitType) lines.push(`donor type: ${donor.unitType}`);
    }
    lines.push('');
  }
}

function writeQuirks(entity: MekEntity, lines: string[]): void {
  for (const q of entity.quirks()) {
    lines.push(`quirk:${q.quirk.key}${q.value === undefined ? '' : `:${q.value}`}`);
  }
  for (const wq of entity.weaponQuirks()) {
    lines.push(`weaponquirk:${wq.name}:${wq.location}:${wq.slot}:${wq.weaponName}`);
  }
  lines.push('');
}

function writeFluff(entity: MekEntity, lines: string[]): void {
  const fluff = entity.fluff();
  if (entity.fluffImageEncoded()) lines.push(`fluffimage:${entity.fluffImageEncoded()}`);
  if (entity.iconEncoded()) lines.push(`icon:${entity.iconEncoded()}`);
  if (entity.iconPath()) lines.push(`iconpath:${entity.iconPath()}`);
  const writeField = (key: string, value: string | undefined): void => {
    if (value) lines.push(`${key}:${value}`, '');
  };
  writeField('overview', fluff.overview);
  writeField('capabilities', fluff.capabilities);
  writeField('deployment', fluff.deployment);
  writeField('history', fluff.history);
  writeField('manufacturer', fluff.manufacturer);
  writeField('primaryfactory', fluff.primaryFactory);
  writeField('notes', fluff.notes);
  writeField('fluffdate', fluff.fluffDate);

  // Interleave systemmanufacturer and systemmodel per system key
  // MegaMek iterates System enum: CHASSIS, ENGINE, ARMOR, JUMP_JET, COMMUNICATIONS, TARGETING
  if (fluff.systemManufacturers || fluff.systemModels) {
    const mfr = fluff.systemManufacturers ?? {};
    const mdl = fluff.systemModels ?? {};
    const SYSTEM_ORDER = ['CHASSIS', 'ENGINE', 'ARMOR', 'JUMP_JET', 'COMMUNICATIONS', 'TARGETING'];
    for (const key of SYSTEM_ORDER) {
      if (mfr[key]) lines.push(`systemmanufacturer:${key}:${mfr[key]}`);
      if (mdl[key]) lines.push(`systemmode:${key}:${mdl[key]}`);
    }
  }

  if (entity.manualBV() > 0) lines.push(`bv:${entity.manualBV()}`);
}

// ============================================================================
// Formatting helpers
// ============================================================================

/**
 * Untagged rows cannot reliably reconstruct a split across more than two locations or distinguish mounts of
 * the same equipment sharing a location. Number these mounts per equipment in the order they are written.
 */
function mtfRowTags(entity: MekEntity, grid: ReturnType<MekEntity['criticalSlotGrid']>):
  ReadonlyMap<EntityMountedEquipment, number> {
  const placed = entity.equipment().filter(mount => mount.placements?.length);
  const needsTag = (mount: EntityMountedEquipment) => {
    if (!mount.equipment?.canSplit() || mount.equipment.isSpreadable) return false;
    const locations = mount.getOccupiedLocations();
    if (locations.length > 2) return true;
    return locations.length === 2 && placed.some(other => other !== mount && mtfMountKey(other) === mtfMountKey(mount)
      && other.getOccupiedLocations().some(location => locations.includes(location)));
  };
  const tags = new Map<EntityMountedEquipment, number>();
  const counts = new Map<string, number>();
  for (const location of mtfCriticalSectionOrder(entity)) {
    for (const slot of grid.get(location) ?? []) {
      if (slot.type !== 'equipment') continue;
      for (const mount of slot.mounts) {
        if (tags.has(mount) || !needsTag(mount)) continue;
        const key = mtfMountKey(mount);
        counts.set(key, (counts.get(key) ?? 0) + 1);
        tags.set(mount, counts.get(key)!);
      }
    }
  }
  return tags;
}

function formatEquipmentSlot(slot: Extract<CriticalSlotView, { type: 'equipment' }>, rowTags: ReadonlyMap<EntityMountedEquipment, number>): string {
  return formatCriticalSlotEquipment(slot, (mount, isLast) => {
    const tag = rowTags.get(mount);
    return formatMountedEquipmentSlot(mount, isLast && slot.armored, isLast && slot.omniPod) + (tag ? `#${tag}` : '');
  });
}

function formatMountedEquipmentSlot(mount: EntityMountedEquipment, armored: boolean, omniPod: boolean): string {
  let name = mount.equipmentId;
  if (mount.rearMounted) name += ' (R)';
  if (mount.turretMounted) name += ' (T)';
  if (omniPod) name += ' (OMNIPOD)';
  if (mount.facing !== undefined) name += ` (${facingLabel(mount.facing)})`;
  if (mount.size !== undefined) {
    // Preserve decimal point: MegaMek writes SIZE:1.0, SIZE:2.0 etc.
    const sizeStr = Number.isInteger(mount.size) ? `${mount.size}.0` : `${mount.size}`;
    name += `:SIZE:${sizeStr}`;
  }
  // ARMORED goes after SIZE (MegaMek: "name:SIZE:1.0 (ARMORED)")
  if (armored) name += ' (ARMORED)';
  return name;
}

function getConfigString(entity: MekEntity): string {
  let base: string;
  if (entity instanceof LamEntity) base = 'LAM';
  else if (entity instanceof QuadVeeEntity) base = 'QuadVee';
  else if (entity instanceof QuadMekEntity) base = 'Quad';
  else if (entity instanceof TripodMekEntity) base = 'Tripod';
  else base = 'Biped';
  if (entity.omni()) base += ' OmniMek';
  if (entity.hasHybridStructure()) base += ' FrankenMek';
  return base;
}

function formatTechBase(entity: MekEntity): string {
  const tb = entity.techBase();
  if (entity.mixedTech()) {
    return tb === 'Clan' ? 'Mixed (Clan Chassis)' : 'Mixed (IS Chassis)';
  }
  return tb === 'Clan' ? 'Clan' : 'Inner Sphere';
}

function getStructureString(entity: MekEntity): string {
  if (entity.hasMixedStructureMaterials()) return encodeMtfStructure('Standard', null, true);
  const structure = entity.uniformStructureMaterial();
  if (!structure) throw new Error('Cannot write an MTF Mek without an installed structure');
  return encodeMtfStructure(structure.structure.name, structure.techBase === 'All' ? null : structure.techBase, false);
}

function facingLabel(facing: number): string {
  switch (facing) {
    case 0:
      return 'FL';
    case 1:
      return 'FR';
    case 2:
      return 'F';
    case 3:
      return 'R';
    case 4:
      return 'RL';
    case 5:
      return 'RR';
    default:
      throw new Error(`Invalid equipment facing: ${facing}`);
  }
}
