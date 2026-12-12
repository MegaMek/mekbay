// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import * as entities from '../../models/entity/testing/test-entities';
import { addTestEquipment } from '../../models/entity/testing/test-mounted-equipment';
import { WeaponEquipment } from '../../models/equipment.model';
import { RecordSheetSvgGenerator } from './record-sheet-svg-generator';

describe('Record sheet inventory rows', () => {
    it('fits the Anvil’s RT/RA Arrow IV and its heat on a single line on both paper sizes', async () => {
        const entity = new entities.TestBipedMekEntity();
        const arrow = addTestEquipment(entity, new WeaponEquipment({
            id: 'ISArrowIV', name: 'Arrow IV', type: 'weapon', flags: ['F_ARTILLERY'],
            weapon: { ammoType: 'ARROW_IV', heat: 10, damage: 20, ranges: [1, 2, 8] },
        }), { allocation: { kind: 'location', location: 'RT',
            placements: [{ location: 'RT', slotIndex: 0 }, { location: 'RA', slotIndex: 2 }] } });
        const laser = addTestEquipment(entity, new WeaponEquipment({
            id: 'Laser', name: 'ER Large Laser', type: 'weapon', weapon: { heat: 12, damage: 8, ranges: [7, 14, 19] },
        }), { location: 'LA' });
        for (const format of ['letter', 'a4'] as const) {
            const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', format });
            document.body.append(svg);
            try {
                const row = (id: string) => svg.querySelector<SVGGElement>(`.inventoryEntry[data-mekbay-component-ids="${id}"]`)!;
                const location = row(arrow.mountId).querySelector<SVGTextElement>('.location')!;
                const heat = row(arrow.mountId).querySelector<SVGTextElement>('.heat')!;
                expect(location.textContent).toBe('RT/RA');
                expect(location.querySelectorAll('tspan').length).withContext(format).toBe(0);
                expect(heat.textContent).toBe('10');
                const bounds = location.getBBox();
                expect(bounds.x + bounds.width + 1).withContext(format).toBeLessThan(heat.getBBox().x);
                const height = (id: string) => row(id).querySelector('.mainButton')!.getAttribute('height');
                expect(height(arrow.mountId)).withContext(format).toBe(height(laser.mountId));
                expect(row(arrow.mountId).querySelector('.range_long')?.textContent).toBe('8‡');
            } finally { svg.remove(); }
        }
    });

    for (const Family of [entities.TestBipedMekEntity, entities.TestTankEntity, entities.TestAeroSpaceFighterEntity]) {
        it(Family.name + ': prints one inventory row per long-named weapon in sparse and dense tables', async () => {
            for (const count of [2, 10]) {
                const entity = new Family();
                const name = 'Medium Re-engineered Laser With Extended Targeting';
                for (let index = 0; index < count; index++) addTestEquipment(entity, new WeaponEquipment({
                    id: 'Wrapping laser ' + index, name: name + ' ' + index, type: 'weapon',
                    weapon: { damage: 6, heat: 7, ranges: [3, 6, 9] },
                }), { location: entity.locationOrder[0] });
                const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare' });
                const rows = Array.from(svg.querySelectorAll<SVGGElement>('.inventoryEntry'))
                    .filter(row => row.querySelector('.name')?.textContent?.startsWith(name));
                expect(rows.length).toBe(count);
            }
        });
    }
});

describe('Record sheet inventory badges', () => {
    const families = [
        entities.TestBipedMekEntity, entities.TestTankEntity, entities.TestProtoMekEntity, entities.TestBattleArmorEntity,
        entities.TestAeroSpaceFighterEntity, entities.TestSmallCraftEntity, entities.TestWarShipEntity,
        entities.TestHandheldWeaponEntity,
    ];
    for (const Family of families) {
        it(`${Family.name}: gives every weapon row the hit-modifier and target-number badges the binders fill`, async () => {
            const entity = new Family();
            const mount = addTestEquipment(entity, new WeaponEquipment({
                id: 'Badge Laser', name: 'Medium Laser', type: 'weapon',
                weapon: { damage: 5, heat: 3, ranges: [3, 6, 9], av: [5, 5, 0, 0] },
            }), { location: entity.locationOrder[0] });
            if (entity instanceof entities.TestWarShipEntity) entity.addEquipmentBay('weapon-bay', { mounts: [mount] });
            const svg = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare' });
            const rows = Array.from(svg.querySelectorAll<SVGGElement>('.inventoryEntry[id]'))
                .filter(row => row.getAttribute('data-mekbay-component-ids')?.split(' ').includes(mount.mountId));
            expect(rows.length).toBeGreaterThan(0);
            for (const row of rows) {
                const badge = (selector: string) => row.querySelector<SVGElement>(`:scope > ${selector}`)!;
                for (const selector of ['.hitMod-rect', '.hitMod-text', '.targetTn-rect', '.targetTn-text']) {
                    expect(badge(selector)).withContext(selector).not.toBeNull();
                    expect(badge(selector).getAttribute('display')).withContext(selector).toBe('none');
                }
            }
        });
    }
});
