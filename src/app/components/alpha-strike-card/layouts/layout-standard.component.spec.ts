// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injector, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import type { Era } from '../../../models/eras.model';
import type { UnitSummary } from '../../../models/unit-summary.model';
import { ASForce } from '../../../models/as-force.model';
import { DataService } from '../../../services/data.service';
import { DialogsService } from '../../../services/dialogs.service';
import { OptionsService } from '../../../services/options.service';
import { PickerFactoryService } from '../../../services/picker-factory.service';
import { UnitFluffImageService } from '../../../services/catalogs/unit-fluff-image.service';
import { UnitNameService } from '../../../services/unit-name.service';
import { createEmptyUnit, type TestUnitOverrides } from '../../../testing/unit-test-helpers';
import { MulAvailabilityIndex } from '../../../utils/mul-availability-index';
import type { CardAbility } from './layout-base.component';
import { AlphaStrikeCardComponent } from '../alpha-strike-card.component';
import { AsLayoutLargeVessel1Component } from './layout-large-vessel-1.component';
import { AsLayoutLargeVessel2Component } from './layout-large-vessel-2.component';
import { AsLayoutStandardComponent } from './layout-standard.component';
import { AsVesselHeaderComponent } from './vessel-header.component';

function ability(name: string): CardAbility {
    return { kind: 'pilot', selection: { name, cost: 1, summary: '' } };
}

