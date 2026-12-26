// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injector, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createEmptyUnit } from '../testing/unit-test-helpers';
import { ASForce } from './as-force.model';
import type { DataService } from '../services/data.service';
import { ASForceUnit } from './as-force-unit.model';
import type { UnitSummary } from './unit-summary.model';
import { asUnitStatusesFor } from './as-turn-markers.model';

describe('ASForceUnit ability effects', () => {
    let injector: Injector;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [provideZonelessChangeDetection()],
        });
        injector = TestBed.inject(Injector);
    });

    function createForceUnit(unit: UnitSummary = createTestUnit()): ASForceUnit {
        const force = new ASForce('Test', {} as DataService, injector);
        return force.addUnit(unit);
    }

    function createTestUnit(overrides: Parameters<typeof createEmptyUnit>[0] = {}): UnitSummary {
        const { as: asOverrides, ...unitOverrides } = overrides;
        return createEmptyUnit({
            type: 'Mek',
            subtype: 'BattleMek',
            ...unitOverrides,
            as: {
                TP: 'BM',
                SZ: 3,
                PV: 30,
                TMM: 1,
                MVm: { '': 8 },
                Arm: 5,
                Str: 3,
                usesOV: true,
                OV: 1,
                ...asOverrides,
            },
        });
    }

    it('keeps pre-skill PV separate from the final skill adjustment', () => {
        const forceUnit = createForceUnit();
        forceUnit.setPilotSkill(3);

        expect(forceUnit.getBaseBv()).toBe(30);
        expect(forceUnit.getPreSkillBv()).toBe(30);
        expect(forceUnit.getBv()).toBeGreaterThan(30);
    });

    it('uses one personal rating for AS Skill across zero, default and maximum values', () => {
        const unit = createForceUnit();
        for (const skill of [0, 4, 8]) {
            unit.setPilotSkill(skill);
            expect(unit.getPilotSkill()).toBe(skill);
            expect(unit.pilot()!.gunnery ?? 4).toBe(skill);
            expect('skill' in unit.pilot()!).toBeFalse();
            expect('role' in unit.pilot()!).toBeFalse();
        }
    });

    it('constructs from UnitSummary without opening a native CBT source', () => {
        const force = {
            owned: () => true,
            emitChanged: jasmine.createSpy('emitChanged'),
            groups: () => [],
        } as unknown as ASForce;
        const summary = createTestUnit();
        const forceUnit = new ASForceUnit(
            summary,
            force,
            injector,
        );

        expect(forceUnit.getSummary()).toBe(summary);
    });

    it('keeps default heat behavior without Hot Dog', () => {
        const forceUnit = createForceUnit();
        forceUnit.getState().heat.set(4);

        expect(forceUnit.shutdownHeatThreshold()).toBe(4);
        expect(forceUnit.heatTrackLevels()).toEqual([0, 1, 2, 3]);
        expect(forceUnit.heatToHitModifier()).toBe(4);
        expect(forceUnit.isShutdown()).toBeTrue();
    });

    it('sets only ground movement to 0 while shutdown', () => {
        const forceUnit = createForceUnit(createTestUnit({
            as: { MVm: { '': 8, a: 10 }, specials: ['TSM'] },
        }));
        forceUnit.setPilotAbilities(['speed_demon']);
        forceUnit.getState().heat.set(4);

        expect(forceUnit.isShutdown()).toBeTrue();
        expect(forceUnit.effectiveMovement()).toEqual({ '': 0, a: 10 });
        expect(forceUnit.movementDisplayValue('', 0)).toEqual({ baseInches: 0 });
    });

    it('keeps parsed movement modes at zero for a vacant pilot station', () => {
        const forceUnit = createForceUnit(createTestUnit({
            as: { MV: '8\"/4\"j', MVm: { '': 8, j: 4 } },
        }));
        expect(forceUnit.force.unassignPerson(forceUnit.id, 'pilot')).toBeTrue();
        expect(forceUnit.effectiveMovement()).toEqual({ '': 0, j: 0 });
        expect(forceUnit.previewMovement()).toEqual({ '': 0, j: 0 });
        expect(forceUnit.previewMovementNoHeat()).toEqual({ '': 0, j: 0 });
        expect(forceUnit.isImmobilized()).toBeTrue();
    });

    it('preserves normalized ground movement for a vacant jump-only Mek', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { MVm: { j: 6 } } }));
        expect(forceUnit.force.unassignPerson(forceUnit.id, 'pilot')).toBeTrue();
        expect(forceUnit.effectiveMovement()).toEqual({ '': 0, j: 0 });
    });

    it('preserves aerospace thrust while heat shutdown', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            as: { TP: 'AF', MVm: { a: 4 } },
        }));
        forceUnit.getState().heat.set(4);

        expect(forceUnit.isShutdown()).toBeTrue();
        expect(forceUnit.effectiveMovement()).toEqual({ a: 4 });
    });

    it('applies Hot Dog through generic heat effect APIs', () => {
        const forceUnit = createForceUnit();
        forceUnit.setPilotAbilities(['hot_dog']);
        forceUnit.getState().heat.set(4);

        expect(forceUnit.shutdownHeatThreshold()).toBe(5);
        expect(forceUnit.heatTrackLevels()).toEqual([0, 1, 2, 3, 4]);
        expect(forceUnit.effectiveHeatForPenalties()).toBe(3);
        expect(forceUnit.heatToHitModifier()).toBe(3);
        expect(forceUnit.isShutdown()).toBeFalse();
        expect(forceUnit.effectiveMovement()).toEqual({ '': 2 });
    });

    it('shuts down a Hot Dog unit at heat 5', () => {
        const forceUnit = createForceUnit();
        forceUnit.setPilotAbilities(['hot_dog']);
        forceUnit.getState().heat.set(5);

        expect(forceUnit.isShutdown()).toBeTrue();
    });

    it('applies formation-granted Hot Dog like a manual pilot ability', () => {
        const forceUnit = createForceUnit();
        forceUnit.setFormationAbilities(['hot_dog'], false);
        forceUnit.getState().heat.set(4);

        expect(forceUnit.shutdownHeatThreshold()).toBe(5);
        expect(forceUnit.effectiveHeatForPenalties()).toBe(3);
        expect(forceUnit.isShutdown()).toBeFalse();
    });

    it('uses preview heat for pending Hot Dog shutdown and movement', () => {
        const forceUnit = createForceUnit();
        forceUnit.setPilotAbilities(['hot_dog']);
        forceUnit.getState().heat.set(4);
        forceUnit.setPendingHeat(1);

        expect(forceUnit.previewShutdown()).toBeTrue();
        expect(forceUnit.previewMovement()).toEqual({ '': 0 });
    });

    it('sets preview movement to 0 when pending heat causes shutdown', () => {
        const forceUnit = createForceUnit(createTestUnit({
            as: { MVm: { '': 8, a: 10 } },
        }));
        forceUnit.getState().heat.set(3);
        forceUnit.setPendingHeat(1);

        expect(forceUnit.previewShutdown()).toBeTrue();
        expect(forceUnit.previewMovement()).toEqual({ '': 0, a: 10 });
        expect(forceUnit.previewMovementNoHeat()).toEqual({ '': 8, a: 10 });
    });

    it('preserves current Hot Dog and TSM heat ordering', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { specials: ['TSM'] } }));
        forceUnit.setPilotAbilities(['hot_dog']);
        forceUnit.getState().heat.set(2);

        expect(forceUnit.effectiveHeatForPenalties()).toBe(1);
        expect(forceUnit.effectiveMovement()).toEqual({ '': 10 });
    });

    it('applies TSM movement through AS special ability effects', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { specials: ['TSM'] } }));

        forceUnit.getState().heat.set(1);
        expect(forceUnit.effectiveMovement()).toEqual({ '': 10 });

        forceUnit.getState().heat.set(2);
        expect(forceUnit.effectiveMovement()).toEqual({ '': 6 });
    });

    it('shows Speed Demon ground movement and sprint as alternate display values', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { MVm: { '': 6 } } }));
        forceUnit.setPilotAbilities(['speed_demon']);

        expect(forceUnit.movementDisplayValue('', 6)).toEqual({ baseInches: 6, adjustedInches: 8 });
        expect(forceUnit.movementDisplayValue('', 9, 'sprint')).toEqual({ baseInches: 9, adjustedInches: 13 });
        expect(forceUnit.effectiveTmm()).toEqual({ '': 1 });
    });

    it('shows formation-granted Speed Demon like a manual pilot ability', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { MVm: { '': 6 } } }));
        forceUnit.setFormationAbilities(['speed_demon'], false);

        expect(forceUnit.movementDisplayValue('', 6)).toEqual({ baseInches: 6, adjustedInches: 8 });
    });

    it('shows Speed Demon aerospace thrust with a point-cost note', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            as: { TP: 'AF', MVm: { a: 4 } },
        }));
        forceUnit.setPilotAbilities(['speed_demon']);

        expect(forceUnit.movementDisplayValue('a', 4)).toEqual({
            baseInches: 4,
            adjustedInches: 5,
        });
    });

    it('does not show Speed Demon movement bonuses while immobilized', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { MVm: { '': 6 } } }));
        forceUnit.setPilotAbilities(['speed_demon']);
        forceUnit.getState().heat.set(4);

        expect(forceUnit.isImmobilized()).toBeTrue();
        expect(forceUnit.movementDisplayValue('', 6)).toEqual({ baseInches: 6 });
    });

    it('applies Hopper to MP critical hits before movement and TMM calculations', () => {
        const forceUnit = createForceUnit();
        forceUnit.setPilotAbilities(['hopper']);
        forceUnit.getState().crits.set([{ key: 'mp', timestamp: 1 }]);

        expect(forceUnit.effectiveMovement()).toEqual({ '': 8 });
        expect(forceUnit.effectiveTmm()).toEqual({ '': 1 });

        forceUnit.getState().crits.set([{ key: 'mp', timestamp: 1 }, { key: 'mp', timestamp: 2 }]);
        expect(forceUnit.effectiveMovement()).toEqual({ '': 4 });
        expect(forceUnit.effectiveTmm()).toEqual({ '': 0 });
    });

    it('halves non-vehicle TMM for each MP critical hit', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { TMM: 5, MVm: { '': 35 } } }));

        forceUnit.getState().crits.set([{ key: 'mp', timestamp: 1 }]);
        expect(forceUnit.effectiveTmm()).toEqual({ '': 2 });

        forceUnit.getState().crits.set([{ key: 'mp', timestamp: 1 }, { key: 'mp', timestamp: 2 }]);
        expect(forceUnit.effectiveTmm()).toEqual({ '': 1 });

        forceUnit.getState().crits.set([
            { key: 'mp', timestamp: 1 },
            { key: 'mp', timestamp: 2 },
            { key: 'mp', timestamp: 3 },
        ]);
        expect(forceUnit.effectiveTmm()).toEqual({ '': 0 });
    });

    it('applies Evasive Maneuver to fast combat vehicle motive damage rolls', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Tank',
            subtype: 'Combat Vehicle',
            as: { TP: 'CV', MVm: { '': 10 } },
        }));
        forceUnit.setPilotAbilities(['evasive_maneuver']);

        expect(forceUnit.criticalHitRollModifier('motiveDamage', 1)).toBe(-1);
        expect(forceUnit.criticalHitRollModifierComments('motiveDamage', 1)).toEqual([{
            modifier: -2,
            comment: 'Evasive Maneuver reduces motive damage rolls for fast combat vehicles.',
        }]);
    });

    it('does not apply Evasive Maneuver to slower combat vehicles', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Tank',
            subtype: 'Combat Vehicle',
            as: { TP: 'CV', MVm: { '': 8 } },
        }));
        forceUnit.setPilotAbilities(['evasive_maneuver']);

        expect(forceUnit.criticalHitRollModifier('motiveDamage', 1)).toBe(1);
    });

    it('applies Armored Motive System to motive damage rolls', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Tank',
            subtype: 'Combat Vehicle',
            as: { TP: 'CV', MVm: { '': 8 }, specials: ['ARS'] },
        }));

        expect(forceUnit.criticalHitRollModifier('motiveDamage', 0)).toBe(-1);
        expect(forceUnit.criticalHitRollModifier('criticalHit', 0)).toBe(0);
    });

    it('applies critical hit roll modifiers from AS special ability effects', () => {
        const forceUnit = createForceUnit(createTestUnit({
            as: { specials: ['CR', 'IRA'] },
        }));

        expect(forceUnit.criticalHitRollModifier('criticalHit', 0)).toBe(-1);
        expect(forceUnit.criticalHitRollModifierComments('criticalHit', 0)).toEqual([
            { modifier: -2, comment: 'Critical Resistant reduces critical hit rolls.' },
            { modifier: 1, comment: 'Impact Resistant Armor increases critical hit rolls.' },
        ]);
        expect(forceUnit.criticalHitRollModifier('motiveDamage', 0)).toBe(0);
        expect(forceUnit.criticalHitRollResolution('criticalHit', 13)).toBe('engineHit');
        expect(forceUnit.criticalHitRollResolution('criticalHit', 12)).toBeUndefined();
    });

    it('applies Foot Cavalry to conventional foot infantry movement', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Infantry',
            subtype: 'Conventional Infantry',
            chassis: 'Infantry',
            as: { TP: 'CI', MVm: { f: 2 } },
        }));
        forceUnit.setPilotAbilities(['foot_cavalry']);

        expect(forceUnit.effectiveMovement()).toEqual({ f: 4 });
    });

    it('does not apply Foot Cavalry to beast-mounted infantry', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Infantry',
            subtype: 'Conventional Infantry',
            chassis: 'Beast Infantry (Camel)',
            as: { TP: 'CI', MVm: { f: 4 } },
        }));
        forceUnit.setPilotAbilities(['foot_cavalry']);

        expect(forceUnit.effectiveMovement()).toEqual({ f: 4 });
    });

    it('applies Light Horseman to beast-mounted infantry movement', () => {
        const forceUnit = createForceUnit(createTestUnit({
            type: 'Infantry',
            subtype: 'Conventional Infantry',
            chassis: 'Beast Infantry (Camel)',
            as: { TP: 'CI', MVm: { f: 4 } },
        }));
        forceUnit.setPilotAbilities(['light_horseman']);

        expect(forceUnit.effectiveMovement()).toEqual({ f: 6 });
    });

    it('applies formation-granted Assault Operations to BattleMech ground movement', () => {
        const forceUnit = createForceUnit(createTestUnit({ as: { TP: 'BM', MVm: { '': 8, j: 8 } } }));
        forceUnit.setFormationAbilities(['assault_operations'], false);

        expect(forceUnit.effectiveMovement()).toEqual({ '': 10, j: 8 });
    });

    it('offers the movement modes with their target and attacker movement modifiers', () => {
        const unit = createForceUnit(createTestUnit({ as: { TMM: 2, MVm: { '': 10, j: 14 }, specials: ['JMPS1'] } }));

        // 10" is TMM 2; jumping adds 1 and strong jump jets their rating; sprinting keeps the ground TMM.
        expect(unit.movementOptions()).toEqual([
            { mode: 'standstill', tmm: 0, attack: -1 },
            { mode: 'minimum', tmm: 0, attack: 0 },
            { mode: 'ground', tmm: 2, attack: 0 },
            { mode: 'jump', tmm: 4, attack: 2 },
            { mode: 'sprint', tmm: 2, attack: null },
        ]);

        unit.setStatus('intimidated', true);
        expect(unit.movementOptions().map(option => option.tmm)).toEqual([0, 0, 1, 3, 1]);
        unit.setStatus('hull-down', true);
        expect(unit.movementOptions().map(option => option.tmm)).toEqual([0, 0, 0, 0, 0]);
        unit.setStatus('shutdown', true);
        // A shut-down unit gets no movement: it is Immobile on its own (p. 32).
        expect(unit.movementOptions()).toEqual([]);
        expect(unit.declaredMovement()).toEqual({ mode: 'immobile', tmm: -4, attack: -1 });
    });

    it('gives infantry no attacker movement modifier', () => {
        const infantry = createForceUnit(createTestUnit({ as: { TP: 'BA', MVm: { j: 6 } } }));
        expect(infantry.movementOptions().map(option => option.attack)).toEqual([0, 0, 0, 0, null]);
    });


    it('applies printed movement specials once, including damage and jump heat immunity', () => {
        const unit = createForceUnit(createTestUnit({ as: { TMM: 3, MVm: { '': 14, j: 10, s: 8 }, specials: ['JMPW1', 'SUBW2'] } }));
        const target = (mode: string) => unit.movementOptions().find(option => option.mode === mode)?.tmm;
        expect(target('jump')).toBe(3);
        expect(target('submerge')).toBe(1);
        expect(target('sub-sprint')).toBe(1);
        unit.setPilotAbilities(['jumping_jack']);
        unit.setMovement('jump');
        expect(unit.attackState().modifier).toBe(1);
        unit.getState().heat.set(2);
        expect(target('ground')).toBe(2);
        expect(target('jump')).toBe(3);
        unit.getState().heat.set(0);
        unit.getState().crits.set([{ key: 'mp', timestamp: 1 }]);
        expect(target('jump')).toBe(1);
        expect(target('submerge')).toBe(0);
        const strong = createForceUnit(createTestUnit({ as: { TMM: 1, MVm: { '': 8, j: 14, s: 10 }, specials: ['JMPS2', 'SUBS1'] } }));
        expect(strong.movementOptions().find(o => o.mode === 'jump')?.tmm).toBe(4);
        strong.getState().crits.set([{ key: 'mp', timestamp: 1 }]);
        expect(strong.movementOptions().find(o => o.mode === 'jump')?.tmm).toBe(2);
        expect(strong.movementOptions().find(o => o.mode === 'submerge')?.tmm).toBe(0);
    });

    it('shows a heat split even when weak jump jets make the two movement ratings equal', () => {
        const unit = createForceUnit(createTestUnit({ as: { TMM: 2, MVm: { '': 10, j: 6 }, specials: ['JMPW1'] } }));
        unit.getState().heat.set(1);
        expect(unit.cardTmm()).toBe('2');
        unit.getState().heat.set(2);
        expect(unit.cardTmm()).toBe('1/2j');
        expect(unit.movementOptions().find(option => option.mode === 'jump')?.tmm).toBe(2);
    });

    it('omits a jump rating when MP damage has removed jump movement', () => {
        const unit = createForceUnit(createTestUnit({ as: { TMM: 3, MVm: { '': 16, j: 2 } } }));
        unit.getState().heat.set(2);
        unit.getState().crits.set([{ key: 'mp', timestamp: 1 }]);
        expect(unit.currentMovement()).toEqual({ '': 4, j: 0 });
        expect(unit.cardTmm()).toBe('0');
        expect(unit.movementOptions().some(option => option.mode === 'jump')).toBeFalse();
    });

    it('treats a zero-Move trailer as immobile and a gliding ProtoMech as a jumping attacker', () => {
        const trailer = createForceUnit(createTestUnit({ as: { TP: 'SV', MVm: { w: 0 } } }));
        expect(trailer.declaredMovement()).toEqual({ mode: 'immobile', tmm: -4, attack: -1 });
        expect(trailer.movementOptions()).toEqual([]);
        const glider = createForceUnit(createTestUnit({ as: { TP: 'PM', MVp: 'g', MVm: { g: 10 }, TMM: 2, specials: ['GLD'] } }));
        glider.setMovement('ground');
        expect(glider.declaredMovement()).toEqual({ mode: 'ground', tmm: 2, airborneModifier: 1, attack: 2 });
        glider.setMovement('minimum');
        expect(glider.getState().statuses().has('airborne')).toBeFalse();
    });

    it('offers hover and liftoff by hull and current thrust', () => {
        for (const [TP, hull, thrust] of [['DA', 'a', 1], ['DS', 'p', 1], ['SC', 'p', 2], ['SV', 'i', 1]] as const) {
            const unit = createForceUnit(createTestUnit({ as: { TP, MVp: hull, MVm: { [hull]: thrust } } }));
            const has = (mode: string) => unit.movementOptions().some(option => option.mode === mode);
            expect(has('hover')).toBe(hull !== 'a');
            unit.setMovement('grounded');
            expect(has('taxi')).toBe(hull === 'a');
            expect(has('hover')).toBeFalse();
            expect(has('airborne')).toBeFalse();
            expect(has('liftoff')).toBe(thrust >= 2 || hull === 'i');
        }
    });

    it('uses only the selected LAM and QuadVee configuration', () => {
        const lam = createForceUnit(createTestUnit({ as: { MVm: { j: 8, g: 24, a: 4 } } }));
        const moves = () => lam.movementOptions().map(option => option.mode);
        expect(moves()).toContain('jump');
        expect(moves()).not.toContain('airborne');
        lam.setStatus('airmech-mode', true);
        expect(moves()).not.toContain('jump');
        lam.setMovement('ground');
        expect(lam.declaredMovement()).toEqual({ mode: 'ground', tmm: 1, airborneModifier: 1, attack: 2 });
        lam.setStatus('fighter-mode', true);
        expect(lam.cardTmm()).toBe('');
        expect(lam.declaredMovement()).toBeNull();
        expect(moves()).toEqual(['airborne', 'grounded']);
        expect(lam.getState().statuses().has('airmech-mode')).toBeFalse();
        lam.setStatus('fighter-mode', false);
        expect(moves()).toContain('jump');
        expect(lam.getState().statuses().has('airborne')).toBeFalse();

        const quad = createForceUnit(createTestUnit({ as: { MVm: { qw: 10, j: 6 }, specials: ['QV'] } }));
        quad.setStatus('vehicle-mode', true);
        expect(quad.effectiveMovement()['qw']).toBe(12);
        expect(quad.movementOptions().some(option => option.mode === 'jump')).toBeFalse();
    });

    it('marks space vessels activated without changing their flight status or modifiers', () => {
        for (const TP of ['WS', 'JS', 'SS'] as const) {
            const mode = TP === 'WS' ? '' : 'k';
            const summary = createTestUnit({ as: { TP, MVp: mode, MVm: { [mode]: 2 } } });
            const ship = createForceUnit(summary);
            const activation = { mode: 'activated', tmm: null, attack: 0 } as const;
            expect(ship.movementOptions()).toEqual([activation]);
            expect(ship.declaredMovement()).toBeNull();
            ship.setMovement('activated');
            const saved = ASForceUnit.deserialize(ship.serialize(), ship.force, summary, injector);
            expect(saved.declaredMovement()).toEqual(activation);
            expect(saved.getState().statuses().has('airborne')).toBeFalse();
            expect(saved.attackState().modifier).toBe(0);
            saved.endTurn();
            expect(saved.declaredMovement()).toBeNull();
        }
    });

    it('distinguishes aerodyne DropShips and both small craft hulls on the ground and in flight', () => {
        for (const [TP, mode] of [['DA', 'a'], ['SC', 'a'], ['SC', 'p']] as const) {
            const summary = createTestUnit({ as: { TP, MVp: mode, MVm: { [mode]: 8 } } });
            const ship = createForceUnit(summary);
            expect(ship.declaredMovement()).toBeNull();
            expect(ship.flightMovement()?.airborneModifier).toBe(TP === 'DA' ? 0 : 2);
            expect(ship.flightMovement()?.airToAirModifier).toBe(TP === 'SC' ? 1 : undefined);
            expect(ship.movementOptions().map(option => option.mode)).toEqual(mode === 'p'
                ? ['airborne', 'grounded', 'hover'] : ['airborne', 'grounded']);
            ship.setMovement('grounded');
            if (mode === 'a') {
                ship.setMovement('standstill');
                expect(ship.attackState().modifier).toBe(TP === 'DA' ? -2 : -1);
                ship.setMovement('taxi');
                const saved = ASForceUnit.deserialize(ship.serialize(), ship.force, summary, injector);
                expect(saved.declaredMovement()).toEqual({ mode: 'taxi', tmm: 0, attack: TP === 'DA' ? -1 : 0 });
                saved.endTurn();
                expect(saved.declaredMovement()).toBeNull();
                expect(saved.flightMovement()?.mode).toBe('grounded');
            }
            ship.setMovement('grounded');
            expect(ship.declaredMovement()?.tmm).toBe(0);
        }
    });

    it('uses the same flight tokens for aerospace fighters, conventional fighters and fixed-wing support vehicles', () => {
        const airborne = { mode: 'airborne', tmm: null, airborneModifier: 2, attack: 0 } as const;
        const grounded = { mode: 'grounded', tmm: 0, attack: 0 } as const;
        for (const TP of ['AF', 'CF', 'SV'] as const) {
            const summary = createTestUnit({ as: { TP, MVm: { a: 5 }, MVp: 'a' } });
            const fighter = createForceUnit(summary);
            expect(fighter.movementOptions()).toEqual([airborne, grounded]);
            expect(fighter.getState().statuses().has('airborne')).toBeTrue();
            expect(fighter.declaredMovement()).toBeNull();
            fighter.setMovement('airborne');
            expect(fighter.declaredMovement()).toEqual(airborne);
            expect(fighter.attackState()).toEqual({ modifier: 0, blockedBy: null });
            expect(fighter.needsEndTurn()).toBeTrue();
            fighter.setMovement(null);
            expect(fighter.declaredMovement()).toBeNull();
            expect(fighter.getState().statuses().has('airborne')).toBeTrue();
            fighter.setMovement('grounded');

            const landed = ASForceUnit.deserialize(fighter.serialize(), fighter.force, summary, injector);
            expect(landed.declaredMovement()).toEqual(grounded);
            landed.setStatus('airborne', true);
            expect(landed.declaredMovement()).toEqual(airborne);
            landed.setStatus('airborne', false);
            expect(landed.declaredMovement()).toEqual(grounded);
            landed.endTurn();
            expect(landed.declaredMovement()).toBeNull();
            expect(landed.getState().statuses().has('airborne')).toBeFalse();
            landed.setStatus('airborne', true);
            expect(landed.declaredMovement()).toBeNull();
            landed.setMovement('airborne');
            landed.endTurn();
            expect(landed.declaredMovement()).toBeNull();
            expect(landed.getState().statuses().has('airborne')).toBeTrue();
        }
    });

    it('tracks spheroid DropShip activation independently from its airborne and immobile modifiers', () => {
        const summary = createTestUnit({ as: { TP: 'DS', MVp: 'p', MVm: { p: 5 } } });
        const ship = createForceUnit(summary);
        const airborne = { mode: 'airborne', tmm: null, airborneModifier: 0, attack: 0 } as const;
        const grounded = { mode: 'grounded', tmm: -4, attack: -2 } as const;
        expect(ship.movementOptions()).toEqual([airborne, grounded, { mode: 'hover', tmm: 0, attack: 0 }]);
        expect(ship.flightMovement()).toEqual(airborne);
        expect(ship.declaredMovement()).toBeNull();
        ship.setMovement('grounded');
        const saved = ASForceUnit.deserialize(ship.serialize(), ship.force, summary, injector);
        expect(saved.declaredMovement()).toEqual(grounded);
        saved.endTurn();
        expect(saved.declaredMovement()).toBeNull();
        expect(saved.flightMovement()).toEqual(grounded);
        expect(saved.attackState().modifier).toBe(-2);
        saved.setMovement('liftoff');
        expect(saved.declaredMovement()).toEqual({ mode: 'liftoff', tmm: 0, attack: 0 });
        saved.endTurn();
        saved.setMovement('airborne');
        expect(saved.declaredMovement()).toEqual(airborne);
        expect(saved.attackState().modifier).toBe(0);
        saved.setMovement(null);
        expect(saved.declaredMovement()).toBeNull();
        expect(saved.flightMovement()).toEqual(airborne);
    });

    it('keeps VTOL elevation through turns and reloads and excludes hovering from the airborne modifier', () => {
        const vtol = createTestUnit({ as: { TP: 'CV', TMM: 3, MVp: 'v', MVm: { v: 16 } } });
        const unit = createForceUnit(vtol);
        expect(unit.modified).toBeFalse();
        expect(unit.declaredMovement()).toBeNull();
        unit.setMovement('ground');
        expect(unit.declaredMovement()).toEqual({ mode: 'ground', tmm: 3, airborneModifier: 1, attack: 0 });
        expect(unit.effectiveTmm()).toEqual({ v: 3 });
        expect(unit.attackState().modifier).toBe(0);

        unit.endTurn();
        const copy = ASForceUnit.deserialize(unit.serialize(), unit.force, vtol, injector);
        expect(copy.declaredMovement()).toBeNull();
        copy.setMovement('standstill');
        expect(copy.declaredMovement()).toEqual({ mode: 'standstill', tmm: 0, attack: -1 });
        copy.setMovement('sprint');
        expect(copy.declaredMovement()).toEqual({ mode: 'sprint', tmm: 3, airborneModifier: 1, attack: null });
        copy.setMovement('land');
        expect(copy.declaredMovement()).toEqual({ mode: 'land', tmm: 3, attack: 0 });
        copy.endTurn();
        const landed = ASForceUnit.deserialize(copy.serialize(), unit.force, vtol, injector);
        expect(landed.movementOptions().map(option => option.mode)).toEqual(['standstill', 'liftoff']);
        landed.setMovement('liftoff');
        expect(landed.declaredMovement()).toEqual({ mode: 'liftoff', tmm: 3, attack: 0 });
        landed.endTurn();
        landed.setMovement('ground');
        expect(landed.declaredMovement()?.airborneModifier).toBe(1);
    });

    it('starts primary WiGE units airborne on a fresh card or full reset and honors saved play state', () => {
        const wige = createTestUnit({ as: { TP: 'SV', MVp: 'g', MVm: { g: 16 } } });
        const unit = createForceUnit(wige);
        const rosterRow = { id: unit.id, uuid: wige.uuid };
        expect(unit.getState().statuses().has('airborne')).toBeTrue();
        expect(ASForceUnit.deserialize(rosterRow, unit.force, wige, injector).getState().statuses().has('airborne')).toBeTrue();

        const inPlay = ASForceUnit.deserialize({ ...rosterRow, state: { move: 'standstill' } }, unit.force, wige, injector);
        expect(inPlay.getState().statuses().has('airborne')).toBeFalse();
        inPlay.setStatus('tagged', true);
        inPlay.repairAll();
        expect([...inPlay.getState().statuses()]).toEqual([['airborne', 0]]);
        expect(inPlay.declaredMovement()).toBeNull();
    });

    it('uses WiGE movement while airborne and lands when declaring standstill', () => {
        const unit = createForceUnit(createTestUnit({ as: { TP: 'CV', MVp: '', MVm: { '': 6, g: 16, j: 6 } } }));
        expect(unit.getState().statuses().has('airborne')).toBeFalse();
        unit.setMovement('standstill');
        unit.setStatus('airborne', true);
        expect(unit.declaredMovement()).toBeNull();
        unit.setMovement('ground');
        expect(unit.declaredMovement()).toEqual({ mode: 'ground', tmm: 1, airborneModifier: 1, attack: 0 });
        expect(unit.movementOptions().find(option => option.mode === 'jump')).toEqual({ mode: 'jump', tmm: 2, attack: 2 });
        unit.setMovement('standstill');
        expect(unit.getState().statuses().has('airborne')).toBeFalse();
        expect(unit.declaredMovement()).toEqual({ mode: 'standstill', tmm: 0, attack: -1 });
    });

    it('ends the turn by clearing the movement mode and running timed statuses down', () => {
        const unit = createForceUnit();
        unit.setMovement('ground');
        unit.setStatus('narc', true);
        unit.setStatus('interference', true);
        unit.setStatus('tagged', true);
        expect(unit.needsEndTurn()).toBeTrue();

        const copy = createForceUnit();
        copy.update(unit.serialize());
        expect(copy.declaredMovement()).toEqual({ mode: 'ground', tmm: 1, attack: 0 });
        expect([...copy.getState().statuses()]).toEqual([['narc', 0], ['interference', 2], ['tagged', 1]]);

        unit.endTurn();
        expect(unit.declaredMovement()).toBeNull();
        expect([...unit.getState().statuses()]).toEqual([['narc', 0], ['interference', 1]]);

        unit.endTurn();
        expect([...unit.getState().statuses()]).toEqual([['narc', 0]]);
        expect(unit.needsEndTurn()).toBeFalse();
    });

    it('offers only the statuses the rules let fall on the unit type', () => {
        const ids = (overrides: Parameters<typeof createTestUnit>[0]) => asUnitStatusesFor(createTestUnit(overrides).as).map((status): string => status.id);

        const mek = ids({});
        expect(mek).not.toContain('airborne');
        expect(ids({ as: { TP: 'CV', MVm: { v: 16 } } })).toContain('airborne');
        expect(ids({ as: { TP: 'SV', MVm: { g: 16 } } })).toContain('airborne');
        expect(ids({ as: { TP: 'CV', MVm: { h: 16 } } })).not.toContain('airborne');
        expect(mek).not.toContain('dug-in');
        expect(mek).toContain('shutdown');
        expect(mek).toContain('emp');

        // Conventional foot infantry digs in; Tasers, Magnetic Pulse missiles and EMP mines leave it alone.
        const infantry = ids({ as: { TP: 'CI', MVm: { f: 2 } } });
        expect(infantry).toContain('dug-in');
        for (const id of ['shutdown', 'interference', 'magnetic-pulse', 'emp']) expect(infantry).not.toContain(id);

        // An aerospace fighter cannot go hull down, bog down or rout, and psychological attacks do not reach it.
        const fighter = ids({ as: { TP: 'AF', MVm: { a: 6 } } });
        for (const id of ['hull-down', 'bogged-down', 'routed', 'intimidated', 'enraged', 'emp', 'dug-in']) expect(fighter).not.toContain(id);
        expect(fighter).toContain('airborne');
        expect(fighter).toContain('narc');

        expect(ids({ as: { specials: ['LG'] } })).not.toContain('interference');
        expect(ids({ as: { specials: ['DRO'] } })).not.toContain('routed');
    });

    it('adds the declared movement and statuses to its own attacks, and blocks them when sprinting or shut down', () => {
        const unit = createForceUnit(createTestUnit({ as: { MVm: { '': 10, j: 10 } } }));
        expect(unit.attackState()).toEqual({ modifier: 0, blockedBy: null });

        unit.setMovement('standstill');
        expect(unit.attackState()).toEqual({ modifier: -1, blockedBy: null });
        unit.setMovement('jump');
        unit.setStatus('interference', true);
        unit.setStatus('spotting', true);
        expect(unit.attackState()).toEqual({ modifier: 4, blockedBy: null });

        unit.setMovement('sprint');
        expect(unit.attackState().blockedBy).toBe('Sprint');
        unit.setStatus('shutdown', true);
        expect(unit.attackState().blockedBy).toBe('Shutdown');

        unit.setStatus('shutdown', false);
        unit.setMovement('ground');
        unit.getState().heat.set(4);
        expect(unit.attackState().blockedBy).toBe('Shutdown');
    });

    it('restarts a unit that begins the End Phase shut down from heat', () => {
        const unit = createForceUnit();
        unit.setPendingHeat(4);
        unit.endTurn();
        expect(unit.isShutdown()).toBeTrue();
        expect(unit.declaredMovement()?.mode).toBe('immobile');
        expect(unit.needsEndTurn()).toBeTrue();

        unit.endTurn();
        expect(unit.getHeat()).toBe(0);
        expect(unit.isShutdown()).toBeFalse();
        expect(unit.declaredMovement()).toBeNull();
    });
});
