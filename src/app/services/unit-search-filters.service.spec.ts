// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { provideZonelessChangeDetection, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import type { Era } from '../models/eras.model';
import type { Faction } from '../models/factions.model';
import type { ForceUnit } from '../models/force-unit.model';
import type { MULFaction } from '../models/mulfactions.model';
import { normalizeLooseText } from '../utils/string.util';
import { LegacyMulCatalogService } from './catalogs/legacy-mul-catalog.service';
import { MULFACTION_EXTINCT, MULFACTION_UNIQUE, MULFACTION_NONE } from '../models/mulfactions.model';
import type { AvailabilitySource, UnitSearchViewMode } from '../models/options.model';
import type { UnitSummary } from '../models/unit-summary.model';
import { GameSystem } from '../models/common.model';
import { DataService } from './data.service';
import { DbService, type TagData } from './db.service';
import { GameService } from './game.service';
import { LoggerService } from './logger.service';
import { OptionsService } from './options.service';
import { PublicTagsService } from './public-tags.service';
import { TagsService } from './tags.service';
import { UnitAvailabilitySourceService } from './unit-availability-source.service';
import { UnitSearchAvailabilityService } from './unit-search-availability.service';
import { UnitSearchFiltersService } from './unit-search-filters.service';
import { UrlService } from './url.service';
import { UserStateService } from './userState.service';
import { WsService } from './ws.service';
import {
    getAdvancedFilterConfigByKey,
    getDropdownCapabilityMetadataErrors,
    usesIndexedDropdownAvailability,
    usesIndexedDropdownUniverse,
} from '../utils/unit-search-filter-config.util';
import { MEGAMEK_AVAILABILITY_UNKNOWN, type MegaMekWeightedAvailabilityRecord } from '../models/megamek/availability.model';
import { FORMATION_TARGET_FILTER_KEY, MEGAMEK_RARITY_PRODUCTION_SORT_KEY } from './unit-search-filters.model';
import { createEmptyUnit, type TestUnitOverrides } from '../testing/unit-test-helpers';
import { UnitsCatalogService } from './catalogs/units-catalog.service';
import { UnitRuntimeService } from './unit-runtime.service';
import { UnitSearchIndexService } from './unit-search-index.service';
import { TestConvFighterEntity, TestFixedWingSupportEntity } from '../models/entity/testing/test-entities';
import { getForcePacks } from '../models/forcepacks.model';

const originalJasmineTimeoutInterval = jasmine.DEFAULT_TIMEOUT_INTERVAL;
jasmine.DEFAULT_TIMEOUT_INTERVAL = 60000;

interface BenchmarkBundle {
    units: {
        version: string;
        assetHash: string;
        units: UnitSummary[];
    };
    factions: { version: string; assetHash: string; factions: MULFaction[] };
    eras: { version: string; assetHash: string; eras: Era[] };
}

function stubMegaMekAvailabilityRecords(
    dataService: DataService,
    records: readonly MegaMekWeightedAvailabilityRecord[],
): void {
    spyOn(dataService, 'getMegaMekAvailabilityRecordForUnit').and.callFake(unit =>
        records.find(record => record.n === unit.name));
}

/**
 * Mutable ownership of synthetic units belongs in this spec, not in the
 * production catalog API. DataService only needs the catalog's public read
 * surface for these search tests.
 */
class TestUnitsCatalog {
    public readonly coreState = signal({ status: 'idle' as const, availableUnits: 0 as const }).asReadonly();
    public readonly pendingActivation = signal(undefined).asReadonly();
    private units: UnitSummary[] = [];

    public replaceUnits(data: BenchmarkBundle['units']): void {
        this.units = cloneUnit(data.units);
    }

    public getUnits(): UnitSummary[] {
        return this.units;
    }

    public getSummaries(): readonly UnitSummary[] {
        return this.units;
    }

    public readNativeUnitSource(): Promise<undefined> {
        return Promise.resolve(undefined);
    }

    public initialize(): Promise<void> {
        return Promise.resolve();
    }
}

function cloneUnit<T>(value: T): T {
    if (typeof structuredClone === 'function') {
        return structuredClone(value);
    }
    return JSON.parse(JSON.stringify(value)) as T;
}

function refreshSearchCorpusForTest(dataService: DataService): void {
    const units = dataService.getUnits();
    const eras = dataService.getEras();
    const factions = dataService.getFactions();
    const internals = dataService as any;

    internals.runtimeSearchIndexesReady.set(false);
    internals.invalidateForcePackCaches();
    const runtime = TestBed.inject(UnitRuntimeService);
    runtime.commitPreparedRuntimeCatalog(runtime.prepareRuntimeCatalog(units));
    TestBed.inject(UnitRuntimeService).postprocessUnits(units, eras);
    TestBed.inject(UnitSearchIndexService).rebuildIndexes(
        units,
        eras,
        factions,
        dataService.getEquipmentRegistry(),
    );
    internals.runtimeSearchIndexesReady.set(true);
    dataService.searchCorpusVersion.update(version => version + 1);
}

function prepareUnitForSearch(unit: UnitSummary, index: number): UnitSummary {
    const clone = cloneUnit(unit);
    clone.uuid = `${unit.uuid}__${index}` as UnitSummary['uuid'];
    clone.mul2id = String(index + 1);
    clone.name = `${unit.name}__${index}`;
    clone._nameTags = clone._nameTags ?? [];
    clone._chassisTags = clone._chassisTags ?? [];
    clone._publicTags = clone._publicTags ?? [];
    clone.comp = clone.comp ?? [];
    clone.quirks = clone.quirks ?? [];
    clone.features = clone.features ?? [];
    clone.source = Array.isArray(clone.source) ? clone.source : [];
    clone.published = Array.isArray(clone.published) ? clone.published : [];
    return clone;
}

function buildSmallBundle(payload: BenchmarkBundle): BenchmarkBundle {
    const [firstSource, secondSource] = payload.units.units;
    if (!firstSource || !secondSource) {
        throw new Error('Benchmark payload must contain at least two units');
    }

    const firstUnit = prepareUnitForSearch(firstSource, 0);
    firstUnit.mul2id = '1';
    firstUnit.name = 'Test Mek';
    firstUnit.chassis = 'Test Mek';
    firstUnit.model = 'Prime';
    firstUnit.type = 'Mek';
    firstUnit.subtype = 'BattleMek';
    firstUnit.as = { ...firstUnit.as, TP: 'BM' };
    firstUnit.as.specials = ['ECM'];
    firstUnit.year = 3050;
    firstUnit.source = ['SRC-A'];
    firstUnit.published = [];
    firstUnit.comp = [{ id: 'laser', q: 1, n: 'Laser', t: 'E', p: 0, l: 'CT' }];
    firstUnit.features = ['CASE'];
    firstUnit.quirks = ['Accurate Weapon'];
    firstUnit._nameTags = [{ tag: 'tag-a', quantity: 1 }];
    firstUnit._chassisTags = [];
    firstUnit._publicTags = [];

    const secondUnit = prepareUnitForSearch(secondSource, 1);
    secondUnit.mul2id = '2';
    secondUnit.name = 'Test Tank';
    secondUnit.chassis = 'Test Tank';
    secondUnit.model = 'A';
    secondUnit.type = 'Tank';
    secondUnit.subtype = 'Combat Vehicle';
    secondUnit.as = { ...secondUnit.as, TP: 'CV' };
    secondUnit.as.specials = ['TAG'];
    secondUnit.year = 3050;
    secondUnit.source = ['SRC-B'];
    secondUnit.published = [];
    secondUnit.comp = [{ id: 'cannon', q: 1, n: 'Cannon', t: 'B', p: 0, l: 'FR' }];
    secondUnit.features = ['Amphibious'];
    secondUnit.quirks = ['Poor Performance'];
    secondUnit._nameTags = [{ tag: 'tag-b', quantity: 1 }];
    secondUnit._chassisTags = [];
    secondUnit._publicTags = [];

    return {
        units: {
            version: payload.units.version,
            assetHash: payload.units.assetHash,
            units: [firstUnit, secondUnit],
        },
        eras: {
            version: payload.eras.version,
            assetHash: payload.eras.assetHash,
            eras: [{
                id: '1',
                name: 'Succession Wars',
                img: '',
                years: {
                    from: 3000,
                    to: 3100,
                },
            }],
        },
        factions: {
            version: payload.factions.version,
            assetHash: payload.factions.assetHash,
            factions: [{
                id: 1,
                name: 'Test Faction',
                group: 'Other',
                img: '',
                eras: {
                    1: new Set(['1', '2']),
                },
            }],
        },
    };
}

let nextSyntheticUuid = 1;

function createTestUnit(overrides: TestUnitOverrides = {}): UnitSummary {
    const { as: asOverrides, ...unitOverrides } = overrides;
    const uuid = unitOverrides.uuid
        ?? `01900000-0000-7000-8000-${(nextSyntheticUuid++).toString(16).padStart(12, '0')}`;

    return createEmptyUnit({
        uuid,
        name: 'Test Unit',
        mul2id: '1',
        chassis: 'Test Unit',
        model: 'Prime',
        year: 3050,
        bv: 1000,
        cost: 1000000,
        level: 'Standard',
        engineRating: 250,
        engineHS: 10,
        source: ['SRC-A'],
        published: [],
        role: 'Skirmisher',
        armorType: 'Standard',
        structureType: 'Standard',
        armor: 100,
        armorPer: 80,
        internal: 50,
        heat: 10,
        dissipation: 10,
        moveType: 'Biped',
        walk: 5,
        walk2: 5,
        run: 8,
        run2: 8,
        dpt: 10,
        comp: [{ id: 'laser', q: 1, n: 'Laser', t: 'E', p: 0, l: 'CT' }],
        su: 1,
        _publicTags: [],
        ...unitOverrides,
        as: {
            TP: 'BM',
            PV: 35,
            SZ: 2,
            TMM: 1,
            MV: '8',
            MVm: { '': 8 },
            Arm: 4,
            Str: 4,
            dmg: {
                dmgS: '3',
                dmgM: '2',
                dmgL: '1',
            },
            ...asOverrides,
        },
    });
}

function createStandaloneBundle(): BenchmarkBundle {
    const firstUnit = createTestUnit({
        mul2id: '1',
        name: 'Test Mek',
        chassis: 'Test Mek',
        model: 'Prime',
        type: 'Mek',
        subtype: 'BattleMek',
        source: ['SRC-A'],
        quirks: ['Accurate Weapon'],
        features: ['CASE'],
        as: {
            ...createTestUnit({}).as,
            TP: 'BM',
            specials: ['ECM'],
        },
        _nameTags: [{ tag: 'tag-a', quantity: 1 }],
    });
    const secondUnit = createTestUnit({
        mul2id: '2',
        name: 'Test Tank',
        chassis: 'Test Tank',
        model: 'A',
        type: 'Tank',
        subtype: 'Combat Vehicle',
        moveType: 'Tracked',
        source: ['SRC-B'],
        comp: [{ id: 'cannon', q: 1, n: 'Cannon', t: 'B', p: 0, l: 'FR' }],
        quirks: ['Poor Performance'],
        features: ['Amphibious'],
        as: {
            ...createTestUnit({}).as,
            TP: 'CV',
            specials: ['TAG'],
        },
        _nameTags: [{ tag: 'tag-b', quantity: 1 }],
    });

    return {
        units: {
            version: 'test',
            assetHash: 'test',
            units: [firstUnit, secondUnit],
        },
        eras: {
            version: 'test',
            assetHash: 'test',
            eras: [{
                id: '1',
                name: 'Succession Wars',
                img: '',
                years: {
                    from: 3000,
                    to: 3100,
                },
            }],
        },
        factions: {
            version: 'test',
            assetHash: 'test',
            factions: [{
                id: 1,
                name: 'Test Faction',
                group: 'Other',
                img: '',
                eras: {
                    1: new Set(['1', '2']),
                },
            }],
        },
    };
}

const FREE_WORLDS_LEAGUE_FACTION = 'Free Worlds League';
const FEDERATED_SUNS_FACTION = 'Federated Suns';
const CLAN_WOLF_FACTION = 'Clan Wolf';
const RASALHAGUE_DOMINION_FACTION = 'Rasalhague Dominion';

const CLAN_WOLF_TEST_FACTION: Faction = {
    id: 3,
    name: CLAN_WOLF_FACTION,
    group: 'IS Clan',
    img: '',
    eras: {},
};

type NamedAvailabilityOption = { name: string; available?: boolean };

function createFormationFactionBundle(): BenchmarkBundle {
    const bundle = createStandaloneBundle();
    bundle.factions.factions = [
        {
            id: 1,
            name: FREE_WORLDS_LEAGUE_FACTION,
            group: 'Inner Sphere',
            img: '',
            eras: { 1: new Set(['1']) },
        },
        {
            id: 2,
            name: FEDERATED_SUNS_FACTION,
            group: 'Inner Sphere',
            img: '',
            eras: { 1: new Set(['2']) },
        },
        {
            id: 3,
            name: CLAN_WOLF_FACTION,
            group: 'IS Clan',
            img: '',
            eras: { 1: new Set(['1']) },
        },
        {
            id: 4,
            name: RASALHAGUE_DOMINION_FACTION,
            group: 'IS Clan',
            img: '',
            eras: { 1: new Set(['1']) },
        },
    ];
    return bundle;
}

function createStrategicCommandBundle(): BenchmarkBundle {
    const firstAerospace = createTestUnit({
        mul2id: '1',
        name: 'Batu Prime',
        chassis: 'Batu',
        type: 'Aero',
        subtype: 'Aerospace Fighter',
        role: 'Interceptor',
        as: {
            ...createTestUnit({}).as,
            TP: 'AF',
            SZ: 3,
            MVm: { a: 20 },
        },
    });
    const secondAerospace = createTestUnit({
        mul2id: '2',
        name: 'Visigoth Prime',
        chassis: 'Visigoth',
        type: 'Aero',
        subtype: 'Aerospace Fighter',
        role: 'Fast Dogfighter',
        as: {
            ...createTestUnit({}).as,
            TP: 'AF',
            SZ: 3,
            MVm: { a: 22 },
        },
    });
    const heavyMek = createTestUnit({
        mul2id: '3',
        name: 'Timber Wolf Prime',
        chassis: 'Timber Wolf',
        weightClass: 'Heavy',
        type: 'Mek',
        subtype: 'BattleMek',
        as: {
            ...createTestUnit({}).as,
            TP: 'BM',
            SZ: 3,
        },
    });
    const battleArmor = createTestUnit({
        mul2id: '4',
        name: 'Elemental Point',
        chassis: 'Elemental',
        type: 'Infantry',
        subtype: 'Battle Armor',
        as: {
            ...createTestUnit({}).as,
            TP: 'BA',
            SZ: 1,
        },
    });
    const lightMek = createTestUnit({
        mul2id: '5',
        name: 'Adder Prime',
        chassis: 'Adder',
        weightClass: 'Light',
        type: 'Mek',
        subtype: 'BattleMek',
        as: {
            ...createTestUnit({}).as,
            TP: 'BM',
            SZ: 1,
        },
    });
    const tank = createTestUnit({
        mul2id: '6',
        name: 'Vedette Tank',
        chassis: 'Vedette',
        type: 'Tank',
        subtype: 'Combat Vehicle',
        as: {
            ...createTestUnit({}).as,
            TP: 'CV',
            SZ: 2,
        },
    });

    return {
        units: {
            version: 'test',
            assetHash: 'test',
            units: [firstAerospace, secondAerospace, heavyMek, battleArmor, lightMek, tank],
        },
        eras: {
            version: 'test',
            assetHash: 'test',
            eras: [{
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: {
                    from: 3050,
                    to: 3100,
                },
            }],
        },
        factions: {
            version: 'test',
            assetHash: 'test',
            factions: [{
                ...CLAN_WOLF_TEST_FACTION,
                eras: {
                    1: new Set(['1', '2', '3', '4', '5', '6']),
                },
            }],
        },
    };
}

function createFormationExistingForceUnit(
    unit: UnitSummary,
    gameSystem: GameSystem = GameSystem.AS,
    options: { faction?: Faction; pilotSkill?: number; gunnerySkill?: number } = {},
): ForceUnit {
    return {
        force: {
            faction: () => options.faction ?? null,
            era: () => null,
            techBase: () => 'Inner Sphere',
            gameSystem,
        },
        getSummary: () => unit,
        getFormationSummary: () => unit,
        getBv: () => 0,
        pilotSkill: () => options.pilotSkill ?? 4,
        gunnerySkill: () => options.gunnerySkill ?? 4,
    } as unknown as ForceUnit;
}

