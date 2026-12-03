// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { LocationId } from '../entity/entity-identifiers';
import type { ArmorType } from '../entity/types';
import type { DamageSource } from '../rules/armor-damage-rules';
import type { MekHitArcV2 } from './unit-instance';

/** One damage group read on the Mek's hit-location table: where it lands, how much, and what dealt it. */
export interface MekDamageGroup {
    readonly location: string;
    readonly rear: boolean;
    readonly damage: number;
    readonly arc: MekHitArcV2;
    readonly throughArmorCritical: boolean;
    /** The floating-critical location has already been rolled for this group (Core p.95; TO:AR p.75). */
    readonly floatingCritical?: true;
    readonly source: DamageSource;
    /** Outside heat this hit delivers where it strikes; a heat-only hit carries no damage. */
    readonly outsideHeat?: number;
}

/** Outside heat that strikes no location (a Core inferno), taken at its place in the attack. */
export interface MekLocationlessHeat {
    readonly outsideHeat: number;
}

export type MekWeaponHit = MekDamageGroup | MekLocationlessHeat;

/** Transfer and special-ammunition facts still needed after a hit paused for a review. */
export interface MekDamageCursor {
    readonly location: string | null;
    readonly damage: number;
    readonly pastArmor?: true;
    readonly shared?: true;
    readonly damaged?: true;
    readonly structureDamaged?: true;
    readonly criticalCode?: string;
    readonly struckArmor?: ArmorType;
    readonly tacNegated?: true;
    readonly piercing?: Readonly<{ locationId: LocationId; modifiers: readonly Readonly<{ label: string; value: number }>[] }>;
}

export interface MekPendingWeaponAttack {
    readonly target: 'pending' | 'committed';
    readonly hits: readonly MekWeaponHit[];
    readonly cursor?: MekDamageCursor;
    readonly headHits?: number;
}
