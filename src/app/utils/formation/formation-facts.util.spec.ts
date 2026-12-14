// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { GameSystem } from '../../models/common.model';
import { TestBipedMekEntity, TestInfantryEntity } from '../../models/entity/testing/test-entities';
import { addTestEquipment } from '../../models/entity/testing/test-mounted-equipment';
import { AmmoEquipment, WeaponEquipment } from '../../models/equipment.model';
import { UnitSearchIndexService } from '../../services/unit-search-index.service';
import { createEmptyUnit } from '../../testing/unit-test-helpers';
import { compileFormationUnitFacts } from './formation-facts.util';
import { classicFormationStats } from './classic-formation-stats';
import { FORMATION_PREDICATES } from './formation-predicates.util';
import { getFormationDefinition } from './formation-definitions';
import { FormationSolver } from './formation-solver.util';

describe('formation unit facts', () => {
    const force = { faction: () => null };

    it('keeps Rifle eligibility for the autocannons excluded by Classic Anti-Air', () => {
        for (const ammoType of ['AC', 'AC_LBX', 'AC_ULTRA', 'AC_ROTARY', 'LAC', 'HYPER_VELOCITY'] as const) {
            const entity = new TestBipedMekEntity();
            addTestEquipment(entity, new WeaponEquipment({
                id: ammoType, name: ammoType, type: 'weapon', flags: ['F_AC'],
                weapon: { ammoType, damage: 5, ranges: [6, 12, 18, 24] },
            }), { location: 'CT' });
            const summary = createEmptyUnit({
                type: 'Mek', weightClass: 'Heavy', walk: 5, role: 'Sniper', classicFormation: classicFormationStats(entity),
            });
            const lance = Array(4).fill({ force, getFormationSummary: () => summary });
            const qualifies = (id: string) => FormationSolver.evaluateDefinition(
                getFormationDefinition(id, GameSystem.CBT)!, lance, GameSystem.CBT,
            )?.valid;
            expect(qualifies('rifle-lance')).withContext(ammoType).toBeTrue();
            expect(qualifies('anti-air-lance')).withContext(ammoType).toBe(ammoType === 'AC' || ammoType === 'AC_LBX');
            for (const unit of [{ force, getFormationEntity: () => entity }, { force, getFormationSummary: () => summary }]) {
                const facts = compileFormationUnitFacts(unit, GameSystem.CBT);
                expect(FORMATION_PREDICATES['rifle-autocannon'](facts, GameSystem.CBT)).withContext(ammoType).toBeTrue();
                expect(FORMATION_PREDICATES['anti-air-equipment'](facts, GameSystem.CBT)).withContext(ammoType)
                    .toBe(ammoType === 'AC' || ammoType === 'AC_LBX');
            }
        }
    });

    it('accepts Classic Anti-Air artillery and the Anti-Aircraft Targeting quirk independently', () => {
        for (const summary of [
            createEmptyUnit({ classicFormation: { artillery: true } }),
            createEmptyUnit({ quirks: ['Anti-Aircraft Targeting'] }),
        ]) {
            const facts = compileFormationUnitFacts({ force, getFormationSummary: () => summary });
            expect(FORMATION_PREDICATES['anti-air-equipment'](facts, GameSystem.CBT)).toBeTrue();
            expect(FORMATION_PREDICATES['rifle-autocannon'](facts, GameSystem.CBT)).toBeFalse();
        }
    });

    it('keeps MML damage tied to carried rounds and chooses one profile per launcher at each range', () => {
        const entity = new TestBipedMekEntity();
        const mml = new WeaponEquipment({
            id: 'MML3', name: 'MML 3', type: 'weapon', flags: ['F_MML', 'F_MISSILE', 'F_INDIRECT_FIRE'],
            weapon: { ammoType: 'MML', rackSize: 3, damage: 'cluster', ranges: [0, 0, 0, 0] },
        });
        for (let i = 0; i < 2; i++) addTestEquipment(entity, mml, { location: 'CT' });
        addTestEquipment(entity, new AmmoEquipment({
            id: 'MML-SRM', name: 'MML SRM', type: 'ammo',
            ammo: { type: 'MML', rackSize: 3, damagePerShot: 2, munitionType: ['M_STANDARD'] },
        }), { location: 'LT' });
        expect(classicFormationStats(entity)).toEqual(jasmine.objectContaining({
            indirectFire: false, damageAt9: 12, damageAt18: 0,
        }));
        addTestEquipment(entity, new AmmoEquipment({
            id: 'MML-LRM', name: 'MML LRM', type: 'ammo', flags: ['F_MML_LRM'],
            ammo: { type: 'MML', rackSize: 3, damagePerShot: 1, munitionType: ['M_STANDARD'] },
        }), { location: 'RT' });
        expect(classicFormationStats(entity)).toEqual(jasmine.objectContaining({
            indirectFire: true, damageAt9: 12, damageAt18: 6, singleWeaponAt15: 3, singleWeaponAt18: 3,
        }));
    });

    it('separates indirect fire from the artillery and LRM families', () => {
        const entity = new TestBipedMekEntity();
        addTestEquipment(entity, new WeaponEquipment({
            id: 'StreakLRM', name: 'Streak LRM', type: 'weapon', flags: ['F_LRM'],
            weapon: { ammoType: 'LRM_STREAK', damage: 'cluster', ranges: [7, 14, 21, 28] },
        }), { location: 'RT' });
        expect(classicFormationStats(entity).indirectFire).toBeFalse();
        addTestEquipment(entity, new WeaponEquipment({
            id: 'Mortar', name: 'Mek Mortar', type: 'weapon', flags: ['F_INDIRECT_FIRE'],
            weapon: { ammoType: 'MEK_MORTAR', damage: 'cluster', ranges: [7, 14, 21, 28] },
        }), { location: 'LT' });
        expect(classicFormationStats(entity)).toEqual(jasmine.objectContaining({
            indirectFire: true, artillery: false, antiAirAutocannon: false,
        }));
    });

    it('uses long range and distinguishes combined damage from a single qualifying weapon', () => {
        const entity = new TestBipedMekEntity();
        for (let i = 0; i < 5; i++) addTestEquipment(entity, new WeaponEquipment({
            id: 'AC2', name: 'AC/2', type: 'weapon', flags: ['F_AC'],
            weapon: { damage: 2, ranges: [8, 16, 24, 32] },
        }), { location: 'LT' });
        addTestEquipment(entity, new WeaponEquipment({
            id: 'LL', name: 'Large Laser', type: 'weapon',
            weapon: { damage: 8, ranges: [5, 10, 15, 20] },
        }), { location: 'RT' });
        const facts = compileFormationUnitFacts({ force, getFormationEntity: () => entity });
        expect(facts.cbt.damageAt18).toBe(10);
        expect(FORMATION_PREDICATES['direct-fire-damage'](facts, GameSystem.CBT)).toBeTrue();
        expect(FORMATION_PREDICATES['medium-damage-positive'](facts, GameSystem.CBT)).toBeTrue();
        expect(FORMATION_PREDICATES['long-damage-positive'](facts, GameSystem.CBT)).toBeFalse();
        expect(FORMATION_PREDICATES['long-damage-strong'](facts, GameSystem.CBT)).toBeFalse();
    });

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
            flags: ['F_INFANTRY'], infantry: { damage: 0.8, range: 2 } });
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

        expect(facts.cbt.electronicWarfare).toBeTrue();
        // 20 riflemen at the 0.6 primary cap; the TAG deals no damage.
        expect(facts.cbt.damageAt6).toBe(12);
        expect(facts.cbt.damageAt7).toBe(0);
    });
});