function namedAvailabilityOptions(options: readonly (number | NamedAvailabilityOption)[]): NamedAvailabilityOption[] {
    return options.filter((option): option is NamedAvailabilityOption => typeof option !== 'number');
}

function expectOptionAvailability(
    options: readonly (number | NamedAvailabilityOption)[],
    name: string,
    available: boolean,
): void {
    expect(namedAvailabilityOptions(options).find((option) => option.name === name))
        .toEqual(jasmine.objectContaining({ name, available }));
}

function setFactionFilter(service: UnitSearchFiltersService, factionName: string): void {
    service.setFilter('faction', {
        [factionName]: {
            name: factionName,
            state: 'or',
            count: 1,
        },
    });
}

function hydrateDataService(
    dataService: DataService,
    unitsCatalog: TestUnitsCatalog,
    bundle: BenchmarkBundle,
): void {
    unitsCatalog.replaceUnits(bundle.units);
    const eras = cloneUnit(bundle.eras.eras);
    Object.assign(dataService['eraIndex'], {
        getEras: () => eras,
        getEraByName: (name: string) => eras.find(era => era.name === name),
        getEraById: (id: string) => eras.find(era => era.id === id),
    });
    const factions = cloneUnit(bundle.factions.factions);
    (dataService as any).factionsCatalog.commitPreparedCatalog({
        transport: { source: 'cache', data: bundle.factions },
        factions,
        factionNameMap: new Map(factions.map(f => [f.name, f])),
        normalizedFactionNameMap: new Map(factions.map(f => [normalizeLooseText(f.name), f])),
        factionIdMap: new Map(factions.map(f => [f.id, f])),
    });
    refreshSearchCorpusForTest(dataService);
    dataService.isDataReady.set(true);
}

async function flushAsyncWork(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
}

