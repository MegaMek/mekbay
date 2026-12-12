// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTRuleset } from '../cbt-ruleset.model';
import type { BaseEntity } from '../entity/base-entity';
import type { ArmorType } from '../entity/types';
import { WEAPON_TYPE_DISPLAY_NAMES, type WeaponType } from '../weapon-types.model';
import { FALL_DAMAGE, PHYSICAL_DAMAGE, resolveArmorDamage, type ArmorSpecialAmmo, type DamageSource } from './armor-damage-rules';

/**
 * A kind of damage a player can name when marking damage by hand, labelled as the record sheet's damage types. Kinds
 * an armor treats alike are one kind there, with their labels and names joined.
 */
export interface ArmorDamageKind {
    readonly id: string;
    readonly label: string;
    readonly name: string;
    readonly source: DamageSource;
}

const weapon = (types: readonly WeaponType[], ammo?: ArmorSpecialAmmo, reEngineered?: true): DamageSource =>
    Object.freeze({ kind: 'weapon', types, ...(ammo ? { ammo } : {}), ...(reEngineered ? { reEngineered } : {}) });
const typed = (type: WeaponType): ArmorDamageKind =>
    ({ id: type, label: type, name: WEAPON_TYPE_DISPLAY_NAMES[type], source: weapon([type]) });

/** Damage of no named kind: what every hit does to this armor. */
const ANY_HIT: ArmorDamageKind = { id: 'hit', label: 'HIT', name: 'Any hit', source: weapon([]) };

/** The kinds a player can name; `base` is the kind a special weapon's or ammunition's damage otherwise is. */
const DAMAGE_KINDS: readonly (ArmorDamageKind & { readonly base?: string })[] = [
    ANY_HIT,
    typed('DE'), typed('P'),
    { id: 're-engineered-laser', label: 'REL', name: 'Re-engineered laser', source: weapon(['P'], undefined, true), base: 'P' },
    typed('DB'), typed('M'), typed('AE'), typed('H'),
    { id: 'physical', label: 'PHYS', name: 'Physical attack', source: PHYSICAL_DAMAGE },
    { id: 'fall', label: 'FALL', name: 'Fall', source: FALL_DAMAGE },
    { id: 'armor-piercing', label: 'AP', name: 'Armor-piercing rounds', source: weapon(['DB'], 'armor-piercing'), base: 'DB' },
    { id: 'acid', label: 'ACID', name: 'Acid missiles', source: weapon(['M'], 'acid'), base: 'M' },
    { id: 'tandem-charge', label: 'TC', name: 'Tandem-charge missiles', source: weapon(['M'], 'tandem-charge'), base: 'M' },
];

/** Damage against ample armor, and against armor a hit runs through. */
const PROBES: readonly (readonly [damage: number, armor: number])[] =
    [[1, 60], [2, 60], [3, 60], [4, 60], [5, 60], [10, 60], [20, 60], [10, 4]];

/**
 * The kinds of damage this armor treats by a rule of its own (`resolveArmorDamage`): the ones a player marking damage
 * by hand has to name. A damage type that marks point for point is left out, and so is one that does what any hit
 * does. A special weapon or ammunition is offered wherever it does something other than its own damage type: there
 * the player must be able to say which of the two struck. Kinds the armor treats alike are offered as one.
 */
export function specialArmorDamageKinds(
    ruleset: CBTRuleset,
    armorType: ArmorType | null,
    entity?: BaseEntity,
): readonly ArmorDamageKind[] {
    const effect = (source: DamageSource) => PROBES.map(([damage, armor]) => {
        const result = resolveArmorDamage(ruleset, damage, armor, armorType, source, entity);
        return `${result.armorDamage}/${result.remainingDamage}`;
    }).join(' ');
    const pointForPoint = PROBES.map(([damage, armor]) => `${Math.min(damage, armor)}/${Math.max(0, damage - armor)}`).join(' ');
    const effects = new Map(DAMAGE_KINDS.map(kind => [kind.id, effect(kind.source)]));
    const alike = new Map<string, ArmorDamageKind>();
    for (const { id, label, name, source, base } of DAMAGE_KINDS) {
        const own = effects.get(id)!;
        const offered = base ? own !== effects.get(base)
            : own !== pointForPoint && (id === ANY_HIT.id || own !== effects.get(ANY_HIT.id));
        if (!offered) continue;
        const first = alike.get(own);
        alike.set(own, first ? { ...first, label: `${first.label}/${label}`, name: `${first.name} / ${name}` }
            : { id, label, name, source });
    }
    return [...alike.values()];
}

/**
 * What damage of one kind marks on a location by hand: armor marks, with modular armor panels taking the hit first,
 * and the rest on the structure there, never more than the location has left.
 */
export function namedDamageMarks(
    ruleset: CBTRuleset,
    damage: number,
    location: Readonly<{ armorType: ArmorType | null; armor: number; modularArmor?: number; internal: number }>,
    source: DamageSource,
    entity?: BaseEntity,
): Readonly<{ armor: number; internal: number }> {
    const modular = Math.min(damage, location.modularArmor ?? 0);
    const struck = resolveArmorDamage(ruleset, damage - modular, location.armor, location.armorType, source, entity);
    return { armor: modular + struck.armorDamage, internal: Math.min(struck.remainingDamage, location.internal) };
}

/** The most damage of one kind that still changes the location, and the most its armor alone takes. */
export function namedDamageLimits(
    ruleset: CBTRuleset,
    location: Parameters<typeof namedDamageMarks>[2],
    source: DamageSource,
    entity?: BaseEntity,
): Readonly<{ max: number; threshold: number }> {
    const ceiling = 2 * (location.armor + (location.modularArmor ?? 0)) + location.internal;
    let max = 0;
    let threshold = 0;
    let marked = 0;
    for (let damage = 1; damage <= ceiling; damage++) {
        const marks = namedDamageMarks(ruleset, damage, location, source, entity);
        if (marks.armor + marks.internal > marked) {
            marked = marks.armor + marks.internal;
            max = damage;
        }
        if (marks.internal === 0) threshold = damage;
    }
    return { max, threshold };
}
