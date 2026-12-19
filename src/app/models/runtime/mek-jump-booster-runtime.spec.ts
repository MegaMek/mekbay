// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { isJumpBoosterEquipment } from '../jump-equipment.model';
import { canPerformMekAction } from './mek-action-availability';
import { createDirectJumpBoosterRuntimeFixture, type DirectMekRuntimeFixture } from './testing/direct-mek-runtime-fixture';

describe('Mek mechanical jump boosters (TO:AUE pp. 104-105)', () => {
    for (const ruleset of ['total-warfare', 'core-2026'] as const) {
        it(`${ruleset}: jumps without heat, even from deep water`, () => {
            const fixture = createDirectJumpBoosterRuntimeFixture(ruleset);
            expect(fixture.entity.jumpMP()).toBe(3);
            expect(jumpMp(fixture)).toEqual({ jump: 3, jets: 0, boosters: 3 });

            expect(fixture.instance.dispatch({
                type: 'replace-turn-state',
                turn: { ...fixture.instance.query().turnState(), cover: 'underwater-depth-2' },
            }).accepted).toBeTrue();
            expect(declareJump(fixture, 3)).toBeTrue();
            expect(fixture.instance.query().mekMovementPsrState().movement?.mechanicalJumpBoosters).toBeTrue();
            expect(movementHeat(fixture)).toBe(0);
            expect(declareJump(fixture, 4)).toBeFalse();
        });

        it(`${ruleset}: loses the whole system to one critical hit`, () => {
            const fixture = createDirectJumpBoosterRuntimeFixture(ruleset);
            const booster = [...fixture.index.components.values()].find(component =>
                component.kind === 'equipment' && isJumpBoosterEquipment(component.mount.equipment))!;
            const slot = [...fixture.index.slots.values()].find(candidate => candidate.componentIds.includes(booster.id))!;
            expect(fixture.instance.dispatch({ type: 'hit-critical', slotId: slot.id, hits: 1, target: 'committed' })
                .accepted).toBeTrue();

            expect(jumpMp(fixture)).toEqual({ jump: 0, jets: 0, boosters: 0 });
            expect(declareJump(fixture, 1)).toBeFalse();
        });

        it(`${ruleset}: jumps on the jets or the boosters of a Mek with both, never on both`, () => {
            // Two jump jets and 4 booster MP, each one slower under modular armor.
            const fixture = createDirectJumpBoosterRuntimeFixture(ruleset, 4, true);
            const deathFromAbove = () => canPerformMekAction(fixture.entity, fixture.index, fixture.instance.query(),
                { kind: 'intrinsic', actionId: 'intrinsic:death-from-above' }, 'physical-attack', ruleset);
            const boosters = () => fixture.instance.query().mekMovementPsrState().movement?.mechanicalJumpBoosters === true;
            expect(jumpMp(fixture)).toEqual({ jump: 3, jets: 1, boosters: 3 });

            // The jets make the jump they can cover.
            expect(declareJump(fixture, 1)).toBeTrue();
            expect(boosters()).toBeFalse();
            expect(movementHeat(fixture)).toBeGreaterThan(0);
            expect(deathFromAbove()).toBeTrue();

            // Only the boosters reach farther: no heat, and no death from above.
            expect(declareJump(fixture, 3)).toBeTrue();
            expect(boosters()).toBeTrue();
            expect(movementHeat(fixture)).toBe(0);
            expect(deathFromAbove()).toBeFalse();

            // The player may pick the boosters for a jump the jets could make.
            expect(declareJump(fixture, 1, true)).toBeTrue();
            expect(boosters()).toBeTrue();
            expect(movementHeat(fixture)).toBe(0);
        });
    }
});

function jumpMp(fixture: DirectMekRuntimeFixture): { jump: number; jets: number; boosters: number } {
    const movement = fixture.instance.query().mekMovementPsr();
    if (movement.kind !== 'supported') throw new Error(`Unsupported movement: ${movement.blockers.join(', ')}`);
    return { jump: movement.jumpMp, jets: movement.jumpJetMp, boosters: movement.jumpBoosterMp };
}

/** Whether the declaration took: the unit leaves an illegal one unchanged. */
function declareJump(fixture: DirectMekRuntimeFixture, distance: number, mechanicalJumpBoosters = false): boolean {
    return fixture.instance.dispatch({
        type: 'declare-mek-movement',
        declaration: {
            mode: 'jump', distance, boosterComponentIds: [],
            ...(mechanicalJumpBoosters ? { mechanicalJumpBoosters: true as const } : {}),
        },
    }).changed;
}

function movementHeat(fixture: DirectMekRuntimeFixture): number {
    const heat = fixture.instance.query().heatProjection();
    if (heat.kind !== 'supported') throw new Error('Unsupported heat');
    return heat.projection.generated;
}
