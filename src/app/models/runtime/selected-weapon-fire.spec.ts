// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { asUnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import type { ComponentId } from '../entity/entity-identifiers';
import { TestTankEntity } from '../entity/testing/test-entities';
import { createTestEquipmentRegistry } from '../entity/testing/test-equipment-registry';
import { addTestEquipment } from '../entity/testing/test-mounted-equipment';
import { AmmoEquipment, WeaponEquipment } from '../equipment.model';
import type { AttackerTargetingEdit } from './attacker-targeting-state';
import { createNonMekUnit } from './cbt-non-mek-unit';
import { projectMekEquipmentPanel, selectedWeaponRows } from './equipment-panel';
import { componentIdForMount } from './unit-runtime-index';
import { createDirectHotLoadedAmmoRuntimeFixture, emptyCBTEncounterSnapshot } from './testing/direct-mek-runtime-fixture';

const registry = emptyCBTEncounterSnapshot();

/**
 * A Mek with a launcher fed by two bins and a laser, all selected, the launcher drawing on the first bin: or, with no
 * ammunition `chosen`, on none in particular.
 */
function mek(chosen = true) {
    const f = createDirectHotLoadedAmmoRuntimeFixture(false, 'total-warfare');
    const munitionKey = 'Test Artemis Ammo';
    const [first, second] = [...f.index.components.values()]
        .filter(component => component.mount?.equipmentId === munitionKey).map(component => component.id);
    const launcher = f.equipmentComponent('Test Artemis Launcher').id;
    const laser = f.equipmentComponent('ISMediumLaser').id;
    const edit = (edit: AttackerTargetingEdit) => f.instance.dispatchAttackerTargeting(
        { type: 'edit-attacker-targeting', edit }, registry, false);
    if (chosen) edit({ kind: 'set-component-ammo', componentId: launcher, ammo: { munitionKey, preferredSourceId: first } });
    edit({ kind: 'set-component-selections', componentIds: [launcher, laser], selection: { kind: 'selected' } });
    return {
        unit: f.instance, first, second, launcher, laser,
        load: (bin: ComponentId, remaining: number) => f.instance.dispatch(
            { type: 'configure-ammo-source', componentId: bin, munitionKey, remaining }),
        fire: () => f.instance.dispatchSelectedWeaponFire({ type: 'fire-selected-weapons' }, registry, false, false),
    };
}

/** A tank with a launcher fed by two bins, selected and drawing on the first bin: or on none in particular. */
function tank(chosen = true) {
    const ammo = new AmmoEquipment({ id: 'LRMAmmo', name: 'LRM Ammo', type: 'ammo',
        ammo: { type: 'LRM', rackSize: 10, shots: 12, damagePerShot: 1 } });
    const weapon = new WeaponEquipment({ id: 'LRM10', name: 'LRM 10', type: 'weapon', flags: ['F_MISSILE'],
        weapon: { ammoType: 'LRM', rackSize: 10, minRange: 6, ranges: [7, 14, 21, 28] } });
    const entity = new TestTankEntity(createTestEquipmentRegistry({ [ammo.id]: ammo, [weapon.id]: weapon }));
    const uuid = asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e2');
    entity.uuid.set(uuid);
    const launcher = componentIdForMount(addTestEquipment(entity, weapon, { location: entity.locationOrder[0] }));
    const first = componentIdForMount(addTestEquipment(entity, ammo, { shotsCount: 12 }));
    const second = componentIdForMount(addTestEquipment(entity, ammo, { shotsCount: 12 }));
    const unit = createNonMekUnit(entity, { instanceId: 'tank-volley', uuid, scenario: { id: 'megamek', options: {} },
        deployment: { id: 'default' }, initialStateProfileId: 'pristine' });
    const edit = (edit: AttackerTargetingEdit) => unit.dispatchAttackerTargeting(
        { type: 'edit-attacker-targeting', edit }, registry, false);
    if (chosen) edit({ kind: 'set-component-ammo', componentId: launcher, ammo: { munitionKey: ammo.id, preferredSourceId: first } });
    edit({ kind: 'set-component-selection', componentId: launcher, selection: { kind: 'selected' } });
    return {
        unit, first, second, launcher,
        load: (bin: ComponentId, remaining: number) => unit.dispatch(
            { type: 'configure-ammo-source', componentId: bin, munitionKey: ammo.id, remaining }),
        fire: () => unit.dispatchSelectedWeaponFire({ type: 'fire-selected-weapons' }, registry, false, false),
    };
}

describe('selected weapon fire', () => {
    for (const [family, build] of [['Mek', mek], ['vehicle', tank]] as const) {
        it(`draws a ${family}'s shot from another bin of the same munition once the selected bin is empty`, () => {
            const f = build();
            f.load(f.first, 0);

            expect(f.fire().changed).toBeTrue();
            expect(f.unit.query().remainingAmmo(f.second)).toBe(11);
            // The weapon now prefers the bin it drew from, so its row shows the rounds it really has.
            expect(f.unit.query().attackerTargetingState().components.get(f.launcher)?.ammo?.preferredSourceId)
                .toBe(f.second);
        });

        it(`tells the player why a ${family} fires nothing when no bin holds the munition`, () => {
            const f = build();
            f.load(f.first, 0);
            f.load(f.second, 0);

            const result = f.fire();
            expect(result.accepted).toBeFalse();
            expect(result.changed).toBeFalse();
            expect(result.message).toContain('has no rounds left');
            expect(f.unit.snapshot().turn.firedWeapons ?? []).toEqual([]);
        });

        it(`fires a ${family}'s weapon selected with no ammunition chosen, from the fullest bin of what it holds`, () => {
            const f = build(false);
            const full = f.unit.query().remainingAmmo(f.second);
            f.load(f.first, 1);
            expect(f.unit.query().attackerTargetingState().components.get(f.launcher)?.ammo).toBeUndefined();

            expect(f.fire().changed).toBeTrue();
            expect(f.unit.snapshot().turn.firedWeapons).toContain(f.launcher);
            expect([f.first, f.second].map(bin => f.unit.query().remainingAmmo(bin))).toEqual([1, full - 1]);
        });
    }

    it('fires the volley the equipment panel shows, leaving out a selected weapon that was destroyed', () => {
        const f = mek();
        const slot = [...f.unit.getIndex().slots.values()].find(slot => slot.componentIds.includes(f.laser))!;
        expect(f.unit.dispatch({ type: 'hit-critical', slotId: slot.id, hits: 1, target: 'committed' }).changed)
            .toBeTrue();
        const shown = selectedWeaponRows(projectMekEquipmentPanel(
            f.unit.getUnit(), f.unit.getIndex(), f.unit.ruleset(), f.unit.query(), registry, {}).components);
        expect(shown.map(row => row.componentId)).toEqual([f.launcher]);

        expect(f.fire().changed).toBeTrue();
        expect(f.unit.snapshot().turn.firedWeapons).toEqual([f.launcher]);
    });
});
