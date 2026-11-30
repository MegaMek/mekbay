// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ComponentId } from '../entity/entity-identifiers';
import { asEncounterTargetId, type TargetRegistrySnapshot } from './encounter-runtime';
import type { EquipmentPanelSnapshot } from './equipment-panel';
import { projectMekEquipmentPanel, selectedWeaponHeat } from './equipment-panel';
import { createDirectMekRuntimeFixture } from './testing/direct-mek-runtime-fixture';

describe('selectedWeaponHeat', () => {
    it('sums only available selected ranged weapons', () => {
        const row = (
            id: string,
            firingHeat: number,
            selected: boolean,
            status: 'available' | 'destroyed' = 'available',
            selectable = true,
        ) => ({
            componentId: id as ComponentId,
            label: id,
            locations: [],
            status,
            modes: [],
            jammed: false,
            weapon: {
                firingHeat,
                selectable,
                ...(selected ? { selection: { kind: 'manual-range', range: 'short' } } : {}),
            },
        });
        const snapshot = {
            components: [
                row('selected', 3, true),
                row('unselected', 5, false),
                row('destroyed', 7, true, 'destroyed'),
                row('powered-down', 11, true, 'available', false),
            ],
            physicalAttacks: [],
        } as unknown as EquipmentPanelSnapshot;

        expect(selectedWeaponHeat(snapshot)).toEqual({ hasSelection: true, value: 3 });
    });
});

describe('physical attack target reasons', () => {
    it('disables a target out of reach in the panel exactly as the reducer refuses it', () => {
        const fixture = createDirectMekRuntimeFixture();
        const targetId = asEncounterTargetId('target:reach');
        const registry: TargetRegistrySnapshot = Object.freeze({
            revision: 0,
            targets: Object.freeze([Object.freeze({
                id: targetId, letter: 'A', name: 'Target', color: '#123456', unitType: 'mek-biped' as const,
                tnCalculator: Object.freeze({}),
            })]),
        });
        const edit = (change: object) => fixture.instance.dispatchAttackerTargeting(
            { type: 'edit-attacker-targeting', edit: change } as never, registry, false).changed;
        const punch = () => projectMekEquipmentPanel(fixture.entity, fixture.index, fixture.instance.ruleset(),
            fixture.instance.query(), registry, {}).physicalAttacks.find(row => row.label === 'Punch')!;

        expect(edit({ kind: 'set-target-facts', targetId, facts: { distance: 3 } })).toBeTrue();
        expect(punch().disabledTargetReasons?.[targetId]).toBe('Out of reach');
        expect(edit({ kind: 'set-action-selection', target: punch().target, selection: { kind: 'target', targetId } }))
            .toBeFalse();

        expect(edit({ kind: 'set-target-facts', targetId, facts: { distance: 1 } })).toBeTrue();
        expect(punch().disabledTargetReasons?.[targetId]).toBeUndefined();
        expect(edit({ kind: 'set-action-selection', target: punch().target, selection: { kind: 'target', targetId } }))
            .toBeTrue();
    });
});
