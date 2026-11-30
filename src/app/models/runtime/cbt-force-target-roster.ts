// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { getActiveStealthTnModifiers,type StealthEquipmentFacts } from '../stealth-equipment.model';
import {
canTnTargetTypeBeLarge,
getTargetMovementBracketForDistance,
resolveTnTargetWaterState,
type TnTargetUnitType,
} from '../target-number-calculator.model';
import { isUnitBuildingLevel,isUnitWaterDepth } from '../unit-cover.model';
import { type CBTMekUnit,type CBTNonMekUnit } from './cbt-unit';
import { asEncounterTargetId } from './encounter-runtime';
import { isMagnetClawEquipment } from '../battle-armor-equipment.model';

import type { InventoryControlTargetRosterRow } from '../cbt-force.types';

const OPFOR_TARGET_ID_PREFIX = 'opfor:';

export function mekTargetRosterRow(
    forceInstanceId: string,
    unit: CBTMekUnit,
): InventoryControlTargetRosterRow {
    const entity = unit.getUnit();
    const query = unit.query();
    const turn = query.turnState();
    const movement = query.mekMovementPsrState().movement;
    const immobile = query.hasCondition('immobile');
    const prone = query.hasCondition('prone');
    const form = entity.chassisConfig;
    const unitType: TnTargetUnitType = form === 'Quad' || form === 'QuadVee'
        ? 'mek-quad'
        : form === 'Tripod' ? 'mek-tripod' : 'mek-biped';
    const cover = turn.cover;
    const targetMovementDistance = movement?.distance ?? null;
    const largeTarget = entity.tonnage() > 100;
    const stealth = query.stealthTnModifiers(effectiveStealthMoveDistance(
        targetMovementDistance,
        movement?.mode,
    ), 'preview');
    const waterState = resolveTnTargetWaterState({
        unitType,
        ...(isUnitWaterDepth(cover) ? { waterDepth: cover } : {}),
        largeTarget,
        prone,
    });
    let narcAboveWater = false;
    let narcUnderwater = false;
    for (const location of unit.getIndex().locations.values()) {
        if (query.locationCondition(location.id, 'narc', 'committed') <= 0
            || query.remainingInternal(location.id, 'committed') <= 0) continue;
        const underwater = waterState.submerged
            || (waterState.partiallyUnderwater && entity.locationIsLeg(location.code));
        if (underwater) narcUnderwater = true;
        else narcAboveWater = true;
    }
    return Object.freeze({
        instanceId: unit.instanceId,
        targetId: forceOpforTargetId(forceInstanceId, unit.instanceId),
        name: entity.displayName() || unit.instanceId,
        unitType,
        tnCalculator: Object.freeze({
            isAirborne: movement?.mode === 'jump' || turn.airborne === true,
            targetMovementBracket: targetMovementDistance === null
                ? null
                : getTargetMovementBracketForDistance(targetMovementDistance)?.id ?? null,
            targetMovementDistance,
            skidding: query.hasCondition('skidding'),
            prone,
            immobile,
            targetHexCover: cover === 'light' || cover === 'heavy' ? cover : 'none',
            ...(isUnitWaterDepth(cover) ? { waterDepth: cover } : {}),
            ...(isUnitBuildingLevel(cover) ? { buildingCover: cover } : {}),
            targetHeight: largeTarget ? 3 : 2,
            largeTarget,
            narcAboveWater,
            narcUnderwater,
            tagged: query.hasCondition('tagged'),
            ecmShielded: query.hasCondition('ecm-shielded'),
            ...(query.hasCondition('swarmed') ? { swarmed: true } : {}),
            ...(stealth === undefined ? {} : { stealth }),
        }),
        projection: 'v2' as const,
    });
}

