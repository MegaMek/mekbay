// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { MegaMekWeightedAvailabilityRecord, MegaMekWeightedAvailabilityValue } from '../../models/megamek/availability.model';

const UNKNOWN_AVAILABILITY_WEIGHT = 10;

export interface AvailabilityWeights {
    requisition: number;
    salvage: number;
}

export interface AvailabilityWeightScope {
    eraIds: readonly string[];
    factionIdTextSet: ReadonlySet<string>;
}

/** Requisition and salvage each take their highest value anywhere in the selected scope. */
export function getMegaMekAvailabilityWeights(
    record: MegaMekWeightedAvailabilityRecord | undefined,
    scope: AvailabilityWeightScope,
): AvailabilityWeights {
    const weights = { requisition: 0, salvage: 0 };
    if (!record || scope.eraIds.length === 0 || scope.factionIdTextSet.size === 0) {
        weights.requisition = UNKNOWN_AVAILABILITY_WEIGHT;
        return weights;
    }

    if (scope.eraIds.length === 1 && scope.factionIdTextSet.size === 1) {
        const factionId = scope.factionIdTextSet.values().next().value!;
        const value = record.e[scope.eraIds[0]]?.[factionId];
        return { requisition: Math.max(0, value?.[0] ?? 0), salvage: Math.max(0, value?.[1] ?? 0) };
    }

    for (const eraId of scope.eraIds) {
        const eraAvailability = record.e[eraId];
        if (!eraAvailability) {
            continue;
        }
        for (const factionId in eraAvailability) {
            if (!scope.factionIdTextSet.has(factionId)) {
                continue;
            }
            const value = eraAvailability[factionId];
            weights.requisition = Math.max(weights.requisition, value[0]);
            weights.salvage = Math.max(weights.salvage, value[1]);
        }
    }
    return weights;
}

/** Only call for a MUL-listed pair. An explicit zero still suppresses the unknown weight. */
export function includeMulAvailability(weights: AvailabilityWeights, exactValue: MegaMekWeightedAvailabilityValue | undefined): void {
    weights.requisition = Math.max(weights.requisition, exactValue?.[0] ?? UNKNOWN_AVAILABILITY_WEIGHT);
    weights.salvage = Math.max(weights.salvage, exactValue?.[1] ?? 0);
}
