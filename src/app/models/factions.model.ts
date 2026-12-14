// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { MULFACTION_UNIQUE, type MULFaction } from './mulfactions.model';

export type FactionId = number;
export type Faction = MULFaction;

// Pre-rename search links resolve through stable IDs, even without a legacy catalog installed.
const historicalNames: [string, FactionId][] = [
    ['Free Worlds League (Duchy of Andurien)', 59],
    ['Free Worlds League (Duchy of Tamarind-Abbey)', 75],
    ['Free Worlds League (Marik-Stewart Commonwealth)', 74],
    ['Free Worlds League (Non-Aligned Worlds)', 89],
    ['Free Worlds League (Oriente Protectorate)', 67],
    ['Free Worlds League (Regulan Fiefs)', 72],
    ['Free Worlds League (Rim Commonality)', 76],
    ['Star League (Clan Wolf)', 96],
    ['Rim Worlds Republic - Home Guard', 42],
    ['Star League General', 90],
];
export const FACTION_NAME_ALIASES: ReadonlyMap<string, FactionId> = new Map(
    historicalNames.map(([name, id]) => [name.toLowerCase(), id]),
);

// Older forces could lock this category as their faction. It has no current roster.
export const SAVED_UNIQUE_FACTION: Faction = {
    id: MULFACTION_UNIQUE, name: 'Unique', group: 'Other', img: '/images/factions/unique.png', eras: {},
};

export function getFactionAffinity(faction: Faction): string {
    return faction.group;
}

export function getFactionImg(faction: Faction): string | undefined {
    return faction.img ?? undefined;
}
