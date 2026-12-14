// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { GameSystem } from '../../models/common.model';
import { TestInfantryEntity } from '../../models/entity/testing/test-entities';
import { WeaponEquipment } from '../../models/equipment.model';
import { UnitSearchIndexService } from '../../services/unit-search-index.service';
import { createEmptyUnit } from '../../testing/unit-test-helpers';
import { compileFormationUnitFacts } from './formation-facts.util';

describe('formation unit facts', () => {
    it('reads the same Alpha Strike facts before and after search indexing', () => {
        const summary = createEmptyUnit({
            as: { TP: 'BM', MVm: { j: 10 }, dmg: { dmgS: '2', dmgM: '3', dmgL: '0*' } },
        });
        const member = { force: { faction: () => null }, getFormationSummary: () => summary };
        const facts = compileFormationUnitFacts(member, GameSystem.AS);
        expect(facts.asShortDamage).toBe(2);
        expect(facts.asMediumDamage).toBe(3);
        expect(facts.asLongDamage).toBe(0.5);
        expect(facts.asGroundMove).toBe(10);
        expect(facts.asJumpMove).toBe(10);
        expect(summary.as.MVm).toEqual({ j: 10 });

        new UnitSearchIndexService().prepareCatalogIndexes([summary], [], []);
        expect(compileFormationUnitFacts(member, GameSystem.AS)).toEqual(facts);
    });

    it('keeps explicit ground Move separate from a longer jump rating', () => {
        const summary = createEmptyUnit({ as: { MVm: { '': 6, j: 10 } } });
        const facts = compileFormationUnitFacts({
            force: { faction: () => null }, getFormationSummary: () => summary,
        }, GameSystem.AS);
        expect(facts.asGroundMove).toBe(6);
        expect(facts.asAnyGroundOrJumpMove).toBe(10);
    });

    it('sees a loaded platoon\'s TAG and platoon-level weapon damage', () => {
        const rifle = new WeaponEquipment({ id: 'Rifle', name: 'Rifle', type: 'weapon',
            flags: ['F_INFANTRY'], infantry: { damage: 0.8, range: 1 } });
        const tag = new WeaponEquipment({ id: 'InfantryTAG', name: 'TAG', type: 'weapon',
            flags: ['F_INFANTRY', 'F_TAG'], infantry: { damage: 0, range: 3 } });
        if (!rifle.isInfantryWeapon() || !tag.isInfantryWeapon()) throw new Error('Expected infantry weapons');
        const platoon = new TestInfantryEntity();
        platoon.squadSize.set(7);
        platoon.squadCount.set(4);
        platoon.setPlatoonWeapon('primary', rifle);
        platoon.setPlatoonWeapon('secondary', tag);
        platoon.secondaryCount.set(2);

        const facts = compileFormationUnitFacts({ force: { faction: () => null }, getFormationEntity: () => platoon });

        expect(facts.cbtHasTag).toBeTrue();
        // 20 riflemen at the 0.6 primary cap; the TAG deals no damage.
        expect(facts.cbtWeapons.map(weapon => weapon.maximumDamage)).toEqual([12, 0]);
    });
});
