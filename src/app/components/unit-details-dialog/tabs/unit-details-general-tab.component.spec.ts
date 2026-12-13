// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import {
    UnitDetailsGeneralTabComponent,
    getRulesRefBadgeGroups,
    getRulesRefBuckets,
} from './unit-details-general-tab.component';
import { TestBed } from '@angular/core/testing';
import { CBTForceMember } from '../../../models/force-member.model';
import type { CBTForce } from '../../../models/cbt-force.model';
import type { UnitSummary } from '../../../models/unit-summary.model';
import { createDirectMekRuntimeFixture } from '../../../models/runtime/testing/direct-mek-runtime-fixture';
import { buildUnitComponentMetadata } from '../../../utils/unit-component-metadata-builder';
import { UnitNameService } from '../../../services/unit-name.service';
import { DataService } from '../../../services/data.service';
import { DialogsService } from '../../../services/dialogs.service';
import { LayoutService } from '../../../services/layout.service';
import { OptionsService } from '../../../services/options.service';
import { NativeEntityService } from '../../../services/native-entity.service';
import { GameService } from '../../../services/game.service';
import { CustomUnitsService } from '../../../services/custom-units.service';
import { PlayerNamesService } from '../../../services/player-names.service';
import { TaggingService } from '../../../services/tagging.service';
import { nextAnimationFrames } from '../../../utils/print-overlay.util';

