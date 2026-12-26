// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injector } from '@angular/core';
import type { LoadForceEntry } from '../../models/load-force-entry.model';
import { createForcePreviewEntryData } from '../../models/force-preview.model';
import { BOUND_OPTIONAL_RULE_DEFAULTS } from '../../models/runtime/bound-optional-rules';
import { createDirectMekRuntimeFixture } from '../../models/runtime/testing/direct-mek-runtime-fixture';
import { CBTUnitService } from '../../services/cbt-unit.service';
import { ForceUnitAdmissionService } from '../../services/force-unit-admission.service';
import { OptionsService } from '../../services/options.service';
import { createEmptyUnit } from '../../testing/unit-test-helpers';
import { ForceLoadDialogComponent } from './force-load-dialog.component';

describe('ForceLoadDialogComponent', () => {
    it('shows the skipped model before opening a partially loaded MUL, even without warnings', async () => {
        const fixture = createDirectMekRuntimeFixture();
        const summary = createEmptyUnit({ uuid: fixture.identity, chassis: 'Crusader', model: 'CRD-3D' });
        const injector = Injector.create({ providers: [
            ForceUnitAdmissionService,
            { provide: OptionsService, useValue: {
                options: () => ({ CBTRules: 'core-2026', CBTOptionalRules: BOUND_OPTIONAL_RULE_DEFAULTS }),
                cbtAutomationMode: () => 'no',
            } },
            { provide: CBTUnitService, useValue: { create: () => fixture.instance } },
        ] });
        const showNotice = jasmine.createSpy('showNotice').and.resolveTo();
        const showToast = jasmine.createSpy('showToast');
        const onLoadForce = jasmine.createSpy('onLoadForce').and.resolveTo();
        const context = {
            injector, dataService: { getUnits: () => [summary] },
            dialogsService: { showNotice }, toastService: { showToast }, onLoadForce,
        };
        const file = new File([`<unit>
            <entity chassis="Crusader" model="CRD-3D" externalId="${fixture.instance.instanceId}"/>
            <entity chassis="Crusader" model="CRD-3D (Virtue)"/>
        </unit>`], 'Company.mul');
        const input = { files: [file], value: file.name };
        try {
            await ForceLoadDialogComponent.prototype.onMulFileSelected.call(context as never, { currentTarget: input } as unknown as Event);
            expect(showNotice).toHaveBeenCalledBefore(onLoadForce);
            expect(showNotice.calls.first().args[0]).toContain('Loaded 1 of 2 units');
            expect(showNotice.calls.first().args[0]).toContain('Crusader CRD-3D (Virtue)');
            expect(showToast).not.toHaveBeenCalled();
            expect(input.value).toBe('');
        } finally {
            injector.destroy();
        }
    });

    it('does not describe an incomplete cloud list as an empty account', () => {
        const context = { hangarComplete: () => false };
        expect(ForceLoadDialogComponent.prototype.getHangarEmptyStateMessage.call(context as never))
            .toBe('The cloud list is not fully loaded.');
    });

    it('counts every unit across saved-force groups without counting reserve personnel', () => {
        const force = createForcePreviewEntryData({
            reserveCount: 4,
            groups: [
                { units: [{}, {}] },
                { units: [{}] },
            ] as LoadForceEntry['groups'],
        });

        expect(ForceLoadDialogComponent.prototype.getForceUnitCount(force)).toBe(3);
    });
});
