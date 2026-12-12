// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { chassisEquipmentKind } from '../models/chassis-equipment.model';
import { BaseEntity } from '../models/entity/base-entity';
import { isVehicleEntity } from '../models/entity/utils/entity-type-guards';
import type { UnitSummary } from '../models/unit-summary.model';
import {
  getDefaultSpriteAssignmentKeyForFacts,
  resolveUnitSpriteAssignmentPath,
  type UnitSpriteAssignmentFacts,
  type UnitSpriteAssignments,
} from './unit-sprite-assignment-resolver';

export type UnitIconResolver = (entity: BaseEntity) => string;

export function getVehicleSpriteRole(entity: BaseEntity): UnitSummary['vehicleSpriteRole'] {
  if (!isVehicleEntity(entity)) return undefined;
  // A powered railcar can have both chassis modifications. The tractor sprite takes precedence.
  const motive = entity.motiveType();
  if ((motive === 'Rail' || motive === 'MagLev')
    && entity.equipment().some(mount => chassisEquipmentKind(mount.equipment) === 'tractor')) {
    return 'tractor';
  }
  return entity.effectiveIsTrailer() ? 'trailer' : undefined;
}

function spriteAssignmentFacts(entity: BaseEntity | UnitSummary): UnitSpriteAssignmentFacts {
  if (!(entity instanceof BaseEntity)) {
    return {
      resolvedIconPath: entity.icon,
      displayName: `${entity.chassis} ${entity.model}`.trim(),
      fullChassis: entity.chassis,
      entityType: entity.entityType,
      weightClass: entity.weightClass === 'Ultra Light/PA(L)/Exoskeleton' ? 'Ultra Light'
        : entity.weightClass === 'Colossal/Super-Heavy' ? 'Super Heavy' : entity.weightClass.replace(/ Vehicle$/u, ''),
      motiveType: entity.moveType,
      vehicleSpriteRole: entity.vehicleSpriteRole,
      chassisConfig: entity.subtype === 'Land-Air BattleMek' ? 'LAM'
        : entity.subtype.startsWith('QuadVee') ? 'QuadVee' : entity.moveType,
    };
  }
  return {
    iconPath: entity.iconPath(),
    displayName: entity.displayName(),
    fullChassis: entity.fullChassis(),
    entityType: entity.entityType,
    weightClass: entity.weightClass(),
    motiveType: entity.motiveType(),
    vehicleSpriteRole: getVehicleSpriteRole(entity),
    ...('chassisConfig' in entity
      ? { chassisConfig: (entity as BaseEntity & { readonly chassisConfig: string }).chassisConfig }
      : {}),
  };
}

/** Mirrors MegaMek's `MekTileset.genericFor` selection for supported entities. */
export function getDefaultSpriteAssignmentKey(entity: BaseEntity): string {
  return getDefaultSpriteAssignmentKeyForFacts(spriteAssignmentFacts(entity));
}

/**
 * Explicit sprites precede MegaMek's exact, chassis and family assignments.
 */
export function resolveUnitSpritePath(
  entity: BaseEntity | UnitSummary,
  assignments: UnitSpriteAssignments | undefined,
  isAvailable?: (path: string) => boolean,
): string {
  return resolveUnitSpriteAssignmentPath(spriteAssignmentFacts(entity), assignments, isAvailable) ?? '';
}

export function createUnitIconResolver(assignments: UnitSpriteAssignments | undefined): UnitIconResolver {
  return entity => resolveUnitSpritePath(entity, assignments);
}
