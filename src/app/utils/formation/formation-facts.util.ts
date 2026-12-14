// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { Faction } from '../../models/factions.model';
import { GameSystem } from '../../models/common.model';
import type { BaseEntity } from '../../models/entity/base-entity';
import { classicFormationStats } from './classic-formation-stats';
import { exportWeightClass } from '../unit-summary-display-facts';
import { CBT_WEIGHT_CLASS_ORDINALS, type AlphaStrikeArcStats, type UnitSummary } from '../../models/unit-summary.model';
import { isGroundMovementMode, normalizedASMovement } from '../as-common.util';
import { parseASDamageValue } from '../as-damage.util';
import type { UnitUuid } from '../../services/unit-catalog/unit-catalog.types';

const CBT_LIGHT_WEIGHT_CLASS = CBT_WEIGHT_CLASS_ORDINALS.get('Light') ?? 1;
const CBT_MEDIUM_WEIGHT_CLASS = CBT_WEIGHT_CLASS_ORDINALS.get('Medium') ?? 2;
const CBT_HEAVY_WEIGHT_CLASS = CBT_WEIGHT_CLASS_ORDINALS.get('Heavy') ?? 3;
const CBT_ASSAULT_WEIGHT_CLASS = CBT_WEIGHT_CLASS_ORDINALS.get('Assault') ?? 4;

export interface FormationUnitFacts {
    readonly forceUnit: FormationUnitLike;
    readonly uuid: UnitUuid;
    readonly chassis: string;
    readonly role: string;
    readonly unitType: string;
    readonly unitSubtype: string;
    readonly asType: string | undefined;
    readonly asSize: number;
    readonly asArmor: number;
    readonly asGroundMove: number;
    readonly asJumpMove: number;
    readonly asAnyGroundOrJumpMove: number;
    readonly asShortDamage: number;
    readonly asMediumDamage: number;
    readonly asLongDamage: number;
    readonly asExtremeDamage: number;
    readonly asArcs: readonly AlphaStrikeArcStats[];
    readonly asSpecials: readonly string[];
    readonly cbtArmor: number;
    readonly cbtWalk: number;
    readonly cbtJump: number;
    readonly cbtWeightClass: number;
    readonly cbtIsLight: boolean;
    readonly cbtIsMedium: boolean;
    readonly cbtIsMediumOrLarger: boolean;
    readonly cbtIsHeavyOrLarger: boolean;
    readonly cbtIsAssaultOrLarger: boolean;
    readonly cbt: UnitSummary['classicFormation'];
    readonly cbtQuirks: readonly string[];
    readonly pilotSkill?: number;
    readonly gunnerySkill?: number;
}

export interface FormationUnitForceContext {
    faction(): Faction | null;
}

export interface FormationUnitLike {
    readonly force: FormationUnitForceContext;
    getFormationEntity?(): BaseEntity;
    getFormationSummary?(): UnitSummary;
    commander?(): boolean;
    pilotSkill?(): number;
    gunnerySkill?(): number;
}

export function formationUnitTechBaseFacts(unit: FormationUnitLike): Readonly<{
    techBase: 'Inner Sphere' | 'Clan';
    mixed: boolean;
}> {
    const entity = unit.getFormationEntity?.();
    if (entity) {
        return Object.freeze({
            techBase: entity.techBase() === 'Clan' ? 'Clan' : 'Inner Sphere',
            mixed: entity.mixedTech(),
        });
    }
    const summary = unit.getFormationSummary?.();
    if (!summary) throw new Error('Formation unit has neither Entity nor catalog facts');
    return Object.freeze({ techBase: summary.techBase, mixed: summary.mixed });
}

function asGetMaxGroundMove(unit: UnitSummary): number {
    if (!unit.as?.MVm) return 0;

    let maxMove = 0;
    for (const [mode, value] of Object.entries(normalizedASMovement(unit.as))) {
        if (!isGroundMovementMode(mode)) continue;
        if (value > maxMove) maxMove = value;
    }

    return maxMove;
}

export function compileFormationUnitFacts(forceUnit: FormationUnitLike, gameSystem = GameSystem.CBT): FormationUnitFacts {
    const classic = gameSystem === GameSystem.CBT;
    const entity = forceUnit.getFormationEntity?.();
    const summary = entity ? undefined : forceUnit.getFormationSummary?.();
    if (!entity && !summary) throw new Error('Formation unit has neither Entity nor catalog facts');
    const cbtWeightClass = CBT_WEIGHT_CLASS_ORDINALS.get(
        entity ? exportWeightClass(entity) : summary!.weightClass,
    ) ?? -1;
    const pilotSkill = forceUnit.pilotSkill?.();
    const gunnerySkill = forceUnit.gunnerySkill?.();
    const as = summary?.as;
    const asGroundMove = summary ? asGetMaxGroundMove(summary) : 0;
    const asJumpMove = as?.MVm?.['j'] ?? 0;
    // A freshly rebuilt card has the printed ratings but no numeric search fields.
    const asDamage = as?.dmg;

    return {
        forceUnit,
        uuid: entity === undefined ? summary!.uuid : entity.uuid(),
        chassis: entity?.fullChassis() ?? summary!.chassis,
        role: entity?.role() ?? summary!.role,
        unitType: entity?.unitType() ?? summary!.type,
        unitSubtype: entity?.unitSubtype() ?? summary!.subtype,
        asType: as?.TP,
        asSize: as?.SZ ?? 0,
        asArmor: as?.Arm ?? 0,
        asGroundMove,
        asJumpMove,
        asAnyGroundOrJumpMove: Math.max(asGroundMove, asJumpMove),
        asShortDamage: asDamage?._dmgS ?? parseASDamageValue(asDamage?.dmgS) ?? 0,
        asMediumDamage: asDamage?._dmgM ?? parseASDamageValue(asDamage?.dmgM) ?? 0,
        asLongDamage: asDamage?._dmgL ?? parseASDamageValue(asDamage?.dmgL) ?? 0,
        asExtremeDamage: asDamage?._dmgE ?? parseASDamageValue(asDamage?.dmgE) ?? 0,
        asArcs: as?.usesArcs
            ? [as.frontArc, as.rearArc, as.leftArc, as.rightArc].filter(arc => arc !== undefined)
            : [],
        asSpecials: as?.specials ?? [],
        cbtArmor: !classic ? 0 : entity
            ? entity.damageLocations().reduce((total, location) =>
                total + location.armor.front + location.armor.rear, 0)
            : summary!.armor,
        cbtWalk: entity?.walkMP() ?? summary!.walk,
        cbtJump: entity?.jumpMP() ?? summary!.jump,
        cbtWeightClass,
        cbtIsLight: cbtWeightClass === CBT_LIGHT_WEIGHT_CLASS,
        cbtIsMedium: cbtWeightClass === CBT_MEDIUM_WEIGHT_CLASS,
        cbtIsMediumOrLarger: cbtWeightClass >= CBT_MEDIUM_WEIGHT_CLASS,
        cbtIsHeavyOrLarger: cbtWeightClass >= CBT_HEAVY_WEIGHT_CLASS,
        cbtIsAssaultOrLarger: cbtWeightClass >= CBT_ASSAULT_WEIGHT_CLASS,
        cbt: entity ? classicFormationStats(entity) : summary!.classicFormation,
        cbtQuirks: entity
            ? Object.freeze(entity.applicableQuirks().flatMap(quirk => [quirk.quirk.key, quirk.quirk.name]))
            : summary!.quirks,
        pilotSkill,
        gunnerySkill,
    };
}
