// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { getMegaMekAvailabilityWeights, includeMulAvailability } from './availability-weights';

describe('force generation availability weights', () => {
    const scope = { eraIds: ['3000', '3050'], factionIdTextSet: new Set(['10', '20']) };

    it('takes independent production and salvage maxima across only the requested scope', () => {
        const record = { n: 'Test', e: { '3000': { '10': [2, 8] as [number, number], '99': [100, 100] as [number, number] }, '3050': { '20': [6, 1] as [number, number] }, '3100': { '10': [100, 100] as [number, number] } } };
        expect(getMegaMekAvailabilityWeights(record, scope)).toEqual({ requisition: 6, salvage: 8 });
    });

    it('distinguishes missing unit records from missing exact-context records', () => {
        expect(getMegaMekAvailabilityWeights(undefined, scope)).toEqual({ requisition: 10, salvage: 0 });
        expect(getMegaMekAvailabilityWeights({ n: 'Test', e: {} }, scope)).toEqual({ requisition: 0, salvage: 0 });
    });

    it('uses unknown weight in MegaMek mode for an empty scope', () => {
        const empty = { eraIds: [], factionIdTextSet: scope.factionIdTextSet };
        const record = { n: 'Test', e: {} };
        expect(getMegaMekAvailabilityWeights(record, empty)).toEqual({ requisition: 10, salvage: 0 });
    });

    it('lets explicit zero records suppress MUL fallback and preserves stronger weights and salvage', () => {
        const weights = { requisition: 0, salvage: 7 };
        includeMulAvailability(weights, [0, 0]);
        expect(weights).toEqual({ requisition: 0, salvage: 7 });
        includeMulAvailability(weights, undefined);
        expect(weights).toEqual({ requisition: 10, salvage: 7 });
        includeMulAvailability(weights, [25, 3]);
        expect(weights).toEqual({ requisition: 25, salvage: 7 });
        const strong = { requisition: 25, salvage: 3 };
        includeMulAvailability(strong, undefined);
        expect(strong).toEqual({ requisition: 25, salvage: 3 });
    });
});