describe('UnitDetailsGeneralTabComponent', () => {
    function createTab(template: string) {
        TestBed.configureTestingModule({
            providers: [
                UnitNameService, DataService, DialogsService, LayoutService, OptionsService, GameService,
                NativeEntityService, CustomUnitsService, PlayerNamesService, TaggingService,
            ].map(provide => ({ provide, useValue: {} })),
        });
        TestBed.overrideComponent(UnitDetailsGeneralTabComponent, { set: { template, imports: [] } });
        return TestBed.createComponent(UnitDetailsGeneralTabComponent);
    }

    it('fits short columns above the notices when the panel shrinks to a fractional height', async () => {
        const fixture = createTab(`
            <div style="container-type: inline-size; width: 1000px; height: 480px; overflow: auto">
                <div class="tab-content tab-general">
                    <div class="rail-layout" #railLayout>
                        <aside class="rail" style="height: 160px"></aside>
                        <div class="rail-main"></div>
                    </div>
                </div>
                <div class="tab-notices" style="height: 32px"></div>
            </div>
        `);
        fixture.componentRef.setInput('unit', { rulesRefs: [] });
        fixture.detectChanges();
        const panel = fixture.nativeElement.firstElementChild as HTMLElement;
        const tab = panel.querySelector<HTMLElement>('.tab-general')!;
        const notices = panel.querySelector<HTMLElement>('.tab-notices')!;
        await nextAnimationFrames(3);
        expect(tab.getBoundingClientRect().height).toBe(448);

        panel.style.height = '360.875px';
        notices.style.height = '40.25px';
        await nextAnimationFrames(4);
        const available = panel.getBoundingClientRect().height - notices.getBoundingClientRect().height;
        expect(tab.getBoundingClientRect().height).toBeCloseTo(available, 1);
        expect(panel.scrollHeight).toBe(panel.clientHeight);
        const loadout = tab.querySelector<HTMLElement>('.rail-main')!;
        expect(getComputedStyle(loadout).top).toBe(getComputedStyle(tab).paddingTop);
    });

    describe('equipment condition', () => {
        it('always shows current ammo and damage for a force member, and pristine catalog components otherwise', () => {
            const { instance, entity, index, equipmentComponent } = createDirectMekRuntimeFixture();
            const force = {
                getMekRecordSheetSnapshot: () => instance.captureRuntime(),
                getUnitSnapshot: () => ({
                    ...instance.captureRuntime(), entity, ruleset: instance.ruleset(),
                }),
            } as unknown as CBTForce;
            const member = new CBTForceMember(instance.instanceId, force, entity);
            const fixture = createTab('');
            const tab = fixture.componentInstance;
            const summary = { comp: buildUnitComponentMetadata(entity) } as UnitSummary;
            fixture.componentRef.setInput('unit', summary);
            expect(tab.conditionComponents()).toBe(summary.comp);
            fixture.componentRef.setInput('forceMember', member);

            const ammo = equipmentComponent('Test Ammo');
            instance.dispatch({ type: 'configure-ammo-source', componentId: ammo.id, munitionKey: 'Test Ammo', remaining: 3 });
            member.bindRuntime(instance, instance.revision());
            expect(tab.conditionComponents().find(component => component.id === 'Test Ammo')?.q2).toBe(3);

            const face = [...index.armorFaces.values()].find(face => face.maximumPoints > 0)!;
            instance.dispatch({ type: 'damage-armor', faceId: face.id, amount: 1, target: 'pending' });
            member.bindRuntime(instance, instance.revision());
            expect(tab.conditionComponents().some(component => component.destroyed)).toBeFalse();

            const laser = equipmentComponent('ISMediumLaser');
            instance.dispatch({ type: 'set-component-status', componentId: laser.id, status: 'destroyed', target: 'pending' });
            member.bindRuntime(instance, instance.revision());
            expect(tab.conditionComponents().some(component => component.id === 'ISMediumLaser' && component.destroyed)).toBeTrue();

            instance.dispatch({ type: 'set-component-status', componentId: laser.id, status: 'available', target: 'pending' });
            instance.dispatch({ type: 'repair-armor', faceId: face.id, amount: 1, target: 'pending' });
            member.bindRuntime(instance, instance.revision());
            expect(tab.conditionComponents().some(component => component.destroyed)).toBeFalse();
            fixture.componentRef.setInput('forceMember', new CBTForceMember('other', force, entity));
            expect(tab.conditionComponents().find(component => component.id === 'Test Ammo')?.q2).toBe(3);
            fixture.componentRef.setInput('forceMember', undefined);
            expect(tab.conditionComponents()).toBe(summary.comp);
        });
    });

    describe('getRulesRefBuckets', () => {
        it('preserves alternative buckets and their book order', () => {
            expect(getRulesRefBuckets([['Core'], ['TW', 'IO:AUE']]))
                .toEqual([['Core'], ['TW', 'IO:AUE']]);
        });

        it('removes duplicate and empty references and buckets', () => {
            expect(getRulesRefBuckets([['Core', 'Core', ''], [], ['TW']]))
                .toEqual([['Core'], ['TW']]);
        });

        it('accepts the previous flat data form as one bucket', () => {
            expect(getRulesRefBuckets(['Core', 'IO:AUE']))
                .toEqual([['Core', 'IO:AUE']]);
        });
    });

    describe('getRulesRefBadgeGroups', () => {
        it('groups base alternatives with identical non-base requirements', () => {
            expect(getRulesRefBadgeGroups([
                ['TO:AUE', 'TW'],
                ['Core'],
                ['BMM'],
                ['TM', 'TO:AUE'],
            ])).toEqual([
                [{ books: ['BMM', 'Core'], isBase: true }],
                [
                    { books: ['TM', 'TW'], isBase: true },
                    { books: ['TO:AUE'], isBase: false },
                ],
            ]);
        });

        it('sorts alternatives by book count and badges by type then name', () => {
            expect(getRulesRefBadgeGroups([
                ['ZZ', 'TW', 'AA'],
                ['IO:AE'],
            ])).toEqual([
                [{ books: ['IO:AE'], isBase: false }],
                [
                    { books: ['TW'], isBase: true },
                    { books: ['AA'], isBase: false },
                    { books: ['ZZ'], isBase: false },
                ],
            ]);
        });

        it('keeps base books joined by plus when the same bucket requires them together', () => {
            expect(getRulesRefBadgeGroups([['TW', 'TO:AUE', 'TM']])).toEqual([[
                { books: ['TM'], isBase: true },
                { books: ['TW'], isBase: true },
                { books: ['TO:AUE'], isBase: false },
            ]]);
        });

        it('factors shared base books before merging the remaining alternatives', () => {
            expect(getRulesRefBadgeGroups([
                ['BMM', 'TM', 'IO:AE'],
                ['BMM', 'TW', 'IO:AE'],
            ])).toEqual([[
                { books: ['BMM'], isBase: true },
                { books: ['TM', 'TW'], isBase: true },
                { books: ['IO:AE'], isBase: false },
            ]]);
        });
    });
});
