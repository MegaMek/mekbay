// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { TestBed } from '@angular/core/testing';
import { LegacyMulCatalogService } from './catalogs/legacy-mul-catalog.service';
import { DbService } from './db.service';
import { OptionsService } from './options.service';

describe('OptionsService theme migration', () => {
    let savedOptions: unknown;
    let dbService: { getOptions: jasmine.Spy; saveOptions: jasmine.Spy };

    async function createService(): Promise<OptionsService> {
        dbService = {
            getOptions: jasmine.createSpy('getOptions').and.callFake(async () => savedOptions),
            saveOptions: jasmine.createSpy('saveOptions').and.resolveTo(undefined),
        };
        TestBed.configureTestingModule({
            providers: [
                OptionsService,
                { provide: DbService, useValue: dbService },
            ],
        });
        const service = TestBed.inject(OptionsService);
        await service.ready;
        return service;
    }

    afterEach(() => TestBed.resetTestingModule());

    it('loads MUL1 only on selection or when restoring that preference', async () => {
        const initialize = spyOn(LegacyMulCatalogService.prototype, 'initialize').and.resolveTo();
        savedOptions = {};
        let service = await createService();
        expect(service.options().availabilitySource).toBe('mul');
        await service.setOption('availabilitySource', 'megamek');
        expect(initialize).not.toHaveBeenCalled();

        await service.setOption('availabilitySource', 'mul1');
        expect(initialize).toHaveBeenCalledTimes(1);
        savedOptions = dbService.saveOptions.calls.mostRecent().args[0];
        TestBed.resetTestingModule();

        service = await createService();
        expect(initialize).toHaveBeenCalledTimes(2);
        expect(service.options().availabilitySource).toBe('mul1');
    });

    it('keeps the selected catalog and saved options when the legacy download fails', async () => {
        savedOptions = { availabilitySource: 'megamek' };
        const service = await createService();
        spyOn(TestBed.inject(LegacyMulCatalogService), 'initialize').and.rejectWith(new Error('offline'));
        await expectAsync(service.setOption('availabilitySource', 'mul1')).toBeRejected();
        expect(service.options().availabilitySource).toBe('megamek');
        expect(dbService.saveOptions).not.toHaveBeenCalled();
    });

    it('defaults old saves to wheel zoom and persists the scrolling preference across reloads', async () => {
        savedOptions = {};
        let service = await createService();
        expect(service.options().mouseWheelAction).toBe('zoom');
        await service.setOption('mouseWheelAction', 'scroll');
        savedOptions = dbService.saveOptions.calls.mostRecent().args[0];
        TestBed.resetTestingModule();
        service = await createService();
        expect(service.options().mouseWheelAction).toBe('scroll');
        TestBed.resetTestingModule();
        savedOptions = { mouseWheelAction: 'invalid' };
        service = await createService();
        expect(service.options().mouseWheelAction).toBe('zoom');
    });

    it('updates paper size immediately, preserves the other print settings, and reloads it from storage', async () => {
        savedOptions = { printAllOptions: { paperSize: 'letter', printPilotData: false, printMargin: 'none' } };
        const service = await createService();
        const previous = service.options().printAllOptions;
        let finishSave!: () => void;
        dbService.saveOptions.and.returnValue(new Promise<void>(resolve => { finishSave = resolve; }));

        const saving = service.setPrintOption('paperSize', 'a4');

        expect(service.options().printAllOptions).toEqual({ ...previous, paperSize: 'a4' });
        expect(previous.paperSize).toBe('letter');
        savedOptions = dbService.saveOptions.calls.mostRecent().args[0];
        finishSave();
        await saving;
        TestBed.resetTestingModule();
        const reloaded = await createService();
        expect(reloaded.options().printAllOptions).toEqual({ ...previous, paperSize: 'a4' });
    });

    it('keeps a saved boolean weapon grouping choice: true groups everywhere, false takes the default', async () => {
        savedOptions = { recordSheetGroupWeapons: true };
        let service = await createService();
        expect(service.options().recordSheetGroupWeapons).toBe('enabled');
        TestBed.resetTestingModule();
        savedOptions = { recordSheetGroupWeapons: false };
        service = await createService();
        expect(service.options().recordSheetGroupWeapons).toBe('previews');
        TestBed.resetTestingModule();
        savedOptions = { recordSheetGroupWeapons: 'disabled' };
        service = await createService();
        expect(service.options().recordSheetGroupWeapons).toBe('disabled');
    });

    it('defaults old saves to Inner Sphere first and persists the selected name format', async () => {
        savedOptions = {};
        let service = await createService();
        expect(service.options().displayUnitNameFormat).toBe('innerSphereClan');
        await service.setOption('displayUnitNameFormat', 'clanInnerSphere');
        expect(dbService.saveOptions).toHaveBeenCalledWith(jasmine.objectContaining({ displayUnitNameFormat: 'clanInnerSphere' }));
        TestBed.resetTestingModule();
        savedOptions = { displayUnitNameFormat: 'clanInnerSphere' };
        service = await createService();
        expect(service.options().displayUnitNameFormat).toBe('clanInnerSphere');
        TestBed.resetTestingModule();
        savedOptions = { displayUnitNameFormat: 'invalid' };
        service = await createService();
        expect(service.options().displayUnitNameFormat).toBe('innerSphereClan');
    });

    it('uses the normal theme by default', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().colorScheme).toBe('default');
    });

    it('defaults CBT units to Sheet View', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().cbtUnitViewMode).toBe('sheet');
    });

    it('restores and validates the CBT unit view preference', async () => {
        savedOptions = { cbtUnitViewMode: 'tactical' };
        let service = await createService();

        expect(service.options().cbtUnitViewMode).toBe('tactical');

        TestBed.resetTestingModule();
        savedOptions = { cbtUnitViewMode: 'invalid' };
        service = await createService();

        expect(service.options().cbtUnitViewMode).toBe('sheet');
    });

    it('restores a saved CBT ruleset and defaults an invalid one to Core 2026', async () => {
        savedOptions = { CBTRules: 'total-warfare' };
        let service = await createService();

        expect(service.options().CBTRules).toBe('total-warfare');

        TestBed.resetTestingModule();
        savedOptions = { CBTRules: 'basic' };
        service = await createService();

        expect(service.options().CBTRules).toBe('core-2026');
    });

    it('restores saved Initiative options and defaults invalid ones', async () => {
        savedOptions = { initiativeOrder: 'spread', initiativeDie: true };
        let service = await createService();

        expect(service.options()).toEqual(jasmine.objectContaining({ initiativeOrder: 'spread', initiativeDie: true }));

        TestBed.resetTestingModule();
        savedOptions = { initiativeOrder: 'random', initiativeDie: 'yes' };
        service = await createService();

        expect(service.options()).toEqual(jasmine.objectContaining({ initiativeOrder: 'rules', initiativeDie: false }));
    });

    it('defaults record sheets to the Canon pip layout', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().recordSheetPipLayout).toBe('classic');
    });

    for (const value of ['classic', 'distributed', 'grouped'] as const) {
        it(`restores and persists the ${value} record-sheet pip layout`, async () => {
            savedOptions = { recordSheetPipLayout: value };
            const service = await createService();

            expect(service.options().recordSheetPipLayout).toBe(value);
            await service.setOption('recordSheetPipLayout', value);
            expect(dbService.saveOptions).toHaveBeenCalledWith(jasmine.objectContaining({
                recordSheetPipLayout: value,
            }));
        });
    }

    for (const value of ['generic', 'canon', 'rail', 'invalid']) {
        it(`defaults unsupported ${value} record-sheet pip layouts to Canon`, async () => {
            savedOptions = { recordSheetPipLayout: value };
            const service = await createService();

            expect(service.options().recordSheetPipLayout).toBe('classic');
        });
    }

    it('disables the force sync conflict dialog by default', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().enableForceSyncConflictDialog).toBeFalse();
    });

    it('restores the force sync conflict dialog preference', async () => {
        savedOptions = { enableForceSyncConflictDialog: true };

        const service = await createService();

        expect(service.options().enableForceSyncConflictDialog).toBeTrue();
    });

    it('defaults CBT force BV to the pristine state', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().forceViewerBVPVDisplayDamage).toBe('pristine');
    });

    it('defaults absent or invalid force BV/PV display preferences to adjusted after skills', async () => {
        savedOptions = null;
        let service = await createService();
        expect(service.options().forceViewerBVPVDisplay).toBe('adjustedPostSkill');

        TestBed.resetTestingModule();
        savedOptions = { forceViewerBVPVDisplay: 'invalid' };
        service = await createService();
        expect(service.options().forceViewerBVPVDisplay).toBe('adjustedPostSkill');
    });

    for (const value of ['adjustedPostSkill', 'adjustedPreSkill', 'both'] as const) {
        it(`restores the ${value} force BV/PV display preference`, async () => {
            savedOptions = { forceViewerBVPVDisplay: value };
            const service = await createService();

            expect(service.options().forceViewerBVPVDisplay).toBe(value);
        });
    }

    for (const stale of ['adjusted', 'base']) {
        it(`defaults the stale ${stale} force BV/PV preference to adjusted after skills`, async () => {
            savedOptions = { forceViewerBVPVDisplay: stale };
            const service = await createService();

            expect(service.options().forceViewerBVPVDisplay).toBe('adjustedPostSkill');
            await service.setOption('unitDisplayName', 'both');
            expect(dbService.saveOptions).toHaveBeenCalledWith(jasmine.objectContaining({
                forceViewerBVPVDisplay: 'adjustedPostSkill',
            }));
        });
    }

    it('restores and validates the CBT force BV damage policy', async () => {
        savedOptions = { forceViewerBVPVDisplayDamage: 'damaged' };

        const service = await createService();

        expect(service.options().forceViewerBVPVDisplayDamage).toBe('damaged');
    });

    it('uses complete print defaults', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().printAllOptions).toEqual({
            clean: false,
            printPilotData: true,
            paperSize: 'letter',
            recordSheetPageLayout: 'grouped',
            recordSheetCenterPanelContent: 'clusterTable',
            ASPrintPageBreakOnGroups: true,
            ASPrintCardSize: 'standard',
            printMargin: 'none',
        });
    });

    it('restores nested print options and validates each field independently', async () => {
        savedOptions = {
            printAllOptions: {
                clean: true,
                printPilotData: false,
                paperSize: 'a4',
                recordSheetPageLayout: 'invalid',
                recordSheetCenterPanelContent: 'invalid',
                ASPrintPageBreakOnGroups: false,
                ASPrintCardSize: 'enlarged',
                printMargin: 'invalid',
            },
        };

        const service = await createService();

        expect(service.options().printAllOptions).toEqual({
            clean: true,
            printPilotData: false,
            paperSize: 'a4',
            recordSheetPageLayout: 'grouped',
            recordSheetCenterPanelContent: 'clusterTable',
            ASPrintPageBreakOnGroups: false,
            ASPrintCardSize: 'enlarged',
            printMargin: 'none',
        });
    });

    it('groups sheets for existing users until they choose a layout and restores the last choice', async () => {
        savedOptions = { printAllOptions: { paperSize: 'a4' } };
        const service = await createService();
        expect(service.options().printAllOptions.recordSheetPageLayout).toBe('grouped');
        await service.setPrintOption('recordSheetPageLayout', 'single');
        await service.setPrintOption('recordSheetPageLayout', 'mixed');
        savedOptions = dbService.saveOptions.calls.mostRecent().args[0];
        TestBed.resetTestingModule();
        const reloaded = await createService();
        expect(reloaded.options().printAllOptions).toEqual(jasmine.objectContaining({
            paperSize: 'a4', recordSheetPageLayout: 'mixed',
        }));
    });

    it('migrates the former flat print preferences', async () => {
        savedOptions = {
            printPaperSize: 'a4',
            recordSheetCenterPanelContent: 'fluffImage',
            ASPrintPageBreakOnGroups: false,
            ASPrintCardSize: 'enlarged',
            printMargin: 'none',
        };

        const service = await createService();

        expect(service.options().printAllOptions).toEqual(jasmine.objectContaining({
            paperSize: 'a4',
            recordSheetCenterPanelContent: 'fluffImage',
            ASPrintPageBreakOnGroups: false,
            ASPrintCardSize: 'enlarged',
            printMargin: 'none',
        }));
    });

    it('migrates the legacy heat automation preference without enabling unrelated automations', async () => {
        savedOptions = { cbtAutomations: false };

        const service = await createService();

        expect(service.cbtAutomationMode('heatAndDissipationResolution')).toBe('no');
        expect(service.cbtAutomationMode('internalExplosionsCheck')).toBe('ask');
    });

    it('restores and updates independent CBT automation modes', async () => {
        savedOptions = {
            cbtAutomationOptions: {
                heatAndDissipationResolution: 'yes',
                pilotSkillCheck: 'ask',
                criticalHitChanceCheck: 'invalid',
            },
        };
        const service = await createService();

        expect(service.cbtAutomationMode('heatAndDissipationResolution')).toBe('yes');
        expect(service.cbtAutomationMode('pilotSkillCheck')).toBe('ask');
        expect(service.cbtAutomationMode('criticalHitChanceCheck')).toBe('no');

        await service.setCbtAutomationMode('fallingCheck', 'yes');
        expect(service.cbtAutomationMode('fallingCheck')).toBe('yes');
        expect(dbService.saveOptions).toHaveBeenCalled();
    });

    it('uses CBT optional-rule defaults', async () => {
        savedOptions = null;

        const service = await createService();

        expect(service.options().CBTOptionalRules).toEqual({
            quirks: true,
            floatingCriticals: false,
            forcedWithdrawal: true,
            extremeRange: false,
            sprinting: false,
            allowMixedTechBaseAmmo: false,
            hotLoadedAmmo: false,
            enhancedFlamers: false,
        });
    });

    it('persists an explicitly disabled Quirks option', async () => {
        savedOptions = { CBTOptionalRules: { quirks: false } };
        const service = await createService();
        expect(service.options().CBTOptionalRules.quirks).toBeFalse();
        await service.setOption('CBTOptionalRules', { ...service.options().CBTOptionalRules, quirks: true });
        expect(dbService.saveOptions.calls.mostRecent().args[0].CBTOptionalRules.quirks).toBeTrue();
    });

    it('restores structured CBT optional rules', async () => {
        savedOptions = {
            CBTOptionalRules: {
                forcedWithdrawal: false,
                extremeRange: true,
                floatingCriticals: true,
                sprinting: true,
                allowMixedTechBaseAmmo: true,
                hotLoadedAmmo: true,
                enhancedFlamers: true,
            },
        };

        const service = await createService();

        expect(service.options().CBTOptionalRules).toEqual({
            quirks: true,
            floatingCriticals: true,
            forcedWithdrawal: false,
            extremeRange: true,
            sprinting: true,
            allowMixedTechBaseAmmo: true,
            hotLoadedAmmo: true,
            enhancedFlamers: true,
        });
    });

    it('restores the last Unit Search view mode', async () => {
        savedOptions = { unitSearchViewMode: 'chassis' };

        const service = await createService();

        expect(service.initialized()).toBeTrue();
        expect(service.options().unitSearchViewMode).toBe('chassis');
    });

    it('restores the canonical theme color', async () => {
        savedOptions = { colorScheme: 'night' };

        const service = await createService();

        expect(service.options().colorScheme).toBe('night');
    });

    it('migrates legacy sheet and Alpha Strike color settings deterministically', async () => {
        savedOptions = { sheetsColor: 'normal', ASCardStyle: 'colored' };

        const service = await createService();

        expect(service.options().colorScheme).toBe('default');
    });

    it('maps a legacy colored Alpha Strike card style when no sheet color exists', async () => {
        savedOptions = { ASCardStyle: 'colored' };

        const service = await createService();

        expect(service.options().colorScheme).toBe('night');
    });

    it('persists only canonical theme options after an update', async () => {
        savedOptions = { sheetsColor: 'night', ASCardStyle: 'monochrome' };
        const service = await createService();

        await service.setOption('colorScheme', 'default');

        const persisted = dbService.saveOptions.calls.mostRecent().args[0] as Record<string, unknown>;
        expect(persisted['colorScheme']).toBe('default');
        expect(persisted['themeColor']).toBeUndefined();
        expect(persisted['sheetsColor']).toBeUndefined();
        expect(persisted['ASCardStyle']).toBeUndefined();
    });
});
