// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { buildEquipmentRegistry } from '../../services/catalogs/equipment-catalog-builder';
import { AmmoEquipment, WeaponEquipment } from '../equipment.model';
import { ArtilleryRange } from './artillery-range';

describe('mapsheet artillery ranges', () => {
    it('reads each weapon’s single maximum from the catalog and exposes its ground reach in hexes', async () => {
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        for (const [id, sheets, hexes] of [
            ['ISArrowIV', 8, 136], ['CLArrowIV', 9, 153], ['ProtoTypeArrowIV', 8, 136], ['BombArrowIV', 9, 153],
            ['ISBATubeArtillery', 2, 34], ['ISThumper', 21, 357], ['ISSniper', 18, 306],
            ['ISLongTom', 30, 510], ['ISPrimitiveLongTom', 30, 510],
            ['ISCruiseMissile50', 50, 850], ['ISCruiseMissile70', 90, 1530],
            ['ISCruiseMissile90', 120, 2040], ['ISCruiseMissile120', 150, 2550],
        ] as const) {
            const weapon = catalog.equipment[id] as WeaponEquipment;
            expect(weapon.artilleryRange?.mapsheets).withContext(id).toBe(sheets);
            expect(weapon.ranges[2]).withContext(id).toBe(hexes);
            expect(weapon.artilleryRange!.resolve(hexes, 'total-warfare', false).outOfRange).withContext(id).toBeFalse();
            expect(weapon.artilleryRange!.resolve(hexes + 1, 'total-warfare', false).outOfRange).withContext(id).toBeTrue();
        }
        for (const id of ['ISThumperCannon', 'ISSniperCannon', 'ISLongTomCannon', 'Clan Mech Mortar-8', 'Artillery Bay']) {
            expect((catalog.equipment[id] as WeaponEquipment).artilleryRange).withContext(id).toBeUndefined();
        }
        const arrow = catalog.equipment['ISArrowIV'] as WeaponEquipment;
        const ada = Object.values(catalog.equipment).find((item): item is AmmoEquipment =>
            item instanceof AmmoEquipment && item.ammoType === 'ARROW_IV' && item.hasMunitionType('M_ADA'))!;
        const airDefense = arrow.artilleryRangeFor(ada)!;
        expect(airDefense.hexRanges).toEqual([17, 34, 51, 51]);
        expect([1, 17, 18, 34, 35, 51, 52].map(distance => {
            const result = airDefense.resolve(distance, 'total-warfare', false, 'aero', true);
            return result.outOfRange ? null : result.rangeModifier;
        })).toEqual([0, 0, 2, 2, 4, 4, null]);
        expect(airDefense.resolve(7, 'total-warfare', false, 'mek-biped').outOfRange).toBeTrue();
    });

    it('requires indirect fire for cruise missiles, including within the first mapsheet', () => {
        const cruise = ArtilleryRange.fromWeapon('CRUISE_MISSILE', 50)!;
        expect(cruise.resolve(17, 'total-warfare', false).outOfRange).toBeTrue();
        expect(cruise.resolve(6, 'total-warfare', true).outOfRange).toBeFalse();
        expect(cruise.resolve(18, 'total-warfare', false).rangeModifier).toBe(7);
    });
});
