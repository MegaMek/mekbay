// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { asEncounterTargetId } from '../../models/runtime/encounter-runtime';
import type { TargetingTarget } from '../../models/runtime/targeting-target';
import { TW_GAME_RULES } from '../../models/rules/game-rules';
import { getUnitConditionDefinition, NARC_CONDITION_COLOR } from '../../models/unit-status-presentation';
import { WeaponTargetsMenuComponent } from './weapon-targets-menu.component';
import { TargetDistanceScale } from './target-distance-scale';

const TARGET: TargetingTarget = {
    id: asEncounterTargetId('A'),
    letter: 'A',
    name: 'Target A',
    color: '#1565C0',
    distance: 15,
    c3Distance: 12,
    useC3: true,
    tnModifier: 0
};
const OPFOR_TARGET_ID = asEncounterTargetId('opfor:enemy');

describe('WeaponTargetsMenuComponent C3 degradation', () => {
    let fixture: ComponentFixture<WeaponTargetsMenuComponent>;
    let component: WeaponTargetsMenuComponent;

    function presentedPills(target: TargetingTarget) {
        return component.targetModifierPills(target).map(({ clear, ...appearance }) => appearance);
    }

    beforeEach(async () => {
        await TestBed.configureTestingModule({ imports: [WeaponTargetsMenuComponent] }).compileComponents();
        fixture = TestBed.createComponent(WeaponTargetsMenuComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('targets', [TARGET]);
        fixture.componentRef.setInput('showC3Distance', true);
    });

    it('shows the JAMMED overlay without disabling C3 controls', () => {
        fixture.componentRef.setInput('c3Degraded', true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.target-c3-controls').classList).toContain('c3-degraded');
        expect(fixture.nativeElement.querySelector('.c3-distance-caption').textContent.trim()).toBe('C³ Distance (DEGRADED)');
        expect(fixture.nativeElement.querySelector('.c3-distance-caption .c3-status-label')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.use-c3-toggle input').disabled).toBeFalse();
        expect(component.c3Enabled(TARGET)).toBeTrue();
        expect(fixture.nativeElement.querySelector('.c3-distance-field input').valueAsNumber).toBe(12);
    });

    it('shows JAMMED when Total Warfare fully blocks C3', () => {
        fixture.componentRef.setInput('c3Degraded', true);
        fixture.componentRef.setInput('c3DegradationLabel', 'JAMMED');
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.c3-distance-caption').textContent.trim()).toBe('C³ Distance (JAMMED)');
    });

    it('spans the C3 caption across the distance and preference columns', () => {
        fixture.detectChanges();

        const controls = fixture.nativeElement.querySelector('.target-c3-controls') as HTMLElement;
        const caption = fixture.nativeElement.querySelector('.c3-distance-caption') as HTMLElement;
        const fields = fixture.nativeElement.querySelector('.c3-fields') as HTMLElement;

        expect(fields.parentElement).toBe(controls);
        expect(caption.parentElement).toBe(fields);
        expect(getComputedStyle(controls).display).toBe('flex');
        expect(getComputedStyle(fields).display).toBe('grid');
        expect(getComputedStyle(caption).gridColumnStart).toBe('1');
        expect(getComputedStyle(caption).gridColumnEnd).toBe('3');
    });

    it('allows the stored C3 preference to be changed while degraded', () => {
        fixture.componentRef.setInput('c3Degraded', true);
        const emitted = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(emitted);

        component.updateUseC3(TARGET, { target: { checked: false } } as unknown as Event);

        expect(emitted).toHaveBeenCalledWith({ targetId: 'A', patch: { useC3: false } });
    });

    it('blocks C3 controls for a persisted indirect-fire target', () => {
        const indirectTarget = { ...TARGET, tnCalculator: { indirectFire: true } };
        fixture.componentRef.setInput('targets', [indirectTarget]);
        const emitted = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(emitted);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.use-c3-toggle input').disabled).toBeTrue();
        expect(component.c3Enabled(indirectTarget)).toBeFalse();

        component.updateUseC3(indirectTarget, { target: { checked: true } } as unknown as Event);

        expect(emitted).not.toHaveBeenCalled();
    });

    it('does not let manually overridden indirect-fire state block C3 controls', () => {
        const target = {
            ...TARGET,
            manualTnModifier: 4,
            tnCalculator: { indirectFire: true }
        };
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.use-c3-toggle input').disabled).toBeFalse();
        expect(component.c3Enabled(target)).toBeTrue();
    });

    it('marks direct TN edits as manual overrides', () => {
        const emitted = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(emitted);

        component.updateTnModifier(TARGET.id, '3');
        component.stepTnModifier(TARGET, 1);

        expect(emitted.calls.allArgs()).toEqual([
            [{ targetId: 'A', patch: { tnModifier: 3 }, manualTnOverride: true }],
            [{ targetId: 'A', patch: { tnModifier: 1 }, manualTnOverride: true }]
        ]);
    });

    it('labels a manual TN as a complete override', () => {
        const manualTarget = { ...TARGET, tnModifier: 3, manualTnModifier: 3 };
        fixture.componentRef.setInput('targets', [manualTarget]);
        fixture.detectChanges();

        const label = fixture.nativeElement.querySelector('.tn-modifier-label') as HTMLElement;
        const input = fixture.nativeElement.querySelector('.tn-modifier-value') as HTMLInputElement;
        expect(label.textContent).toContain('TN Override');
        expect(component.tnModifierTooltipFor(manualTarget)).toContain('Complete target-side override');
        expect(input.getAttribute('aria-label')).toBe('TN Modifier (complete manual override)');
        expect(input.title).toContain('weapon-specific target effects are disabled');
    });

    it('renders calculator modifier pills (no distance or C3 values)', () => {
        const target = {
            ...TARGET,
            unitType: 'battle-armor' as const,
            tnCalculator: {
                isAirborne: true,
                targetMovementBracket: '7-9' as const,
                skidding: true,
                interveningWoods: 'light1' as const,
                targetHexCover: 'heavy' as const,
                partialCover: true,
                secondaryTarget: true,
                indirectFire: true,
                spotterMoveMode: 'run' as const,
                spotterDeclaredAttacks: true,
            },
        };
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        const pillContainer = fixture.nativeElement.querySelector('.target-modifier-pills') as HTMLElement;
        const pills = [...pillContainer.querySelectorAll('.target-modifier-pill')].map(pill => ({
            label: pill.querySelector('.modifier-label')?.textContent?.trim(),
            modifier: pill.querySelector('.modifier-badge')?.textContent?.trim(),
        }));

        expect(pills).toEqual([
            { label: 'Battle Armor', modifier: '+1' },
            { label: 'Airborne', modifier: '+1' },
            { label: 'Moved 7-9', modifier: '+3' },
            { label: '1 light wood in LOS', modifier: '+1' },
            { label: 'Heavy Wood', modifier: '+2' },
            { label: 'Partial Cover', modifier: undefined },
            { label: 'Secondary', modifier: '+1' },
            { label: 'Indirect', modifier: '+1' },
            { label: 'Spotter run', modifier: '+2' },
            { label: 'Spotter attacked', modifier: '+1' },
        ]);
        expect(pillContainer.querySelectorAll('.target-modifier-pill .modifier-badge').length).toBe(pills.filter(pill => pill.modifier !== undefined).length);
        expect(fixture.nativeElement.querySelector('.target-number-field').textContent).toContain('Distance');
        expect(pillContainer.textContent).not.toContain('Distance');
        expect(pillContainer.textContent).not.toContain('C3');
    });

    it('uses typed target-hex cover metadata for wood pill labels', () => {
        expect(presentedPills({
            ...TARGET,
            tnCalculator: { targetHexCover: 'light' },
        })).toEqual([{ label: 'Light Wood', modifier: 1 }]);
        expect(presentedPills({
            ...TARGET,
            tnCalculator: { targetHexCover: 'heavy' },
        })).toEqual([{ label: 'Heavy Wood', modifier: 2 }]);
    });

    it('keeps stored conditions visible without numeric contributions during a manual TN override', () => {
        expect(presentedPills({
            ...TARGET,
            manualTnModifier: 3,
            tnCalculator: {
                prone: true,
                partialCover: true,
            },
        })).toEqual([{ label: 'Prone' }, { label: 'Partial Cover' }]);
    });

    it('renders Tagged without a modifier badge when semi-guided missiles are available', () => {
        const target = {
            ...TARGET,
            tnCalculator: { tagged: true },
        };
        fixture.componentRef.setInput('hasSemiGuidedMissiles', true);
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        const taggedColor = getUnitConditionDefinition('tagged').color;
        expect(presentedPills(target)).toEqual([{
            label: 'Tagged',
            accentColor: taggedColor,
        }]);
        const pill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .target-modifier-pill',
        ) as HTMLElement;
        expect(pill.querySelector('.modifier-label')?.textContent?.trim()).toBe('Tagged');
        expect(pill.querySelector('.modifier-badge')).toBeNull();
        expect(pill.classList).toContain('guidance-pill');
        expect(pill.style.getPropertyValue('--target-pill-accent')).toBe(taggedColor);
        expect(getComputedStyle(pill).borderTopColor).toBe('rgb(51, 133, 215)');

        fixture.componentRef.setInput('hasSemiGuidedMissiles', false);
        fixture.detectChanges();
        expect(presentedPills(target)).toEqual([{ label: 'Tagged' }]);
    });

    it('renders active stealth as a target badge without baking in one weapon bracket', () => {
        const target = {
            ...TARGET,
            tnCalculator: {
                stealth: { short: 0, medium: 1, long: 2, secondaryTargetRestricted: true },
            },
        };
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        expect(presentedPills(target)).toEqual([{ label: 'Stealth' }]);
        const pill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .target-modifier-pill',
        ) as HTMLElement;
        expect(pill.querySelector('.modifier-label')?.textContent?.trim()).toBe('Stealth');
        expect(pill.querySelector('.modifier-badge')).toBeNull();
    });

    it('does not render stale TAG guidance for a TW infantry target', () => {
        fixture.componentRef.setInput('gameRules', TW_GAME_RULES);
        fixture.componentRef.setInput('hasSemiGuidedMissiles', true);
        fixture.detectChanges();

        expect(presentedPills({
            ...TARGET,
            unitType: 'infantry',
            tnCalculator: { tagged: true },
        })).toEqual([{ label: 'Infantry' }]);
    });

    it('renders a removable yellow Custom pill and clears only its calculator value', () => {
        const target = {
            ...TARGET,
            tnModifier: -2,
            tnCalculator: { customModifier: -2 },
        };
        fixture.componentRef.setInput('targets', [target]);
        const emitted = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(emitted);
        fixture.detectChanges();

        expect(presentedPills(target)).toEqual([{
            label: 'Custom',
            modifier: -2,
            custom: true,
        }]);
        const pill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .custom-pill',
        ) as HTMLElement;
        const remove = pill.querySelector('.pill-remove') as HTMLButtonElement;
        expect(pill).not.toBeNull();
        expect(getComputedStyle(pill).borderTopColor).toBe('rgb(234, 174, 63)');
        expect(remove.textContent?.trim()).toBe('×');

        remove.click();

        expect(emitted).toHaveBeenCalledWith({
            targetId: 'A',
            patch: { tnCalculator: { customModifier: undefined } },
        });
    });

    it('clears elevation and hostile Angel ECM independently on the selected target row', () => {
        const other = { ...TARGET, id: asEncounterTargetId('B'), letter: 'B',
            tnCalculator: { targetLevelDifference: -1, angelEcm: true, ecmShielded: true, customModifier: 2 } };
        fixture.componentRef.setInput('targets', [{ ...TARGET, tnCalculator: { targetLevelDifference: 1 } }, other]);
        fixture.detectChanges();
        const updates = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(updates);
        const rows: HTMLElement[] = [...fixture.nativeElement.querySelectorAll('.weapon-target-row')];
        expect(rows[0].textContent).toContain('Target level +1');
        const pills = rows[1].querySelectorAll('.target-modifier-pill');
        expect([...pills].map(pill => pill.querySelector('.modifier-label')!.textContent.trim()))
            .toEqual(['ECM shielded', 'Hostile Angel ECM', 'Target level -1', 'Custom']);
        expect(rows[1].querySelectorAll('.modifier-badge').length).toBe(1);
        rows[1].querySelector<HTMLButtonElement>('button[aria-label="Remove Target level -1"]')!.click();
        rows[1].querySelector<HTMLButtonElement>('button[aria-label="Remove Hostile Angel ECM"]')!.click();
        expect(updates.calls.allArgs()).toEqual([
            [{ targetId: other.id, patch: { tnCalculator: { targetLevelDifference: 0 } } }],
            [{ targetId: other.id, patch: { tnCalculator: { angelEcm: false } } }],
        ]);
    });

    it('protects linked target facts and still lets the attacker clear their own settings', () => {
        fixture.componentRef.setInput('targets', [{ ...TARGET, readOnly: true, unitType: 'building',
            tnCalculator: { ecmShielded: true, angelEcm: true, targetLevelDifference: 2 } }]);
        fixture.detectChanges();
        const buttons = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.pill-remove')];
        expect(buttons().map(button => button.ariaLabel)).toEqual(['Remove Hostile Angel ECM', 'Remove Target level +2']);
        expect(fixture.nativeElement.textContent).toContain('ECM shielded');
        expect(fixture.nativeElement.textContent).toContain('Immobile');
        fixture.componentRef.setInput('readOnly', true);
        fixture.detectChanges();
        expect(buttons().every(button => button.disabled)).toBeTrue();
    });

    it('clears one NARC pod, spotter declaration or movement-dependent camouflage input at a time', () => {
        const pills = component.targetModifierPills({ ...TARGET, unitType: 'battle-armor', tnCalculator: {
            tagged: true, indirectFire: true, spotterDeclaredAttacks: 'tag', narcAboveWater: true, narcUnderwater: true,
            targetMovementDistance: 2, targetMovementBracket: '0-2', stealthSystem: 'mimetic', stealth: { short: 1, medium: 1, long: 1 },
        } });
        const clear = (label: string) => pills.find(pill => pill.label === label)?.clear;
        expect(clear('NARC (above water)')).toEqual({ narcAboveWater: false });
        expect(clear('NARC (underwater)')).toEqual({ narcUnderwater: false });
        expect(clear('Spotter attacked after TAG')).toEqual({ spotterDeclaredAttacks: false });
        expect(clear('Tagged')).toEqual({ tagged: false, spotterDeclaredAttacks: true });
        expect(clear('Moved 2')).toEqual({ targetMovementDistance: 0, targetMovementBracket: '0-2', stealth: { short: 3, medium: 3, long: 3 } });
        expect(clear('BA Mimetic')).toEqual({ stealth: false, stealthSystem: undefined });
    });

    it('renders NARC normally when a capable weapon and pod share a water layer', () => {
        fixture.componentRef.setInput('narcCapableWeaponLayers', { aboveWater: true, underwater: false });
        fixture.detectChanges();

        const activeTarget = {
            ...TARGET,
            tnCalculator: { narcAboveWater: true },
        };
        fixture.componentRef.setInput('targets', [activeTarget]);
        fixture.detectChanges();

        expect(presentedPills(activeTarget)).toEqual([{
            label: 'NARC',
            accentColor: NARC_CONDITION_COLOR,
        }]);
        const activePill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .target-modifier-pill',
        ) as HTMLElement;
        expect(activePill.classList).toContain('guidance-pill');
        expect(activePill.style.getPropertyValue('--target-pill-accent')).toBe(NARC_CONDITION_COLOR);
        expect(getComputedStyle(activePill).borderTopColor).toBe('rgb(255, 0, 0)');

        expect(presentedPills({
            ...TARGET,
            tnCalculator: { narcUnderwater: true },
        })).toEqual([{
            label: 'NARC (underwater)',
            accentColor: NARC_CONDITION_COLOR,
            invalidReason: 'NARC guidance is unavailable across this water layer',
        }]);
    });

    it('renders an invalid NARC pill with a red strike-through for a water-layer mismatch', () => {
        const target = {
            ...TARGET,
            tnCalculator: { narcUnderwater: true },
        };
        fixture.componentRef.setInput('narcCapableWeaponLayers', { aboveWater: true, underwater: false });
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        const pill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .target-modifier-pill',
        ) as HTMLElement;
        const label = pill.querySelector('.modifier-label') as HTMLElement;
        expect(pill.classList).toContain('invalid-guidance');
        expect(pill.getAttribute('aria-label')).toBe('NARC (underwater) guidance unavailable');
        expect(pill.title).toBe('NARC guidance is unavailable across this water layer');
        expect(getComputedStyle(label).textDecorationLine).toContain('line-through');
        expect(getComputedStyle(label).textDecorationColor).toBe('rgb(255, 0, 0)');
    });

    it('renders NARC as unavailable when ECM shields the attached pod', () => {
        const target = {
            ...TARGET,
            tnCalculator: { narcAboveWater: true, ecmShielded: true },
        };
        fixture.componentRef.setInput('narcCapableWeaponLayers', { aboveWater: true, underwater: false });
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        expect(presentedPills(target)).toEqual([{
            label: 'NARC',
            accentColor: NARC_CONDITION_COLOR,
            invalidReason: 'NARC guidance is suppressed by ECM',
        }, { label: 'ECM shielded' }]);
        const pill = fixture.nativeElement.querySelector(
            '.target-modifier-pills .target-modifier-pill',
        ) as HTMLElement;
        expect(pill.classList).toContain('invalid-guidance');
        expect(pill.title).toBe('NARC guidance is suppressed by ECM');
    });

    it('shows water partial cover at adjacent range', () => {
        expect(presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            distance: 1,
            tnCalculator: { waterDepth: 'underwater-depth-1' },
        })).toEqual([{ label: 'Depth 1', modifier: 1 }]);
    });

    it('shows spotter-LOS partial cover for TW indirect fire', () => {
        fixture.componentRef.setInput('gameRules', TW_GAME_RULES);
        fixture.detectChanges();

        expect(presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            distance: 1,
            tnCalculator: { indirectFire: true, partialCover: true },
        })).toEqual([
            { label: 'Partial Cover', modifier: 1 },
            { label: 'Indirect', modifier: 1 },
        ]);
    });

    it('shows selected building levels and adds the applicable cover modifier', () => {
        expect(presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            distance: 1,
            tnCalculator: { buildingCover: 'building-1', indirectFire: true },
        })).toContain(jasmine.objectContaining({ label: 'Building lv1', modifier: 1 }));
        expect(presentedPills({
            ...TARGET,
            unitType: 'vehicle',
            tnCalculator: { buildingCover: 'building-2' },
        })).toEqual([{ label: 'Vehicle' }, { label: 'Building lv2', modifier: 2 }]);
        expect(presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            tnCalculator: { buildingCover: 'building-2' },
        })).toEqual([{ label: 'Building lv2', modifier: 2 }]);

        const superheavyPills = presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            tnCalculator: { buildingCover: 'building-1', largeTarget: true },
        });
        expect(superheavyPills).toContain(jasmine.objectContaining({ label: 'Building lv1' }));
        expect(superheavyPills.find(pill => pill.label === 'Building lv1')?.modifier).toBeUndefined();
        expect(presentedPills({
            ...TARGET,
            unitType: 'mek-biped',
            tnCalculator: { buildingCover: 'building-2', largeTarget: true },
        })).toContain(jasmine.objectContaining({ label: 'Building lv2', modifier: 1 }));
    });

    it('renders separate prone and immobile pills', () => {
        const target = {
            ...TARGET,
            tnCalculator: {
                prone: true,
                immobile: true,
            },
        };
        fixture.componentRef.setInput('targets', [target]);
        fixture.componentRef.setInput('showC3Distance', false);
        fixture.detectChanges();

        expect([...fixture.nativeElement.querySelectorAll('.target-modifier-pill')].map(pill => pill.textContent?.trim())).toEqual([
            'Prone+1×',
            'Immobile-4×',
        ]);
    });

    it('always includes the base indirect-fire modifier', () => {
        const target = {
            ...TARGET,
            tnCalculator: {
                indirectFire: true,
                spotterMoveMode: 'run' as const,
                spotterDeclaredAttacks: true,
            },
        };
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();

        const pillContainer = fixture.nativeElement.querySelector('.target-modifier-pills') as HTMLElement;
        const pills = [...pillContainer.querySelectorAll('.target-modifier-pill')].map(pill => ({
            label: pill.querySelector('.modifier-label')?.textContent?.trim(),
            modifier: pill.querySelector('.modifier-badge')?.textContent?.trim(),
        }));

        expect(pills).toEqual([
            { label: 'Indirect', modifier: '+1' },
            { label: 'Spotter run', modifier: '+2' },
            { label: 'Spotter attacked', modifier: '+1' },
        ]);
    });

    it('mirrors the calculator stance rules for static targets', () => {
        const buildingTarget = {
            ...TARGET,
            unitType: 'building' as const,
            tnCalculator: { indirectFire: true },
        };
        const terrainTarget = {
            ...TARGET,
            unitType: 'terrain' as const,
            tnCalculator: { prone: true },
        };

        expect(presentedPills(buildingTarget)).toEqual([
            { label: 'Building' },
            { label: 'Immobile', modifier: -4 },
            { label: 'Indirect', modifier: 1 },
        ]);
        expect(presentedPills(terrainTarget)).toEqual([
            { label: 'Terrain' },
            { label: 'Immobile', modifier: -4 },
        ]);
    });

    it('does not emit mutations while read-only', () => {
        fixture.componentRef.setInput('readOnly', true);
        fixture.detectChanges();
        const updates = jasmine.createSpy('updateRequest');
        const additions = jasmine.createSpy('addRequest');
        const opforToggles = jasmine.createSpy('opforToggleRequest');
        const resets = jasmine.createSpy('resetRequest');
        const deletions = jasmine.createSpy('deleteRequest');
        const calculators = jasmine.createSpy('calculatorRequest');
        component.updateRequest.subscribe(updates);
        component.addRequest.subscribe(additions);
        component.opforToggleRequest.subscribe(opforToggles);
        component.resetRequest.subscribe(resets);
        component.deleteRequest.subscribe(deletions);
        component.calculatorRequest.subscribe(calculators);

        component.addTarget();
        component.toggleOpfor();
        component.resetTargets();
        component.deleteTarget(TARGET.id);
        component.updateName(TARGET.id, 'Changed');
        component.updateColor(TARGET.id, '#fff');
        const distance = fixture.nativeElement.querySelector('input[aria-label="Distance in hexes"]') as HTMLInputElement;
        distance.value = '10';
        distance.dispatchEvent(new Event('input'));
        component.updateUseC3(TARGET, { target: { checked: false } } as unknown as Event);
        component.updateTnModifier(TARGET.id, '2');
        component.stepDistance(TARGET, 1);
        component.stepC3Distance(TARGET, 1);
        component.stepTnModifier(TARGET, 1);
        component.openTnCalculator(TARGET.id, { currentTarget: document.createElement('button') } as unknown as MouseEvent);

        expect(updates).not.toHaveBeenCalled();
        expect(additions).not.toHaveBeenCalled();
        expect(opforToggles).not.toHaveBeenCalled();
        expect(resets).not.toHaveBeenCalled();
        expect(deletions).not.toHaveBeenCalled();
        expect(calculators).not.toHaveBeenCalled();
        const buttons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
        expect(Array.from(buttons).every(button => button.disabled)).toBeTrue();
    });

    it('renders one ADD action and an available OPFOR toggle', () => {
        const additions = jasmine.createSpy('addRequest');
        const opforToggles = jasmine.createSpy('opforToggleRequest');
        component.addRequest.subscribe(additions);
        component.opforToggleRequest.subscribe(opforToggles);
        fixture.componentRef.setInput('opforAvailable', true);
        fixture.detectChanges();

        const buttons = Array.from(fixture.nativeElement.querySelectorAll('.weapon-targets-header-group button')) as HTMLButtonElement[];
        const addButton = buttons.find(button => button.textContent?.trim() === 'ADD')!;
        const opforButton = buttons.find(button => button.textContent?.trim() === 'OPFOR')!;
        const opforIcon = opforButton.querySelector('.opfor-link-icon') as SVGElement;

        addButton.click();
        opforButton.click();

        expect(opforIcon).not.toBeNull();
        expect(opforIcon.getAttribute('viewBox')).toBe('0 0 24 24');
        expect(opforIcon.getAttribute('stroke')).toBe('currentColor');
        expect(opforIcon.getAttribute('aria-hidden')).toBe('true');
        expect(opforIcon.querySelectorAll('path').length).toBe(3);
        expect(opforIcon.querySelector('style')).toBeNull();
        expect(opforButton.getAttribute('aria-label')).toBe('Toggle opposing units as targets');
        expect(opforButton.title).toBe('Add or remove all opposing units as targets');
        expect(additions).toHaveBeenCalledTimes(1);
        expect(opforToggles).toHaveBeenCalledOnceWith(true);
    });

    it('hides the OPFOR toggle when no enemy force is available', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.opfor-toggle')).toBeNull();
    });

    it('keeps derived OPFOR identity immutable while allowing presentation color changes', () => {
        fixture.componentRef.setInput('targets', [{ ...TARGET, id: OPFOR_TARGET_ID, source: 'opfor', readOnly: true }]);
        const updates = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(updates);
        fixture.detectChanges();

        expect((fixture.nativeElement.querySelector('.target-name') as HTMLInputElement).readOnly).toBeTrue();
        expect(fixture.nativeElement.querySelector('color-picker-button button').disabled).toBeFalse();
        expect(fixture.nativeElement.querySelector('.target-delete')).toBeNull();
        expect(fixture.nativeElement.querySelector('.target-delete-row')).toBeNull();
        const linkedNameStyle = getComputedStyle(fixture.nativeElement.querySelector('.linked-target-name'));
        expect(linkedNameStyle.backgroundImage).toBe('none');
        expect(linkedNameStyle.backgroundColor).toBe('rgba(0, 0, 0, 0)');
        expect(linkedNameStyle.borderColor).toBe('rgba(0, 0, 0, 0)');
        component.updateName(OPFOR_TARGET_ID, 'Changed');
        component.updateColor(OPFOR_TARGET_ID, '#fff');
        expect(updates).toHaveBeenCalledOnceWith({ targetId: 'opfor:enemy', patch: { color: '#fff' } });
    });

    it('offers deletion only for manual targets in mixed lists', () => {
        fixture.componentRef.setInput('targets', [
            TARGET,
            { ...TARGET, id: OPFOR_TARGET_ID, letter: 'B', source: 'opfor', readOnly: true }
        ]);
        fixture.detectChanges();

        const rows = [...fixture.nativeElement.querySelectorAll('.weapon-target-row')] as HTMLElement[];
        const manualDeleteColumn = rows[0].querySelector('.target-delete-row') as HTMLElement;
        const linkedDeleteColumn = rows[1].querySelector('.target-delete-row') as HTMLElement;

        expect(manualDeleteColumn).not.toBeNull();
        expect(linkedDeleteColumn).not.toBeNull();
        expect(manualDeleteColumn.querySelector('.target-delete')).not.toBeNull();
        expect(linkedDeleteColumn.querySelector('.target-delete')).toBeNull();
    });

    it('removes the overlay when degradation clears', () => {
        fixture.componentRef.setInput('c3Degraded', false);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.target-c3-controls').classList).not.toContain('c3-degraded');
        expect(fixture.nativeElement.querySelector('.use-c3-toggle input').disabled).toBeFalse();
        expect(component.c3Enabled(TARGET)).toBeTrue();
        expect(fixture.nativeElement.querySelector('.c3-distance-field input').valueAsNumber).toBe(12);
    });

    it('switches only the selected target and its calculator, and sends distance and C3 edits as hexes', () => {
        const other = { ...TARGET, id: asEncounterTargetId('B'), letter: 'B', name: 'Target B', distance: 6 };
        fixture.componentRef.setInput('targets', [TARGET, other]);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('target-distance-unit button')).toBeNull();
        const scales = new Map([TARGET, other].map(target => {
            const scale = new TargetDistanceScale();
            scale.maxMapsheets.set(8);
            return [target.id, scale] as const;
        }));
        fixture.componentRef.setInput('distanceScales', scales);
        fixture.detectChanges();
        const updates = jasmine.createSpy('updateRequest');
        component.updateRequest.subscribe(updates);
        const calculators = jasmine.createSpy('calculatorRequest');
        component.calculatorRequest.subscribe(calculators);
        expect(fixture.nativeElement.querySelector('.weapon-targets-header button[aria-pressed]')).toBeNull();
        const [first, second] = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.weapon-target-row'));
        const toggle = first.querySelector<HTMLButtonElement>('.distance-caption button')!;
        toggle.click();
        fixture.detectChanges();
        expect(second.querySelector<HTMLInputElement>('input[aria-label="Distance in hexes"]')?.valueAsNumber).toBe(6);
        expect(second.querySelector('.distance-caption button')?.getAttribute('aria-pressed')).toBe('false');
        first.querySelector<HTMLButtonElement>('.calculator-button')!.click();
        expect(calculators.calls.mostRecent().args[0].distanceScale).toBe(scales.get(TARGET.id));
        second.querySelector<HTMLButtonElement>('.calculator-button')!.click();
        expect(calculators.calls.mostRecent().args[0].distanceScale).toBe(scales.get(other.id));
        const distance = fixture.nativeElement.querySelector('input[aria-label="Distance in mapsheets"]') as HTMLInputElement;
        const c3 = fixture.nativeElement.querySelector('input[aria-label="C³ distance in mapsheets"]') as HTMLInputElement;
        expect(distance.valueAsNumber).toBe(1); // 15 hexes
        expect(c3.valueAsNumber).toBe(1); // 12 hexes
        expect(distance.step).toBe('1');
        toggle.click();
        fixture.detectChanges();
        expect(distance.valueAsNumber).toBe(15);
        expect(c3.valueAsNumber).toBe(12);
        toggle.click();
        fixture.detectChanges();
        expect(updates).not.toHaveBeenCalled();
        (distance.nextElementSibling as HTMLButtonElement).click();
        expect(updates).toHaveBeenCalledOnceWith({ targetId: TARGET.id, patch: { distance: 34 } });
        distance.value = '8';
        distance.dispatchEvent(new Event('input'));
        distance.dispatchEvent(new Event('change'));
        expect(updates.calls.mostRecent().args[0].patch).toEqual({ distance: 136 });
        c3.value = '1.5';
        c3.dispatchEvent(new Event('change'));
        expect(c3.valueAsNumber).toBe(2);
        expect(updates.calls.mostRecent().args[0].patch).toEqual({ c3Distance: 34 });
        fixture.componentRef.setInput('targets', [other, { ...TARGET, distance: 136, c3Distance: 34 }]);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.weapon-target-row')).toBe(second);
        expect(distance.valueAsNumber).toBe(8);
        toggle.click();
        fixture.detectChanges();
        expect(distance.valueAsNumber).toBe(136);
        expect(c3.valueAsNumber).toBe(34);
        expect(updates).toHaveBeenCalledTimes(3);
    });
});