describe('UnitSearchFiltersService search telemetry', () => {
    let benchmarkBundle: BenchmarkBundle | null = null;
    let sharedService: UnitSearchFiltersService;

    function createService(
        bundleOverride?: BenchmarkBundle,
        options?: {
            automaticallyConvertFiltersToSemantic?: boolean;
            initialParams?: URLSearchParams;
            unitSearchViewMode?: UnitSearchViewMode;
        }
    ) {
        const dbServiceStub = {
            waitForDbReady: () => Promise.resolve(),
        };

        const optionsServiceStub = {
            options: signal({
                automaticallyConvertFiltersToSemantic: options?.automaticallyConvertFiltersToSemantic ?? false,
                availabilitySource: 'mul' as AvailabilitySource,
                megaMekAvailabilityFiltersUseAllScopedOptions: true,
                unitSearchViewMode: options?.unitSearchViewMode ?? 'list',
            }),
            initialized: signal(true),
        };

        const gameServiceStub = {
            currentGameSystem: signal(GameSystem.CBT),
        };

        const loggerStub = {
            info: jasmine.createSpy('info'),
            warn: jasmine.createSpy('warn'),
            error: jasmine.createSpy('error'),
        };

        const wsServiceStub = {
            getWebSocket: () => null,
            getWsReady: () => Promise.resolve(),
            send: jasmine.createSpy('send'),
        };

        const httpClientStub = {};

        const urlServiceStub = {
            initialParams: new URLSearchParams(options?.initialParams),
            initialPathname: '/',
            getInitialParam: (key: string) => urlServiceStub.initialParams.get(key),
            getGameSystemOverride: () => null,
            setQueryParams: jasmine.createSpy('setQueryParams'),
        };

        const tagsServiceStub = {
            syncFromCloud: jasmine.createSpy('syncFromCloud'),
            getNameTags: () => ({}),
            getChassisTags: () => ({}),
            getTagData: async () => ({ tags: {}, timestamp: 0, formatVersion: 5 as const }),
            migrateTagKeys: jasmine.createSpy('migrateTagKeys')
                .and.callFake(async (_units: UnitSummary[], tagData?: TagData) => tagData ?? ({ tags: {}, timestamp: 0, formatVersion: 5 as const })),
            fixNameTagsCoveredByChassis: jasmine.createSpy('fixNameTagsCoveredByChassis').and.resolveTo(undefined),
            setRefreshUnitsCallback: jasmine.createSpy('setRefreshUnitsCallback'),
            setNotifyStoreUpdatedCallback: jasmine.createSpy('setNotifyStoreUpdatedCallback'),
            registerWsHandlers: jasmine.createSpy('registerWsHandlers'),
        };

        const publicTagsServiceStub = {
            initialize: jasmine.createSpy('initialize'),
            setRefreshUnitsCallback: jasmine.createSpy('setRefreshUnitsCallback'),
            registerWsHandlers: jasmine.createSpy('registerWsHandlers'),
            getPublicTagsForUnit: () => [],
            isTagSubscribed: () => false,
            getAllPublicTags: () => [],
            getSubscribedTags: () => [],
        };

        const userStateServiceStub = {
            publicId: () => null,
            uuid: () => '',
        };

        const unitsCatalog = new TestUnitsCatalog();

        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                DataService,
                UnitSearchFiltersService,
                { provide: HttpClient, useValue: httpClientStub },
                { provide: DbService, useValue: dbServiceStub },
                { provide: WsService, useValue: wsServiceStub },
                { provide: OptionsService, useValue: optionsServiceStub },
                { provide: GameService, useValue: gameServiceStub },
                { provide: UrlService, useValue: urlServiceStub },
                { provide: UserStateService, useValue: userStateServiceStub },
                { provide: PublicTagsService, useValue: publicTagsServiceStub },
                { provide: TagsService, useValue: tagsServiceStub },
                { provide: UnitsCatalogService, useValue: unitsCatalog },
            ],
        });

        TestBed.overrideProvider(LoggerService, { useValue: loggerStub });

        const dataService = TestBed.inject(DataService);
        const bundle = bundleOverride ?? benchmarkBundle;
        if (bundle) {
            hydrateDataService(dataService, unitsCatalog, bundle);
        }

        return {
            dataService,
            service: TestBed.inject(UnitSearchFiltersService),
            optionsServiceStub,
            loggerStub,
            gameServiceStub,
            urlServiceStub,
        };
    }

    beforeAll(() => {
        benchmarkBundle = createStandaloneBundle();
        const { service } = createService();
        sharedService = service;
    });

    afterAll(() => {
        jasmine.DEFAULT_TIMEOUT_INTERVAL = originalJasmineTimeoutInterval;
    });

    it('skips relevance prep for complex filter-only searches', async () => {
        sharedService.resetFilters();
        const service = sharedService;

        service.searchText.set('(faction=="test*" or faction="*faction") and type=BM');

        const results = service.filteredUnits();
        await Promise.resolve();
        const telemetry = service.searchTelemetry();

        expect(results.length).toBeGreaterThan(0);
        expect(telemetry).not.toBeNull();
        expect(telemetry?.isComplex).toBeTrue();
        expect(telemetry?.stages.map(stage => stage.name)).not.toContain('relevance-prep');
        expect(telemetry?.stages.map(stage => stage.name)).toContain('ast-filter');
    });

    it('recomputes search results when the search corpus is refreshed', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length === 0) {
            pending('Real unit data could not be loaded for the benchmark test.');
            return;
        }

        const { dataService, service } = createService();
        service.searchText.set('refreshprobeunit');

        expect(service.filteredUnits().length).toBe(0);

        const addedUnit = prepareUnitForSearch(benchmarkBundle.units.units[0], dataService.getUnits().length);
        addedUnit.chassis = 'RefreshProbeUnit';
        addedUnit.model = 'Benchmark';
        addedUnit.name = 'Refresh Probe Unit';

        dataService.getUnits().push(addedUnit);
        refreshSearchCorpusForTest(dataService);

        const results = service.filteredUnits();
        await Promise.resolve();
        const telemetry = service.searchTelemetry();

        expect(results.some(unit => unit.name === 'Refresh Probe Unit')).toBeTrue();
        expect(telemetry?.unitCount).toBe(3);
    });

    it('invalidates force pack lookup caches when the search corpus is refreshed', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length === 0) {
            pending('Real unit data could not be loaded for the cache invalidation test.');
            return;
        }

        const { dataService } = createService(buildSmallBundle(benchmarkBundle));

        (dataService as any).forcePackToLookupKey = new Map([
            ['stale-pack', new Set(['Stale Unit|Mek|BattleMek'])],
        ]);
        (dataService as any).lookupKeyToForcePacks = new Map([
            ['Stale Unit|Mek|BattleMek', ['stale-pack']],
        ]);

        refreshSearchCorpusForTest(dataService);

        expect((dataService as any).forcePackToLookupKey).toBeNull();
        expect((dataService as any).lookupKeyToForcePacks).toBeNull();
    });

    it('ignores the remaining BV/PV cap when computing force generator eligible units', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].bv = 1200;
        bundle.units.units[0].as.PV = 28;
        bundle.units.units[1].bv = 2800;
        bundle.units.units[1].as.PV = 55;

        const { service, gameServiceStub } = createService(bundle);

        service.setBudgetMode('force-limit');
        service.bvPvLimit.set(1500);
        service.forceTotalBvPv.set(0);

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
        expect(service.forceGeneratorEligibleUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);

        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.bvPvLimit.set(30);

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
        expect(service.forceGeneratorEligibleUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('does not infer normalization mode from saved settings without an explicit budget mode', () => {
        const { service } = createService(createStandaloneBundle());

        service.applySerializedSearchFilter({
            id: 'normalization-without-mode',
            name: 'Normalization without mode',
            bvNormalization: {
                targetBv: { min: 1000, max: 2000 },
                gunnery: { min: 3, max: 4 },
                piloting: { min: 4, max: 5 },
                maxDelta: 1,
            },
        });

        expect(service.budgetMode()).toBeNull();
        expect(service.activeBvNormalization()).toBeNull();
    });

    it('maps the active normalizer mode when the game system changes', () => {
        const { service, gameServiceStub } = createService(createStandaloneBundle());
        TestBed.tick();

        service.setBudgetMode('bv-normalization');
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        TestBed.tick();

        expect(service.budgetMode()).toBe('pv-normalization');

        gameServiceStub.currentGameSystem.set(GameSystem.CBT);
        TestBed.tick();

        expect(service.budgetMode()).toBe('bv-normalization');
    });

    it('rejects malformed normalization settings from saved searches', () => {
        const invalidSettings = [
            {
                targetBv: { min: 2000, max: 1000 },
                gunnery: { min: 3, max: 4 },
                piloting: { min: 4, max: 5 },
                maxDelta: 1,
            },
            {
                targetBv: { min: 1000, max: 2000 },
                gunnery: { min: 0, max: 1_000_000 },
                piloting: { min: 4, max: 5 },
                maxDelta: 1,
            },
            {
                targetBv: { min: 1000.5, max: 2000 },
                gunnery: { min: 3, max: 4 },
                piloting: { min: 4, max: 5 },
                maxDelta: 1,
            },
            {
                targetBv: { min: 1000, max: 2000 },
                gunnery: { min: 3, max: 4 },
                piloting: { min: 4, max: 5 },
                maxDelta: 9,
            },
        ];

        for (const [index, bvNormalization] of invalidSettings.entries()) {
            const { service } = createService(createStandaloneBundle());
            service.applySerializedSearchFilter({
                id: `invalid-normalization-${index}`,
                name: 'Invalid normalization',
                budgetMode: 'bv-normalization',
                bvNormalization,
            });

            expect(service.budgetMode()).withContext(`settings ${index}`).toBeNull();
            expect(service.activeBvNormalization()).withContext(`settings ${index}`).toBeNull();
        }
    });

    it('restores valid normalization settings from a saved search', () => {
        const { service } = createService(createStandaloneBundle());
        const bvNormalization = {
            targetBv: { min: 1000, max: 2000 },
            gunnery: { min: 3, max: 4 },
            piloting: { min: 4, max: 5 },
            maxDelta: 1,
        };

        service.applySerializedSearchFilter({
            id: 'valid-normalization',
            name: 'Valid normalization',
            budgetMode: 'bv-normalization',
            bvNormalization,
        });

        expect(service.budgetMode()).toBe('bv-normalization');
        expect(service.classicBvNormalizationSettings()).toEqual(bvNormalization);
    });

    it('round-trips PV normalization through saved-search state', () => {
        const { service, gameServiceStub } = createService(createStandaloneBundle());
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        TestBed.tick();
        const pvNormalization = {
            targetPv: { min: 20, max: 40 },
            skill: { min: 3, max: 6 },
        };

        service.setPvNormalizationSettings(pvNormalization);
        service.setBudgetMode('pv-normalization');
        const serialized = service.serializeCurrentSearchFilter('pv', 'PV Normalizer', 'as');

        expect(serialized.pvNormalization).toEqual(pvNormalization);
        expect(serialized.bvNormalization).toBeUndefined();

        service.resetFilters();
        service.applySerializedSearchFilter(serialized);

        expect(service.budgetMode()).toBe('pv-normalization');
        expect(service.activePvNormalization()).toEqual(pvNormalization);
    });

    it('rejects malformed PV normalization from a saved search', () => {
        const { service } = createService(createStandaloneBundle());

        service.applySerializedSearchFilter({
            id: 'invalid-pv-normalization',
            name: 'Invalid PV normalization',
            budgetMode: 'pv-normalization',
            pvNormalization: {
                targetPv: { min: 40, max: 20 },
                skill: { min: 3, max: 6 },
            },
        });

        expect(service.budgetMode()).toBeNull();
        expect(service.activePvNormalization()).toBeNull();
    });

    it('treats budget modes as bookmarkable search state', () => {
        const { service } = createService(createStandaloneBundle());

        expect(service.hasBookmarkableSearchState()).toBeFalse();
        for (const mode of ['force-limit', 'bv-normalization', 'pv-normalization'] as const) {
            service.setBudgetMode(mode);
            expect(service.hasBookmarkableSearchState()).withContext(mode).toBeTrue();
        }
    });

    it('defaults missing saved normalization max delta to eight', () => {
        const { service } = createService(createStandaloneBundle());

        service.applySerializedSearchFilter({
            id: 'missing-normalization-delta',
            name: 'Missing normalization delta',
            budgetMode: 'bv-normalization',
            bvNormalization: {
                targetBv: { min: 1000, max: 2000 },
                gunnery: { min: 2, max: 4 },
                piloting: { min: 2, max: 5 },
            } as any,
        });

        expect(service.budgetMode()).toBe('bv-normalization');
        expect(service.activeBvNormalization()?.maxDelta).toBe(8);
    });

    it('filters normal search results by an active formation target while generator eligibility ignores it', () => {
        const bundle = createStandaloneBundle();
        const { service } = createService(bundle);
        const existingForceUnit = createFormationExistingForceUnit(bundle.units.units[0]);

        service.setFormationTarget({
            formationId: 'order-lance',
            existingUnits: [existingForceUnit],
            gameSystem: GameSystem.AS,
        });

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
        expect(service.forceGeneratorEligibleUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
        service.setFormationTarget({ formationId: 'order-lance', gameSystem: GameSystem.AS,
            existingUnits: [{ ...existingForceUnit, force: { faction: () => CLAN_WOLF_TEST_FACTION } }],
        });
        expect(service.filteredUnits()).toEqual([]);
    });

    it('clears the active formation target when filters are reset', () => {
        const bundle = createStandaloneBundle();
        const { service } = createService(bundle);
        const existingForceUnit = createFormationExistingForceUnit(bundle.units.units[0]);

        service.setFormationTarget({
            formationId: 'order-lance',
            existingUnits: [existingForceUnit],
            gameSystem: GameSystem.AS,
        });

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);

        service.resetFilters();

        expect(service.formationTarget()).toBeNull();
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('explains an existing support aircraft blocker and clears it when the group or filter changes', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units = [createEmptyUnit({ name: 'Interceptor', type: 'Aero', subtype: 'Aerospace Fighter', role: 'Interceptor' })];
        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.CBT);
        const support = new TestFixedWingSupportEntity();
        support.chassis.set('Mustang Fighter');
        support.role.set('Attack Fighter');
        const member = { force: { faction: () => null }, getFormationEntity: () => support };
        const target = { formationId: 'aerospace-superiority-squadron', existingUnits: [member], gameSystem: GameSystem.CBT };
        const projectCandidate = spyOn<any>(service, 'createFormationCandidateUnit').and.callThrough();
        service.setFormationTarget(target);

        expect(service.filteredUnits()).toEqual([]);
        expect(projectCandidate).not.toHaveBeenCalled();
        const blocker = service.formationTargetBlocker()!;
        expect(blocker.formationName).toBe('Aerospace Superiority');
        expect(blocker.units).toEqual([member]);
        expect(blocker.evaluation.constraints.filter(c => c.blocked).map(c => c.constraintId))
            .toEqual(['aerospace-superiority-all-aerospace']);
        service.setSearchText('formation="Aerospace Superiority"');
        expect(service.filteredUnits()).toEqual([]);
        expect(projectCandidate).not.toHaveBeenCalled();
        service.setSearchText('');
        service.setFormationTarget(target);

        const fighter = new TestConvFighterEntity();
        fighter.role.set('Attack Fighter');
        service.setFormationTargetExistingUnits([{ ...member, getFormationEntity: () => fighter }]);
        expect(service.formationTargetBlocker()).toBeNull();
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Interceptor']);

        service.setFormationTargetExistingUnits([]);
        expect(service.formationTargetBlocker()).toBeNull();
        service.setFormationTarget(target);
        expect(service.formationTargetBlocker()).not.toBeNull();
        service.resetFilters();
        expect(service.formationTargetBlocker()).toBeNull();
    });

    it('explains positive semantic formation blockers without blaming the group for negations or alternatives', () => {
        const bundle = createStandaloneBundle();
        const { service } = createService(bundle);
        service.setFormationTargetExistingUnits([createFormationExistingForceUnit(bundle.units.units[0])]);
        for (const operator of ['=', '==', '&=']) {
            service.setSearchText(`formation${operator}"Aerospace Superiority"`);
            expect(service.filteredUnits()).withContext(operator).toEqual([]);
            expect(service.formationTargetBlocker()?.units[0].getFormationSummary?.()).withContext(operator).toBe(bundle.units.units[0]);
        }
        for (const query of [
            'formation!="Aerospace Superiority"',
            'formation="Aerospace Superiority" OR formation=Order',
            'formation="Aerospace Superiority",Order',
            'formation="Aerospace*"',
            'formation="Aerospace Superiority',
            'formation=Unknown',
            'missing unit name',
        ]) {
            service.setSearchText(query);
            expect(service.formationTargetBlocker()).withContext(query).toBeNull();
        }
    });

    it('resets BV normalization skill controls to unrestricted defaults', () => {
        const { service } = createService(createStandaloneBundle());
        service.setBvNormalizationSettings({
            targetBv: { min: 1000, max: 2000 },
            gunnery: { min: 2, max: 4 },
            piloting: { min: 3, max: 5 },
            maxDelta: 1,
        });

        service.resetFilters();

        expect(service.classicBvNormalizationSettings()).toEqual({
            targetBv: { min: 0, max: 999_999 },
            gunnery: { min: 0, max: 8 },
            piloting: { min: 0, max: 8 },
            maxDelta: 8,
        });
    });

    it('replaces a manual formation target when formation is entered as semantic search text', () => {
        const bundle = createStandaloneBundle();
        const { service, gameServiceStub } = createService(bundle);
        const existingForceUnit = createFormationExistingForceUnit(bundle.units.units[0]);

        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFormationTarget({
            formationId: 'assault-lance',
            existingUnits: [existingForceUnit],
            gameSystem: GameSystem.AS,
        });

        service.setSearchText('formation=Order');

        expect(service.semanticFormationTargetId()).toBe('order-lance');
        expect(service.formationTarget()).toBeNull();

        service.setSearchText('');

        expect(service.semanticFormationTargetId()).toBeNull();
        expect(service.formationTarget()).toBeNull();
    });

    it('filters normal search results by a semantic formation target while generator eligibility ignores it', () => {
        const bundle = createStandaloneBundle();
        const { service, gameServiceStub } = createService(bundle);
        const existingForceUnit = createFormationExistingForceUnit(bundle.units.units[0]);

        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFormationTargetExistingUnits([existingForceUnit]);
        service.setSearchText('formation=Order');

        expect(service.semanticFilterKeys().has(FORMATION_TARGET_FILTER_KEY)).toBeTrue();
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
        expect(service.forceGeneratorEligibleUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('preserves existing crew skills and uses planned candidate skills in formation filtering', () => {
        const bundle = createStrategicCommandBundle();
        const { service, gameServiceStub } = createService(bundle);
        const existingUnits = [
            createFormationExistingForceUnit(bundle.units.units[0], GameSystem.AS, { faction: CLAN_WOLF_TEST_FACTION, pilotSkill: 4, gunnerySkill: 4 }),
            createFormationExistingForceUnit(bundle.units.units[1], GameSystem.AS, { faction: CLAN_WOLF_TEST_FACTION, pilotSkill: 4, gunnerySkill: 4 }),
        ];

        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFormationTarget({
            formationId: 'strategic-command-star',
            existingUnits,
            gameSystem: GameSystem.AS,
        });

        expect(service.filteredUnits()).toEqual([]);

        service.setSearchText('formation="Strategic Command"');

        expect(service.filteredUnits()).toEqual([]);
        service.setFormationTargetExistingUnits(existingUnits.map(unit => ({ ...unit, pilotSkill: () => 3, gunnerySkill: () => 3 })));
        // Existing crews now qualify; the prospective unit still uses the selected skill.
        expect(service.filteredUnits()).toEqual([]);
        service.setPilotSkills(3, 4);
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Elemental Point', 'Timber Wolf Prime']);
    });

    it('refreshes the blocker and semantic search when an existing crew changes in place', () => {
        const bundle = createStrategicCommandBundle();
        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        const skill = signal(4);
        const members = [0, 1].map(index => ({
            ...createFormationExistingForceUnit(bundle.units.units[index], GameSystem.AS, { faction: CLAN_WOLF_TEST_FACTION }),
            pilotSkill: skill,
        }));
        service.setFormationTargetExistingUnits(members);
        service.setPilotSkills(3, 4);
        service.setSearchText('formation="Strategic Command"');
        expect(service.filteredUnits()).toEqual([]);
        expect(service.formationTargetBlocker()).not.toBeNull();

        skill.set(3);
        expect(service.formationTargetBlocker()).toBeNull();
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Elemental Point', 'Timber Wolf Prime']);
        skill.set(4);
        expect(service.filteredUnits()).toEqual([]);
        expect(service.formationTargetBlocker()).not.toBeNull();
    });

    it('limits faction dropdown availability by manual and semantic formation targets', () => {
        const createAlphaStrikeService = () => {
            const created = createService(createFormationFactionBundle());
            created.gameServiceStub.currentGameSystem.set(GameSystem.AS);
            return created.service;
        };

        let service = createAlphaStrikeService();
        service.setFormationTarget({ formationId: 'anvil-lance', existingUnits: [], gameSystem: GameSystem.AS });

        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FREE_WORLDS_LEAGUE_FACTION, true);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FEDERATED_SUNS_FACTION, false);

        service = createAlphaStrikeService();
        service.setSearchText('formation=Anvil');

        expect(service.semanticFormationTargetId()).toBe('anvil-lance');
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FREE_WORLDS_LEAGUE_FACTION, true);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FEDERATED_SUNS_FACTION, false);
    });

    function createUniqueFixture(twoTags = false) {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [
            { id: 'CLAN', name: 'Clan Invasion', years: { from: 3050, to: 3061 } },
            { id: 'JIHAD', name: 'Jihad', years: { from: 3068, to: 3080 } },
        ];
        bundle.factions.factions = [
            { id: 27, name: 'Draconis Combine', group: 'Inner Sphere', img: '',
                eras: { CLAN: new Set(['1', '2']), JIHAD: new Set(['1', '2']) }, unique: { CLAN: ['1'] } },
            { id: 34, name: 'Mercenary', group: 'Mercenary', img: '',
                eras: { CLAN: new Set(['1', '2']), JIHAD: new Set(['1', '2']) }, unique: { JIHAD: twoTags ? ['1', '2'] : ['2'] } },
        ];
        return createService(bundle);
    }

    it('filters Unique by the same faction and era, and supports excluding Unique', () => {
        const { service } = createUniqueFixture();
        service.setFilter('unique', 'or');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek', 'Test Tank']);
        service.setFilter('era', ['Clan Invasion']);
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
        const options = () => service.advOptions()['faction']?.options?.filter(o => typeof o !== 'number');
        expect(options()).toContain(jasmine.objectContaining({ name: 'Mercenary', available: false }));
        expect(options()).toContain(jasmine.objectContaining({ name: 'Draconis Combine', available: true }));
        service.setFilter('faction', ['Mercenary']);
        expect(service.filteredUnits()).toHaveSize(0);
        service.setFilter('unique', 'not');
        expect(options()).toContain(jasmine.objectContaining({ name: 'Mercenary', available: true }));
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek', 'Test Tank']);
        service.setFilter('era', ['Jihad']);
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
    });

    it('scopes semantic Unique to each search branch and to manual selections', () => {
        const { service } = createUniqueFixture();
        service.setSearchText('unique=yes faction=Mercenary era=Jihad');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
        service.setSearchText('unique=no faction=Mercenary era=Jihad');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
        service.setSearchText('unique=yes');
        service.setFilter('faction', ['Mercenary']);
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
    });

    it('checks a shared Unique condition within each matching OR branch', () => {
        const { service } = createUniqueFixture();
        service.setSearchText('(faction=Mercenary or type=CV) unique=yes');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
        service.setSearchText('unique=yes ((era=Jihad faction="Draconis Combine") or (era="Clan Invasion" faction=Mercenary))');
        expect(service.filteredUnits()).toEqual([]);
        service.setSearchText('unique=no (faction=Mercenary or type=CV)');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
        service.setSearchText('era="Clan Invasion" (faction=Mercenary or (type=BM faction="Draconis Combine")) unique=yes');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
    });

    it('requires one Unique membership to satisfy sibling OR groups', () => {
        const { service, dataService } = createUniqueFixture(true);
        stubMegaMekAvailabilityRecords(dataService, [
            { n: 'Test Mek', e: { CLAN: { 27: [65, 0] }, JIHAD: { 34: [0, 5] } } },
        ]);
        const jihad = '(era=Jihad or (era="Clan Invasion" type=Tank))';
        const combine = '(faction="Draconis Combine" or (faction=Mercenary type=Tank))';
        const names = (query: string) => {
            service.setSearchText('type=Mek ' + query);
            return service.filteredUnits().map(u => u.name);
        };
        expect(names('unique=yes ' + jihad + ' ' + combine)).toEqual([]);
        expect(names('unique=yes ' + jihad + ' (from=Requisition or (from=Salvage type=Tank))')).toEqual([]);
        expect(names('unique=yes ' + jihad + ' (rarity=Common or (rarity="Very Rare" type=Tank))')).toEqual([]);
        expect(names('unique=yes ' + jihad + ' (faction=Mercenary or (faction="Draconis Combine" type=Tank))')).toEqual(['Test Mek']);
        expect(names('unique=yes ' + jihad + ' (from=Salvage or (from=Requisition type=Tank))')).toEqual(['Test Mek']);
        service.setSearchText('type=Mek ' + jihad + ' ' + combine);
        service.setFilter('unique', 'or');
        expect(service.filteredUnits()).toEqual([]);
    });

    it('uses Unknown at the Unique entry even when a different entry has RAT data', () => {
        const { service, dataService } = createUniqueFixture();
        stubMegaMekAvailabilityRecords(dataService, [
            { n: 'Test Mek', e: { CLAN: { 27: [0, 5] } } },
            { n: 'Test Tank', e: { CLAN: { 34: [65, 0] } } },
        ]);
        for (const field of ['from', 'rarity']) {
            service.setSearchText(field + '=Unknown');
            expect(service.filteredUnits()).toEqual([]);
            service.setSearchText('unique=yes ' + field + '=Unknown');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            service.setSearchText('unique=yes ' + field + '=Unknown faction=Mercenary');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
        }
        for (const query of ['from=Unknown,Requisition', '(from=Unknown or from=Requisition)', 'from=Unknown rarity=Unknown']) {
            service.setSearchText('unique=yes ' + query);
            expect(service.filteredUnits().map(u => u.name)).withContext(query).toEqual(['Test Tank']);
        }
        for (const query of ['from=Unknown rarity=Common', 'from=Unknown from=Requisition', 'rarity=Unknown rarity=Common']) {
            service.setSearchText('unique=yes ' + query);
            expect(service.filteredUnits()).withContext(query).toEqual([]);
        }
        service.resetFilters();
        service.setFilter('unique', 'or');
        for (const key of ['availabilityFrom', 'availabilityRarity']) {
            expectOptionAvailability(service.advOptions()[key]?.options ?? [], 'Unknown', true);
            service.setFilter(key, ['Unknown']);
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            expect(service.getMegaMekAvailabilityBadges(service.filteredUnits()[0])).toEqual([
                { source: 'Unknown', rarity: 'Unknown', score: -1 },
            ]);
        }
        service.resetFilters();
        service.setSearchText('from=Unknown');
        service.setFilter('unique', 'or');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
        service.resetFilters();
        service.setSearchText('unique=yes');
        service.setFilter('availabilityFrom', ['Unknown']);
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
    });

    it('requires the selected RAT source and rarity on the actual Unique membership', () => {
        const { service, dataService, optionsServiceStub } = createUniqueFixture();
        stubMegaMekAvailabilityRecords(dataService, [
            { n: 'Test Mek', e: { CLAN: { 27: [0, 5], 34: [65, 0] }, JIHAD: { 27: [65, 0] } } },
            { n: 'Test Tank', e: { JIHAD: { 34: [65, 0] } } },
        ]);
        for (const availabilitySource of ['mul', 'megamek'] as const) {
            optionsServiceStub.options.update(o => ({ ...o, availabilitySource }));
            service.setSearchText('unique=yes from=Requisition');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            service.setSearchText('unique=yes rarity=Common');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            service.setSearchText('unique=yes from=Salvage');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Mek']);
            service.setSearchText('unique=yes');
            service.setFilter('availabilityFrom', ['Requisition']);
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            service.resetFilters();
            service.setSearchText('from=Requisition');
            service.setFilter('unique', 'or');
            expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
            service.resetFilters();
        }
    });

    it('shows only RAT options available on a matching Unique membership', () => {
        const { service, dataService } = createUniqueFixture();
        stubMegaMekAvailabilityRecords(dataService, [
            { n: 'Test Mek', e: { CLAN: { 27: [0, 5], 34: [65, 0] } } },
            { n: 'Test Tank', e: { CLAN: { 34: [65, 0] } } },
        ]);
        service.setFilter('unique', 'or');
        const options = service.advOptions();
        expectOptionAvailability(options['availabilityFrom']?.options ?? [], 'Salvage', true);
        expectOptionAvailability(options['availabilityFrom']?.options ?? [], 'Requisition', false);
        expectOptionAvailability(options['availabilityRarity']?.options ?? [], 'Common', false);
        service.setSearchText('unique=yes from=Unknown era=Jihad');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
    });

    it('scopes manual Unique to typed availability filters', () => {
        const { service } = createUniqueFixture();
        service.setSearchText('faction=Mercenary era=Jihad');
        service.setFilter('unique', 'or');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
    });

    it('uses the MUL2 tag for a RAT entry only in its actual faction and era', () => {
        const { service, optionsServiceStub, dataService } = createUniqueFixture();
        stubMegaMekAvailabilityRecords(dataService, [
            { n: 'Test Mek', e: { CLAN: { 34: [70, 0] }, JIHAD: { 27: [70, 0] } } },
            { n: 'Test Tank', e: { JIHAD: { 34: [0, 30] } } },
        ]);
        optionsServiceStub.options.update(o => ({ ...o, availabilitySource: 'megamek' }));
        service.setFilter('unique', 'or');
        expect(service.filteredUnits().map(u => u.name)).toEqual(['Test Tank']);
    });

    it('resolves old search names through faction IDs without adding a dropdown option or loading MUL1', () => {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [{ id: 'IC', name: 'ilClan', years: { from: 3151, to: 9999 } }];
        bundle.units.units = [createTestUnit({ name: 'Wolf Mek', mul2id: 'A' }), createTestUnit({ name: 'Other', mul2id: 'B' })];
        bundle.factions.factions = [{
            id: 96, name: 'ilClan Wolf', group: 'IS Clan', img: '', eras: { IC: new Set(['A']) },
        }];
        const { dataService, service } = createService(bundle);
        service.setSearchText('faction="Star League (Clan Wolf)" era=ilClan');
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Wolf Mek']);
        expect(dataService.getFactions().map(f => f.name)).toEqual(['ilClan Wolf']);
        expect(TestBed.inject(LegacyMulCatalogService).getFactions()).toHaveSize(0);
        service.setSearchText('faction!="Star League (Clan Wolf)"');
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Other']);
    });

    it('switches search, dropdowns, force membership and RAT lookups between current and legacy MUL', async () => {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [{ id: 'CLAN', name: 'Clan Invasion', years: { from: 3050, to: 3061 } }];
        bundle.units.units = [
            createTestUnit({ name: 'Jenner', mul1id: 7796, mul2id: '4S7FZCDD8V' }),
            createTestUnit({ name: 'Awesome', mul1id: 174, mul2id: 'RH6GF7K36W' }),
            createTestUnit({ name: 'Extinct design', mul1id: 23, mul2id: null }),
            createTestUnit({ name: 'Modern design', mul1id: null, mul2id: 'NEW' }),
        ];
        bundle.factions.factions = [{
            id: 27, name: 'Draconis Combine', group: 'Inner Sphere', img: '', eras: { CLAN: new Set(['NEW']) },
        }, {
            id: 190, name: 'Jade Falcon Remnant', group: 'IS Clan', img: '', eras: { CLAN: new Set(['NEW']) },
        }];
        const { dataService, service, optionsServiceStub } = createService(bundle);
        const [jenner, awesome, extinct, modern] = dataService.getUnits();
        stubMegaMekAvailabilityRecords(dataService, [{ n: jenner.name, e: { CLAN: { 27: [25, 0] } } }]);
        const source = TestBed.inject(UnitAvailabilitySourceService);
        const queries = TestBed.inject(UnitSearchAvailabilityService);
        const scope = { eraNames: ['Clan Invasion'] };
        const bridge = { bridgeThroughMulMembership: true };
        const current = dataService.getMulAvailabilityIndex();
        expect(source.getMegaMekAvailabilityEntries(jenner, bridge)).toHaveSize(0);
        expect(dataService.getFactionById(MULFACTION_UNIQUE)?.name).toBe('Unique');
        expect(dataService.getFactionByName('Unique')).toBeUndefined();
        expect(dataService.getFactions().some(f => f.id === MULFACTION_UNIQUE)).toBeFalse();
        expect(queries.getIndexedUnitIds('faction', 'Draconis Combine', scope, false)).toEqual(new Set([modern.uuid]));

        const legacy = TestBed.inject(LegacyMulCatalogService);
        const response = await fetch('/online-assets/static/legacy-mul.json');
        legacy.commitPreparedCatalog(legacy.prepareBundledCatalog({ ...await response.json(), assetHash: 'test' }));
        optionsServiceStub.options.update(options => ({ ...options, availabilitySource: 'mul1' }));
        const index = dataService.getMulAvailabilityIndex();
        expect(dataService.getFactionByName('unique')?.id).toBe(MULFACTION_UNIQUE);
        expect(dataService.getFactionById(190)?.name).toBe('Jade Falcon Remnant');
        expect(dataService.getFactionById(190)?.eras).toEqual({});
        expect(dataService.getFactionByName('Jade Falcon Remnant')).toBeUndefined();
        expect(index.getFactionUnitUuids(190).size).toBe(0);
        expect(queries.unitIsUnique(jenner, { eraNames: ['Clan Invasion'], factionNames: ['Draconis Combine'] })).toBeTrue();
        expect(queries.unitIsUnique(awesome, scope)).toBeFalse();
        expect(index.getFactionEraUnitUuids(MULFACTION_NONE, 'CLAN')).toEqual(new Set([modern.uuid]));
        expect(index.getFactionEraUnitUuids(MULFACTION_EXTINCT, 'CLAN')).toContain(extinct.uuid);
        expect(index.getEraUnitUuids('CLAN')).not.toContain(extinct.uuid);
        expect(source.getMegaMekAvailabilityEntries(jenner, bridge)).toHaveSize(1);
        expect(queries.getIndexedUnitIds('faction', 'Draconis Combine', scope, false)).toEqual(new Set([jenner.uuid, awesome.uuid]));
        expect(queries.getIndexedUnitIds('era', 'Clan Invasion', { factionNames: ['Unique'] }, false)).toEqual(new Set([jenner.uuid]));
        const context = source.createForceAvailabilityContextForUnits([jenner, awesome], dataService.getEras());
        expect(context.source).toBe('mul1');
        expect(context.getFactionUnitIds(dataService.getFactionByName('Unique')!)).toEqual(new Set([jenner.uuid]));
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], 'Unique', true);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], 'Inner Sphere General', true);
        setFactionFilter(service, 'Unique');
        expect(service.filteredUnits().map(unit => unit.uuid)).toEqual([jenner.uuid]);
        service.resetFilters();
        service.setSearchText('faction="Inner Sphere General"');
        await flushAsyncWork();
        expect(service.filteredUnits().map(unit => unit.uuid)).toEqual([awesome.uuid]);
        service.resetFilters();

        optionsServiceStub.options.update(options => ({ ...options, availabilitySource: 'mul' }));
        expect(dataService.getMulAvailabilityIndex()).toBe(current);
        expect(queries.getIndexedFilterValues('faction')).not.toContain('Unique');
        expect(source.getMegaMekAvailabilityEntries(jenner, bridge)).toHaveSize(0);
        expect(queries.getIndexedUnitIds('faction', 'Draconis Combine', scope, false)).toEqual(new Set([modern.uuid]));
    });

    it('limits MegaMek faction dropdown availability by semantic formation targets', () => {
        const bundle = createFormationFactionBundle();
        const { dataService, service, optionsServiceStub, gameServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': { '1': [45, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '1': { '2': [45, 0] },
                },
            },
        ]);
        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        gameServiceStub.currentGameSystem.set(GameSystem.AS);

        service.setSearchText('formation=Anvil');

        expect(service.semanticFormationTargetId()).toBe('anvil-lance');
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FREE_WORLDS_LEAGUE_FACTION, true);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FEDERATED_SUNS_FACTION, false);
    });

    it('limits MUL era dropdown availability by exclusive formation targets', () => {
        const bundle = createFormationFactionBundle();
        bundle.eras.eras = [
            {
                id: '1',
                name: 'League Era',
                img: '',
                years: { from: 3000, to: 3050 },
            },
            {
                id: '2',
                name: 'Suns Era',
                img: '',
                years: { from: 3051, to: 3100 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: FREE_WORLDS_LEAGUE_FACTION,
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: FEDERATED_SUNS_FACTION,
                group: 'Inner Sphere',
                img: '',
                eras: { 2: new Set(['2']) },
            },
        ];
        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);

        service.setFormationTarget({ formationId: 'anvil-lance', existingUnits: [], gameSystem: GameSystem.AS });

        expectOptionAvailability(service.advOptions()['era']?.options ?? [], 'League Era', true);
        expectOptionAvailability(service.advOptions()['era']?.options ?? [], 'Suns Era', false);
    });

    it('limits MegaMek era dropdown availability by exclusive formation targets', () => {
        const bundle = createFormationFactionBundle();
        bundle.eras.eras = [
            {
                id: '1',
                name: 'League Era',
                img: '',
                years: { from: 3000, to: 3050 },
            },
            {
                id: '2',
                name: 'Suns Era',
                img: '',
                years: { from: 3051, to: 3100 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: FREE_WORLDS_LEAGUE_FACTION,
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: FEDERATED_SUNS_FACTION,
                group: 'Inner Sphere',
                img: '',
                eras: { 2: new Set(['2']) },
            },
        ];
        const { dataService, service, optionsServiceStub, gameServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': { '1': [45, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '2': { '2': [45, 0] },
                },
            },
        ]);
        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        gameServiceStub.currentGameSystem.set(GameSystem.AS);

        service.setFormationTarget({ formationId: 'anvil-lance', existingUnits: [], gameSystem: GameSystem.AS });

        expectOptionAvailability(service.advOptions()['era']?.options ?? [], 'League Era', true);
        expectOptionAvailability(service.advOptions()['era']?.options ?? [], 'Suns Era', false);
    });

    it('limits formation dropdown availability by manual and semantic faction filters', () => {
        const { service } = createService(createFormationFactionBundle());
        const expectFormationAvailability = (formationId: string, available: boolean) => {
            expect(service.getFormationTargetOptions(GameSystem.AS).find((option) => option.name === formationId))
                .toEqual(jasmine.objectContaining({ name: formationId, available }));
        };

        setFactionFilter(service, FEDERATED_SUNS_FACTION);

        expectFormationAvailability('assault-lance', true);
        expectFormationAvailability('rifle-lance', true);
        expectFormationAvailability('anvil-lance', false);

        setFactionFilter(service, FREE_WORLDS_LEAGUE_FACTION);

        expectFormationAvailability('assault-lance', true);
        expectFormationAvailability('anvil-lance', true);
        expectFormationAvailability('rifle-lance', false);

        const semanticService = createService(createFormationFactionBundle()).service;
        semanticService.setSearchText(`faction="${FEDERATED_SUNS_FACTION}"`);
        const expectSemanticFormationAvailability = (formationId: string, available: boolean) => {
            expect(semanticService.getFormationTargetOptions(GameSystem.AS).find((option) => option.name === formationId))
                .toEqual(jasmine.objectContaining({ name: formationId, available }));
        };

        expectSemanticFormationAvailability('rifle-lance', true);
        expectSemanticFormationAvailability('anvil-lance', false);
    });

    it('limits Clan-only formation availability to Clan faction filters', () => {
        const { service } = createService(createFormationFactionBundle());
        const expectFormationAvailability = (formationId: string, available: boolean) => {
            expect(service.getFormationTargetOptions(GameSystem.AS).find((option) => option.name === formationId))
                .toEqual(jasmine.objectContaining({ name: formationId, available }));
        };

        setFactionFilter(service, FEDERATED_SUNS_FACTION);

        expectFormationAvailability('phalanx-star', false);
        expectFormationAvailability('strategic-command-star', false);

        setFactionFilter(service, CLAN_WOLF_FACTION);

        expectFormationAvailability('phalanx-star', true);
        expectFormationAvailability('strategic-command-star', true);

        setFactionFilter(service, RASALHAGUE_DOMINION_FACTION);

        expectFormationAvailability('phalanx-star', true);
        expectFormationAvailability('strategic-command-star', true);
    });

    it('limits faction dropdown availability by Clan-only formation targets', () => {
        const { service, gameServiceStub } = createService(createFormationFactionBundle());
        gameServiceStub.currentGameSystem.set(GameSystem.AS);

        service.setFormationTarget({ formationId: 'phalanx-star', existingUnits: [], gameSystem: GameSystem.AS });

        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], FEDERATED_SUNS_FACTION, false);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], CLAN_WOLF_FACTION, true);
        expectOptionAvailability(service.advOptions()['faction']?.options ?? [], RASALHAGUE_DOMINION_FACTION, true);
    });

    it('sorts formation target options alphabetically and resolves loose semantic names', () => {
        const { service, gameServiceStub } = createService(createStandaloneBundle());
        gameServiceStub.currentGameSystem.set(GameSystem.AS);

        const formationTargetOptions = service.getFormationTargetOptions(GameSystem.AS);
        const displayNames = formationTargetOptions
            .slice(1)
            .map((option) => option.displayName ?? option.name);

        expect(displayNames).toEqual([...displayNames].sort((left, right) => left.localeCompare(right)));
        expect(formationTargetOptions.find((option) => option.name === 'fire-support-lance')?.displayName)
            .toBe('Fire Support');
        expect(formationTargetOptions.find((option) => option.name === 'fire-support-squadron')?.displayName)
            .toBe('Fire Support [Aero]');
        expect(formationTargetOptions.find((option) => option.name === 'interceptor-squadron')?.displayName)
            .toBe('Interceptor [Aero]');

        service.setSearchText('formation=vehicle-command');

        expect(service.semanticFormationTargetId()).toBe('vehicle-command-lance');
    });

    it('ignores the active formation target for force-generator eligibility', () => {
        const bundle = createStandaloneBundle();
        const { service } = createService(bundle);
        const existingForceUnit = createFormationExistingForceUnit(bundle.units.units[0]);

        service.setFormationTarget({
            formationId: 'order-lance',
            existingUnits: [existingForceUnit],
            gameSystem: GameSystem.AS,
        });
        service.searchText.set('Test');
        service.filteredUnits();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
        expect(service.forceGeneratorEligibleUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('distinguishes force packs by subtype when chassis and type match', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the force pack subtype test.');
            return;
        }

        const FORCE_PACK_NAME = 'Third Star League Battle Group';
        const bundle = buildSmallBundle(benchmarkBundle);
        const [battleMekPeacekeeper, industrialPeacekeeper] = bundle.units.units;

        battleMekPeacekeeper.uuid = getForcePacks().find(pack => pack.name === FORCE_PACK_NAME)!.units[0].uuid;
        battleMekPeacekeeper.name = 'BMPeacekeeper_PKP1A';
        battleMekPeacekeeper.chassis = 'Peacekeeper';
        battleMekPeacekeeper.model = 'PKP-1A';
        battleMekPeacekeeper.type = 'Mek';
        battleMekPeacekeeper.subtype = 'BattleMek';
        battleMekPeacekeeper.as = { ...battleMekPeacekeeper.as, TP: 'BM' };

        industrialPeacekeeper.name = 'Peacekeeper_Industrial_Test';
        industrialPeacekeeper.chassis = 'Peacekeeper';
        industrialPeacekeeper.model = 'Industrial';
        industrialPeacekeeper.type = 'Mek';
        industrialPeacekeeper.subtype = 'Industrial Mek';
        industrialPeacekeeper.as = { ...industrialPeacekeeper.as, TP: 'IM' };

        const { dataService, service } = createService(bundle);

        expect(dataService.getForcePacksForUnit(battleMekPeacekeeper)).toContain(FORCE_PACK_NAME);
        expect(dataService.getForcePacksForUnit(industrialPeacekeeper)).not.toContain(FORCE_PACK_NAME);
        expect(dataService.unitBelongsToForcePack(industrialPeacekeeper, FORCE_PACK_NAME)).toBeFalse();

        service.setFilter('subtype', ['Industrial Mek']);

        const forcePackOptions = service.advOptions()['forcePack']?.options ?? [];
        const namedForcePackOptions = forcePackOptions.filter(option => typeof option !== 'number');
        const thirdStarLeagueOption = namedForcePackOptions.find(option => option.name === FORCE_PACK_NAME);

        expect(thirdStarLeagueOption).toEqual(jasmine.objectContaining({ name: FORCE_PACK_NAME, available: false }));

        service.setFilter('forcePack', [FORCE_PACK_NAME]);

        expect(service.filteredUnits()).toEqual([]);
    });

    it('keeps bounded dropdown options stable and marks out-of-context entries unavailable', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('type', ['Mek']);

        const subtypeOptions = service.advOptions()['subtype']?.options ?? [];
        const namedSubtypeOptions = subtypeOptions.filter(option => typeof option !== 'number');
        const battleMechOption = namedSubtypeOptions.find(option => option.name === 'BattleMek');
        const combatVehicleOption = namedSubtypeOptions.find(option => option.name === 'Combat Vehicle');

        expect(namedSubtypeOptions.length).toBe(2);
        expect(battleMechOption).toEqual(jasmine.objectContaining({ name: 'BattleMek', available: true }));
        expect(combatVehicleOption).toEqual(jasmine.objectContaining({ name: 'Combat Vehicle', available: false }));
    });

    it('keeps array-backed bounded dropdown options stable and marks out-of-context entries unavailable', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('type', ['Mek']);

        const sourceOptions = service.advOptions()['source']?.options ?? [];
        const namedSourceOptions = sourceOptions.filter(option => typeof option !== 'number');
        const availableSource = namedSourceOptions.find(option => option.name === 'SRC-A');
        const unavailableSource = namedSourceOptions.find(option => option.name === 'SRC-B');

        expect(namedSourceOptions.length).toBe(2);
        expect(availableSource).toEqual(jasmine.objectContaining({ name: 'SRC-A', available: true }));
        expect(unavailableSource).toEqual(jasmine.objectContaining({ name: 'SRC-B', available: false }));
    });

    it('filters MegaMek faction dropdown availability by the selected era instead of MUL indexes', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the MegaMek faction availability test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Age of War',
                img: '',
                years: {
                    from: 2005,
                    to: 2570,
                },
            },
            {
                id: '2',
                name: 'Succession Wars',
                img: '',
                years: {
                    from: 2781,
                    to: 3049,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Federated Suns',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    2: new Set(['2']),
                },
            },
            {
                id: 3,
                name: 'Lyran Commonwealth',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    2: new Set(['2']),
                },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                // t: bundle.units.units[0].type,
                // c: bundle.units.units[0].chassis,
                // m: bundle.units.units[0].model,
                e: {
                    '1': { '1': [45, 0] },
                    '2': { '1': [35, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                // t: bundle.units.units[1].type,
                // c: bundle.units.units[1].chassis,
                // m: bundle.units.units[1].model,
                e: {
                    '1': { '2': [35, 0] },
                    '2': { '2': [55, 0] },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('era', ['Age of War']);

        const factionOptions = service.advOptions()['faction']?.options ?? [];
        const namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.find((option) => option.name === 'Draconis Combine')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Federated Suns')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Lyran Commonwealth')).toEqual(jasmine.objectContaining({ available: false }));
    });

    it('filters MegaMek era dropdown availability by the selected faction instead of MUL indexes', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the MegaMek era availability test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Age of War',
                img: '',
                years: {
                    from: 2005,
                    to: 2570,
                },
            },
            {
                id: '2',
                name: 'Succession Wars',
                img: '',
                years: {
                    from: 2781,
                    to: 3049,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Federated Suns',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    2: new Set(['2']),
                },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                // t: bundle.units.units[0].type,
                // c: bundle.units.units[0].chassis,
                // m: bundle.units.units[0].model,
                e: {
                    '1': { '1': [45, 0] },
                    '2': { '1': [35, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                // t: bundle.units.units[1].type,
                // c: bundle.units.units[1].chassis,
                // m: bundle.units.units[1].model,
                e: {
                    '1': { '2': [35, 0] },
                    '2': { '2': [55, 0] },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('faction', {
            'Federated Suns': {
                name: 'Federated Suns',
                state: 'or',
                count: 1,
            },
        });

        const eraOptions = service.advOptions()['era']?.options ?? [];
        const namedEraOptions = eraOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedEraOptions.find((option) => option.name === 'Age of War')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedEraOptions.find((option) => option.name === 'Succession Wars')).toEqual(jasmine.objectContaining({ available: true }));
    });

    it('filters MUL era dropdown availability by the selected faction membership', () => {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: {
                    from: 3049,
                    to: 3061,
                },
            },
            {
                id: '2',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Jade Falcon',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: {
                    2: new Set(['1']),
                },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('faction', {
            'Clan Jade Falcon': {
                name: 'Clan Jade Falcon',
                state: 'or',
                count: 1,
            },
        });

        const eraOptions = service.advOptions()['era']?.options ?? [];
        const namedEraOptions = eraOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedEraOptions.find((option) => option.name === 'Clan Invasion')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedEraOptions.find((option) => option.name === 'ilClan')).toEqual(jasmine.objectContaining({ available: false }));
    });

    it('filters MUL faction dropdown availability by multistate era membership', () => {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: {
                    from: 3049,
                    to: 3061,
                },
            },
            {
                id: '2',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Jade Falcon',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['2']),
                    2: new Set(['2']),
                },
            },
            {
                id: 3,
                name: 'Clan Sea Fox',
                group: 'IS Clan',
                img: '',
                eras: {
                    2: new Set(['1']),
                },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('era', {
            'Clan Invasion': {
                name: 'Clan Invasion',
                state: 'and',
                count: 1,
            },
            ilClan: {
                name: 'ilClan',
                state: 'and',
                count: 1,
            },
        });

        const factionOptions = service.advOptions()['faction']?.options ?? [];
        const namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.find((option) => option.name === 'Clan Jade Falcon')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedFactionOptions.find((option) => option.name === 'Clan Wolf')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Clan Sea Fox')).toEqual(jasmine.objectContaining({ available: false }));
    });

    it('scopes MegaMek faction dropdown availability by Available From and Rarity selections', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the MegaMek availability scope test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'Ymir BWP-2B';
        bundle.units.units[0].chassis = 'Ymir';
        bundle.units.units[0].model = 'BWP-2B';
        bundle.units.units[1].name = 'Other Unit';
        bundle.units.units[1].chassis = 'Other';
        bundle.units.units[1].model = 'OTHER-1';
        bundle.eras.eras = [{
            id: '9',
            name: 'Age of War',
            img: '',
            years: {
                from: 2005,
                to: 2570,
            },
        }];
        bundle.factions.factions = [27, 30, 34, 38, 42, 60, 87].map((id) => ({
            id,
            name: `Faction ${id}`,
            group: 'Other',
            img: '',
            eras: {
                9: new Set(['1']),
            },
        }));

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                // t: 'Mek',
                // c: 'Ymir',
                // m: 'BWP-2B',
                e: {
                    '9': {
                        '27': [0, 5],
                        '30': [0, 5],
                        '34': [0, 5],
                        '38': [0, 5],
                        '42': [0, 5],
                        '60': [61, 0],
                        '87': [0, 5],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('era', ['Age of War']);
        service.searchText.set('BWP-2B');
        service.setFilter('availabilityFrom', ['Requisition']);

        let factionOptions = service.advOptions()['faction']?.options ?? [];
        let namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Faction 60']);

        service.setFilter('availabilityFrom', ['Salvage']);

        factionOptions = service.advOptions()['faction']?.options ?? [];
        namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual([
            'Faction 27',
            'Faction 30',
            'Faction 34',
            'Faction 38',
            'Faction 42',
            'Faction 87',
        ]);

        service.unsetFilter('availabilityFrom');
        service.setFilter('availabilityRarity', ['Common']);

        factionOptions = service.advOptions()['faction']?.options ?? [];
        namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Faction 60']);

        service.setFilter('availabilityRarity', ['Very Rare']);

        factionOptions = service.advOptions()['faction']?.options ?? [];
        namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual([
            'Faction 27',
            'Faction 30',
            'Faction 34',
            'Faction 38',
            'Faction 42',
            'Faction 87',
        ]);
    });

    it('scopes MegaMek Available From dropdown availability by the selected rarity', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Ymir BWP-2B';
        bundle.units.units[0].chassis = 'Ymir';
        bundle.units.units[0].model = 'BWP-2B';
        bundle.units.units[1].name = 'Other Unit';
        bundle.units.units[1].chassis = 'Other';
        bundle.units.units[1].model = 'OTHER-1';
        bundle.eras.eras = [{
            id: '9',
            name: 'Age of War',
            img: '',
            years: {
                from: 2005,
                to: 2570,
            },
        }];
        bundle.factions.factions = [{
            id: 30,
            name: 'Draconis Combine',
            group: 'Inner Sphere',
            img: '',
            eras: {
                9: new Set(['1']),
            },
        }];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '9': {
                        '30': [61, 5],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('era', ['Age of War']);
        service.setFilter('faction', {
            'Draconis Combine': {
                name: 'Draconis Combine',
                state: 'or',
                count: 1,
            },
        });
        service.setFilter('availabilityRarity', ['Common']);

        let availabilityFromOptions = service.advOptions()['availabilityFrom']?.options ?? [];
        let namedAvailabilityFromOptions = availabilityFromOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Requisition')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Salvage')).toEqual(jasmine.objectContaining({ available: false }));

        service.setFilter('availabilityRarity', ['Very Rare']);

        availabilityFromOptions = service.advOptions()['availabilityFrom']?.options ?? [];
        namedAvailabilityFromOptions = availabilityFromOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Requisition')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Salvage')).toEqual(jasmine.objectContaining({ available: true }));
    });

    it('scopes MegaMek rarity dropdown availability by all scoped availability options when the feature flag is enabled', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.units.units[1].name = 'Other Unit';
        bundle.units.units[1].chassis = 'Other';
        bundle.units.units[1].model = 'OTHER-1';
        bundle.eras.eras = [
            {
                id: '3131',
                name: 'Dark Age',
                img: '',
                years: {
                    from: 3131,
                    to: 3150,
                },
            },
            {
                id: '3151',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3131: new Set(['1']),
                    3151: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3131': {
                        '1': [15, 15],
                    },
                    '3151': {
                        '1': [15, 15],
                        '2': [65, 0],
                    },
                },
            },
        ]);

        const rasalhagueDominion = {
            'Rasalhague Dominion': {
                name: 'Rasalhague Dominion',
                state: 'or',
                count: 1,
            },
        };

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.searchText.set('BattleMaster');
        service.setFilter('era', ['ilClan']);

        let rarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        let namedRarityOptions = rarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedRarityOptions.find((option) => option.name === 'Common')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedRarityOptions.find((option) => option.name === 'Very Rare')).toEqual(jasmine.objectContaining({ available: true }));

        service.setFilter('availabilityFrom', ['Salvage']);

        rarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        namedRarityOptions = rarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedRarityOptions.find((option) => option.name === 'Common')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedRarityOptions.find((option) => option.name === 'Very Rare')).toEqual(jasmine.objectContaining({ available: true }));

        service.setFilter('availabilityFrom', ['Requisition']);

        rarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        namedRarityOptions = rarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedRarityOptions.find((option) => option.name === 'Common')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedRarityOptions.find((option) => option.name === 'Very Rare')).toEqual(jasmine.objectContaining({ available: true }));

        service.setFilter('faction', rasalhagueDominion);

        rarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        namedRarityOptions = rarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedRarityOptions.find((option) => option.name === 'Common')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedRarityOptions.find((option) => option.name === 'Very Rare')).toEqual(jasmine.objectContaining({ available: true }));
    });

    it('filters MegaMek units by any scoped availability option that matches the current filters', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.units.units[1].name = 'Other Unit';
        bundle.units.units[1].chassis = 'Other';
        bundle.units.units[1].model = 'OTHER-1';
        bundle.eras.eras = [
            {
                id: '3131',
                name: 'Dark Age',
                img: '',
                years: {
                    from: 3131,
                    to: 3150,
                },
            },
            {
                id: '3151',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3131: new Set(['1']),
                    3151: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3131': {
                        '1': [15, 15],
                    },
                    '3151': {
                        '1': [15, 15],
                        '2': [65, 0],
                    },
                },
            },
        ]);

        const rasalhagueDominion = {
            'Rasalhague Dominion': {
                name: 'Rasalhague Dominion',
                state: 'or',
                count: 1,
            },
        };

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.searchText.set('BattleMaster');
        service.setFilter('era', ['ilClan']);
        service.setFilter('availabilityRarity', ['Common']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('availabilityRarity', ['Very Rare']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('availabilityFrom', ['Salvage']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('availabilityFrom', ['Requisition']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('faction', rasalhagueDominion);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('era', ['Dark Age']);
        service.unsetFilter('faction');
        service.unsetFilter('availabilityFrom');
        service.setFilter('availabilityRarity', ['Common']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual([]);

        service.setFilter('availabilityRarity', ['Very Rare']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);
    });

    it('localizes displayed MegaMek badges by era, faction, and source filters', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.eras.eras = [
            {
                id: '3131',
                name: 'Dark Age',
                img: '',
                years: {
                    from: 3131,
                    to: 3150,
                },
            },
            {
                id: '3151',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3131: new Set(['1']),
                    3151: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3131': {
                        '1': [15, 15],
                    },
                    '3151': {
                        '1': [15, 15],
                        '2': [65, 0],
                    },
                },
            },
        ]);

        const rasalhagueDominion = {
            'Rasalhague Dominion': {
                name: 'Rasalhague Dominion',
                state: 'or',
                count: 1,
            },
        };

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        service.setFilter('era', ['Dark Age']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 15, rarity: 'Very Rare' },
            { source: 'Salvage', score: 15, rarity: 'Very Rare' },
        ]);

        service.setFilter('era', ['ilClan']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 65, rarity: 'Common' },
            { source: 'Salvage', score: 15, rarity: 'Very Rare' },
        ]);

        service.setFilter('availabilityFrom', ['Requisition']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 65, rarity: 'Common' },
        ]);

        service.setFilter('faction', rasalhagueDominion);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 15, rarity: 'Very Rare' },
        ]);
    });

    it('bridges MUL availability badges and rarity filters through MUL faction membership', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.units.units[1].name = 'Other Unit';
        bundle.units.units[1].chassis = 'Other';
        bundle.units.units[1].model = 'OTHER-1';
        bundle.eras.eras = [
            {
                id: '3131',
                name: 'Dark Age',
                img: '',
                years: {
                    from: 3131,
                    to: 3150,
                },
            },
            {
                id: '3151',
                name: 'ilClan',
                img: '',
                years: {
                    from: 3151,
                    to: 9999,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 40,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3131: new Set(['1']),
                    3151: new Set(['1']),
                },
            },
            {
                id: 82,
                name: 'Clan Sea Fox',
                group: 'IS Clan',
                img: '',
                eras: {
                    3131: new Set(['1']),
                },
            },
            {
                id: 100,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3131': {
                        '40': [15, 0],
                        '82': [0, 5],
                        '100': [65, 0],
                    },
                    '3151': {
                        '40': [15, 0],
                        '100': [65, 0],
                    },
                },
            },
        ]);

        service.searchText.set('BattleMaster');
        service.setFilter('era', ['Dark Age']);

        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 15, rarity: 'Very Rare' },
            { source: 'Salvage', score: 5, rarity: 'Very Rare' },
        ]);

        let rarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        let namedRarityOptions = rarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedRarityOptions.find((option) => option.name === 'Common')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedRarityOptions.find((option) => option.name === 'Very Rare')).toEqual(jasmine.objectContaining({ available: true }));

        service.setFilter('availabilityRarity', ['Common']);
        expect(service.filteredUnits().map((unit) => unit.name)).toEqual([]);

        service.setFilter('availabilityRarity', ['Very Rare']);
        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);

        service.setFilter('era', ['ilClan']);
        service.setFilter('availabilityRarity', ['Common']);

        let factionOptions = service.advOptions()['faction']?.options ?? [];
        let namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.find((option) => option.name === 'Clan Protectorate')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Rasalhague Dominion')).toEqual(jasmine.objectContaining({ available: false }));

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);
    });

    it('surfaces Unknown MUL availability options for factions without MegaMek data', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.eras.eras = [{
            id: '3151',
            name: 'ilClan',
            img: '',
            years: {
                from: 3151,
                to: 9999,
            },
        }];
        bundle.factions.factions = [
            {
                id: 40,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
            {
                id: 100,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
            {
                id: 120,
                name: 'Raven Alliance',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3151': {
                        '40': [15, 0],
                        '100': [65, 0],
                    },
                },
            },
        ]);

        service.searchText.set('BattleMaster');
        service.setFilter('era', ['ilClan']);

        let availabilityFromOptions = service.advOptions()['availabilityFrom']?.options ?? [];
        let namedAvailabilityFromOptions = availabilityFromOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Unknown')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedAvailabilityFromOptions.find((option) => option.name === 'Requisition')).toEqual(jasmine.objectContaining({ available: true }));
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 65, rarity: 'Common' },
        ]);

        service.setFilter('availabilityFrom', ['Unknown']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: MEGAMEK_AVAILABILITY_UNKNOWN, score: -1, rarity: MEGAMEK_AVAILABILITY_UNKNOWN },
        ]);

        let factionOptions = service.advOptions()['faction']?.options ?? [];
        let namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedFactionOptions.find((option) => option.name === 'Raven Alliance')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Rasalhague Dominion')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedFactionOptions.find((option) => option.name === 'Clan Protectorate')).toEqual(jasmine.objectContaining({ available: false }));

        let availabilityRarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        let namedAvailabilityRarityOptions = availabilityRarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedAvailabilityRarityOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Unknown']);

        service.unsetFilter('availabilityFrom');
        service.setFilter('availabilityRarity', ['Unknown']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: MEGAMEK_AVAILABILITY_UNKNOWN, score: -1, rarity: MEGAMEK_AVAILABILITY_UNKNOWN },
        ]);

        factionOptions = service.advOptions()['faction']?.options ?? [];
        namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedFactionOptions.find((option) => option.name === 'Raven Alliance')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Rasalhague Dominion')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedFactionOptions.find((option) => option.name === 'Clan Protectorate')).toEqual(jasmine.objectContaining({ available: false }));

        availabilityFromOptions = service.advOptions()['availabilityFrom']?.options ?? [];
        namedAvailabilityFromOptions = availabilityFromOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedAvailabilityFromOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Unknown']);

        service.unsetFilter('availabilityRarity');

        service.setFilter('faction', {
            'Raven Alliance': {
                name: 'Raven Alliance',
                state: 'or',
                count: 1,
            },
        });

        availabilityFromOptions = service.advOptions()['availabilityFrom']?.options ?? [];
        namedAvailabilityFromOptions = availabilityFromOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedAvailabilityFromOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Unknown']);

        availabilityRarityOptions = service.advOptions()['availabilityRarity']?.options ?? [];
        namedAvailabilityRarityOptions = availabilityRarityOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(namedAvailabilityRarityOptions.filter((option) => option.available !== false).map((option) => option.name)).toEqual(['Unknown']);

        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: MEGAMEK_AVAILABILITY_UNKNOWN, score: -1, rarity: MEGAMEK_AVAILABILITY_UNKNOWN },
        ]);

        service.setFilter('availabilityRarity', ['Unknown']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);
    });

    it('uses the selected positive rarity scope for MUL badge and sort resolution', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'BattleMaster C3';
        bundle.units.units[0].chassis = 'BattleMaster';
        bundle.units.units[0].model = 'C3';
        bundle.eras.eras = [{
            id: '3151',
            name: 'ilClan',
            img: '',
            years: {
                from: 3151,
                to: 9999,
            },
        }];
        bundle.factions.factions = [
            {
                id: 40,
                name: 'Rasalhague Dominion',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
            {
                id: 100,
                name: 'Clan Protectorate',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
            {
                id: 120,
                name: 'Raven Alliance',
                group: 'IS Clan',
                img: '',
                eras: {
                    3151: new Set(['1']),
                },
            },
        ];

        const { dataService, service } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'BattleMaster C3',
                e: {
                    '3151': {
                        '40': [15, 5],
                        '100': [65, 5],
                    },
                },
            },
        ]);

        service.searchText.set('BattleMaster');
        service.setFilter('era', ['ilClan']);
        service.setFilter('availabilityFrom', ['Requisition']);
        service.setFilter('availabilityRarity', ['Very Rare']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['BattleMaster C3']);
        expect(service.getMegaMekAvailabilityBadges(bundle.units.units[0])).toEqual([
            { source: 'Requisition', score: 15, rarity: 'Very Rare' },
        ]);
        expect(service.getMegaMekRaritySortScore(bundle.units.units[0])).toBe(15);
    });

    it('keeps units without MegaMek availability data visible by default but excludes them when an availability filter is applied', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the MegaMek no-data availability test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'Available Unit';
        bundle.units.units[0].chassis = 'Available Unit';
        bundle.units.units[0].model = 'AVL-1';
        bundle.units.units[1].name = 'Missing Data Unit';
        bundle.units.units[1].mul2id = bundle.units.units[0].mul2id;
        bundle.units.units[1].chassis = 'Missing Data Unit';
        bundle.units.units[1].model = 'MIS-1';
        bundle.eras.eras = [{
            id: '9',
            name: 'Age of War',
            img: '',
            years: {
                from: 2005,
                to: 2570,
            },
        }];
        bundle.factions.factions = [{
            id: 60,
            name: 'Faction 60',
            group: 'Other',
            img: '',
            eras: {
                9: new Set(['1', '2']),
            },
        }];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                // t: bundle.units.units[0].type,
                // c: bundle.units.units[0].chassis,
                // m: bundle.units.units[0].model,
                e: {
                    '9': {
                        '60': [61, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Available Unit', 'Missing Data Unit']);

        service.setFilter('era', ['Age of War']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Available Unit']);

        service.resetFilters();

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Available Unit', 'Missing Data Unit']);
    });

    it('filters MegaMek units by Available From from the UI', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Requisition Unit';
        bundle.units.units[0].chassis = 'Requisition Unit';
        bundle.units.units[0].model = 'PROD-1';
        bundle.units.units[1].name = 'Salvage Unit';
        bundle.units.units[1].chassis = 'Salvage Unit';
        bundle.units.units[1].model = 'SALV-1';
        bundle.factions.factions[0].eras[1] = new Set(['1', '2']);

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'Requisition Unit',
                e: {
                    '1': {
                        '1': [45, 0],
                    },
                },
            },
            {
                n: 'Salvage Unit',
                e: {
                    '1': {
                        '1': [0, 25],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        service.setFilter('availabilityFrom', ['Requisition']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Requisition Unit']);

        service.setFilter('availabilityFrom', ['Salvage']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Salvage Unit']);
    });

    it('filters MegaMek units by semantic rarity queries', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Very Rare Unit';
        bundle.units.units[0].chassis = 'Very Rare Unit';
        bundle.units.units[0].model = 'VR-1';
        bundle.units.units[1].name = 'Common Unit';
        bundle.units.units[1].chassis = 'Common Unit';
        bundle.units.units[1].model = 'COM-1';
        bundle.factions.factions[0].eras[1] = new Set(['1', '2']);

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'Very Rare Unit',
                e: {
                    '1': {
                        '1': [5, 0],
                    },
                },
            },
            {
                n: 'Common Unit',
                e: {
                    '1': {
                        '1': [65, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        service.searchText.set('rarity="very rare"');

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Very Rare Unit']);
    });

    it('filters MegaMek units by Unknown rarity from the UI', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Known Unit';
        bundle.units.units[0].chassis = 'Known Unit';
        bundle.units.units[0].model = 'KNO-1';
        bundle.units.units[1].name = 'Unknown Unit';
        bundle.units.units[1].chassis = 'Unknown Unit';
        bundle.units.units[1].model = 'UNK-1';
        bundle.factions.factions[0].eras[1] = new Set(['1', '2']);

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: 'Known Unit',
                e: {
                    '1': {
                        '1': [85, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        service.setFilter('availabilityRarity', ['Unknown']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Unknown Unit']);
    });

    it('sorts by MegaMek rarity even when MUL availability is selected', () => {
        const bundle = createStandaloneBundle();
        const lowUnit = bundle.units.units[0];
        const highUnit = bundle.units.units[1];
        const unknownUnit = createTestUnit({
            mul2id: '3',
            name: 'Unknown Unit',
            chassis: 'Unknown Unit',
            model: 'UNK-1',
        });

        lowUnit.name = 'Low Unit';
        lowUnit.chassis = 'Low Unit';
        lowUnit.model = 'LOW-1';
        highUnit.name = 'High Unit';
        highUnit.chassis = 'High Unit';
        highUnit.model = 'HIGH-1';
        bundle.units.units.push(unknownUnit);
        bundle.factions.factions[0].eras[1] = new Set(['1', '2', '3']);

        const { dataService, service } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: lowUnit.name,
                e: {
                    '1': {
                        '1': [25, 0],
                    },
                },
            },
            {
                n: highUnit.name,
                e: {
                    '1': {
                        '1': [45, 5],
                    },
                },
            },
        ]);

        service.setSortOrder(MEGAMEK_RARITY_PRODUCTION_SORT_KEY);
        service.setSortDirection('desc');

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['High Unit', 'Low Unit', 'Unknown Unit']);
    });

    it('matches MegaMek Age of War results when the era is expressed as semantic text', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Aquarius Escort';
        bundle.units.units[0].chassis = 'Aquarius Escort';
        bundle.units.units[0].model = '';
        bundle.units.units[0].type = 'Aero';
        bundle.units.units[0].subtype = 'Spheroid Small Craft';
        bundle.units.units[0].year = 3050;
        bundle.units.units[0].as = {
            ...bundle.units.units[0].as,
            TP: 'SC',
        };
        bundle.units.units[1].name = 'Later Unit';
        bundle.units.units[1].chassis = 'Later Unit';
        bundle.units.units[1].model = 'L-1';
        bundle.units.units[1].year = 3050;
        bundle.eras.eras = [{
            id: '9',
            name: 'Age of War',
            img: '',
            years: {
                from: 2005,
                to: 2570,
            },
        }];
        bundle.factions.factions = [{
            id: 30,
            name: 'Draconis Combine',
            group: 'Inner Sphere',
            img: '',
            eras: {
                9: new Set(['1', '2']),
            },
        }];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '9': {
                        '30': [67, 0],
                    },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '10': {
                        '30': [67, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.searchText.set('era="Age of War"');

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Aquarius Escort']);
    });

    it('uses direct MegaMek membership checks for scoped era membership queries', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Combine Scout';
        bundle.units.units[0].chassis = 'Combine Scout';
        bundle.units.units[0].model = 'CS-1';
        bundle.units.units[1].name = 'Suns Raider';
        bundle.units.units[1].chassis = 'Suns Raider';
        bundle.units.units[1].model = 'SR-1';
        bundle.eras.eras = [{
            id: '1',
            name: 'Age of War',
            img: '',
            years: {
                from: 2005,
                to: 2570,
            },
        }];
        bundle.factions.factions = [
            {
                id: 30,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                },
            },
            {
                id: 31,
                name: 'Federated Suns',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['2']),
                },
            },
        ];

        const { dataService, optionsServiceStub } = createService(bundle);
        const unitAvailabilitySource = TestBed.inject(UnitAvailabilitySourceService);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': {
                        '30': [55, 0],
                    },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '1': {
                        '31': [45, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        const directMembershipSpy = spyOn(unitAvailabilitySource, 'unitMatchesMegaMekMembership').and.callThrough();
        const scopedSetSpy = spyOn(unitAvailabilitySource, 'getMegaMekMembershipUnitIds').and.callThrough();

        expect(TestBed.inject(UnitSearchAvailabilityService).unitBelongsToEra(bundle.units.units[0], 'Age of War', { factionNames: ['Draconis Combine'] })).toBeTrue();
        expect(TestBed.inject(UnitSearchAvailabilityService).unitBelongsToEra(bundle.units.units[0], 'Age of War', { factionNames: ['Federated Suns'] })).toBeFalse();
        expect(TestBed.inject(UnitSearchAvailabilityService).unitBelongsToEra(bundle.units.units[1], 'Age of War', { factionNames: ['Federated Suns'] })).toBeTrue();
        expect(directMembershipSpy).toHaveBeenCalledTimes(3);
        expect(scopedSetSpy).not.toHaveBeenCalled();
    });

    it('returns scoped MegaMek indexed unit ids for semantic era and faction lookups', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Combine Scout';
        bundle.units.units[0].chassis = 'Combine Scout';
        bundle.units.units[0].model = 'CS-1';
        bundle.units.units[1].name = 'Suns Raider';
        bundle.units.units[1].chassis = 'Suns Raider';
        bundle.units.units[1].model = 'SR-1';
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Age of War',
                img: '',
                years: {
                    from: 2005,
                    to: 2570,
                },
            },
            {
                id: '2',
                name: 'Succession Wars',
                img: '',
                years: {
                    from: 2781,
                    to: 3049,
                },
            },
        ];
        bundle.factions.factions = [
            {
                id: 30,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['1']),
                },
            },
            {
                id: 31,
                name: 'Federated Suns',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['2']),
                    2: new Set(['2']),
                },
            },
        ];

        const { dataService, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': {
                        '30': [55, 0],
                    },
                    '2': {
                        '30': [45, 0],
                    },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '1': {
                        '31': [35, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        expect(Array.from(TestBed.inject(UnitSearchAvailabilityService).getIndexedUnitIds('era', 'Age of War', {
            factionNames: ['Draconis Combine'],
        }, false) ?? [])).toEqual([bundle.units.units[0].uuid]);
        expect(Array.from(TestBed.inject(UnitSearchAvailabilityService).getIndexedUnitIds('era', 'Age of War', {
            factionNames: ['Federated Suns'],
        }, false) ?? [])).toEqual([bundle.units.units[1].uuid]);
        expect(Array.from(TestBed.inject(UnitSearchAvailabilityService).getIndexedUnitIds('faction', 'Draconis Combine', {
            eraNames: ['Age of War'],
        }, false) ?? [])).toEqual([bundle.units.units[0].uuid]);
        expect(Array.from(TestBed.inject(UnitSearchAvailabilityService).getIndexedUnitIds('faction', 'Federated Suns', {
            eraNames: ['Succession Wars'],
        }, false) ?? [])).toEqual([]);
    });

    it('marks the MegaMek Extinct faction as available when extinct units exist', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Boomerang';
        bundle.units.units[0].chassis = 'Boomerang';
        bundle.units.units[0].model = 'BMR-1';
        bundle.units.units[1].name = 'Ghost';
        bundle.units.units[1].chassis = 'Ghost';
        bundle.units.units[1].model = 'GST-1';
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Age of War',
                img: '',
                years: { from: 2005, to: 2570 },
            },
            {
                id: '2',
                name: 'Star League',
                img: '',
                years: { from: 2571, to: 2780 },
            },
            {
                id: '3',
                name: 'Early Succession War',
                img: '',
                years: { from: 2781, to: 2900 },
            },
            {
                id: '4',
                name: 'Late Succession War - LosTech',
                img: '',
                years: { from: 2901, to: 3049 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 30,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['1']),
                    4: new Set(['1']),
                },
            },
            {
                id: MULFACTION_EXTINCT,
                name: 'Extinct',
                group: 'Other',
                img: '',
                eras: {},
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': { '30': [55, 0] },
                    '2': { '30': [45, 0] },
                    '4': { '30': [35, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '4': { '30': [35, 0] },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });

        const factionOptions = service.advOptions()['faction']?.options ?? [];
        const namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.find((option) => option.name === 'Extinct')).toEqual(jasmine.objectContaining({ available: true }));
    });

    it('limits MegaMek era dropdown options to eras with extinct units when Extinct is selected', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Boomerang';
        bundle.units.units[0].chassis = 'Boomerang';
        bundle.units.units[0].model = 'BMR-1';
        bundle.units.units[1].name = 'Ghost';
        bundle.units.units[1].chassis = 'Ghost';
        bundle.units.units[1].model = 'GST-1';
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Age of War',
                img: '',
                years: { from: 2005, to: 2570 },
            },
            {
                id: '2',
                name: 'Star League',
                img: '',
                years: { from: 2571, to: 2780 },
            },
            {
                id: '3',
                name: 'Early Succession War',
                img: '',
                years: { from: 2781, to: 2900 },
            },
            {
                id: '4',
                name: 'Late Succession War - LosTech',
                img: '',
                years: { from: 2901, to: 3049 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 30,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['1']),
                    4: new Set(['1']),
                },
            },
            {
                id: MULFACTION_EXTINCT,
                name: 'Extinct',
                group: 'Other',
                img: '',
                eras: {},
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': { '30': [55, 0] },
                    '2': { '30': [45, 0] },
                    '4': { '30': [35, 0] },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '4': { '30': [35, 0] },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('faction', {
            'Extinct': {
                name: 'Extinct',
                state: 'or',
                count: 1,
            },
        });

        const eraOptions = service.advOptions()['era']?.options ?? [];
        const namedEraOptions = eraOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Boomerang']);
        expect(namedEraOptions.find((option) => option.name === 'Age of War')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedEraOptions.find((option) => option.name === 'Star League')).toEqual(jasmine.objectContaining({ available: false }));
        expect(namedEraOptions.find((option) => option.name === 'Early Succession War')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedEraOptions.find((option) => option.name === 'Late Succession War - LosTech')).toEqual(jasmine.objectContaining({ available: false }));

        service.setFilter('era', ['Early Succession War']);

        expect(service.filteredUnits().map((unit) => unit.name)).toEqual(['Boomerang']);
    });

    it('keeps indexed faction self and co-matches available for multistate AND selections', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the faction AND availability test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: "Wolf's Dragoons",
                group: 'Mercenary',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Mercenary',
                group: 'Mercenary',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 3,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('faction', {
            "Wolf's Dragoons": {
                name: "Wolf's Dragoons",
                state: 'and',
                count: 1,
            },
        });

        const factionOptions = service.advOptions()['faction']?.options ?? [];
        const namedFactionOptions = factionOptions.filter(option => typeof option !== 'number');
        const dragoons = namedFactionOptions.find(option => option.name === "Wolf's Dragoons");
        const mercenary = namedFactionOptions.find(option => option.name === 'Mercenary');
        const clanWolf = namedFactionOptions.find(option => option.name === 'Clan Wolf');

        expect(dragoons).toEqual(jasmine.objectContaining({ name: "Wolf's Dragoons", available: true }));
        expect(mercenary).toEqual(jasmine.objectContaining({ name: 'Mercenary', available: true }));
        expect(clanWolf).toEqual(jasmine.objectContaining({ name: 'Clan Wolf', available: false }));
    });

    it('keeps MegaMek faction self and co-matches available for multistate AND selections', () => {
        const bundle = createStandaloneBundle();
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Free Worlds League',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Mercenary',
                group: 'Mercenary',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 3,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { dataService, service, optionsServiceStub } = createService(bundle);
        stubMegaMekAvailabilityRecords(dataService, [
            {
                n: bundle.units.units[0].name,
                e: {
                    '1': {
                        '1': [45, 0],
                        '2': [45, 0],
                    },
                },
            },
            {
                n: bundle.units.units[1].name,
                e: {
                    '1': {
                        '3': [45, 0],
                    },
                },
            },
        ]);

        optionsServiceStub.options.set({
            ...optionsServiceStub.options(),
            availabilitySource: 'megamek',
        });
        service.setFilter('faction', {
            'Free Worlds League': {
                name: 'Free Worlds League',
                state: 'and',
                count: 1,
            },
        });

        const factionOptions = service.advOptions()['faction']?.options ?? [];
        const namedFactionOptions = factionOptions.filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');

        expect(namedFactionOptions.find((option) => option.name === 'Free Worlds League')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Mercenary')).toEqual(jasmine.objectContaining({ available: true }));
        expect(namedFactionOptions.find((option) => option.name === 'Draconis Combine')).toEqual(jasmine.objectContaining({ available: false }));
    });

    it('keeps indexed source self and co-matches available for multistate AND selections', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the source AND availability test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].source = ['SRC-A', 'SRC-C'];
        bundle.units.units[1].source = ['SRC-B'];

        const { service } = createService(bundle);
        service.setFilter('source', {
            'SRC-A': {
                name: 'SRC-A',
                state: 'and',
                count: 1,
            },
        });

        const sourceOptions = service.advOptions()['source']?.options ?? [];
        const namedSourceOptions = sourceOptions.filter(option => typeof option !== 'number');
        const sourceA = namedSourceOptions.find(option => option.name === 'SRC-A');
        const sourceC = namedSourceOptions.find(option => option.name === 'SRC-C');
        const sourceB = namedSourceOptions.find(option => option.name === 'SRC-B');

        expect(sourceA).toEqual(jasmine.objectContaining({ name: 'SRC-A', available: true }));
        expect(sourceC).toEqual(jasmine.objectContaining({ name: 'SRC-C', available: true }));
        expect(sourceB).toEqual(jasmine.objectContaining({ name: 'SRC-B', available: false }));
    });

    it('does not throw when stale multistate era state is present', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the era state regression test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.filterState.set({
            era: {
                interactedWith: true,
                value: {
                    'Succession Wars': {
                        name: 'Succession Wars',
                        state: 'or',
                        count: 1,
                    },
                },
            },
        });

        expect(() => service.advOptions()).not.toThrow();
    });

    it('canonicalizes indexed source, faction, and era filters from URL params', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the URL canonicalization test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.eras.eras = [{
            id: '1',
            name: 'Succession Wars',
            img: '',
            years: {
                from: 3000,
                to: 3100,
            },
        }];
        bundle.factions.factions = [{
            id: 1,
            name: 'Test Faction',
            group: 'Other',
            img: '',
            eras: {
                1: new Set(['1', '2']),
            },
        }];

        const params = new URLSearchParams();
        params.set('filters', 'source:src-a|faction:test faction|era:succession wars');
        const { service } = createService(bundle, { initialParams: params });
        TestBed.tick();

        expect(service.filterState()['source']?.value).toEqual({
            'SRC-A': {
                name: 'SRC-A',
                state: 'or',
                count: 1,
            },
        });
        expect(service.filterState()['faction']?.value).toEqual({
            'Test Faction': {
                name: 'Test Faction',
                state: 'or',
                count: 1,
            },
        });
        expect(service.filterState()['era']?.value).toEqual({
            'Succession Wars': {
                name: 'Succession Wars',
                state: 'or',
                count: 1,
            },
        });
    });

    it('uses compact list for an unexpanded table URL without changing the persisted preference', () => {
        if (!benchmarkBundle) {
            pending('Real unit data could not be loaded for the URL view test.');
            return;
        }

        const { service, optionsServiceStub } = createService(buildSmallBundle(benchmarkBundle), {
            initialParams: new URLSearchParams('view=table'),
            unitSearchViewMode: 'chassis',
        });

        expect(service.viewMode()).toBe('list');
        expect(service.expandedView()).toBeFalse();
        expect(optionsServiceStub.options().unitSearchViewMode).toBe('chassis');
    });

    it('expands an explicit table URL only when requested', () => {
        if (!benchmarkBundle) {
            pending('Real unit data could not be loaded for the URL view test.');
            return;
        }

        const { service, optionsServiceStub } = createService(buildSmallBundle(benchmarkBundle), {
            initialParams: new URLSearchParams('view=table&expanded=true'),
            unitSearchViewMode: 'chassis',
        });

        expect(service.viewMode()).toBe('table');
        expect(service.expandedView()).toBeTrue();
        expect(optionsServiceStub.options().unitSearchViewMode).toBe('chassis');
    });

    it('loads legacy comma-containing Alpha Strike specials from URL params end to end', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the URL canonicalization test.');
            return;
        }

        const special = 'TUR(2/3/3,IF2,LRM1/2/2)';
        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].as.specials = ['IF2'];
        bundle.units.units[1].as.specials = [special];

        const params = new URLSearchParams();
        params.set('filters', `as.specials:${special}`);
        const { service, gameServiceStub } = createService(bundle, { initialParams: params });
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        TestBed.tick();

        expect(service.filterState()['as.specials']?.value).toEqual({
            [special]: {
                name: special,
                state: 'or',
                count: 1,
            },
        });
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Tank']);
        expect(service.queryParameters()['filters']).toBe(`as.specials:"${special}"`);
    });

    it('declares indexed dropdown capabilities for source, faction, and era', () => {
        const sourceConfig = getAdvancedFilterConfigByKey('source');
        const factionConfig = getAdvancedFilterConfigByKey('faction');
        const eraConfig = getAdvancedFilterConfigByKey('era');

        expect(usesIndexedDropdownUniverse(sourceConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(sourceConfig)).toBeTrue();
        expect(usesIndexedDropdownUniverse(factionConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(factionConfig)).toBeTrue();
        expect(usesIndexedDropdownUniverse(eraConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(eraConfig)).toBeTrue();
    });

    it('keeps dropdown capability metadata fully specified', () => {
        expect(getDropdownCapabilityMetadataErrors()).toEqual([]);
    });

    it('keeps component options stable and marks out-of-context entries unavailable', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('type', ['Mek']);

        const componentOptions = service.advOptions()['componentName']?.options ?? [];
        const namedComponentOptions = componentOptions.filter(option => typeof option !== 'number');
        const availableComponent = namedComponentOptions.find(option => option.name === 'Laser');
        const unavailableComponent = namedComponentOptions.find(option => option.name === 'Cannon');

        expect(namedComponentOptions.length).toBeGreaterThanOrEqual(2);
        expect(availableComponent).toEqual(jasmine.objectContaining({ name: 'Laser', available: true }));
        expect(unavailableComponent).toEqual(jasmine.objectContaining({ name: 'Cannon', available: false }));
    });

    it('computes component option counts from the indexed path', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('componentName', {
            Laser: {
                name: 'Laser',
                state: 'or',
                count: 2,
            },
        });

        const componentOptions = service.advOptions()['componentName']?.options ?? [];
        const namedComponentOptions = componentOptions.filter(option => typeof option !== 'number');
        const laserOption = namedComponentOptions.find(option => option.name === 'Laser');
        const cannonOption = namedComponentOptions.find(option => option.name === 'Cannon');

        expect(laserOption).toEqual(jasmine.objectContaining({ name: 'Laser', count: 1 }));
        expect(cannonOption).toEqual(jasmine.objectContaining({ name: 'Cannon', count: 1 }));
    });

    it('matches componentName quantity filters greater than one', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'LRM Carrier';
        bundle.units.units[0].chassis = 'LRM Carrier';
        bundle.units.units[0].comp = [
            { id: 'lrm5-left', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'lrm5-right', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
        ];
        bundle.units.units[1].name = 'Single LRM Scout';
        bundle.units.units[1].chassis = 'Single LRM Scout';
        bundle.units.units[1].comp = [{ id: 'lrm5-single', q: 1, n: 'LRM 5', t: 'M', p: 0, l: 'RA' } as any];

        const { service } = createService(bundle);
        service.setFilter('componentName', {
            'LRM 5': {
                name: 'LRM 5',
                state: 'or',
                count: 2,
            },
        });

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['LRM Carrier']);
    });

    it('matches componentName quantity filters greater than one when synced to semantic text', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'LRM Carrier';
        bundle.units.units[0].chassis = 'LRM Carrier';
        bundle.units.units[0].comp = [
            { id: 'lrm5-left', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'lrm5-right', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
        ];
        bundle.units.units[1].name = 'Single LRM Scout';
        bundle.units.units[1].chassis = 'Single LRM Scout';
        bundle.units.units[1].comp = [{ id: 'lrm5-single', q: 1, n: 'LRM 5', t: 'M', p: 0, l: 'RA' } as any];

        const { service } = createService(bundle, {
            automaticallyConvertFiltersToSemantic: true,
        });
        service.setFilter('componentName', {
            'LRM 5': {
                name: 'LRM 5',
                state: 'or',
                count: 2,
            },
        });

        expect(service.searchText()).toContain('equipment="LRM 5:>=2"');
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['LRM Carrier']);
    });

    it('matches direct semantic equipment quantity filters greater than one', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'LRM Carrier';
        bundle.units.units[0].chassis = 'LRM Carrier';
        bundle.units.units[0].comp = [
            { id: 'lrm5-left', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'lrm5-right', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
        ];
        bundle.units.units[1].name = 'Single LRM Scout';
        bundle.units.units[1].chassis = 'Single LRM Scout';
        bundle.units.units[1].comp = [{ id: 'lrm5-single', q: 1, n: 'LRM 5', t: 'M', p: 0, l: 'RA' } as any];

        const { service } = createService(bundle);
        service.searchText.set('equipment="LRM 5:>=2"');

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['LRM Carrier']);
    });

    it('matches mixed component count and AND equipment semantic filters', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the equipment AND test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'LRM Ammo Carrier';
        bundle.units.units[0].chassis = 'LRM Ammo Carrier';
        bundle.units.units[0].comp = [
            { id: 'lrm5-left', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'lrm5-right', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
            { id: 'lrm5-ammo', q: 1, n: 'LRM 5 Ammo', t: 'A', p: 0, l: 'CT' } as any,
        ];
        bundle.units.units[1].name = 'LRM Battery';
        bundle.units.units[1].chassis = 'LRM Battery';
        bundle.units.units[1].comp = [
            { id: 'lrm5-left', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'lrm5-right', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
        ];

        const { service } = createService(bundle);
        service.searchText.set('equipment="LRM 5:>=6" equipment&="LRM 5 Ammo"');

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['LRM Ammo Carrier']);
    });

    it('canonicalizes semantic dropdown values to existing option casing', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the semantic casing test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].role = 'Ambusher';
        bundle.units.units[1].role = 'Scout';

        const { service } = createService(bundle);
        service.searchText.set('role=ambusher');

        expect(service.effectiveFilterState()['role']?.value).toEqual(['Ambusher']);
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
    });

    it('builds advanced options for filters from both game modes', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the cross-mode adv options test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].as = { ...bundle.units.units[0].as, PV: 25 };
        bundle.units.units[1].as = { ...bundle.units.units[1].as, PV: 40 };

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.CBT);

        const advOptions = service.advOptions();

        expect(advOptions['bv']).toBeDefined();
        expect(advOptions['as.PV']).toBeDefined();
    });

    it('applies alpha strike UI filters while classic mode is active', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the cross-mode filter test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].as = { ...bundle.units.units[0].as, PV: 25 };
        bundle.units.units[1].as = { ...bundle.units.units[1].as, PV: 40 };

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.CBT);

        service.setFilter('as.PV', [20, 30]);

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
    });

    it('applies alpha strike semantic filters while classic mode is active', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the cross-mode semantic test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].as = { ...bundle.units.units[0].as, PV: 25 };
        bundle.units.units[1].as = { ...bundle.units.units[1].as, PV: 40 };

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.CBT);

        service.searchText.set('pv=20-30');

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
    });

    it('promotes overlapping faction dropdown filters into simple semantic text ownership', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the faction promotion test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Alyina Mercantile League',
                group: 'IS Clan',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('faction', {
            'Alyina Mercantile League': {
                name: 'Alyina Mercantile League',
                state: 'or',
                count: 1,
            },
        });

        const promotedText = service.setSearchText('faction="Draconis Combine"');
        await flushAsyncWork();

        expect(promotedText).toContain('faction=');
        expect(promotedText).toContain('Alyina Mercantile League');
        expect(promotedText).toContain('Draconis Combine');
        expect(service.searchText()).toBe(promotedText);
        expect(service.filterState()['faction']).toBeUndefined();

        const effectiveFaction = service.effectiveFilterState()['faction']?.value as Record<string, { state: string }>;
        expect(Object.keys(effectiveFaction ?? {}).sort()).toEqual(['Alyina Mercantile League', 'Draconis Combine']);
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('matches semantic faction filters with punctuation-insensitive values', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the faction semantic normalization test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: "Wolf's Dragoons",
                group: 'Mercenary',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setSearchText('faction="Wolfs Dragoons"');
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
    });

    it('limits faction results to the selected era when both filters are active', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the era-faction intersection test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: { from: 3049, to: 3061 },
            },
            {
                id: '2',
                name: 'Jihad',
                img: '',
                years: { from: 3067, to: 3081 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Coyote',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['1']),
                    2: new Set(['2']),
                },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('era', ['Clan Invasion']);
        service.setFilter('faction', {
            'Clan Coyote': {
                name: 'Clan Coyote',
                state: 'or',
                count: 1,
            },
        });
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);
    });

    it('evaluates exclusive semantic faction filters within a UI-selected era', async () => {
        const bundle = createStandaloneBundle();
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: { from: 3049, to: 3061 },
            },
            {
                id: '2',
                name: 'Jihad',
                img: '',
                years: { from: 3067, to: 3081 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Coyote',
                group: 'IS Clan',
                img: '',
                eras: { 1: new Set(['1', '2']) },
            },
            {
                id: 2,
                name: 'Federated Suns',
                group: 'Inner Sphere',
                img: '',
                eras: { 2: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setSearchText('faction=="Clan Coyote"');
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek']);

        service.setFilter('era', ['Clan Invasion']);
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
    });

    it('requires faction membership in every selected multistate era', async () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Masakari Prime';
        bundle.units.units[0].chassis = 'Masakari';
        bundle.units.units[0].model = 'Prime';
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: { from: 3049, to: 3061 },
            },
            {
                id: '2',
                name: 'ilClan',
                img: '',
                years: { from: 3151, to: 9999 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Jade Falcon',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: {
                    2: new Set(['1']),
                },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('era', {
            'Clan Invasion': {
                name: 'Clan Invasion',
                state: 'and',
                count: 1,
            },
            ilClan: {
                name: 'ilClan',
                state: 'and',
                count: 1,
            },
        });
        service.setFilter('faction', {
            'Clan Jade Falcon': {
                name: 'Clan Jade Falcon',
                state: 'or',
                count: 1,
            },
        });
        service.setSearchText('masakari');
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual([]);
    });

    it('requires faction membership in every selected multistate era for semantic search text', async () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Masakari Prime';
        bundle.units.units[0].chassis = 'Masakari';
        bundle.units.units[0].model = 'Prime';
        bundle.eras.eras = [
            {
                id: '1',
                name: 'Clan Invasion',
                img: '',
                years: { from: 3049, to: 3061 },
            },
            {
                id: '2',
                name: 'ilClan',
                img: '',
                years: { from: 3151, to: 9999 },
            },
        ];
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Clan Jade Falcon',
                group: 'IS Clan',
                img: '',
                eras: {
                    1: new Set(['1']),
                },
            },
            {
                id: 2,
                name: 'Clan Wolf',
                group: 'IS Clan',
                img: '',
                eras: {
                    2: new Set(['1']),
                },
            },
        ];

        const { service } = createService(bundle);
        service.setSearchText('masak era&="Clan Invasion",ilClan faction="Clan Jade Falcon"');
        await flushAsyncWork();

        expect(service.filteredUnits().map(unit => unit.name)).toEqual([]);
    });

    it('promotes overlapping faction dropdown filters into wildcard semantic ownership', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the faction wildcard promotion test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Alyina Mercantile League',
                group: 'IS Clan',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('faction', {
            'Alyina Mercantile League': {
                name: 'Alyina Mercantile League',
                state: 'or',
                count: 1,
            },
        });

        const promotedText = service.setSearchText('faction="draco*"');
        await flushAsyncWork();

        expect(promotedText).toContain('faction=');
        expect(promotedText).toContain('Alyina Mercantile League');
        expect(promotedText).toContain('draco*');
        expect(service.searchText()).toBe(promotedText);
        expect(service.filterState()['faction']).toBeUndefined();
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Mek', 'Test Tank']);
        const factionOptions = service.advOptions()['faction'];
        expect(factionOptions && factionOptions.type === 'dropdown' ? factionOptions.displayItems : undefined).toEqual([
            { text: 'draco*', state: 'or' },
            { text: 'Alyina Mercantile League', state: 'or' },
        ]);
    });

    it('exposes wildcard-only exclusive faction filters with both structured and plain semantic display values', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the semantic faction wildcard display test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Capellan Confederation',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Capellan March',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.searchText.set('faction=="Capellan *"');
        await flushAsyncWork();

        const factionOptions = service.advOptions()['faction'];

        expect(factionOptions && factionOptions.type === 'dropdown' ? factionOptions.semanticOnly : undefined).toBeTrue();
        expect(factionOptions && factionOptions.type === 'dropdown' ? factionOptions.displayText : undefined).toBe('==Capellan *');
        expect(factionOptions && factionOptions.type === 'dropdown' ? factionOptions.displayItems : undefined).toEqual([
            { text: '==Capellan *', state: 'or' },
        ]);
    });

    it('does not promote overlapping faction filters while a semantic quote is still open', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the incomplete semantic faction test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.factions.factions = [
            {
                id: 1,
                name: 'Capellan Confederation',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['1']) },
            },
            {
                id: 2,
                name: 'Draconis Combine',
                group: 'Inner Sphere',
                img: '',
                eras: { 1: new Set(['2']) },
            },
        ];

        const { service } = createService(bundle);
        service.setFilter('faction', {
            'Capellan Confederation': {
                name: 'Capellan Confederation',
                state: 'or',
                count: 1,
            },
        });

        const rawText = 'faction="dra';
        const promotedText = service.setSearchText(rawText);
        await flushAsyncWork();

        expect(promotedText).toBe(rawText);
        expect(service.searchText()).toBe(rawText);
        expect(service.filterState()['faction']?.value).toEqual({
            'Capellan Confederation': {
                name: 'Capellan Confederation',
                state: 'or',
                count: 1,
            },
        });
        expect(service.semanticFilterKeys().has('faction')).toBeFalse();
        expect(service.effectiveFilterState()['faction']?.value).toEqual({
            'Capellan Confederation': {
                name: 'Capellan Confederation',
                state: 'or',
                count: 1,
            },
        });
    });

    it('keeps linked semantic-only filters when syncing another filter to text', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the semantic sync test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        bundle.units.units[0].name = 'Longbow Prime';
        bundle.units.units[0].chassis = 'Longbow';
        bundle.units.units[0].comp = [
            { id: 'LRM 5', q: 2, n: 'LRM 5', t: 'M', p: 0, l: 'LT' } as any,
            { id: 'LRM 5', q: 4, n: 'LRM 5', t: 'M', p: 0, l: 'RT' } as any,
        ];
        bundle.units.units[1].name = 'Catapult Prime';
        bundle.units.units[1].chassis = 'Catapult';
        bundle.units.units[1].comp = [
            { id: 'LRM 5', q: 1, n: 'LRM 5', t: 'M', p: 0, l: 'RA' } as any,
        ];

        const { service } = createService(bundle, {
            automaticallyConvertFiltersToSemantic: true,
        });
        service.searchText.set('chassis="Longbow"');
        service.setFilter('componentName', {
            'LRM 5': {
                name: 'LRM 5',
                state: 'or',
                count: 6,
            },
        });

        expect(service.searchText()).toContain('chassis=Longbow');
        expect(service.searchText()).toContain('equipment="LRM 5:>=6"');
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Longbow Prime']);
    });

    it('keeps tag options stable and marks out-of-context entries unavailable', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('type', ['Mek']);

        const tagOptions = service.advOptions()['_tags']?.options ?? [];
        const namedTagOptions = tagOptions.filter(option => typeof option !== 'number');
        const availableTag = namedTagOptions.find(option => option.name === 'tag-a');
        const unavailableTag = namedTagOptions.find(option => option.name === 'tag-b');

        expect(namedTagOptions.length).toBe(2);
        expect(availableTag).toEqual(jasmine.objectContaining({ name: 'tag-a', available: true }));
        expect(unavailableTag).toEqual(jasmine.objectContaining({ name: 'tag-b', available: false }));
    });

    it('updates the indexed _tags universe when tag data changes', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the tag index test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        const testMek = bundle.units.units.find(unit => unit.name === 'Test Mek')!;
        const testTank = bundle.units.units.find(unit => unit.name === 'Test Tank')!;
        const { dataService, service } = createService(bundle);
        const searchIndex = TestBed.inject(UnitSearchIndexService);
        const initialTagIds = searchIndex.getIndexedUnitIds('_tags', 'tag-a');

        expect(initialTagIds?.has(testMek.uuid)).toBeTrue();

        (dataService as any).applyTagDataToUnits({
            tags: {
                alpha: {
                    label: 'alpha-tag',
                    units: { [testMek.uuid]: {} },
                    chassis: {},
                },
                beta: {
                    label: 'beta-tag',
                    units: { [testTank.uuid]: {} },
                    chassis: {},
                },
            },
            timestamp: 1,
            formatVersion: 5,
        });

        const indexedAlphaIds = searchIndex.getIndexedUnitIds('_tags', 'alpha-tag');
        const indexedBetaIds = searchIndex.getIndexedUnitIds('_tags', 'beta-tag');
        const dropdownUniverse = searchIndex.getDropdownOptionUniverse('_tags').map(option => option.name);
        const tagOptions = service.advOptions()['_tags']?.options ?? [];
        const namedTagOptions = tagOptions.filter(option => typeof option !== 'number');

        expect(searchIndex.getIndexedUnitIds('_tags', 'tag-a')).toBeUndefined();
        expect(indexedAlphaIds?.has(testMek.uuid)).toBeTrue();
        expect(indexedBetaIds?.has(testTank.uuid)).toBeTrue();
        expect(dropdownUniverse).toEqual(['alpha-tag', 'beta-tag']);
        expect(namedTagOptions.map(option => option.name)).toEqual(['alpha-tag', 'beta-tag']);
    });

    it('clears cached indexed _tags option names when tags appear after initial render', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the tag cache test.');
            return;
        }

        const bundle = buildSmallBundle(benchmarkBundle);
        for (const unit of bundle.units.units) {
            unit._nameTags = [];
            unit._chassisTags = [];
            unit._publicTags = [];
        }
        const testMek = bundle.units.units.find(unit => unit.name === 'Test Mek')!;

        const { dataService, service } = createService(bundle);
        const initialTagOptions = service.advOptions()['_tags']?.options ?? [];

        expect(initialTagOptions).toEqual([]);

        (dataService as any).applyTagDataToUnits({
            tags: {
                alpha: {
                    label: 'alpha-tag',
                    units: { [testMek.uuid]: {} },
                    chassis: {},
                },
            },
            timestamp: 1,
            formatVersion: 5,
        });

        const tagOptions = service.advOptions()['_tags']?.options ?? [];
        const namedTagOptions = tagOptions.filter(option => typeof option !== 'number');

        expect(namedTagOptions).toEqual([
            jasmine.objectContaining({ name: 'alpha-tag', available: true }),
        ]);
    });

    it('keeps Alpha Strike specials stable and marks out-of-context entries unavailable', () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the dropdown test.');
            return;
        }

        const { service, gameServiceStub } = createService(buildSmallBundle(benchmarkBundle));
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFilter('as.TP', ['BM']);

        const specialsOptions = service.advOptions()['as.specials']?.options ?? [];
        const namedSpecialsOptions = specialsOptions.filter(option => typeof option !== 'number');
        const availableSpecial = namedSpecialsOptions.find(option => option.name === 'ECM');
        const unavailableSpecial = namedSpecialsOptions.find(option => option.name === 'TAG');

        expect(namedSpecialsOptions.length).toBe(2);
        expect(availableSpecial).toEqual(jasmine.objectContaining({ name: 'ECM', available: true }));
        expect(unavailableSpecial).toEqual(jasmine.objectContaining({ name: 'TAG', available: false }));
    });

    it('captures excluded-filter context derivation telemetry for interacted filters', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the advOptions context telemetry test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));
        service.setFilter('type', ['Mek']);
        service.setFilter('subtype', ['BattleMek']);

        const advOptions = service.advOptions();
        expect(Object.keys(advOptions).length).toBeGreaterThan(0);

        await Promise.resolve();

        const telemetry = service.advOptionsTelemetry();
        const typeStage = telemetry?.filters.find(stage => stage.key === 'type');
        const subtypeStage = telemetry?.filters.find(stage => stage.key === 'subtype');

        expect(typeStage?.contextStrategy).toBe('excluded-filter');
        expect(subtypeStage?.contextStrategy).toBe('excluded-filter');
        expect(typeStage?.contextDerivationMs).toBeGreaterThanOrEqual(0);
        expect(subtypeStage?.contextDerivationMs).toBeGreaterThanOrEqual(0);
    });

    it('tracks context derivation strategy across active filter counts', async () => {
        if (!benchmarkBundle || benchmarkBundle.units.units.length < 2) {
            pending('Real unit data could not be loaded for the advOptions context strategy test.');
            return;
        }

        const { service } = createService(buildSmallBundle(benchmarkBundle));

        const getStrategyCounts = async (configure: (service: UnitSearchFiltersService) => void) => {
            service.resetFilters();
            await flushAsyncWork();

            configure(service);
            service.advOptions();
            await flushAsyncWork();

            const filters = service.advOptionsTelemetry()?.filters ?? [];
            return {
                excluded: filters.filter(s => s.contextStrategy === 'excluded-filter').length,
                base: filters.filter(s => s.contextStrategy === 'base-units').length,
            };
        };

        const oneFilter = await getStrategyCounts(service => {
            service.setFilter('type', ['Mek']);
        });
        const twoFilters = await getStrategyCounts(service => {
            service.setFilter('type', ['Mek']);
            service.setFilter('subtype', ['BattleMek']);
        });
        const threeFilters = await getStrategyCounts(service => {
            service.setFilter('type', ['Mek']);
            service.setFilter('subtype', ['BattleMek']);
            service.setFilter('techBase', ['Inner Sphere']);
        });

        expect(oneFilter.excluded).toBe(0);
        expect(oneFilter.base).toBeGreaterThan(0);
        expect(twoFilters.excluded).toBe(2);
        expect(threeFilters.excluded).toBe(3);
    });

    it('applies Alpha Strike special minima when calculating self-filter drilldowns', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].as.specials = ['AC1/3/1', 'AFC'];
        bundle.units.units[1].as.specials = ['AC1/4/1', 'TAG'];
        bundle.units.units.push(createTestUnit({
            mul2id: '3',
            name: 'Nested AC',
            as: { ...createTestUnit({}).as, specials: ['TUR(2/2/2,AC1/5/1)', 'TSM'] },
        }));

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFilter('as.specials', {
            AC: { name: 'AC', state: 'and', count: 1, minimumValues: [null, 4, null] },
        });

        expect(service.filteredUnits().map(unit => unit.name).sort()).toEqual(['Nested AC', 'Test Tank']);
        const options = (service.advOptions()['as.specials']?.options ?? [])
            .filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(options.find(option => option.name === 'AC')).toEqual(jasmine.objectContaining({ available: true }));
        expect(options.find(option => option.name === 'TAG')).toEqual(jasmine.objectContaining({ available: true }));
        expect(options.find(option => option.name === 'TSM')).toEqual(jasmine.objectContaining({ available: true }));
        expect(options.find(option => option.name === 'AFC')).toEqual(jasmine.objectContaining({ available: false }));

        service.setFilter('as.specials', {
            AC: { name: 'AC', state: 'and', count: 1, minimumValues: [null, 4, null] },
            TAG: { name: 'TAG', state: 'and', count: 1 },
        });
        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Tank']);
    });

    it('preserves repeated specials clauses', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].as.specials = ['AC1/5/1'];
        bundle.units.units[1].as.specials = ['AC1/1/4'];
        bundle.units.units.push(createTestUnit({
            mul2id: '3',
            name: 'Both AC Ranges',
            as: { ...createTestUnit({}).as, specials: ['AC1/5/4'] },
        }));

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.searchText.set('specials&="AC*/>=4/*" specials&="AC*/*/>=3"');

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Both AC Ranges']);
    });

    it('calculates specials drilldowns against NOT-only selections', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].as.specials = ['ECM', 'TAG'];
        bundle.units.units[1].as.specials = ['AC2/2/2'];

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        service.setFilter('as.specials', {
            ECM: { name: 'ECM', state: 'not', count: 1 },
        });

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Tank']);
        const options = (service.advOptions()['as.specials']?.options ?? [])
            .filter((option): option is { name: string; available?: boolean } => typeof option !== 'number');
        expect(options.find(option => option.name === 'AC')).toEqual(jasmine.objectContaining({ available: true }));
        expect(options.find(option => option.name === 'TAG')).toEqual(jasmine.objectContaining({ available: false }));

        service.setFilter('as.specials', {
            ECM: { name: 'ECM', state: 'not', count: 1 },
            TAG: { name: 'TAG', state: 'or', count: 1 },
        });
        expect(service.filteredUnits()).toEqual([]);
    });

    it('filters canonical Alpha Strike specials by populated minimum damage bands', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].as.specials = ['AC2/2/2'];
        bundle.units.units[1].as.specials = ['TUR(3/3/3,AC1/1/4)'];

        const { service, gameServiceStub } = createService(bundle);
        gameServiceStub.currentGameSystem.set(GameSystem.AS);
        const acOption = (service.advOptions()['as.specials']?.options ?? [])
            .filter(option => typeof option !== 'number')
            .find(option => option.name === 'AC');
        expect(acOption?.minimumFieldLabels).toEqual(['S', 'M', 'L']);

        service.setFilter('as.specials', {
            AC: { name: 'AC', state: 'or', count: 1, minimumValues: [null, null, 3] },
        });

        expect(service.filteredUnits().map(unit => unit.name)).toEqual(['Test Tank']);
        expect(service.queryParameters()['filters']).toBe('as.specials:AC^//3');
    });

    it('matches units when the selected rulebooks cover a complete bucket', () => {
        const bundle = createStandaloneBundle();
        bundle.units.units[0].name = 'Unit A';
        bundle.units.units[0].rulesRefs = [['Core'], ['TW', 'IO:AE']];
        bundle.units.units[1].name = 'Unit B';
        bundle.units.units[1].rulesRefs = [['TW', 'Shrap01', 'AAA'], ['TM', 'Shrap01']];

        const { service } = createService(bundle);
        const rulebookOptions = service.advOptions()['rulesRefs']?.options ?? [];
        expect(rulebookOptions.filter(option => typeof option !== 'number').map(option => option.name))
            .toEqual(['Core', 'TM', 'TW', 'AAA', 'IO:AE', 'Shrap01']);

        const expectMatches = (selected: string[], names: string[]) => {
            service.setFilter('rulesRefs', selected);
            expect(service.filteredUnits().map(unit => unit.name)).toEqual(names);
        };
        expectMatches(['Core'], ['Unit A']);
        expectMatches(['TW', 'Shrap01'], []);
        expectMatches(['TW'], []);
        expectMatches(['TW', 'IO:AE'], ['Unit A']);
        expectMatches(['TW', 'Shrap01', 'AAA'], ['Unit B']);
        expectMatches(['IO:AE'], ['Unit A']);
        expectMatches(['Shrap01'], ['Unit B']);
        expectMatches(['AAA'], []);
    });

    it('declares indexed dropdown capabilities for rules references, source, faction, and era', () => {
        const rulesRefsConfig = getAdvancedFilterConfigByKey('rulesRefs');
        const sourceConfig = getAdvancedFilterConfigByKey('source');
        const factionConfig = getAdvancedFilterConfigByKey('faction');
        const eraConfig = getAdvancedFilterConfigByKey('era');

        expect(rulesRefsConfig?.multistate).toBeFalsy();
        expect(usesIndexedDropdownUniverse(rulesRefsConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(rulesRefsConfig)).toBeTrue();
        expect(usesIndexedDropdownUniverse(sourceConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(sourceConfig)).toBeTrue();
        expect(usesIndexedDropdownUniverse(factionConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(factionConfig)).toBeTrue();
        expect(usesIndexedDropdownUniverse(eraConfig)).toBeTrue();
        expect(usesIndexedDropdownAvailability(eraConfig)).toBeTrue();
    });

});
