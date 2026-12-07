// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

// What the player is told when the selected weapons do not fire: one wording for every unit family.

export const VOLLEY_REFUSAL = 'The selected weapons cannot fire together now.';

export const C3_UNAVAILABLE_REFUSAL = 'A selected target uses C3, but this unit has no working C3 link.';

export function noAmmunitionRefusal(weaponName: string): string {
    return `${weaponName} has no rounds left of its selected ammunition. Choose other ammunition or deselect it.`;
}
