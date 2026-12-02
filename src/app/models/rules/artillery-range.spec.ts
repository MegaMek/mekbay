// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { buildEquipmentRegistry } from '../../services/catalogs/equipment-catalog-builder';
import { AmmoEquipment, WeaponEquipment } from '../equipment.model';
import { equipmentPanelWeaponTypes } from '../runtime/equipment-panel';
import { weaponTargetDisabledReason } from '../runtime/weapon-target-policy';
import { ArtilleryRange } from './artillery-range';
import { artilleryFlightTurns } from './artillery-flight';

describe('mapsheet artillery ranges', () => {
    it('reads each weapon’s single maximum from the catalog and exposes its ground reach in hexes', async () => {
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        for (const [id, sheets, hexes] of [
            ['ISArrowIV', 8, 136], ['CLArrowIV', 9, 153], ['ProtoTypeArrowIV', 8, 136],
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
        for (const id of ['ISThumperCannon', 'ISSniperCannon', 'ISLongTomCannon', 'Clan Mech Mortar-8', 'Artillery Bay', 'BombArrowIV']) {
            expect((catalog.equipment[id] as WeaponEquipment).artilleryRange).withContext(id).toBeUndefined();
        }
        expect((catalog.equipment['BombArrowIV'] as WeaponEquipment).getWeaponTypes()).not.toContain('F');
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

    it('uses the loaded artillery ordnance for airborne targeting and the displayed F type', async () => {
        const catalog = buildEquipmentRegistry(await (await fetch('/online-assets/static/equipment.json')).json());
        for (const [launcherId, ammoId, flak] of [
            ['ISArrowIV', 'ISArrowIVAmmo', true],
            ['ISArrowIV', 'ISArrowIVClusterAmmo', true],
            ['ISArrowIV', 'ISArrowIVAir-Defense Arrow (ADA) MissilesAmmo', true],
            ['ISArrowIV', 'ISArrowIVSmokeAmmo', false],
            ['ISArrowIV', 'ISArrowIVHomingAmmo', false],
            ['ISArrowIV', 'ISArrowIVInferno-IVAmmo', false],
            ['ISArrowIV', 'ISArrowIVThunder (FASCAM)Ammo', false],
            ['ISThumper', 'Cluster Thumper Ammo', true],
            ['ISThumper', 'Flechette Thumper Ammo', false],
            ['ISBATubeArtillery', 'ISBATubeArtilleryAmmo', true],
            ['ISBATubeArtillery', 'Smoke BA Tube Artillery Ammo', false],
            ['ISCruiseMissile50', 'ISCruiseMissile50Ammo', false],
        ] as const) {
            const weapon = catalog.equipment[launcherId] as WeaponEquipment;
            const selectedAmmo = catalog.equipment[ammoId] as AmmoEquipment;
            const artilleryRange = weapon.artilleryRangeFor(selectedAmmo)!;
            expect(selectedAmmo.getWeaponTypes().includes('F')).withContext(ammoId).toBe(flak);
            expect(equipmentPanelWeaponTypes(weapon, selectedAmmo).includes('F')).withContext(ammoId).toBe(flak);
            for (const ruleset of ['total-warfare', 'core-2026'] as const) {
                const reason = weaponTargetDisabledReason(
                    { weapon, selectedAmmo, artilleryRange, underwater: false, attackerInWater: false },
                    ruleset, { unitType: 'vtol-wige', calculator: { isAirborne: true }, local: { distance: 10 } },
                );
                expect(reason === null).withContext(`${ammoId} (${ruleset})`).toBe(flak);
            }
        }
    });

    it('uses the Core arrival turn and the separate Tactical Operations flight tables', () => {
        const tube = ArtilleryRange.fromWeapon('LONG_TOM', 30)!;
        const cruise = ArtilleryRange.fromWeapon('CRUISE_MISSILE', 50)!;
        expect(artilleryFlightTurns(tube, 'close', 17)).toBe(0);
        expect(artilleryFlightTurns(tube, 'distant', 18)).toBe(1);
        expect([17, 18, 136, 137, 255, 256, 358, 443].map(distance =>
            artilleryFlightTurns(tube, 'indirect', distance))).toEqual([0, 1, 1, 2, 2, 3, 4, 5]);
        expect([4, 5, 10].map(sheets => artilleryFlightTurns(cruise, 'indirect', sheets * 17))).toEqual([1, 2, 3]);
        expect(artilleryFlightTurns(tube.fromAirborneLauncher(9), 'indirect', 7)).toBe(2);
    });

    it('requires indirect fire for cruise missiles, including within the first mapsheet', () => {
        const cruise = ArtilleryRange.fromWeapon('CRUISE_MISSILE', 50)!;
        expect(cruise.resolve(17, 'total-warfare', false).outOfRange).toBeTrue();
        expect(cruise.resolve(6, 'total-warfare', true).outOfRange).toBeFalse();
        expect(cruise.resolve(18, 'total-warfare', false).rangeModifier).toBe(7);
    });
});