describe('Alpha Strike standard SVG layout', () => {
    beforeEach(() => {
        const era: Era = { id: '1', name: 'Test era', years: {}, icon: '/images/random-black.svg' };
        TestBed.configureTestingModule({
            imports: [AsLayoutStandardComponent, AsLayoutLargeVessel1Component, AsLayoutLargeVessel2Component, AsVesselHeaderComponent],
            providers: [
                provideZonelessChangeDetection(),
                { provide: DataService, useValue: {
                    getEras: () => [era],
                    getMulAvailabilityIndex: () => new MulAvailabilityIndex([], [era], []),
                } },
                { provide: UnitNameService, useValue: { chassis: (unit: UnitSummary) => unit.chassis } },
            ],
        });
    });

    async function createFixture(overrides: TestUnitOverrides = {}, abilities: CardAbility[] = []) {
        const fixture = TestBed.createComponent(AsLayoutStandardComponent);
        const unit = createEmptyUnit({ role: 'Brawler', ...overrides,
            as: { PV: 20, Arm: 5, Str: 3, MVm: { '': 8 }, usesOV: true, specials: ['CASE'], ...overrides.as } });
        fixture.componentRef.setInput('unit', unit);
        spyOn(fixture.componentInstance, 'abilities').and.returnValue(abilities);
        fixture.detectChanges();
        await fixture.whenStable();
        return { fixture, unit, svg: fixture.nativeElement.querySelector('svg.standard-layout-svg') as SVGSVGElement };
    }

    it('shows fighter thrust in both inches and hex display settings', async () => {
        const { fixture, unit, svg } = await createFixture({ as: { TP: 'AF', MVp: 'a', MVm: { a: 5 } } });
        const force = new ASForce('Test', TestBed.inject(DataService), TestBed.inject(Injector));
        fixture.componentRef.setInput('forceUnit', force.addUnit(unit));
        fixture.componentRef.setInput('interactive', true);
        for (const useHex of [false, true]) {
            fixture.componentRef.setInput('useHex', useHex);
            fixture.detectChanges();
            expect(svg.querySelector('.stats-box')?.textContent).toContain('5a');
            expect(svg.querySelector('.stats-box')?.textContent).not.toContain('Sprint');
        }
    });

    function createCardFixture(openPicker: jasmine.Spy) {
        TestBed.overrideProvider(DialogsService, { useValue: { createDialog: openPicker } });
        TestBed.overrideProvider(OptionsService, { useValue: { options: () => ({}) } });
        TestBed.overrideProvider(PickerFactoryService, { useValue: {} });
        TestBed.overrideProvider(UnitFluffImageService, { useValue: {} });
        return TestBed.createComponent(AlphaStrikeCardComponent);
    }

    it('shows the ground TMM on the card and the full jump TMM on the token', () => {
        const fixture = createCardFixture(jasmine.createSpy('createDialog'));
        const force = new ASForce('Test', TestBed.inject(DataService), TestBed.inject(Injector));
        fixture.componentRef.setInput('fluffImageUrl', null);
        fixture.componentRef.setInput('interactive', true);
        const card: HTMLElement = fixture.nativeElement;
        for (const [TP, TMM, MVp, ground, jump, special, jumpTmm] of [
            ['BM', 1, '', 8, 14, 'JMPS2', 4], // Jade Phoenix A
            ['BM', 2, '', 12, 14, 'JMPS1', 4], // Gyrfalcon 2
            ['BM', 0, '', 4, 6, 'JMPS1', 2], // Great Turtle GTR-1
            ['CV', 3, 'h', 16, 12, 'JMPW1', 3], // Kanga Medium Hovertank
            ['CV', 4, 'g', 20, 10, 'JMPW2', 3], // Pandion Combat WiGE
            ['PM', 3, '', 14, 10, 'JMPW1', 3], // Satyr 3
        ] as const) {
            const unit = force.addUnit(createEmptyUnit({ as: {
                TP, TMM, MVp, MVm: { [MVp]: ground, j: jump }, specials: [special], Str: 3,
            } }));
            unit.setMovement('jump');
            fixture.componentRef.setInput('forceUnit', unit);
            fixture.detectChanges();
            const stats = [...card.querySelectorAll('.stats-box text')].map(text => text.textContent);
            expect(stats.find(text => text?.startsWith('TMM:'))).withContext(special).toBe('TMM:' + TMM);
            expect(stats.find(text => text?.startsWith('MV:'))).withContext(special).toContain('j');
            expect(card.querySelector('.move-token .value')?.textContent).withContext(special).toBe('TMM: ' + jumpTmm);
        }
    });

    it('splits the base ratings for heat and applies MP hits to both movement modes', () => {
        const fixture = createCardFixture(jasmine.createSpy('createDialog'));
        const force = new ASForce('Test', TestBed.inject(DataService), TestBed.inject(Injector));
        const mek = force.addUnit(createEmptyUnit({ as: {
            TP: 'BM', TMM: 2, MVm: { '': 12, j: 14 }, specials: ['JMPS1'], Str: 3, usesOV: true,
        } }));
        fixture.componentRef.setInput('fluffImageUrl', null);
        fixture.componentRef.setInput('forceUnit', mek);
        const card: HTMLElement = fixture.nativeElement;
        const stat = (label: string) => [...card.querySelectorAll('.stats-box text')]
            .find(text => text.textContent?.startsWith(label))?.querySelector('.as-value')?.textContent;
        mek.getState().heat.set(3);
        for (const [mode, token] of [['ground', 1], ['jump', 4]] as const) {
            mek.setMovement(mode);
            fixture.detectChanges();
            expect(stat('MV:')).toBe('6″/14″j');
            expect(stat('TMM:')).toBe('1/2j');
            expect(card.querySelector('.move-token .value')?.textContent).toBe('TMM: ' + token);
        }
        mek.getState().heat.set(0);
        mek.getState().crits.set([{ key: 'mp', timestamp: 1 }]);
        fixture.detectChanges();
        expect(stat('MV:')).toBe('6″/7″j');
        expect(stat('TMM:')).toBe('1');
        expect(card.querySelector('.move-token .value')?.textContent).toBe('TMM: 2');
        mek.getState().heat.set(3);
        fixture.detectChanges();
        expect(stat('TMM:')).toBe('0/1j');
        expect(card.querySelector('.move-token .value')?.textContent).toBe('TMM: 2');
        mek.getState().heat.set(4);
        fixture.detectChanges();
        expect(stat('TMM:')).toBe('-4');
    });

    it('places the spheroid movement hex over the front artwork and clears it at end of turn', async () => {
        const openPicker = jasmine.createSpy('createDialog').and.returnValue({ closed: of('grounded') });
        const fixture = createCardFixture(openPicker);
        const unit = createEmptyUnit({ chassis: 'Arondight Pocket Warship', model: '(SCC)',
            as: { TP: 'DS', MVp: 'p', MVm: { p: 5 }, Arm: 43, Str: 10, Th: 4 } });
        fixture.componentRef.setInput('fluffImageUrl', '/images/random-black.svg');
        fixture.componentRef.setInput('unit', unit);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('.move-token')).toBeNull();

        const force = new ASForce('Test', TestBed.inject(DataService), TestBed.inject(Injector));
        const ship = force.addUnit(unit);
        fixture.componentRef.setInput('forceUnit', ship);
        fixture.componentRef.setInput('interactive', true);
        fixture.detectChanges();
        await fixture.whenStable();
        const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
        const marker = svg.querySelector<SVGGElement>('.move-token.ghost')!;
        expect(marker.querySelector('.ghost-label')?.textContent).toBe('MOVE');
        expect(svg.querySelector('.lip-code')?.textContent).toBe('AIR');
        for (const width of ['386px', '662px']) {
            svg.style.width = width;
            const artwork = svg.querySelector('.fluff-image')!.getBoundingClientRect();
            const hex = marker.getBoundingClientRect();
            expect(hex.left).toBeGreaterThan(artwork.left);
            expect(hex.left - artwork.left).toBeLessThan(artwork.width * 0.025);
            expect(hex.top).toBeGreaterThan(artwork.top);
            expect(hex.right).toBeLessThan(artwork.left + artwork.width / 2);
            expect(hex.bottom).toBeLessThan(artwork.bottom);
        }
        // Only the hex declares movement; the artwork around it does not.
        svg.querySelector('.fluff-image')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        expect(openPicker).not.toHaveBeenCalled();
        marker.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        await fixture.whenStable();
        expect(openPicker).toHaveBeenCalledTimes(1);
        expect(marker.querySelector('.token-body .label')?.textContent).toBe('GROUNDED');
        expect(marker.querySelector('.token-body .value')?.textContent).toBe('TMM: −4');
        marker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await fixture.whenStable();
        expect(openPicker).toHaveBeenCalledTimes(2);
        ship.endTurn();
        fixture.detectChanges();
        expect(marker.classList.contains('ghost')).toBeTrue();
        expect(marker.getAttribute('aria-label')).toContain('Grounded');
        fixture.componentRef.setInput('interactive', false);
        fixture.detectChanges();
        expect(svg.querySelector('.move-token')).toBeNull();
        ship.setMovement('airborne');
        fixture.detectChanges();
        expect(svg.querySelector('.move-token')?.hasAttribute('tabindex')).toBeFalse();
        fixture.componentRef.setInput('cardIndex', 1);
        fixture.detectChanges();
        expect(svg.querySelector('.arc-label')).not.toBeNull();
        expect(svg.querySelector('.move-token')).toBeNull();
    });

    it('shows the front-card MOVE hex and the correct activated token on every other vessel type', async () => {
        const picker = jasmine.createSpy('createDialog');
        const fixture = createCardFixture(picker);
        const force = new ASForce('Test', TestBed.inject(DataService), TestBed.inject(Injector));
        fixture.componentRef.setInput('fluffImageUrl', null);
        fixture.componentRef.setInput('interactive', true);
        for (const [TP, mode, rating, thrust] of [
            ['DA', 'a', 8, '8a'], ['SC', 'p', 5, '5p'], ['WS', '', 3, '3'], ['JS', 'k', 2, '0.2k'], ['SS', 'k', 2, '0.2k'],
        ] as const) {
            const flies = TP === 'DA' || TP === 'SC';
            const unit = createEmptyUnit({ as: { TP, MVp: mode, MVm: { [mode]: rating }, Arm: 43, Str: 10 } });
            const ship = force.addUnit(unit);
            fixture.componentRef.setInput('forceUnit', ship);
            fixture.componentRef.setInput('cardIndex', 0);
            for (const useHex of [false, true]) {
                fixture.componentRef.setInput('useHex', useHex);
                fixture.detectChanges();
                const stats = [...fixture.nativeElement.querySelectorAll('text.caption')] as SVGTextElement[];
                expect(stats.find(text => text.textContent?.startsWith('THR:'))?.textContent).withContext(TP).toBe('THR:' + thrust);
            }
            const marker = fixture.nativeElement.querySelector('.vessel-front .move-token.ghost') as SVGGElement;
            expect(marker).withContext(TP).not.toBeNull();
            picker.and.returnValue({ closed: of(flies ? 'airborne' : 'activated') });
            marker.dispatchEvent(new MouseEvent('click', { bubbles: true }));
            await fixture.whenStable();
            expect(marker.querySelector('.value')?.textContent).withContext(TP).toBe(flies ? (TP === 'DA' ? '+0' : '+2') : '✓');
            expect(marker.querySelector('.attack')?.textContent).withContext(TP).toBe(
                TP === 'DA' ? 'TO BE HIT' : TP === 'SC' ? '+1 FROM AIR' : undefined);
            if (TP === 'SC') expect(marker.querySelector('.breakdown')?.textContent).toBe('FROM GROUND');
            fixture.componentRef.setInput('cardIndex', 1);
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('.move-token')).toBeNull();
            ship.endTurn();
            fixture.componentRef.setInput('cardIndex', 0);
            fixture.detectChanges();
            expect(fixture.nativeElement.querySelector('.move-token.ghost')).not.toBeNull();
        }
    });

    function frameBounds(svg: SVGSVGElement, selector: string) {
        const group = svg.querySelector<SVGGElement>(selector)!;
        const frame = group.querySelector<SVGRectElement>('.frame-background')!;
        const offset = group.transform.baseVal.consolidate()!.matrix.f;
        const bounds = frame.getBBox();
        const halfStroke = parseFloat(getComputedStyle(frame).strokeWidth) / 2;
        return { top: offset + bounds.y - halfStroke, bottom: offset + bounds.y + bounds.height + halfStroke };
    }

    it('places damage immediately above armor when the unit has no heat track', async () => {
        const { svg } = await createFixture({ as: { usesOV: false } });
        expect(svg.querySelector('.heat-box')).toBeNull();
        const gap = frameBounds(svg, '.armor-box').top - frameBounds(svg, '.damage-box').bottom;
        expect(gap).toBeCloseTo(5.6, 3);
    });

    it('removes an absent SPECIAL section and moves the remaining stack to its bottom edge', async () => {
        const { fixture, unit, svg } = await createFixture();
        expect(svg.querySelector('.specials-box')).not.toBeNull();
        const previousBottom = frameBounds(svg, '.armor-box').bottom;

        fixture.componentRef.setInput('unit', createEmptyUnit({ ...unit, as: { ...unit.as, specials: [] } }));
        fixture.detectChanges();
        await fixture.whenStable();

        expect(svg.querySelector('.specials-box')).toBeNull();
        const bottom = frameBounds(svg, '.armor-box').bottom;
        expect(bottom).toBeGreaterThan(previousBottom);
        expect(bottom).toBeCloseTo(704, 3);
    });

    it('gives separate short abilities their own lines even when both would fit on one line', async () => {
        const { svg } = await createFixture({}, [ability('Ace'), ability('Scout')]);
        const lines = Array.from(svg.querySelectorAll<SVGTextElement>('.pilot-ability'));
        expect(lines.map(line => line.textContent)).toEqual(['Ace (1)', 'Scout (1)']);
        expect(lines[1].y.baseVal.getItem(0).value).toBeGreaterThan(lines[0].y.baseVal.getItem(0).value);
    });

    it('wraps a long ability and emits the original ability from every continuation line', async () => {
        const name = 'Expert gunnery coordination across several distant combat formations';
        const cardAbility = ability(name);
        const { fixture, svg } = await createFixture({}, [cardAbility]);
        const lines = Array.from(svg.querySelectorAll<SVGTextElement>('.pilot-ability'));
        expect(lines.length).toBeGreaterThan(1);
        expect(lines.map(line => line.textContent).join(' ')).toBe(`${name} (1)`);
        const clicked = jasmine.createSpy('abilityClick');
        fixture.componentInstance.abilityClick.subscribe(clicked);

        for (const line of lines) line.dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(clicked.calls.count()).toBe(lines.length);
        for (const call of clicked.calls.all()) expect(call.args[0]).toBe(cardAbility);
    });

    it('draws each arc special of the second vessel card as its own text and emits the clicked one', async () => {
        const damage = { dmgS: '1', dmgM: '1', dmgL: '0', dmgE: '0' };
        const arc = (specials: string[]) => ({ STD: damage, CAP: damage, MSL: damage, SCAP: damage, specials });
        const fixture = TestBed.createComponent(AsLayoutLargeVessel2Component);
        fixture.componentRef.setInput('unit', createEmptyUnit({ as: { TP: 'DS', usesArcs: true,
            frontArc: arc(['PNT1', 'ENE']), rearArc: arc(['ENE']), leftArc: arc([]), rightArc: arc([]) } }));
        fixture.detectChanges();
        await fixture.whenStable();
        const specials = Array.from((fixture.nativeElement as Element).querySelectorAll<SVGTextElement>('.arc-special'));
        expect(specials.map(text => text.textContent)).toEqual(['PNT1,', 'ENE', 'ENE']);
        const clicked = jasmine.createSpy('specialClick');
        fixture.componentInstance.specialClick.subscribe(clicked);

        specials[1].dispatchEvent(new MouseEvent('click', { bubbles: true }));

        expect(clicked.calls.mostRecent().args[0].state).toEqual({ original: 'ENE', effective: 'ENE' });
    });

    it('keeps all rendered content in the SVG namespace in normal and night modes', async () => {
        const { fixture, svg } = await createFixture({ isCustom: true }, [ability('Ace')]);
        for (const cardStyle of ['default', 'night']) {
            fixture.componentRef.setInput('cardStyle', cardStyle);
            fixture.detectChanges();
            await fixture.whenStable();
            expect(svg.querySelector('.critical-title')).not.toBeNull();
            expect(svg.querySelector('.specials-box')).not.toBeNull();
            expect(svg.querySelector('.custom-badge-frame')).not.toBeNull();
            const eraIcon = svg.querySelector('.era-icon')!;
            if (cardStyle === 'night') expect(getComputedStyle(eraIcon).mixBlendMode).toBe('lighten');
            else expect(getComputedStyle(eraIcon).mixBlendMode).not.toBe('lighten');
            expect(svg.querySelector('foreignObject, div, span, table')).toBeNull();
            for (const element of Array.from(svg.querySelectorAll('*'))) {
                expect(element.namespaceURI).withContext(element.tagName).toBe('http://www.w3.org/2000/svg');
            }
        }
    });

    function expectReadableBadge(svg: SVGSVGElement) {
        const frame = svg.querySelector<SVGRectElement>('.custom-badge-frame')!.getBoundingClientRect();
        const glyphs = svg.querySelector<SVGTextElement>('.custom-badge-text')!.getBoundingClientRect();
        expect(frame.height).toBeGreaterThan(9);
        expect(glyphs.height).toBeGreaterThan(6);
        expect(glyphs.left).toBeGreaterThan(frame.left);
        expect(glyphs.right).toBeLessThan(frame.right);
        expect(glyphs.top).toBeGreaterThanOrEqual(frame.top);
        expect(glyphs.bottom).toBeLessThanOrEqual(frame.bottom);
    }

    it('keeps a custom badge readable at catalog and print sizes without covering a long model or PV', async () => {
        const { svg } = await createFixture({ isCustom: true,
            model: 'Experimental custom model with an unusually long designation' });
        for (const width of ['386px', '88mm']) {
            svg.style.width = width;
            svg.style.height = 'auto';
            expectReadableBadge(svg);
            const model = svg.querySelector<SVGTextElement>('.model-text')!.getBoundingClientRect();
            const badge = svg.querySelector<SVGRectElement>('.custom-badge-frame')!.getBoundingClientRect();
            const pv = svg.querySelector<SVGPathElement>('.pv-background')!.getBoundingClientRect();
            expect(badge.left).toBeGreaterThan(model.right);
            expect(badge.right).toBeLessThan(pv.left);
        }
    });

    it('keeps equal gaps above and below the armor panel on vessel fronts', async () => {
        const fixture = TestBed.createComponent(AsLayoutLargeVessel1Component);
        for (const TP of ['DS', 'WS'] as const) {
            fixture.componentRef.setInput('unit', createEmptyUnit({ as: { TP } }));
            fixture.detectChanges();
            await fixture.whenStable();
            const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
            const [stats, armor] = svg.querySelectorAll<SVGRectElement>(':scope > rect.frame');
            const criticalHits = svg.querySelector<SVGRectElement>('.critical-frame')!;
            const upperGap = armor.getBoundingClientRect().top - stats.getBoundingClientRect().bottom;
            const lowerGap = criticalHits.getBoundingClientRect().top - armor.getBoundingClientRect().bottom;
            expect(lowerGap).withContext(TP).toBeCloseTo(upperGap, 2);
        }
    });

    it('reserves space for a readable custom badge beside a long vessel back header', async () => {
        const fixture = TestBed.createComponent(AsVesselHeaderComponent);
        fixture.componentRef.setInput('unit', createEmptyUnit({ isCustom: true,
            chassis: 'Experimental Long Range Transport Vessel',
            model: 'Custom production configuration with reinforced cargo compartments' }));
        fixture.componentRef.setInput('showPv', false);
        fixture.detectChanges();
        await fixture.whenStable();
        const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
        svg.style.width = '386px';
        svg.style.height = 'auto';
        expectReadableBadge(svg);
        const title = svg.querySelector<SVGTextElement>('.vessel-title')!.getBoundingClientRect();
        const subtitle = svg.querySelector<SVGTextElement>('.vessel-subtitle')!.getBoundingClientRect();
        const badge = svg.querySelector<SVGRectElement>('.custom-badge-frame')!.getBoundingClientRect();
        expect(subtitle.left).toBeGreaterThanOrEqual(title.right);
        expect(badge.left).toBeGreaterThan(subtitle.right);
        expect(badge.right).toBeLessThan(svg.getBoundingClientRect().right);
    });

    it('keeps a long custom vessel front header above the stats and outside the PV area', async () => {
        const fixture = TestBed.createComponent(AsVesselHeaderComponent);
        fixture.componentRef.setInput('unit', createEmptyUnit({ isCustom: true,
            chassis: 'Experimental Long Range Transport Vessel',
            model: 'Custom production configuration with reinforced cargo compartments', as: { PV: 20 } }));
        fixture.componentRef.setInput('showPv', true);
        for (const cardStyle of ['default', 'night']) {
            fixture.componentRef.setInput('cardStyle', cardStyle);
            fixture.detectChanges();
            await fixture.whenStable();
            const svg = fixture.nativeElement.querySelector('svg') as SVGSVGElement;
            svg.style.width = '386px';
            svg.style.height = 'auto';
            const card = svg.getBoundingClientRect();
            const statsTop = card.top + 104 * card.width / svg.viewBox.baseVal.width;
            const pv = svg.querySelector<SVGPathElement>('path')!.getBoundingClientRect();
            for (const selector of ['.vessel-title', '.vessel-subtitle', '.custom-badge-frame']) {
                const bounds = svg.querySelector<SVGGraphicsElement>(selector)!.getBoundingClientRect();
                expect(bounds.bottom).withContext(`${cardStyle} ${selector} covers the stats`).toBeLessThan(statsTop);
                expect(bounds.right).withContext(`${cardStyle} ${selector} covers the PV`).toBeLessThan(pv.left);
            }
            const title = svg.querySelector<SVGTextElement>('.vessel-title')!.getBoundingClientRect();
            const subtitle = svg.querySelector<SVGTextElement>('.vessel-subtitle')!.getBoundingClientRect();
            const badge = svg.querySelector<SVGRectElement>('.custom-badge-frame')!.getBoundingClientRect();
            expect(subtitle.left).toBeGreaterThan(title.right);
            expect(badge.left).toBeGreaterThan(subtitle.right);
        }
    });
});