describe('WeaponTargetsMenuComponent row layout', () => {
    function render(width: number, showC3Distance: boolean): HTMLElement {
        TestBed.configureTestingModule({ imports: [WeaponTargetsMenuComponent] });
        const fixture = TestBed.createComponent(WeaponTargetsMenuComponent);
        fixture.componentRef.setInput('targets', [
            { ...TARGET, tnModifier: 3, manualTnModifier: 3, tnCalculator: {
                targetLevelDifference: -1, angelEcm: true, ecmShielded: true, indirectFire: true, spotterMoveMode: 'jump',
            } },
            { ...TARGET, id: asEncounterTargetId('B'), letter: 'B', name: 'Target B', distance: 1 },
        ]);
        fixture.componentRef.setInput('showC3Distance', showC3Distance);
        const scale = new TargetDistanceScale();
        scale.maxMapsheets.set(150);
        scale.toggle();
        fixture.componentRef.setInput('distanceScales', new Map([[TARGET.id, scale]]));
        fixture.detectChanges();
        const menu = fixture.nativeElement.querySelector('.weapon-targets-menu') as HTMLElement;
        menu.style.width = `${width}px`;
        return menu;
    }

    for (const width of [600, 561, 480, 320]) {
        for (const showC3Distance of [false, true]) {
            it(`keeps every caption and control apart at ${width}px${showC3Distance ? ' with C3' : ''}`, () => {
                const menu = render(width, showC3Distance);
                for (const row of menu.querySelectorAll<HTMLElement>('.weapon-target-row')) {
                    const bounds = row.getBoundingClientRect();
                    const parts = [...row.querySelectorAll<HTMLElement>([
                        '.target-square', '.target-name', '.target-number-field > span:first-child:not(.target-stepper)',
                        '.c3-distance-caption', '.target-modifier-pill',
                        '.target-stepper > *', '.direction-select', '.use-c3-toggle', '.calculator-button', '.target-delete',
                    ].join(','))].map(part => ({ part, box: part.getBoundingClientRect() }))
                        .filter(({ box }) => box.width > 0 && box.height > 0);

                    expect(parts.length).toBeGreaterThan(10);
                    for (const { part, box } of parts) {
                        expect(box.left).withContext(part.className).toBeGreaterThanOrEqual(bounds.left - 0.5);
                        expect(box.right).withContext(part.className).toBeLessThanOrEqual(bounds.right + 0.5);
                        expect(part.scrollWidth).withContext(part.className).toBeLessThanOrEqual(part.clientWidth + 1);
                    }
                    for (const [index, first] of parts.entries()) {
                        for (const second of parts.slice(index + 1)) {
                            const apart = first.box.right <= second.box.left + 0.5 || second.box.right <= first.box.left + 0.5
                                || first.box.bottom <= second.box.top + 0.5 || second.box.bottom <= first.box.top + 0.5;
                            expect(apart).withContext(`${first.part.className} / ${second.part.className}`).toBeTrue();
                        }
                    }
                }
            });
        }
    }

    it('keeps the C3 controls under the main controls, ending at the calculator', () => {
        const menu = render(600, true);
        const row = menu.querySelector('.weapon-target-row')!;
        const [main, c3] = [...row.querySelectorAll<HTMLElement>('.target-controls-row')].map(controls => controls.getBoundingClientRect());

        expect(c3.left).toBeCloseTo(main.left, 0);
        expect(c3.right).toBeCloseTo(main.right, 0);
        expect(row.querySelector('.calculator-spacer')!.getBoundingClientRect().left)
            .toBeCloseTo(row.querySelector('.calculator-button')!.getBoundingClientRect().left, 0);
    });
});

describe('WeaponTargetsMenuComponent attack direction', () => {
    it('sets the attack direction from the target row, keeping the other calculator facts', () => {
        TestBed.configureTestingModule({ imports: [WeaponTargetsMenuComponent] });
        const fixture = TestBed.createComponent(WeaponTargetsMenuComponent);
        const target: TargetingTarget = { ...TARGET, tnCalculator: { partialCover: true } };
        fixture.componentRef.setInput('targets', [target]);
        fixture.detectChanges();
        const emitted = jasmine.createSpy('updateRequest');
        fixture.componentInstance.updateRequest.subscribe(emitted);

        const select = fixture.nativeElement.querySelector('.direction-select') as HTMLSelectElement;
        expect(select.value).toBe('front');
        select.value = 'rear';
        select.dispatchEvent(new Event('change'));

        expect(emitted).toHaveBeenCalledWith({
            targetId: 'A', patch: { tnCalculator: { attackDirection: 'rear' } },
        });
    });
});

