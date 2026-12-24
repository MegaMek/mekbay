// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { AutomationReviewEvent } from '../models/automation-review.model';
import type { CBTAutomationService } from './cbt-automation.service';

export function explosionBaseDamage(damage: number, shots?: number): string {
    return shots
        ? `${shots} shot${shots === 1 ? '' : 's'} × ${damage / shots} damage = ${damage} base damage.`
        : `${damage} base damage.`;
}

/**
 * Manual hits ask even on Auto. No leaves the explosion for the player to track.
 * Pass `allowCancel: false` when nothing is left to come back to after closing the review.
 */
export async function reviewInternalExplosion(
    automation: CBTAutomationService, event: AutomationReviewEvent, manual: boolean, allowCancel = true,
): Promise<boolean | null> {
    const accepted = await automation.resolve('internalExplosionsCheck', [event], {
        title: 'Review Internal Explosion',
        message: 'Accept applies the hit and the explosion. Skip marks only the hit.',
        allowCancel,
        ...(manual && { interactive: true }),
    });
    return accepted === null ? null : accepted.has(event.id);
}
