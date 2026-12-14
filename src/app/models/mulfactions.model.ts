// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

export const MULFACTION_EXTINCT = 3;
export const MULFACTION_UNIQUE = 4;
export const MULFACTION_NONE = -1;
export const MULFACTION_MERCENARY = 34;
export const MUL_AVAILABILITY_FILE = 'mul-availability.json';
export const MUL_AVAILABILITY_PATH = `online-assets/generated/${MUL_AVAILABILITY_FILE}`;

export type FactionAffinity = 'Inner Sphere' | 'IS Clan' | 'HW Clan' | 'Periphery' | 'Mercenary' | 'Other';

/** The asset generator uses the historical start eras. Unit details use the same groups for display. */
export const GENERAL_FACTIONS: Readonly<Record<string, { group: FactionAffinity; firstEra: string }>> = {
    'Inner Sphere General': { group: 'Inner Sphere', firstEra: 'SL' },
    'IS Clan General': { group: 'IS Clan', firstEra: 'CLAN' },
    'HW Clan General': { group: 'HW Clan', firstEra: 'SW-E' },
    'Periphery General': { group: 'Periphery', firstEra: 'SL' },
};

export interface FactionDefinition {
    /** Stable MekBay key shared by saved forces and MegaMek RATs. */
    id: number;
    name: string;
    group: FactionAffinity;
    img: string;
    /** MUL2 Unique memberships for this faction, keyed by MekBay era. Absent from MUL1. */
    unique?: Record<string, string[]>;
}

export interface MULFaction extends FactionDefinition {
    /** External unit IDs by MekBay era, scoped to one catalog. UUID membership is resolved by MulAvailabilityIndex. */
    eras: Record<string, Set<string>>;
}

/** One copy of each faction set, referenced by the units and eras that share it. */
export interface MulAvailability {
    d: number[][];
    u: Record<string, [eraId: string, factionSet: number][]>;
}

export interface MulAvailabilityAsset {
    version: string;
    factions: FactionDefinition[];
    availability: MulAvailability;
}

export interface RawMULFactions extends MulAvailabilityAsset {
    assetHash: string;
}