export function entityTargetRosterRow(
    forceInstanceId: string,
    unit: CBTNonMekUnit,
    lookup?: (id: string) => CBTNonMekUnit | null,
): InventoryControlTargetRosterRow {
    const entity = unit.getUnit();
    const runtime = unit.query();
    const turn = unit.snapshot().turn;
    const chain = new Set([unit.instanceId]);
    let tractor: CBTNonMekUnit | null = unit;
    while (tractor?.snapshot().towedBy) {
        const next: string = tractor.snapshot().towedBy!;
        tractor = !chain.has(next) && lookup ? lookup(next) : null;
        chain.add(next);
        if (tractor?.query().destroyed() || tractor?.query().hasCondition('immobile')) tractor = null;
    }
    const targetMovementDistance = tractor?.snapshot().turn.movement?.distance ?? null;
    const unitType = nonMekTargetUnitType(entity);
    const stealthEquipment: StealthEquipmentFacts[] = [];
    for (const component of unit.getIndex().components.values()) {
        const equipment = component.mount.equipment;
        if (equipment === undefined) continue;
        stealthEquipment.push(Object.freeze({
            componentId: component.id,
            equipment,
            mode: runtime.componentMode(component.id),
            operational: runtime.componentStatus(component.id) === 'available',
        }));
    }
    const unavailable = runtime.destroyed() || runtime.hasCondition('shutdown');
    const stealth = getActiveStealthTnModifiers(
        stealthEquipment,
        effectiveStealthMoveDistance(targetMovementDistance, turn.movement?.mode),
        unavailable,
    );
    const largeTarget = canTnTargetTypeBeLarge(unitType)
        && (entity.weightClass() === 'Super Heavy' || entity.weightClass() === 'Large Support');
    const cover = turn.cover;
    const hasNarc = (unit.snapshot().narcPods ?? []).some(id => {
        const location = unit.getIndex().locations.get(id);
        return location && (!location.internalPoints || runtime.remainingInternal(id) > 0);
    });
    return Object.freeze({
        instanceId: unit.instanceId,
        targetId: forceOpforTargetId(forceInstanceId, unit.instanceId),
        name: entity.displayName() || unit.instanceId,
        unitType,
        tnCalculator: Object.freeze({
            isAirborne: turn.movement?.mode === 'jump' || turn.airborne === true,
            targetMovementBracket: targetMovementDistance === null
                ? null
                : getTargetMovementBracketForDistance(targetMovementDistance)?.id ?? null,
            targetMovementDistance,
            skidding: runtime.hasCondition('skidding'),
            prone: runtime.hasCondition('prone'),
            immobile: runtime.hasCondition('immobile') || tractor === null
                || (entity.motiveType() === 'None' && !unit.snapshot().towedBy && !runtime.hasCondition('hitched')),
            targetHexCover: cover === 'light' || cover === 'heavy' ? cover : 'none',
            ...(isUnitWaterDepth(cover) ? { waterDepth: cover } : {}),
            ...(isUnitBuildingLevel(cover) ? { buildingCover: cover } : {}),
            targetHeight: 1,
            ...(entity.unitType() === 'VTOL' ? { vtol: true } : {}),
            ...(!isUnitWaterDepth(cover) && ['Naval', 'Hydrofoil', 'Submarine'].includes(entity.motiveType())
                ? { surfaceVessel: true } : {}),
            largeTarget,
            narcAboveWater: !isUnitWaterDepth(cover) && hasNarc,
            narcUnderwater: isUnitWaterDepth(cover) && hasNarc,
            tagged: runtime.hasCondition('tagged'),
            ecmShielded: runtime.hasCondition('ecm-shielded'),
            ...(runtime.hasCondition('swarmed') ? { swarmed: true } : {}),
            ...(unit.snapshot().swarming === undefined ? {} : { swarming: true }),
            ...(entity.equipment().some(mount => isMagnetClawEquipment(mount.equipment)) ? { magneticClaws: true } : {}),
            ...(stealth === undefined ? {} : { stealth }),
        }),
        projection: 'v2',
    });
}

function effectiveStealthMoveDistance(
    distance: number | null,
    mode: string | null | undefined,
): number {
    return distance === 0 && mode !== null && mode !== undefined && mode !== 'stationary'
        ? 1
        : distance ?? 0;
}

export function forceOpforTargetId(forceInstanceId: string, unitInstanceId: string) {
    return asEncounterTargetId(
        `${OPFOR_TARGET_ID_PREFIX}${forceInstanceId.length}:${forceInstanceId}:${unitInstanceId}`,
    );
}

function nonMekTargetUnitType(entity: ReturnType<CBTNonMekUnit['getUnit']>): TnTargetUnitType {
    if (entity.entityType === 'BuildingEntity') return 'building';
    switch (entity.unitType()) {
        case 'Mek':
            return entity.unitSubtype().includes('Quad') ? 'mek-quad'
                : entity.unitSubtype().includes('Tripod') ? 'mek-tripod' : 'mek-biped';
        case 'Infantry':
            return entity.entityType === 'BattleArmor' ? 'battle-armor' : 'infantry';
        case 'ProtoMek': return 'protoMek';
        case 'VTOL': return 'vtol-wige';
        case 'Aero': return 'aero';
        case 'Tank': return entity.motiveType() === 'WiGE' ? 'vtol-wige' : 'vehicle';
        default: return 'vehicle';
    }
}
