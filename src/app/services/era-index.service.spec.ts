// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ERA_DEFINITIONS, readEraKey } from '../data/era-definitions';
import { EraIndexService } from './era-index.service';

describe('EraIndexService', () => {
    it('exposes the complete application-owned era chronology without external data', () => {
        const service = new EraIndexService();

        expect(service.getEras().map(era => era.id)).toEqual([
            'AOW', 'SL', 'SW-E', 'SW-LL', 'SW-LR', 'CLAN', 'CW', 'JIHAD', 'REP', 'REPL', 'DA', 'IC',
        ]);
        expect(service.getEraById('AOW')).toEqual(jasmine.objectContaining({
            name: 'Age of War',
            years: { from: 2005, to: 2570 },
        }));
        expect(service.getEraByName('ilClan')?.id).toBe('IC');
    });

    it('keeps every legacy URL and saved era distinct from published MUL2 numbers', () => {
        for (const { id, legacyId } of ERA_DEFINITIONS) {
            expect(readEraKey(legacyId)).toBe(id);
            expect(readEraKey(String(legacyId))).toBe(id);
            expect(readEraKey(id)).toBe(id);
        }
        expect(readEraKey('13')).toBe('CLAN');
        expect(readEraKey('1')).toBeUndefined();
        expect(readEraKey('13junk')).toBeUndefined();
    });
});
