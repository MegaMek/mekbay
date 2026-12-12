// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { EquipmentFlag } from './equipment-flags.type';
import type { AmmoEquipment, Equipment, WeaponEquipment } from './equipment.model';
import type { BaseEntity } from './entity/base-entity';
import type { EntityMountedEquipment } from './entity/types';
import { isFusilladeLauncher } from './entity/utils/weapon-damage-kernel';
import type { EquipmentStatus } from './equipment-status.model';
import type { ToHitAdjustment } from './rules/game-rules';

const ARTEMIS_IV_FLAG = 'F_ARTEMIS' as const;
const ARTEMIS_V_FLAG = 'F_ARTEMIS_V' as const;
const ARTEMIS_PROTOTYPE_FLAG = 'F_ARTEMIS_PROTO' as const;
const ARTEMIS_COMPATIBLE_FLAG = 'F_ARTEMIS_COMPATIBLE' as const;

export interface ArtemisFlagCarrier {
  hasFlag(flag: EquipmentFlag): boolean;
}

export type ArtemisKind = 'iv' | 'v' | 'prototype';

export function artemisKind(equipment: ArtemisFlagCarrier | null | undefined): ArtemisKind | null {
  if (equipment?.hasFlag(ARTEMIS_V_FLAG) === true) return 'v';
  if (equipment?.hasFlag(ARTEMIS_IV_FLAG) === true) return 'iv';
  if (equipment?.hasFlag(ARTEMIS_PROTOTYPE_FLAG) === true) return 'prototype';
  return null;
}

export function isArtemisEquipment(equipment: ArtemisFlagCarrier | null | undefined): boolean {
  return artemisKind(equipment) !== null;
}

export function linkedArtemisKind(entity: BaseEntity, weapon: EntityMountedEquipment): ArtemisKind | null {
  return artemisKind(entity.getLinkingMounts(weapon).find(source => isArtemisEquipment(source.equipment))?.equipment);
}

/** Direct fire with matching missiles. ATMs and Fusillades have integral Artemis IV (TW p. 138, IO:AE p. 59). */
export function artemisClusterBonus(weapon: WeaponEquipment, kind: ArtemisKind | null | undefined): 0 | 1 | 2 | 3 {
  if (kind === 'v') return 3;
  if (kind === 'prototype') return 1;
  return kind === 'iv' || weapon.ammoType === 'ATM' || isFusilladeLauncher(weapon) ? 2 : 0;
}

export function isArtemisVEquipment(equipment: Equipment | null | undefined): boolean {
  return artemisKind(equipment) === 'v';
}

export function isArtemisCompatibleWeapon(equipment: Equipment | null | undefined): boolean {
  return equipment?.hasFlag(ARTEMIS_COMPATIBLE_FLAG) === true;
}

/** Artemis only guides the missiles made for it; other ammo fires as from a normal launcher (TW p. 130). */
export function firesArtemisAmmo(kind: ArtemisKind, ammo: AmmoEquipment | null): boolean {
  return ammo?.hasMunitionType(kind === 'v' ? 'M_ARTEMIS_V_CAPABLE' : 'M_ARTEMIS_CAPABLE') === true;
}

/** The linked Artemis system that guides an attack: working, not jammed and firing its own missiles. */
export function activeArtemisKind(
  source: ArtemisFlagCarrier | undefined,
  status: EquipmentStatus,
  ammo: AmmoEquipment | null,
  jammed: boolean,
): ArtemisKind | null {
  const kind = artemisKind(source);
  return kind !== null && status === 'available' && !jammed && firesArtemisAmmo(kind, ammo) ? kind : null;
}

/** Direct-fire adjustment for a canonical linked Artemis V system. */
export function artemisVToHitAdjustment(
  source: Equipment | undefined,
  weapon: Equipment | undefined,
  status: EquipmentStatus,
  ammo: AmmoEquipment | null,
  jammed: boolean,
  stealthEcm: boolean,
): Extract<ToHitAdjustment, { readonly kind: 'add' }> | null {
  if (!source || !isArtemisVEquipment(source) || !isArtemisCompatibleWeapon(weapon)) return null;
  const compatibleAmmo = firesArtemisAmmo('v', ammo);
  const weakened = status !== 'available' || jammed || stealthEcm || !compatibleAmmo;
  const label = source.shortName || source.name;
  return Object.freeze({
    kind: 'add' as const,
    label: status === 'destroyed'
      ? `${label} Destroyed`
      : status === 'disabled'
        ? `${label} Disabled`
        : jammed
          ? 'Unit Jammed'
          : stealthEcm
            ? 'Stealth ECM'
            : ammo === null
              ? 'Artemis V Ammo Not Selected'
              : compatibleAmmo ? label : `Incompatible Ammo (${ammo.name})`,
    modifier: weakened ? 0 : -1,
    weakened,
  });
}

export function artemisBattleValueMultiplier(
  equipment: ArtemisFlagCarrier | null | undefined,
): number {
  const kind = artemisKind(equipment);
  if (kind === 'v') return 1.3;
  if (kind === 'iv') return 1.2;
  if (kind === 'prototype') return 1.1;
  return 1;
}

export function artemisTorpedoDamageMultiplier(
  equipment: ArtemisFlagCarrier | null | undefined,
): number | null {
  const kind = artemisKind(equipment);
  if (kind === 'v') return 1.4;
  if (kind === 'iv') return 1.2;
  if (kind === 'prototype') return 1.1;
  return null;
}

export function artemisClanLrmDamageMultiplier(
  equipment: ArtemisFlagCarrier | null | undefined,
): number | null {
  const kind = artemisKind(equipment);
  if (kind === 'v') return 1.4;
  return kind === 'iv' || kind === 'prototype' ? 4 / 3 : null;
}

export function artemisClusterRoll(
  equipment: ArtemisFlagCarrier | null | undefined,
  fallback: number | null = null,
): number | null {
  const kind = artemisKind(equipment);
  if (kind === 'v') return 11;
  if (kind === 'iv') return 9;
  if (kind === 'prototype') return 8;
  return fallback;
}

export function usesArtemisIVDamageTable(
  equipment: ArtemisFlagCarrier | null | undefined,
): boolean {
  const kind = artemisKind(equipment);
  return kind === 'iv' || kind === 'prototype';
}

export function artemisReferenceNoteFromFlags(
  flags: ReadonlySet<EquipmentFlag>,
): 'artemisIV' | 'artemisV' | 'artemisProto' | null {
  if (flags.has(ARTEMIS_IV_FLAG) || flags.has('F_ATM')) return 'artemisIV';
  if (flags.has(ARTEMIS_V_FLAG)) return 'artemisV';
  if (flags.has(ARTEMIS_PROTOTYPE_FLAG)) return 'artemisProto';
  return null;
}
