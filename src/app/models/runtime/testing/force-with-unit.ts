// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { GameSystem } from '../../common.model';
import { canonicalizeForcePersonnel, type ForcePersonnelSnapshot } from '../../force-personnel';
import type { SerializedCBTForce } from '../../force-serialization';
import type { SerializedNonMekUnit } from '../non-mek-unit-persistence';
import { asForceId, emptyRuntimeHistory, type SerializedCBTForceV2, type SerializedCBTUnitV2 } from '../persistence-v2';

export function forceWithUnit(
    unit: SerializedCBTUnitV2 | SerializedNonMekUnit,
    forceIdText: string,
    name: string,
    c3Position?: Readonly<{ x: number; y: number }>,
): SerializedCBTForce {
    const forceId = asForceId(forceIdText);
    const cbt: SerializedCBTForceV2 = {
        forceId,
        forceRevision: unit.stateRevision,
        history: emptyRuntimeHistory(),
        units: [{ instanceId: unit.instanceId, stateRevision: unit.stateRevision, unit }],
        roster: {
            groups: [{
                groupId: `group:${forceIdText}`,
                order: 0,
                members: [{ instanceId: unit.instanceId, order: 0 }],
            }],
        },
        encounter: {
            networks: [],
            ...(c3Position === undefined ? {} : {
                c3Positions: [{ unitId: unit.instanceId, ...c3Position }],
            }),
        },
    };
    return {
        version: 2,
        timestamp: '2026-08-23T00:00:00.000Z',
        instanceId: forceId,
        type: GameSystem.CBT,
        name,
        cbt,
        personnel: personnelForUnits([unit]),
    };
}

export function personnelForUnits(units: readonly (SerializedCBTUnitV2 | SerializedNonMekUnit)[], commanders = new Set<string>()): ForcePersonnelSnapshot {
    const rows = units.flatMap(unit => unit.deployment.values.crewAssignment.positions.map((position, index) => ({
        unitId: unit.instanceId, position, personId: `person:${unit.instanceId}:${index}`, commander: index === 0 && commanders.has(unit.instanceId),
    })));
    return canonicalizeForcePersonnel({
        people: rows.map(({ position, personId, commander }) => ({ id: personId, name: position.name,
            gunnery: position.gunnery, piloting: position.piloting, ...(commander ? { commander: true } : {}) })),
        assignments: rows.map(({ unitId, position, personId }) => ({ unitId, positionId: position.positionId, personId })),
    });
}
