// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { namedDamageLimits, namedDamageMarks, specialArmorDamageKinds } from './armor-damage-kinds';

describe('special armor damage kinds', () => {
    const kinds = (...args: Parameters<typeof specialArmorDamageKinds>) => specialArmorDamageKinds(...args).map(kind => kind.id);
    const source = (ruleset: 'total-warfare' | 'core-2026', armor: Parameters<typeof specialArmorDamageKinds>[1], id: string) =>
        specialArmorDamageKinds(ruleset, armor).find(kind => kind.id === id)!.source;

    const labels = (...args: Parameters<typeof specialArmorDamageKinds>) => specialArmorDamageKinds(...args).map(kind => kind.label);

    it('offers only the kinds an armor treats by a rule of its own, those it treats alike as one', () => {
        expect(kinds('total-warfare', 'STANDARD')).toEqual([]);
        expect(kinds('total-warfare', 'ANTI_PENETRATIVE_ABLATION')).toEqual([]);
        expect(labels('total-warfare', 'REFLECTIVE')).toEqual(['DE/P', 'REL', 'AE/PHYS/FALL']);
        expect(labels('total-warfare', 'REACTIVE')).toEqual(['M/AE']);
        expect(labels('total-warfare', 'BALLISTIC_REINFORCED')).toEqual(['DB/M']);
        expect(labels('total-warfare', 'IMPACT_RESISTANT')).toEqual(['PHYS/FALL']);
        // Core halves a fall and takes 1 off every 3 points of a physical attack: two rules, two kinds.
        expect(labels('core-2026', 'IMPACT_RESISTANT')).toEqual(['PHYS', 'FALL']);
        expect(labels('total-warfare', 'HARDENED')).toEqual(['REL/AP/TC']);
        expect(specialArmorDamageKinds('total-warfare', 'REFLECTIVE')[0].name).toBe('Direct-Fire, Energy / Pulse');
    });

    it('gives battle armor its reflective and reactive kinds (TO:AUE pp. 93-94)', () => {
        expect(labels('total-warfare', 'BA_REFLECTIVE')).toEqual(['DE/P', 'REL']);
        expect(labels('total-warfare', 'BA_REACTIVE')).toEqual(['M/AE']);
    });

    it('lets a re-engineered laser strike hardened, ferro-lamellor and laser-reflective armor as standard armor', () => {
        for (const ruleset of ['total-warfare', 'core-2026'] as const) {
            for (const armorType of ['REFLECTIVE', 'FERRO_LAMELLOR'] as const) {
                expect(namedDamageMarks(ruleset, 9, { armorType, armor: 20, internal: 5 }, source(ruleset, armorType, 're-engineered-laser')))
                    .withContext(`${ruleset} ${armorType}`).toEqual({ armor: 9, internal: 0 });
            }
            // A hardened point holds two marks: standard damage takes a whole point each.
            expect(namedDamageMarks(ruleset, 9, { armorType: 'HARDENED', armor: 40, internal: 5 }, source(ruleset, 'HARDENED', 're-engineered-laser')))
                .withContext(ruleset).toEqual({ armor: 18, internal: 0 });
        }
    });

    it('offers one kind for an armor that treats every hit alike, and follows the ruleset', () => {
        expect(kinds('total-warfare', 'FERRO_LAMELLOR')).toEqual(['hit', 're-engineered-laser']);
        expect(kinds('total-warfare', 'HEAT_DISSIPATING')).toEqual([]);
        expect(kinds('core-2026', 'HEAT_DISSIPATING')).toEqual(['H']);
        expect(kinds('core-2026', 'REFLECTIVE')).toContain('acid');
    });

    it('marks what the armor makes of the named damage, panels first, within what the location has left', () => {
        const location = { armorType: 'REFLECTIVE' as const, armor: 10, internal: 6 };
        const energy = source('total-warfare', 'REFLECTIVE', 'DE');
        expect(namedDamageMarks('total-warfare', 10, location, energy)).toEqual({ armor: 5, internal: 0 });
        expect(namedDamageMarks('total-warfare', 24, location, energy)).toEqual({ armor: 10, internal: 4 });
        expect(namedDamageMarks('total-warfare', 90, location, energy)).toEqual({ armor: 10, internal: 6 });
        expect(namedDamageMarks('total-warfare', 12, { ...location, modularArmor: 4 }, energy)).toEqual({ armor: 8, internal: 0 });
        expect(namedDamageLimits('total-warfare', location, energy)).toEqual({ max: 26, threshold: 20 });

        const physical = source('total-warfare', 'REFLECTIVE', 'AE');
        expect(namedDamageMarks('total-warfare', 4, location, physical)).toEqual({ armor: 8, internal: 0 });
    });
});
