// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeCompactAvailabilityValue } from './generate-megamek-availability';

const factions = {
    FWL: { ratingLevels: ['F', 'D', 'C', 'B', 'A'], fallBackFactions: [] },
    'FWL.KIS': { ratingLevels: ['A'], fallBackFactions: ['FWL'] },
};
const knights = { factionKey: 'FWL.KIS', fileYear: 3060, baseAvailability: 6, ratingAdjustment: 0 } as const;

test('explicit grades use the full parent scale for a single-grade command', () => {
    const albatross = { ...knights, byRating: { A: 6, B: 4, C: 3 } };
    assert.deepEqual(encodeCompactAvailabilityValue(albatross, factions, 'Albatross'), [0, 0, 3, 4, 6]);
});

test('plain and adjusted availability stay restricted to the command grade', () => {
    for (const ratingAdjustment of [-1, 0, 1] as const) {
        assert.deepEqual(
            encodeCompactAvailabilityValue({ ...knights, ratingAdjustment }, factions, 'Knights'),
            [0, 0, 0, 0, 6],
        );
    }
});

test('a single named grade keeps its position in a shorter parent scale', () => {
    const commands = {
        parent: { ratingLevels: ['Second Line', 'Front Line', 'Keshik'], fallBackFactions: [] },
        child: { ratingLevels: ['Front Line'], fallBackFactions: ['parent'] },
    };
    const entry = { ...knights, factionKey: 'child' };
    assert.deepEqual(encodeCompactAvailabilityValue(entry, commands, 'Default'), [0, 0, 0, 6, 0]);
    assert.deepEqual(encodeCompactAvailabilityValue({
        ...entry, byRating: { 'Second Line': 2, B: 4, Keshik: 6 },
    }, commands, 'Explicit'), [0, 0, 2, 4, 6]);
});

test('unknown grades are still reported with their source', context => {
    const warn = context.mock.method(console, 'warn', () => {});
    const entry = { ...knights, byRating: { A: 6, DC: 4 } };
    assert.deepEqual(encodeCompactAvailabilityValue(entry, factions, 'bad-entry.xml'), [0, 0, 0, 0, 6]);
    assert.equal(warn.mock.callCount(), 1);
    assert.match(String(warn.mock.calls[0].arguments[0]), /DC.*FWL\.KIS.*bad-entry\.xml/);
});
