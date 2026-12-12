// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { TestBed } from '@angular/core/testing';
import { TestBattleArmorEntity } from '../../models/entity/testing/test-entities';
import { addTestEquipmentWithFlags } from '../../models/entity/testing/test-mounted-equipment';
import { createNonMekUnit, restoreNonMekUnit } from '../../models/runtime/cbt-non-mek-unit';
import { fixtureScenario, loadCBTForceFixture } from '../../models/runtime/testing/cbt-force-fixture';
import { GameTurnService } from '../../services/game-turn.service';
import { OptionsService } from '../../services/options.service';
import { asUnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { TacticalTurnTrackerComponent } from './tactical-turn-tracker.component';

describe('Tactical turn tracker for VTOL battle armor', () => {
    async function koboldTracker(withTag = true) {
        const entity = new TestBattleArmorEntity();
        entity.uuid.set(asUnitUuid('019f583e-a6d8-76ba-ad37-115b00000004'));
        entity.motiveType.set('VTOL');
        entity.originalWalkMP.set(1);
        entity.propulsionMP.set(6);
        entity.trooperCount.set(4);
        if (withTag) addTestEquipmentWithFlags(entity, 'F_TAG', { location: 'Squad' });
        const ruleset = 'total-warfare';
        const scenario = fixtureScenario(ruleset);
        const pristine = createNonMekUnit(entity, {
            instanceId: 'kobold', uuid: entity.uuid(), deployment: { id: 'default' }, scenario,
            initialStateProfileId: 'pristine-non-mek',
        });
        // An airborne Cruise declaration as saved by the affected tracker.
        const unit = restoreNonMekUnit({
            ...pristine.serialize(),
            turn: { airborne: true, movement: { mode: 'walk', distance: 0, boosterComponentIds: [] } },
        }, entity, entity.uuid(), scenario);
        const { force } = await loadCBTForceFixture([unit], ruleset);
        spyOn(force, 'getEquipmentInteractions').and.returnValue([]);
        TestBed.configureTestingModule({ imports: [TacticalTurnTrackerComponent], providers: [
            { provide: GameTurnService, useValue: { enabled: () => false } },
            { provide: OptionsService, useValue: { options: () => ({ trackPhaseAndTurn: true }) } },
        ] });
        const fixture = TestBed.createComponent(TacticalTurnTrackerComponent);
        fixture.componentRef.setInput('member', force.getCBTMember(unit.instanceId));
        fixture.detectChanges();
        return fixture;
    }

    it('offers 1 MP on foot and 6 VTOL MP in flight', async () => {
        const fixture = await koboldTracker();
        const host: HTMLElement = fixture.nativeElement;
        expect(host.querySelector('[aria-label="Move distance"]')).toBeNull();
        const click = async (label: string) => {
            const button = Array.from(host.querySelectorAll('button')).find(b => b.textContent.trim() === label)!;
            expect(button.disabled).withContext(label).toBeFalse();
            button.click();
            await fixture.whenStable();
            fixture.detectChanges();
        };
        for (const [state, mode, maximum] of [['Grounded', 'Walk', '1'], ['Airborne', 'VTOL', '6']] as const) {
            await click(state);
            expect(fixture.componentInstance.moveModes().map(option => option.label)).toEqual(['Stationary', mode]);
            await click(mode);
            const slider = host.querySelector('[aria-label="Move distance"]')!;
            expect(slider.getAttribute('aria-valuemax')).toBe(maximum);
            slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
            await fixture.whenStable();
            fixture.detectChanges();
            expect(slider.getAttribute('aria-valuenow')).toBe(maximum);
        }
    });

    it('keeps the defense value clear of phase damage at phone widths with TAG spotting', async () => {
        const fixture = await koboldTracker();
        const host: HTMLElement = fixture.nativeElement;
        expect(host.textContent).toContain('Spotted via TAG');
        expect(host.querySelector('.defense-readout strong')!.textContent.trim()).toBe('+2');
        for (const width of [320, 360, 384, 412]) {
            host.style.width = width + 'px';
            const defense = host.querySelector('.defense-readout strong')!.getBoundingClientRect();
            const damage = host.querySelector('.damage-readout')!.getBoundingClientRect();
            expect(defense.width).toBeGreaterThan(0);
            expect(defense.right <= damage.left || defense.bottom <= damage.top)
                .withContext(width + 'px').toBeTrue();
        }
    });

    for (const withTag of [true, false]) {
        it(`aligns the spotting and movement buttons ${withTag ? 'with' : 'without'} TAG`, async () => {
            const fixture = await koboldTracker(withTag);
            const host: HTMLElement = fixture.nativeElement;
            const [ground, air] = host.querySelectorAll<HTMLButtonElement>('.movement-section .button-row button');
            const spotting = host.querySelectorAll<HTMLButtonElement>('.spotting-actions button');
            expect(spotting.length).toBe(withTag ? 2 : 1);
            const root = document.documentElement;
            const previousFontSize = root.style.fontSize;
            try {
                for (const fontSize of [16, 22]) {
                    root.style.fontSize = fontSize + 'px';
                    for (const width of [320, 360, 412, 480, 540, 760]) {
                        host.style.width = width + 'px';
                        const first = ground.getBoundingClientRect();
                        const second = air.getBoundingClientRect();
                        const context = `${width}px wide, ${fontSize}px text`;
                        expect(first.height).withContext(context).toBeGreaterThanOrEqual(44);
                        for (const [index, button] of spotting.entries()) {
                            const rect = button.getBoundingClientRect();
                            expect(rect.left).withContext(context).toBe(index === 0 ? first.left : second.left);
                            expect(rect.right).withContext(context).toBe(withTag && index === 0 ? first.right : second.right);
                            expect(Math.round(rect.height)).withContext(context).toBe(Math.round(first.height));
                            expect(getComputedStyle(button).fontSize).toBe(getComputedStyle(ground).fontSize);
                            for (const child of button.children) {
                                const content = child.getBoundingClientRect();
                                expect(content.left >= rect.left && content.right <= rect.right
                                    && content.top >= rect.top && content.bottom <= rect.bottom).withContext(context).toBeTrue();
                            }
                        }
                    }
                }
            } finally {
                root.style.fontSize = previousFontSize;
            }
        });
    }
});
