// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { AvailabilityFilterScope } from '../models/megamek/availability.model';

import { Injectable, signal, computed, effect, inject, untracked } from '@angular/core';
import type { UnitSummary } from '../models/unit-summary.model';
import {
    DEFAULT_CLASSIC_BV_NORMALIZATION_MAX,
    DEFAULT_CLASSIC_BV_NORMALIZATION_MAX_DELTA,
    DEFAULT_ALPHA_STRIKE_PV_NORMALIZATION_MAX,
    type UnitSearchNormalizationMatch,
    type BvNormalizationSettings,
    type PvNormalizationSettings,
    type UnitSearchNormalization,
    type UnitSearchBudgetMode,
} from '../models/unit-search-result.model';
import {
    MEGAMEK_AVAILABILITY_ALL_RARITY_OPTIONS,
    MEGAMEK_AVAILABILITY_FROM_FILTER_OPTIONS,
    type MegaMekAvailabilityRarity,
} from '../models/megamek/availability.model';
import { DataService } from './data.service';
import { UnitSearchAvailabilityService } from './unit-search-availability.service';
import { UnitSearchIndexService, type UnitSearchDropdownOption } from './unit-search-index.service';
import type { DropdownOption, MultiStateSelection } from '../components/multi-select-dropdown/multi-select-dropdown.component';
import { getForcePacks } from '../models/forcepacks.model';
import { matchesSearch, parseSearchQuery, type SearchTokensGroup } from '../utils/search.util';
import { OptionsService } from './options.service';
import { formatUnitName } from '../utils/unit-display-name.util';
import { LoggerService } from './logger.service';
import { GameSystem } from '../models/common.model';
import { MULFACTION_EXTINCT } from '../models/mulfactions.model';
import { GameService } from './game.service';
import { UrlService } from './url.service';
import { adjustPointValueForSkill } from '../utils/pv-skill-adjustment.util';
import { filterStateToSemanticText, tokensToFilterState } from '../utils/semantic-filter.util';
import { parseSemanticQueryAST, requiresUnique, stripSemanticFieldsFromParseResult, type ParseResult, type ParseError, isComplexQuery } from '../utils/semantic-filter-ast.util';
import { getSnapshotForcePackNames, type AdvOptionsContextSnapshot } from '../utils/unit-search-adv-options.util';
import { AVAILABILITY_CASCADE_FILTER_KEYS, buildUnitSearchAdvOptions } from '../utils/unit-search-adv-options-builder.util';
import type { UnitSearchDropdownValuesDependencies } from '../utils/unit-search-dropdown-values.util';
import { applyFilterStateToUnits, type UnitFilterKernelDependencies } from '../utils/unit-filter-kernel.util';
import { getAdvancedFilterConfigByKey, isFilterAvailableForAvailabilitySource, normalizeUnitSearchPropertyKey } from '../utils/unit-search-filter-config.util';
import { buildUnitSearchQueryParameters, parseAndValidateCompactFiltersFromUrl, parseUnitSearchScalarUrlState, resolveInitialUnitSearchViewMode } from '../utils/unit-search-url-filters.util';
import type { UnitSearchViewMode } from '../models/options.model';
import { generatePublicTagsParam, mergePublicTagReferences, parsePublicTagsParam } from '../utils/unit-search-public-tags-url.util';
import {
    buildPromotedSearchText,
    canonicalizeSemanticFilterState,
    getCommittedSemanticTokens,
    getSemanticFilterKeysFromParsed,
    type UnitSearchSemanticStateDependencies,
} from '../utils/unit-search-semantic-state.util';
import {
    getProperty,
    getSelectedPositiveDropdownNames,
    measureStage,
    normalizeMultiStateSelection,
} from '../utils/unit-search-shared.util';
import { executeUnitSearch, type UnitSearchExecutionResult } from '../utils/unit-search-executor.util';
import { DEFAULT_GUNNERY_SKILL, DEFAULT_PILOTING_SKILL } from '../models/crew-member.model';
import { calculateAdjustedBV, getEffectivePilotingSkill } from '../utils/cbt-common.util';
import { isValidBvNormalizationSettings } from '../utils/bv-normalization.util';
import { isValidPvNormalizationSettings } from '../utils/pv-normalization.util';
import { FormationAnalyzer } from '../utils/formation/formation-analysis.util';
import { FormationSolver } from '../utils/formation/formation-solver.util';
import type { FormationSearchTarget } from '../utils/formation/formation-requirement.model';
import type { FormationUnitLike } from '../utils/formation/formation-facts.util';
import { getFormationDefinitions } from '../utils/formation/formation-definitions';
import { getFormationDropdownDisplayName, getFormationNameMatchStrings, type FormationTypeDefinition } from '../utils/formation/formation-type.model';
import { UserStateService } from './userState.service';
import { PublicTagsService } from './public-tags.service';
import { TagsService } from './tags.service';
import { type MegaMekAvailabilityFilterContext, type MegaMekUnitAvailabilityDetail, UnitAvailabilitySourceService } from './unit-availability-source.service';
import {
    getPositiveDropdownNamesFromFilter,
    resolveDropdownNamesFromFilter,
    type ResolvedDropdownNames,
} from '../utils/filter-name-resolution.util';
import { sortDropdownOptionObjects } from '../utils/unit-search-dropdown-sort.util';
import { collectConstrainedMultistateAvailabilityNames } from '../utils/unit-search-constrained-options.util';
import {
    ADVANCED_FILTERS,
    type AdvFilterConfig,
    type AdvOptionsTelemetrySnapshot,
    AdvFilterType,
    type FilterState,
    FORMATION_TARGET_FILTER_KEY,
    DROPDOWN_FILTERS,
    getMegaMekRaritySortAvailabilitySources,
    isFilterRangeValue,
    isMegaMekRaritySortKey,
    normalizeTriStateBooleanFilterValue,
    RANGE_FILTERS,
    type DropdownFilterConfig,
    type RangeFilterConfig,
    type SearchTelemetrySnapshot,
    type SearchTelemetryStage,
    type SerializedSearchFilter,
} from './unit-search-filters.model';

interface ChromiumPerformanceMemory {
    readonly usedJSHeapSize?: number;
}

function getUsedJsHeapMiB(): number | null {
    const memory = (globalThis.performance as Performance & { memory?: ChromiumPerformanceMemory } | undefined)?.memory;
    const usedBytes = memory?.usedJSHeapSize;
    return typeof usedBytes === 'number' && Number.isFinite(usedBytes)
        ? usedBytes / (1024 * 1024)
        : null;
}

const FORCE_PACK_OPTION_UNIVERSE = getForcePacks().map(pack => ({ name: pack.name }));
const FORMATION_TARGET_SEMANTIC_FIELDS = new Set(['formation']);

/** Check if any element in sourceSet exists in targetSet. */
function setHasAny<T>(sourceSet: ReadonlySet<T>, targetSet: ReadonlySet<T>): boolean {
    const [smaller, larger] = sourceSet.size <= targetSet.size
        ? [sourceSet, targetSet]
        : [targetSet, sourceSet];
    for (const item of smaller) {
        if (larger.has(item)) return true;
    }
    return false;
}

interface AvailabilitySelectionScopeParts {
    eraNames: string[];
    factionNames: string[];
    availabilityFromNames: string[];
    availabilityRarityNames: MegaMekAvailabilityRarity[];
}

interface UnitSearchClosePanelsRequest {
    requestId: number;
    exitExpandedView: boolean;
}

@Injectable({ providedIn: 'root' })
export class UnitSearchFiltersService {

    dataService = inject(DataService);
    private readonly searchIndex = inject(UnitSearchIndexService);
    optionsService = inject(OptionsService);
    gameService = inject(GameService);
    logger = inject(LoggerService);
    private urlService = inject(UrlService);
    private readonly initialUrlViewMode = resolveInitialUnitSearchViewMode(
        this.urlService.initialParams,
        'list',
    );
    private userStateService = inject(UserStateService);
    private publicTagsService = inject(PublicTagsService);
    private tagsService = inject(TagsService);
    private unitAvailabilitySource = inject(UnitAvailabilitySourceService);
    private readonly availabilityQueries = inject(UnitSearchAvailabilityService);

    ADVANCED_FILTERS = ADVANCED_FILTERS;

    /** Display name resolvers that need service dependencies (can't be defined in static config) */
    private readonly displayNameFns: Partial<Record<string, (v: string) => string>> = {
        'source': (v) => this.dataService.getSourcebookTitle(v),
        'rulesRefs': (v) => this.dataService.getSourcebookTitle(v),
    };

    private getDropdownOptionUniverse(key: string): UnitSearchDropdownOption[] {
        return key === 'faction' ? this.dataService.getFactions() : this.searchIndex.getDropdownOptionUniverse(key);
    }

    private buildIndexedDropdownOptions(
        conf: AdvFilterConfig,
        contextUnits: UnitSummary[],
        displayNameFn?: (value: string) => string | undefined,
        contextUnitIds?: ReadonlySet<string>,
        availabilityMode: 'indexed' | 'all' | 'omit' = 'indexed',
    ): DropdownOption[] {
        const universe = this.getDropdownOptionUniverse(conf.key);
        if (universe.length === 0) {
            return [];
        }

        const contextUnitIdSet = availabilityMode === 'indexed'
            ? contextUnitIds ?? new Set(contextUnits.map(unit => unit.uuid))
            : null;
        const availableOptions = universe.map(option => {
            let available: boolean | undefined;
            if (availabilityMode === 'all') {
                available = true;
            } else if (availabilityMode === 'indexed') {
                const indexedIds = this.availabilityQueries.getIndexedUnitIds(conf.key, option.name, undefined, this.useAllScopedMegaMekAvailabilityOptions());
                available = indexedIds && contextUnitIdSet
                    ? setHasAny(indexedIds, contextUnitIdSet)
                    : false;
            }

            return {
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                ...(option.minimumFieldLabels ? { minimumFieldLabels: option.minimumFieldLabels } : {}),
                ...(displayNameFn ? { displayName: displayNameFn(option.name) } : {}),
                ...(available !== undefined ? { available } : {}),
            };
        });

        return sortDropdownOptionObjects(availableOptions, conf.sortOptions);
    }

    /** Dropdown filter configs for current game system */
    readonly dropdownConfigs = computed((): readonly DropdownFilterConfig[] => {
        const gs = this.gameService.currentGameSystem();
        const availabilitySource = this.optionsService.options().availabilitySource;
        return DROPDOWN_FILTERS.filter(f => (
            (!f.game || f.game === gs)
            && isFilterAvailableForAvailabilitySource(f, availabilitySource)
        ));
    });

    /** Range filter configs for current game system */
    readonly rangeConfigs = computed((): readonly RangeFilterConfig[] => {
        const gs = this.gameService.currentGameSystem();
        const availabilitySource = this.optionsService.options().availabilitySource;
        return RANGE_FILTERS.filter(f => (
            (!f.game || f.game === gs)
            && isFilterAvailableForAvailabilitySource(f, availabilitySource)
        ));
    });

    pilotGunnerySkill = signal(4);
    pilotPilotingSkill = signal(5);
    readonly budgetMode = signal<UnitSearchBudgetMode>(null);
    readonly classicBvNormalizationSettings = signal<BvNormalizationSettings>({
        targetBv: { min: 0, max: DEFAULT_CLASSIC_BV_NORMALIZATION_MAX },
        gunnery: { min: 0, max: 8 },
        piloting: { min: 0, max: 8 },
        maxDelta: DEFAULT_CLASSIC_BV_NORMALIZATION_MAX_DELTA,
    });
    readonly alphaStrikePvNormalizationSettings = signal<PvNormalizationSettings>({
        targetPv: { min: 0, max: DEFAULT_ALPHA_STRIKE_PV_NORMALIZATION_MAX },
        skill: { min: 0, max: 8 },
    });
    readonly activeNormalization = computed<UnitSearchNormalization | null>(() => {
        const gameSystem = this.gameService.currentGameSystem();
        const mode = this.budgetMode();
        if (gameSystem === GameSystem.CBT && mode === 'bv-normalization') {
            return { kind: 'bv', settings: this.classicBvNormalizationSettings() };
        }
        if (gameSystem === GameSystem.AS && mode === 'pv-normalization') {
            return { kind: 'pv', settings: this.alphaStrikePvNormalizationSettings() };
        }
        return null;
    });
    readonly activeBvNormalization = computed<BvNormalizationSettings | null>(() => {
        const normalization = this.activeNormalization();
        return normalization?.kind === 'bv' ? normalization.settings : null;
    });
    readonly activePvNormalization = computed<PvNormalizationSettings | null>(() => {
        const normalization = this.activeNormalization();
        return normalization?.kind === 'pv' ? normalization.settings : null;
    });
    readonly hasBookmarkableSearchState = computed(() => {
        return this.searchText().trim().length > 0
            || Object.values(this.filterState()).some(state => state.interactedWith)
            || this.budgetMode() !== null
            || this.selectedSort() !== ''
            || this.pilotGunnerySkill() !== DEFAULT_GUNNERY_SKILL
            || this.pilotPilotingSkill() !== DEFAULT_PILOTING_SKILL;
    });
    /** BV/PV budget limit. 0 means no limit. */
    bvPvLimit = signal(0);
    /** Current force total BV/PV, fed from the component layer. */
    forceTotalBvPv = signal(0);
    searchText = signal('');
    filterState = signal<FilterState>({});
    selectedSort = signal<string>('');
    selectedSortDirection = signal<'asc' | 'desc'>('asc');
    expandedView = signal(this.urlService.getInitialParam('expanded') === 'true');
    readonly viewMode = signal<UnitSearchViewMode>(this.initialUrlViewMode ?? 'list');
    advOpen = signal(false);
    private readonly closePanelsRequestState = signal<UnitSearchClosePanelsRequest>({
        requestId: 0,
        exitExpandedView: false,
    });
    readonly closePanelsRequest = this.closePanelsRequestState.asReadonly();
    private totalRangesCache: Record<string, [number, number]> = {};
    private urlStateInitialized = signal(false);
    private readonly searchTelemetryState = signal<SearchTelemetrySnapshot | null>(null);
    readonly searchTelemetry = this.searchTelemetryState.asReadonly();
    private readonly advOptionsTelemetryState = signal<AdvOptionsTelemetrySnapshot | null>(null);
    readonly advOptionsTelemetry = this.advOptionsTelemetryState.asReadonly();
    private readonly formationTargetExistingUnitsState = signal<readonly FormationUnitLike[]>([]);
    readonly formationTarget = computed<FormationSearchTarget | null>(() => {
        if (this.hasSemanticFormationTarget()) {
            return null;
        }

        const formationId = this.getFormationTargetIdFromState(
            this.filterState()[FORMATION_TARGET_FILTER_KEY],
            this.gameService.currentGameSystem(),
        );
        return formationId
            ? this.createFormationSearchTarget(formationId, this.gameService.currentGameSystem())
            : null;
    });
    readonly formationTargetBlocker = computed(() => {
        const gameSystem = this.gameService.currentGameSystem();
        const manualTarget = this.formationTarget();
        const targets: FormationSearchTarget[] = manualTarget ? [manualTarget] : [];
        if (!manualTarget) {
            // An OR/negated query can still return units through another branch.
            const parsed = this.semanticParsedAST();
            if (this.isComplexQuery() || parsed.errors.length) return null;
            for (const token of getCommittedSemanticTokens(parsed.tokens)) {
                if (!FORMATION_TARGET_SEMANTIC_FIELDS.has(token.field)
                    || !['=', '==', '&='].includes(token.operator) || token.values.length !== 1) continue;
                const definition = this.resolveFormationTargetDefinition(token.values[0], gameSystem);
                const target = definition && this.createFormationSearchTarget(definition.id, gameSystem);
                if (target) targets.push(target);
            }
        }
        for (const target of targets) {
            if (!target.existingUnits.length) continue;
            const definition = FormationAnalyzer.getDefinitionById(target.formationId, gameSystem);
            if (!definition || !FormationSolver.hasBlueprint(definition.id)) continue;
            const evaluation = this.prepareFormationTargetSearch(definition, target).current;
            if (evaluation.status !== 'invalid') continue;
            return {
                formationName: definition.name,
                evaluation,
                units: target.existingUnits,
            };
        }
        return null;
    });
    private advOptionsTelemetryPublishVersion = 0;
    private lastAdvOptionsTelemetryLogKey = '';
    private lastSearchTelemetryLogKey = '';
    private hasLoggedNonEmptySearchTelemetry = false;
    private readonly slowSearchTelemetryThresholdMs = 75;
    private readonly availabilitySelectionScopePartsCache = new WeakMap<FilterState, AvailabilitySelectionScopeParts>();

    requestClosePanels(options: { exitExpandedView?: boolean } = {}): void {
        const currentRequest = this.closePanelsRequestState();
        this.closePanelsRequestState.set({
            requestId: currentRequest.requestId + 1,
            exitExpandedView: !!options.exitExpandedView,
        });
    }

    setFormationTarget(target: FormationSearchTarget | null): void {
        if (target) {
            this.formationTargetExistingUnitsState.set(target.existingUnits);
        }

        this.filterState.update(current => {
            const updated = { ...current };
            if (target) {
                updated[FORMATION_TARGET_FILTER_KEY] = {
                    value: [target.formationId],
                    interactedWith: true,
                };
            } else {
                delete updated[FORMATION_TARGET_FILTER_KEY];
            }
            return updated;
        });
    }

    setFormationTargetExistingUnits(existingUnits: readonly FormationUnitLike[]): void {
        this.formationTargetExistingUnitsState.set(existingUnits);
    }

    selectFormationTarget(formationId: string | null): void {
        const target = formationId ? this.createFormationSearchTarget(formationId, this.gameService.currentGameSystem()) : null;
        const shouldSyncToText = this.autoConvertToSemantic() || this.semanticFilterKeys().has(FORMATION_TARGET_FILTER_KEY);
        const conf = getAdvancedFilterConfigByKey(FORMATION_TARGET_FILTER_KEY);

        if (shouldSyncToText && conf) {
            const semanticValue = target
                ? this.getFormationTargetSemanticValue(target.formationId, target.gameSystem)
                : '';
            this.updateSemanticTextForFilter(
                FORMATION_TARGET_FILTER_KEY,
                semanticValue ? [semanticValue] : [],
                !!semanticValue,
            );
            return;
        }

        this.setFormationTarget(target);
    }

    /**
     * Search becomes interactive only after URL filters have been parsed
     * against the complete local catalog indexes.
     */
    readonly isInteractionReady = computed(() => {
        return this.isDataReady()
            && this.dataService.runtimeSearchIndexesReady()
            && this.urlStateInitialized();
    });

    /** Signal that changes when unit tags are updated. Used to trigger reactivity in tag-dependent components. */
    readonly tagsVersion = signal(0);

    private resetSearchTelemetry(): void {
        this.searchTelemetryState.set(null);
        this.advOptionsTelemetryState.set(null);
        this.advOptionsTelemetryPublishVersion = 0;
        this.lastAdvOptionsTelemetryLogKey = '';
        this.lastSearchTelemetryLogKey = '';
        this.hasLoggedNonEmptySearchTelemetry = false;
    }

    /** Pending foreign tags to import from URL. Format: Array of { publicId, tagName } */
    readonly pendingForeignTags = signal<Array<{ publicId: string; tagName: string }>>([]);

    /**
     * Public tags parameter for URL. Format: publicId1:tag1,publicId2:tag2
     * Computed from current search text, filter state, and tag sources.
     */
    readonly publicTagsParam = computed(() => {
        this.tagsVersion();
        this.pendingForeignTags();

        return generatePublicTagsParam({
            searchText: this.searchText(),
            filterState: this.filterState(),
            gameSystem: this.gameService.currentGameSystem(),
            myPublicId: this.userStateService.publicId(),
            nameTags: this.tagsService.getNameTags(),
            chassisTags: this.tagsService.getChassisTags(),
            publicTags: this.publicTagsService.getAllPublicTags(),
            pendingForeignTags: this.pendingForeignTags(),
        });
    });

    /** Callback to show foreign tag import dialog - set by component layer */
    private showForeignTagDialogCallback: ((publicId: string, tagNames: string[]) => Promise<'ignore' | 'temporary' | 'subscribe'>) | null = null;

    /**
     * Set the callback for showing the foreign tag import dialog.
     * This must be called from the component layer to wire up UI integration.
     */
    setForeignTagDialogCallback(callback: (publicId: string, tagNames: string[]) => Promise<'ignore' | 'temporary' | 'subscribe'>): void {
        this.showForeignTagDialogCallback = callback;
    }

    /** Whether to automatically convert UI filter changes to semantic text */
    readonly autoConvertToSemantic = computed(() =>
        this.optionsService.options().automaticallyConvertFiltersToSemantic
    );

    /**
     * Flag to prevent feedback loops when programmatically updating search text.
     * Non-reactive to avoid triggering recomputation.
     */
    private isSyncingToText = false;

    /**
     * Parsed semantic query as AST (supports nested brackets and OR operators).
     * Primary parser for all semantic query processing.
     */
    private readonly semanticParsedAST = computed((): ParseResult => {
        const parsed = parseSemanticQueryAST(this.searchText(), this.gameService.currentGameSystem());
        // The AST and filter controls share these tokens. Leave the user's text and wildcard patterns intact.
        for (const token of parsed.tokens) {
            if (token.field !== 'faction') continue;
            this.dataService.searchCorpusVersion();
            token.values = token.values.map(name => name.includes('*') ? name
                : this.dataService.getFactionByName(name)?.name ?? name);
        }
        return parsed;
    });

    /**
     * Parse errors from the semantic query.
     * Used for validation display with error highlighting.
     */
    readonly parseErrors = computed((): ParseError[] => {
        return this.semanticParsedAST().errors;
    });

    /**
     * Whether the query is too complex to represent in flat UI filters.
     * Complex queries include: OR operators, nested brackets, etc.
     * When true, the filter dropdowns should be hidden in favor of the query.
     */
    readonly isComplexQuery = computed((): boolean => {
        return isComplexQuery(this.semanticParsedAST().ast);
    });

    /**
     * Effective text search - extracts the text portion from semantic query.
     * Used for relevance scoring and display, not for filtering (AST handles that).
     */
    readonly effectiveTextSearch = computed(() => {
        return this.semanticParsedAST().textSearch || '';
    });

    /**
     * Set of filter keys that currently have semantic representation in the search text.
     * Uses AST parser to properly handle brackets and boolean operators.
     * Used to determine which filters are "linked" (UI changes should update text).
     */
    readonly semanticFilterKeys = computed((): Set<string> => {
        return getSemanticFilterKeysFromParsed(this.semanticParsedAST());
    });

    private hasSemanticFormationTarget(): boolean {
        return this.semanticFilterKeys().has(FORMATION_TARGET_FILTER_KEY);
    }

    private getSemanticStateDependencies(): UnitSearchSemanticStateDependencies {
        return {
            getDropdownOptionUniverse: (filterKey: string) => this.getDropdownOptionUniverse(filterKey).map(option => option.name),
            getExternalDropdownValues: (filterKey: string) => {
                if (filterKey === 'era') {
                    return this.dataService.getEras().map(era => era.name);
                }
                if (filterKey === 'faction') {
                    return this.dataService.getFactions().map(faction => faction.name);
                }
                if (filterKey === 'availabilityRarity') {
                    return [...MEGAMEK_AVAILABILITY_ALL_RARITY_OPTIONS];
                }
                if (filterKey === 'availabilityFrom') {
                    return [...MEGAMEK_AVAILABILITY_FROM_FILTER_OPTIONS];
                }
                if (filterKey === 'forcePack') {
                    return getForcePacks().map(pack => pack.name);
                }
                return [];
            },
            getDisplayName: (filterKey: string, value: string) => {
                const conf = getAdvancedFilterConfigByKey(filterKey);
                const fn = conf?.displayNameFn ?? this.displayNameFns[filterKey];
                return fn?.(value);
            },
        };
    }

    private getDropdownValuesDependencies(): UnitSearchDropdownValuesDependencies {
        return {
            getDropdownOptionUniverse: (filterKey: string) => this.getIndexedUniverseNames(filterKey),
            getExternalDropdownValues: (filterKey: string) => {
                if (filterKey === 'era') {
                    return this.dataService.getEras().map(era => era.name);
                }
                if (filterKey === 'faction') {
                    return this.dataService.getFactions().map(faction => faction.name);
                }
                if (filterKey === 'availabilityRarity') {
                    return [...MEGAMEK_AVAILABILITY_ALL_RARITY_OPTIONS];
                }
                if (filterKey === 'availabilityFrom') {
                    return [...MEGAMEK_AVAILABILITY_FROM_FILTER_OPTIONS];
                }
                if (filterKey === 'forcePack') {
                    return getForcePacks().map(pack => pack.name);
                }
                return [];
            },
            units: this.units,
            getProperty,
        };
    }

    private getApplicableFilterState(state: FilterState): FilterState {
        const availabilitySource = this.optionsService.options().availabilitySource;
        const applicableState: FilterState = {};

        for (const [key, value] of Object.entries(state)) {
            const conf = getAdvancedFilterConfigByKey(key);
            if (conf && !isFilterAvailableForAvailabilitySource(conf, availabilitySource)) {
                continue;
            }

            applicableState[key] = value;
        }

        return applicableState;
    }

    private getSelectedRegularDropdownNames(filterStateEntry?: FilterState[string]): string[] {
        if (!filterStateEntry?.interactedWith) {
            return [];
        }

        return getSelectedPositiveDropdownNames(filterStateEntry.value);
    }

    private getPositiveFactionNames(filterStateEntry?: FilterState[string]): string[] {
        if (!filterStateEntry?.interactedWith) {
            return [];
        }

        return getPositiveDropdownNamesFromFilter(
            normalizeMultiStateSelection(filterStateEntry.value),
            this.dataService.getFactions().map(faction => faction.name),
            filterStateEntry.wildcardPatterns,
        );
    }

    private resolveFactionNamesFromFilter(filterStateEntry?: FilterState[string]): ResolvedDropdownNames {
        if (!filterStateEntry?.interactedWith) {
            return { or: [], and: [], not: [] };
        }

        return resolveDropdownNamesFromFilter(
            normalizeMultiStateSelection(filterStateEntry.value),
            this.dataService.getFactions().map((faction) => faction.name),
            filterStateEntry.wildcardPatterns,
        );
    }

    private resolveEraNamesFromFilter(filterStateEntry?: FilterState[string]): ResolvedDropdownNames {
        if (!filterStateEntry?.interactedWith) {
            return { or: [], and: [], not: [] };
        }

        return resolveDropdownNamesFromFilter(
            normalizeMultiStateSelection(filterStateEntry.value),
            this.dataService.getEras().map((era) => era.name),
            filterStateEntry.wildcardPatterns,
        );
    }

    private buildFormationCompatibleFactionFilterState(
        definition: FormationTypeDefinition | null,
        filterStateEntry?: FilterState[string],
    ): FilterState[string] | null | undefined {
        if (!definition?.exclusiveFaction?.length) {
            return undefined;
        }

        const allFactionNames = this.dataService.getFactions().map((faction) => faction.name);
        const resolved = this.resolveFactionNamesFromFilter(filterStateEntry);
        const excludedFactionNames = new Set(resolved.not);
        const positiveFactionNames = [...resolved.or, ...resolved.and];
        const candidateFactionNames = (positiveFactionNames.length > 0 ? positiveFactionNames : allFactionNames)
            .filter((factionName) => !excludedFactionNames.has(factionName));
        const compatibleFactionNames = [...new Set(candidateFactionNames)].filter((factionName) => (
            FormationAnalyzer.isFormationAvailableForFaction(
                definition,
                this.dataService.getFactionByName(factionName) ?? factionName,
            )
        ));

        if (compatibleFactionNames.length === 0) {
            return null;
        }

        return {
            interactedWith: true,
            value: Object.fromEntries(compatibleFactionNames.map((factionName) => [
                factionName,
                {
                    name: factionName,
                    state: 'or',
                    count: 1,
                },
            ])),
        };
    }

    private buildFormationCompatibleAvailabilityState(
        definition: FormationTypeDefinition | null,
        state: FilterState,
    ): FilterState | null {
        const factionFilterState = this.buildFormationCompatibleFactionFilterState(definition, state['faction']);
        if (factionFilterState === undefined) {
            return state;
        }

        if (factionFilterState === null) {
            return null;
        }

        return {
            ...state,
            faction: factionFilterState,
        };
    }

    private getAvailabilitySelectionScopeParts(state: FilterState): AvailabilitySelectionScopeParts {
        const cached = this.availabilitySelectionScopePartsCache.get(state);
        if (cached) {
            return cached;
        }

        const parts: AvailabilitySelectionScopeParts = {
            eraNames: this.getSelectedRegularDropdownNames(state['era']),
            factionNames: this.getPositiveFactionNames(state['faction']),
            availabilityFromNames: this.getSelectedRegularDropdownNames(state['availabilityFrom']),
            availabilityRarityNames: this.getSelectedRegularDropdownNames(state['availabilityRarity']) as MegaMekAvailabilityRarity[],
        };
        this.availabilitySelectionScopePartsCache.set(state, parts);
        return parts;
    }

    private useAllScopedMegaMekAvailabilityOptions(): boolean {
        return this.optionsService.options().megaMekAvailabilityFiltersUseAllScopedOptions;
    }

    private buildMegaMekAvailabilityScope(
        state: FilterState,
        options: { includeAvailabilityFrom?: boolean } = {},
    ): AvailabilityFilterScope | undefined {
        const { eraNames, factionNames, availabilityFromNames } = this.getAvailabilitySelectionScopeParts(state);
        const scope: AvailabilityFilterScope = this.unitAvailabilitySource.useMegaMekAvailability()
            ? {}
            : { bridgeThroughMulMembership: true };
        const includeAvailabilityFrom = options.includeAvailabilityFrom ?? true;

        if (eraNames.length > 0) {
            scope.eraNames = eraNames;
        }
        if (factionNames.length > 0) {
            scope.factionNames = factionNames;
        }
        if (includeAvailabilityFrom && availabilityFromNames.length > 0) {
            scope.availabilityFromNames = availabilityFromNames;
        }

        return Object.keys(scope).length > 0 ? scope : undefined;
    }

    private buildUniqueScope(state: FilterState): AvailabilityFilterScope {
        const { availabilityRarityNames } = this.getAvailabilitySelectionScopeParts(state);
        return {
            ...this.buildMegaMekAvailabilityScope(state),
            ...(availabilityRarityNames.length ? { availabilityRarityNames } : {}),
        };
    }

    private buildMegaMekRaritySortScope(state: FilterState): AvailabilityFilterScope | undefined {
        const { availabilityRarityNames } = this.getAvailabilitySelectionScopeParts(state);
        const scope = this.buildMegaMekAvailabilityScope(state, { includeAvailabilityFrom: true });
        const selectedSort = this.selectedSort();
        const scopedSort: AvailabilityFilterScope = !isMegaMekRaritySortKey(selectedSort)
            ? { ...(scope ?? {}) }
            : {
                ...(scope ?? {}),
                availabilityFromNames: [...getMegaMekRaritySortAvailabilitySources(selectedSort)],
            };

        if (this.useAllScopedMegaMekAvailabilityOptions() && availabilityRarityNames.length > 0) {
            scopedSort.availabilityRarityNames = availabilityRarityNames;
        }

        return Object.keys(scopedSort).length > 0 ? scopedSort : undefined;
    }

    private readonly megaMekAvailabilityDisplayScope = computed(() => {
        return this.buildMegaMekAvailabilityScope(this.getApplicableFilterState(this.effectiveFilterState()), {
            includeAvailabilityFrom: false,
        });
    });

    private readonly megaMekRaritySortScope = computed(() => {
        return this.buildMegaMekRaritySortScope(this.getApplicableFilterState(this.effectiveFilterState()));
    });

    private readonly megaMekRaritySortContext = computed<MegaMekAvailabilityFilterContext | null>(() => {
        return this.availabilityQueries.resolveContext(this.megaMekRaritySortScope(), this.useAllScopedMegaMekAvailabilityOptions());
    });

    private getMegaMekRaritySortScoreFromContext(unit: UnitSummary, context: MegaMekAvailabilityFilterContext | null): number {
        if (context === null) {
            return 0;
        }

        return this.unitAvailabilitySource.getMegaMekAvailabilityScore(unit, context);
    }

    public getMegaMekRaritySortScore(unit: UnitSummary, scope?: AvailabilityFilterScope): number {
        if (scope === undefined) {
            return this.getMegaMekRaritySortScoreFromContext(unit, this.megaMekRaritySortContext());
        }

        return this.getMegaMekRaritySortScoreFromContext(unit, this.availabilityQueries.resolveContext(scope, this.useAllScopedMegaMekAvailabilityOptions()));
    }

    public getMegaMekAvailabilityBadges(unit: UnitSummary, scope?: AvailabilityFilterScope): readonly MegaMekUnitAvailabilityDetail[] {
        const state = this.getApplicableFilterState(this.effectiveFilterState());
        const currentSelection = this.getAvailabilitySelectionScopeParts(state);
        const uniqueOnly = state['unique']?.interactedWith && normalizeTriStateBooleanFilterValue(state['unique'].value) === 'or';
        const selectionScope = scope ?? this.megaMekAvailabilityDisplayScope();
        return this.availabilityQueries.getBadges(unit, {
            ...selectionScope,
            availabilityFromNames: selectionScope?.availabilityFromNames ?? currentSelection.availabilityFromNames,
            availabilityRarityNames: selectionScope?.availabilityRarityNames ?? currentSelection.availabilityRarityNames,
        }, this.useAllScopedMegaMekAvailabilityOptions(), uniqueOnly);
    }

    public getDropdownOptionsForFormationTarget(
        filterKey: 'era' | 'faction',
        definition: FormationTypeDefinition | null,
    ): DropdownOption[] | null {
        const conf = getAdvancedFilterConfigByKey(filterKey);
        if (!conf || conf.type !== AdvFilterType.DROPDOWN || !isFilterAvailableForAvailabilitySource(conf, this.optionsService.options().availabilitySource)) {
            return null;
        }

        const state = this.stripFormationTargetFilterState(this.getApplicableFilterState(this.effectiveFilterState()));
        this.tagsVersion();
        const contextUnits = this.getAvailabilityCascadeContextUnits(state);

        return this.buildMegaMekAvailabilityDropdownOptions(conf, contextUnits, state, definition);
    }

    private getAvailabilityCascadeContextUnits(state: FilterState): UnitSummary[] {
        let baseUnits = this.units;
        const textSearch = this.effectiveTextSearch();
        if (textSearch) {
            const textTokens = parseSearchQuery(textSearch);
            baseUnits = baseUnits.filter(unit => {
                const searchableText = unit._searchKey || `${unit.chassis ?? ''} ${unit.model ?? ''}`.toLowerCase();
                return matchesSearch(searchableText, textTokens, true);
            });
        }

        const nonAvailabilityState = Object.fromEntries(
            Object.entries(state).filter(([key, value]) => (
                value.interactedWith && !AVAILABILITY_CASCADE_FILTER_KEYS.has(key)
            )),
        ) as FilterState;

        return Object.keys(nonAvailabilityState).length === 0
            ? baseUnits
            : applyFilterStateToUnits({
                units: baseUnits,
                state: nonAvailabilityState,
                dependencies: this.getUnitFilterKernelDependencies(),
            });
    }

    private getFormationTargetDefinitionOverride(
        activeFormationOverride: FormationTypeDefinition | null | undefined,
    ): FormationTypeDefinition | null {
        return activeFormationOverride === undefined
            ? this.getActiveFormationTargetDefinition(this.gameService.currentGameSystem())
            : activeFormationOverride;
    }

    private buildMegaMekAvailabilityDropdownOptions(
        conf: AdvFilterConfig,
        contextUnits: UnitSummary[],
        state: FilterState,
        activeFormationOverride?: FormationTypeDefinition | null,
    ): { name: string; img?: string; displayName?: string; available: boolean }[] | null {
        const useMegaMekAvailability = this.unitAvailabilitySource.useMegaMekAvailability();
        const { availabilityFromNames, availabilityRarityNames } = this.getAvailabilitySelectionScopeParts(state);
        const useScopedAvailabilityDropdowns = useMegaMekAvailability
            || availabilityFromNames.length > 0
            || availabilityRarityNames.length > 0;

        // A design can be tagged for one faction while remaining ordinary for another.
        // Test each option in its own scope, including when excluding Unique.
        const unique = state['unique']?.interactedWith ? normalizeTriStateBooleanFilterValue(state['unique'].value) : null;
        if (unique !== null && (conf.key === 'era' || conf.key === 'faction')) {
            const taggedOnly = unique === 'or';
            const candidates = taggedOnly
                ? contextUnits.filter(unit => this.availabilityQueries.unitIsUnique(unit))
                : contextUnits;
            return this.buildExternalDropdownOptions(conf, candidates, state, activeFormationOverride, taggedOnly);
        }

        if (conf.key === 'era') {
            return useScopedAvailabilityDropdowns
                ? this.buildMegaMekEraDropdownOptions(conf, contextUnits, state, activeFormationOverride)
                : this.buildExternalDropdownOptions(conf, contextUnits, state, activeFormationOverride);
        }

        if (conf.key === 'faction') {
            return useScopedAvailabilityDropdowns
                ? this.buildMegaMekFactionDropdownOptions(conf, contextUnits, state, activeFormationOverride)
                : this.buildExternalDropdownOptions(conf, contextUnits, state, activeFormationOverride);
        }

        if (conf.key === 'availabilityRarity' || conf.key === 'availabilityFrom') {
            return this.availabilityQueries.getFacetOptions(conf.key, contextUnits, this.buildUniqueScope(state),
                unique === null ? undefined : unique === 'or');
        }

        return null;
    }

    private buildExternalDropdownCandidateState(
        currentFilterState: FilterState[string] | undefined,
        optionName: string,
    ): FilterState[string] {
        const currentSelection = currentFilterState?.interactedWith
            ? normalizeMultiStateSelection(currentFilterState.value)
            : {};
        const hasAndSelections = Object.values(currentSelection).some((selection) => selection.state === 'and');

        if (!hasAndSelections) {
            return {
                value: {
                    [optionName]: {
                        name: optionName,
                        state: 'or',
                        count: 1,
                    },
                },
                interactedWith: true,
            };
        }

        const nextSelection: MultiStateSelection = { ...currentSelection };
        if (!nextSelection[optionName]) {
            nextSelection[optionName] = {
                name: optionName,
                state: 'and',
                count: 1,
            };
        }

        return {
            ...currentFilterState,
            value: nextSelection,
            interactedWith: true,
        };
    }

    private buildExternalDropdownOptions(
        conf: AdvFilterConfig,
        contextUnits: UnitSummary[],
        state: FilterState,
        activeFormationOverride?: FormationTypeDefinition | null,
        unique?: boolean,
    ): { name: string; img?: string; displayName?: string; available: boolean }[] | null {
        if (conf.key !== 'era' && conf.key !== 'faction') {
            return null;
        }

        const contextUnitIds = new Set(contextUnits.map(unit => unit.uuid));
        const currentFilterState = state[conf.key];
        const activeFormation = conf.key === 'faction'
            ? this.getFormationTargetDefinitionOverride(activeFormationOverride)
            : null;
        const formationConstrainedState = conf.key === 'era'
            ? this.buildFormationCompatibleAvailabilityState(
                this.getFormationTargetDefinitionOverride(activeFormationOverride),
                state,
            )
            : state;

        const options = this.getDropdownOptionUniverse(conf.key).map((option) => {
            const candidateFilterState = this.buildExternalDropdownCandidateState(currentFilterState, option.name);
            const candidateUnitIds = formationConstrainedState === null
                ? new Set<string>()
                : conf.key === 'era'
                    ? this.getUnitIdsForExternalFilters(candidateFilterState, formationConstrainedState['faction'])
                    : this.getUnitIdsForExternalFilters(state['era'], candidateFilterState);

            let available = candidateUnitIds !== null && setHasAny(contextUnitIds, candidateUnitIds)
                && this.isFormationAvailableForAnyFaction(activeFormation, [option.name]);
            if (available && unique !== undefined && candidateUnitIds) {
                const scope = this.buildUniqueScope({ ...formationConstrainedState, [conf.key]: candidateFilterState });
                const rat = !unique && (state['availabilityFrom']?.interactedWith || state['availabilityRarity']?.interactedWith)
                    ? this.getMegaMekOptionScopeUnitIds(scope, state) : undefined;
                available = contextUnits.some(unit => candidateUnitIds.has(unit.uuid) && (!rat || rat.has(unit.uuid))
                    && this.availabilityQueries.unitIsUnique(unit, scope) === unique);
            }
            return {
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                available,
            };
        });

        return sortDropdownOptionObjects(options, conf.sortOptions);
    }

    private buildMegaMekEraDropdownOptions(
        conf: AdvFilterConfig,
        contextUnits: UnitSummary[],
        state: FilterState,
        activeFormationOverride?: FormationTypeDefinition | null,
    ): { name: string; img?: string; displayName?: string; available: boolean }[] {
        const formationConstrainedState = this.buildFormationCompatibleAvailabilityState(
            this.getFormationTargetDefinitionOverride(activeFormationOverride),
            state,
        );
        if (formationConstrainedState === null) {
            const options = this.getDropdownOptionUniverse(conf.key).map((option) => ({
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                available: false,
            }));

            return sortDropdownOptionObjects(options, conf.sortOptions);
        }

        const availabilityState = formationConstrainedState;
        const { factionNames } = this.getAvailabilitySelectionScopeParts(availabilityState);
        const extinctFactionName = this.dataService.getFactionById(MULFACTION_EXTINCT)?.name;
        if (!extinctFactionName || !factionNames.includes(extinctFactionName)) {
            const availableEraIds = this.availabilityQueries.collectAvailableOptionIds(contextUnits, this.getAvailabilitySelectionScopeParts(availabilityState), 'era', this.useAllScopedMegaMekAvailabilityOptions());
            const options = this.getDropdownOptionUniverse(conf.key).map((option) => ({
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                available: availableEraIds.has(this.dataService.getEraByName(option.name)?.id ?? -1),
            }));

            return sortDropdownOptionObjects(options, conf.sortOptions);
        }
        // The Extinct faction is derived per era, not from availability entries.
        const { availabilityFromNames } = this.getAvailabilitySelectionScopeParts(availabilityState);
        const contextUnitIds = new Set(contextUnits.map((unit) => unit.uuid));

        const options = this.getDropdownOptionUniverse(conf.key).map((option) => {
            const candidateScope: AvailabilityFilterScope = {
                eraNames: [option.name],
                ...(factionNames.length > 0 ? { factionNames } : {}),
                ...(availabilityFromNames.length > 0 ? { availabilityFromNames } : {}),
            };

            return {
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                available: setHasAny(contextUnitIds, this.getMegaMekOptionScopeUnitIds(candidateScope, availabilityState)),
            };
        });

        return sortDropdownOptionObjects(options, conf.sortOptions);
    }

    private buildMegaMekFactionDropdownOptions(
        conf: AdvFilterConfig,
        contextUnits: UnitSummary[],
        state: FilterState,
        activeFormationOverride?: FormationTypeDefinition | null,
    ): { name: string; img?: string; displayName?: string; available: boolean }[] {
        const activeFormation = this.getFormationTargetDefinitionOverride(activeFormationOverride);
        const useSelfFilteredFactionCandidates = this.unitAvailabilitySource.useMegaMekAvailability()
            && this.hasAndDropdownSelections(state['faction']);

        if (useSelfFilteredFactionCandidates) {
            const options = this.getDropdownOptionUniverse(conf.key).map((option) => ({
                name: option.name,
                ...(option.img ? { img: option.img } : {}),
                available: this.isFormationAvailableForAnyFaction(activeFormation, [option.name])
                    && this.isMegaMekFactionOptionAvailableWithSelfFilter(option.name, contextUnits, state),
            }));

            return sortDropdownOptionObjects(options, conf.sortOptions);
        }

        const availableFactionIds = this.availabilityQueries.collectAvailableOptionIds(contextUnits, this.getAvailabilitySelectionScopeParts(state), 'faction', this.useAllScopedMegaMekAvailabilityOptions());
        const { eraNames, availabilityFromNames } = this.getAvailabilitySelectionScopeParts(state);
        const contextUnitIds = new Set(contextUnits.map((unit) => unit.uuid));
        const extinctFactionName = this.dataService.getFactionById(MULFACTION_EXTINCT)?.name;
        const options = this.getDropdownOptionUniverse(conf.key).map((option) => ({
            name: option.name,
            ...(option.img ? { img: option.img } : {}),
            available: this.isFormationAvailableForAnyFaction(activeFormation, [option.name]) && (
                extinctFactionName && option.name === extinctFactionName
                    ? setHasAny(contextUnitIds, this.getMegaMekOptionScopeUnitIds({
                        ...(eraNames.length > 0 ? { eraNames } : {}),
                        factionNames: [option.name],
                        ...(availabilityFromNames.length > 0 ? { availabilityFromNames } : {}),
                    }, state))
                    : availableFactionIds.has(this.dataService.getFactionByName(option.name)?.id ?? -1)
            ),
        }));

        return sortDropdownOptionObjects(options, conf.sortOptions);
    }

    private hasAndDropdownSelections(filterStateEntry?: FilterState[string]): boolean {
        if (!filterStateEntry?.interactedWith) {
            return false;
        }

        return Object.values(normalizeMultiStateSelection(filterStateEntry.value))
            .some((selection) => selection.state === 'and');
    }

    private isMegaMekFactionOptionAvailableWithSelfFilter(
        optionName: string,
        contextUnits: UnitSummary[],
        state: FilterState,
    ): boolean {
        const { eraNames, availabilityFromNames } = this.getAvailabilitySelectionScopeParts(state);
        const contextUnitIds = new Set<string>(contextUnits.map((unit) => unit.uuid));
        const candidateFilterState = this.buildExternalDropdownCandidateState(state['faction'], optionName);
        const candidateMembershipUnitIds = this.getUnitIdsForExternalFilters(state['era'], candidateFilterState);
        if (!candidateMembershipUnitIds || candidateMembershipUnitIds.size === 0) {
            return false;
        }

        const candidateFactionNames = this.getPositiveFactionNames(candidateFilterState);
        if (candidateFactionNames.length === 0) {
            return false;
        }

        const candidateScope: AvailabilityFilterScope = {
            ...(eraNames.length > 0 ? { eraNames } : {}),
            factionNames: candidateFactionNames,
            ...(availabilityFromNames.length > 0 ? { availabilityFromNames } : {}),
        };
        const availabilityUnitIds = this.getMegaMekOptionScopeUnitIds(candidateScope, state);

        for (const unitId of candidateMembershipUnitIds) {
            if (contextUnitIds.has(unitId) && availabilityUnitIds.has(unitId)) {
                return true;
            }
        }

        return false;
    }

    private getMegaMekOptionScopeUnitIds(
        scope: AvailabilityFilterScope,
        state: FilterState,
    ): ReadonlySet<string> {
        const { availabilityFromNames, availabilityRarityNames } = this.getAvailabilitySelectionScopeParts(state);
        return this.availabilityQueries.getCandidateUnitIds(
            scope,
            scope.availabilityFromNames ?? availabilityFromNames,
            availabilityRarityNames,
        );
    }

    public setSearchText(rawText: string): string {
        const gameSystem = this.gameService.currentGameSystem();
        const semanticKeys = getSemanticFilterKeysFromParsed(parseSemanticQueryAST(rawText, gameSystem));
        const formationTargetInSearchText = semanticKeys.has(FORMATION_TARGET_FILTER_KEY);
        const next = buildPromotedSearchText({
            rawText,
            gameSystem,
            manualState: formationTargetInSearchText
                ? this.stripFormationTargetFilterState(this.filterState())
                : this.filterState(),
            totalRanges: this.totalRangesCache,
            ...this.getSemanticStateDependencies(),
        });

        this.searchText.set(next.text);
        if (next.promotedKeys.length > 0 || formationTargetInSearchText) {
            this.filterState.update(current => {
                const updated = { ...current };
                for (const key of next.promotedKeys) {
                    delete updated[key];
                }
                if (formationTargetInSearchText) {
                    delete updated[FORMATION_TARGET_FILTER_KEY];
                }
                return updated;
            });
        }

        return next.text;
    }

    /**
     * Semantic filter state derived from parsed tokens in the search text.
     * Uses AST parser to properly handle brackets and boolean operators.
     * This is ALWAYS computed - semantic text is the source of truth for filters it contains.
     */
    private readonly semanticFilterState = computed((): FilterState => {
        const parsed = this.semanticParsedAST();
        if (parsed.tokens.length === 0) return {};

        return canonicalizeSemanticFilterState(
            tokensToFilterState(
                getCommittedSemanticTokens(parsed.tokens),
                this.gameService.currentGameSystem(),
                this.totalRangesCache
            ),
            this.getSemanticStateDependencies(),
        );
    });

    readonly semanticFormationTargetId = computed((): string | null => {
        return this.getFormationTargetIdFromState(
            this.semanticFilterState()[FORMATION_TARGET_FILTER_KEY],
            this.gameService.currentGameSystem(),
        );
    });

    getActiveFormationTargetDefinition(gameSystem: GameSystem): FormationTypeDefinition | null {
        const formationId = this.getFormationTargetIdFromState(
            this.effectiveFilterState()[FORMATION_TARGET_FILTER_KEY],
            gameSystem,
        );

        return formationId
            ? FormationAnalyzer.getDefinitionById(formationId, gameSystem)
            : null;
    }

    getFormationTargetOptions(gameSystem: GameSystem): DropdownOption[] {
        const activeFactionNames = this.getPositiveFactionNames(this.effectiveFilterState()['faction']);
        const definitions = this.getFormationTargetDefinitions(gameSystem);
        return [
            { name: '', displayName: 'Any' },
            ...definitions.map((definition) => ({
                name: definition.id,
                displayName: getFormationDropdownDisplayName(definition),
                available: this.isFormationAvailableForAnyFaction(definition, activeFactionNames),
            })),
        ];
    }

    private isFormationAvailableForAnyFaction(
        definition: FormationTypeDefinition | null,
        factionNames: readonly string[],
    ): boolean {
        return !definition?.exclusiveFaction?.length
            || factionNames.length === 0
            || factionNames.some((factionName) => FormationAnalyzer.isFormationAvailableForFaction(
                definition,
                this.dataService.getFactionByName(factionName) ?? factionName,
            ));
    }

    /**
     * Effective filter state - combines manual filterState with semantic filters.
     * - For filters in semantic text: semantic state is used (it's the source of truth)
     * - For filters only in UI: filterState is used
     * - UI filterState for linked filters is kept in sync for display purposes
     */
    readonly effectiveFilterState = computed((): FilterState => {
        const manual = this.filterState();
        const semantic = this.semanticFilterState();
        const semanticKeys = this.semanticFilterKeys();

        // Start with manual filters that are NOT in semantic text
        const result: FilterState = {};

        for (const [key, state] of Object.entries(manual)) {
            if (!semanticKeys.has(key)) {
                // This filter is UI-only, use it as-is
                result[key] = state;
            }
        }

        // Add all semantic filters - they take precedence
        for (const [key, state] of Object.entries(semantic)) {
            result[key] = state;
        }

        return result;
    });

    private getUiOnlyFilterState(manualState: FilterState, semanticKeys: Set<string>): FilterState {
        const result: FilterState = {};

        for (const [key, state] of Object.entries(manualState)) {
            if (!semanticKeys.has(key) && state.interactedWith) {
                result[key] = state;
            }
        }

        return result;
    }

    private stripFormationTargetFilterState(state: FilterState): FilterState {
        const stripped = { ...state };
        delete stripped[FORMATION_TARGET_FILTER_KEY];
        return stripped;
    }

    private applyRemainingBudgetLimit(units: readonly UnitSummary[], telemetryStages?: SearchTelemetryStage[]): UnitSummary[] {
        if (this.budgetMode() !== 'force-limit') {
            return units as UnitSummary[];
        }
        const budgetLimit = this.bvPvLimit();
        if (budgetLimit <= 0) {
            return units as UnitSummary[];
        }

        const remainingBudget = budgetLimit - this.forceTotalBvPv();
        if (remainingBudget < 0) {
            return [];
        }

        const filterUnits = () => {
            const isAlphaStrike = this.gameService.currentGameSystem() === GameSystem.AS;
            return units.filter((unit) => {
                const unitValue = isAlphaStrike ? this.getAdjustedPV(unit) : this.getAdjustedBV(unit);
                return unitValue <= remainingBudget;
            });
        };

        if (!telemetryStages) {
            return filterUnits();
        }

        return measureStage(
            telemetryStages,
            'budget-filter',
            units.length,
            filterUnits,
            (value) => value.length,
        );
    }

    private applyFormationTargetFilter(units: UnitSummary[], telemetryStages?: SearchTelemetryStage[]): UnitSummary[] {
        if (this.hasSemanticFormationTarget()) {
            return units;
        }

        const target = this.formationTarget();
        if (!target || units.length === 0) {
            return units;
        }

        const definition = FormationAnalyzer.getDefinitionById(target.formationId, target.gameSystem);
        if (!definition || !FormationSolver.hasBlueprint(definition.id)) {
            return [];
        }

        const search = this.prepareFormationTargetSearch(definition, target);
        if (search.current.status === 'invalid') return [];
        const applyTargetFilter = () => units.filter(unit => {
            const candidate = this.createFormationCandidateUnit(unit, target);
            return search.evaluateCandidate(candidate).allowed;
        });

        if (!telemetryStages) {
            return applyTargetFilter();
        }

        return measureStage(
            telemetryStages,
            'formation-target-filter',
            units.length,
            applyTargetFilter,
            (value) => value.length,
        );
    }

    private createFormationCandidateUnit(unit: UnitSummary, target: FormationSearchTarget): FormationUnitLike {
        const baseForce = target.existingUnits[0]?.force ?? {
            faction: () => null,
        };

        return {
            force: baseForce,
            getFormationSummary: () => unit,
            pilotSkill: () => this.pilotGunnerySkill(),
            gunnerySkill: () => this.pilotGunnerySkill(),
        };
    }

    private getFormationTargetDefinitions(gameSystem: GameSystem): FormationTypeDefinition[] {
        const definitions: FormationTypeDefinition[] = [];
        const seen = new Set<string>();

        for (const definition of getFormationDefinitions(gameSystem)) {
            if (!FormationSolver.hasBlueprint(definition.id)) {
                continue;
            }

            const resolved = FormationAnalyzer.getDefinitionById(definition.id, gameSystem);
            if (!resolved || seen.has(resolved.id)) {
                continue;
            }

            definitions.push(resolved);
            seen.add(resolved.id);
        }

        return definitions.sort((left, right) => (
            left.name.localeCompare(right.name) || left.id.localeCompare(right.id)
        ));
    }

    private getFormationTargetSemanticNames(gameSystem: GameSystem): string[] {
        const names = new Set<string>();
        for (const definition of this.getFormationTargetDefinitions(gameSystem)) {
            for (const name of getFormationNameMatchStrings(definition)) {
                names.add(name);
            }
        }
        return Array.from(names);
    }

    private resolveFormationTargetDefinition(value: string, gameSystem: GameSystem): FormationTypeDefinition | null {
        return FormationAnalyzer.resolveDefinition(value, gameSystem);
    }

    private getFormationTargetIdFromState(state: FilterState[string] | undefined, gameSystem: GameSystem): string | null {
        if (!state?.interactedWith || !Array.isArray(state.value) || state.value.length !== 1 || state.wildcardPatterns?.length) {
            return null;
        }

        return this.resolveFormationTargetDefinition(String(state.value[0]), gameSystem)?.id ?? null;
    }

    private createFormationSearchTarget(formationId: string, gameSystem: GameSystem): FormationSearchTarget | null {
        const definition = FormationAnalyzer.getDefinitionById(formationId, gameSystem);
        if (!definition) {
            return null;
        }

        return {
            formationId: definition.id,
            existingUnits: this.formationTargetExistingUnitsState(),
            gameSystem,
            minUnits: definition.minUnits,
            maxUnits: definition.maxUnits,
        };
    }

    private getFormationTargetSemanticValue(formationId: string, gameSystem: GameSystem): string {
        return FormationAnalyzer.getDefinitionById(formationId, gameSystem)?.name ?? formationId;
    }

    private prepareFormationTargetSearch(definition: FormationTypeDefinition, target: FormationSearchTarget) {
        const faction = target.existingUnits[0]?.force.faction();
        return FormationSolver.prepareSearch(definition, target.existingUnits, target.gameSystem, {
            minUnits: target.minUnits, maxUnits: target.maxUnits,
            unavailableReason: faction ? FormationAnalyzer.getFormationUnavailableReason(definition, undefined, faction) : undefined,
        });
    }

    private prepareFormationTargetMatcher(formationName: string, gameSystem: GameSystem): (unit: UnitSummary) => boolean {
        const definition = this.resolveFormationTargetDefinition(formationName, gameSystem);
        if (!definition || !FormationSolver.hasBlueprint(definition.id)) {
            return () => false;
        }

        const target = this.createFormationSearchTarget(definition.id, gameSystem)!;
        const search = this.prepareFormationTargetSearch(definition, target);
        if (search.current.status === 'invalid') return () => false;
        return unit => search.evaluateCandidate(this.createFormationCandidateUnit(unit, target)).allowed;
    }

    constructor() {
        effect(() => {
            this.dataService.searchCorpusVersion();
            if (this.isDataReady()) {
                this.resetSearchTelemetry();
                this.calculateTotalRanges();
            }
        });
        effect(() => {
            this.dataService.tagsVersion(); // depend on tags version
            this.invalidateTagsCache();
        });
        effect(() => {
            this.pilotGunnerySkill();
            this.pilotPilotingSkill();

            if (this.isDataReady()) {
                this.recalculateBVRange();
                this.recalculatePVRange();
            }
        });
        // Reset sort when game system changes (sort options differ between CBT and AS)
        let previousGameSystem: GameSystem | null = null;
        effect(() => {
            const currentGameSystem = this.gameService.currentGameSystem();
            if (previousGameSystem !== null && previousGameSystem !== currentGameSystem) {
                // Game system changed, reset sort to relevance
                untracked(() => {
                    this.selectedSort.set('');
                    const mode = this.budgetMode();
                    if (currentGameSystem === GameSystem.AS && mode === 'bv-normalization') {
                        this.budgetMode.set('pv-normalization');
                    } else if (currentGameSystem === GameSystem.CBT && mode === 'pv-normalization') {
                        this.budgetMode.set('bv-normalization');
                    }
                });
            }
            previousGameSystem = currentGameSystem;
        });
        // When query becomes complex, convert UI-only filters to semantic text
        // This ensures filters aren't silently applied without being visible
        this.setupComplexQueryFilterConversion();
        this.loadFiltersFromUrlOnStartup();
        this.updateUrlOnFiltersChange();
    }

    /**
     * When the query becomes complex (OR, nested brackets), UI filter controls are disabled.
     * This effect converts any UI-only filters (not in semantic text) to semantic form
     * and appends them to the search text, then clears the UI filter state.
     * This ensures all active filters are visible in the query.
     */
    private setupComplexQueryFilterConversion(): void {
        let wasComplex = false;

        effect(() => {
            const isComplex = this.isComplexQuery();
            const semanticKeys = this.semanticFilterKeys();
            const manualFilters = this.filterState();

            // Only act when transitioning TO complex mode
            if (isComplex && !wasComplex) {
                // Find UI-only filters that need conversion
                const uiOnlyFilters: FilterState = {};
                for (const [key, state] of Object.entries(manualFilters)) {
                    if (!semanticKeys.has(key) && state.interactedWith) {
                        uiOnlyFilters[key] = state;
                    }
                }

                if (Object.keys(uiOnlyFilters).length > 0) {
                    // Convert UI-only filters to semantic text
                    const uiFiltersText = filterStateToSemanticText(
                        uiOnlyFilters,
                        '', // No text search - we're just converting filters
                        this.totalRangesCache
                    );

                    if (uiFiltersText.trim()) {
                        // Append to current search text (wrapped in parens for clarity)
                        const currentText = this.searchText().trim();
                        const newText = currentText
                            ? `${currentText} (${uiFiltersText.trim()})`
                            : uiFiltersText.trim();

                        this.isSyncingToText = true;
                        try {
                            this.searchText.set(newText);
                        } finally {
                            this.isSyncingToText = false;
                        }

                        // Clear the UI-only filters from filterState
                        const updatedFilters = { ...manualFilters };
                        for (const key of Object.keys(uiOnlyFilters)) {
                            delete updatedFilters[key];
                        }
                        this.filterState.set(updatedFilters);
                    }
                }
            }

            wasComplex = isComplex;
        });
    }

    dynamicInternalLabel = computed(() => {
        const units = this.filteredUnits();
        if (units.length === 0) return 'Structure / Squad Size';
        const hasInfantry = units.some(u => u.type === 'Infantry');
        const hasNonInfantry = units.some(u => u.type !== 'Infantry');
        if (hasInfantry && !hasNonInfantry) return 'Squad Size';
        if (!hasInfantry) return 'Structure';
        return 'Structure / Squad Size';
    });

    searchTokens = computed((): SearchTokensGroup[] => {
        return parseSearchQuery(this.effectiveTextSearch());
    });

    private recalculateBVRange() {
        const units = this.units;
        if (units.length === 0) return;

        let min = Infinity, max = -Infinity;
        for (const u of units) {
            const bv = this.getAdjustedBV(u);
            if (bv > 0) {
                if (bv < min) min = bv;
                if (bv > max) max = bv;
            }
        }

        if (min > max) return; // No valid values

        // Update the totalRangesCache which the computed signal depends on
        this.totalRangesCache['bv'] = [min, max];

        // Adjust current filter value to fit within new range if it exists
        const currentFilter = this.filterState()['bv'];
        if (currentFilter?.interactedWith) {
            const currentValue = currentFilter.value as [number, number];
            const adjustedValue: [number, number] = [
                Math.max(min, currentValue[0]),
                Math.min(max, currentValue[1])
            ];

            // Only update if the value actually changed
            if (adjustedValue[0] !== currentValue[0] || adjustedValue[1] !== currentValue[1]) {
                this.setFilter('bv', adjustedValue);
            }
        }
    }

    private recalculatePVRange() {
        const units = this.units;
        if (units.length === 0) return;

        let min = Infinity, max = -Infinity;
        for (const u of units) {
            const pv = this.getAdjustedPV(u);
            if (pv > 0) {
                if (pv < min) min = pv;
                if (pv > max) max = pv;
            }
        }

        if (min > max) return; // No valid values

        // Update the totalRangesCache which the computed signal depends on
        this.totalRangesCache['as.PV'] = [min, max];
        // Adjust current filter value to fit within new range if it exists
        const currentFilter = this.filterState()['as.PV'];
        if (currentFilter?.interactedWith) {
            const currentValue = currentFilter.value as [number, number];
            const adjustedValue: [number, number] = [
                Math.max(min, currentValue[0]),
                Math.min(max, currentValue[1])
            ];

            // Only update if the value actually changed
            if (adjustedValue[0] !== currentValue[0] || adjustedValue[1] !== currentValue[1]) {
                this.setFilter('as.PV', adjustedValue);
            }
        }
    }

    private calculateTotalRanges() {
        const rangeFilters = ADVANCED_FILTERS.filter(f => f.type === AdvFilterType.RANGE);
        for (const conf of rangeFilters) {
            if (conf.key === 'bv') {
                // Special handling for BV to use adjusted values
                let min = Infinity, max = -Infinity;
                for (const u of this.units) {
                    const bv = this.getAdjustedBV(u);
                    if (bv > 0) {
                        if (bv < min) min = bv;
                        if (bv > max) max = bv;
                    }
                }
                this.totalRangesCache['bv'] = min <= max ? [min, max] : [0, 0];
            } else if (conf.key === 'as.PV') {
                // Special handling for PV to use adjusted values
                let min = Infinity, max = -Infinity;
                for (const u of this.units) {
                    const pv = this.getAdjustedPV(u);
                    if (pv > 0) {
                        if (pv < min) min = pv;
                        if (pv > max) max = pv;
                    }
                }
                this.totalRangesCache['as.PV'] = min <= max ? [min, max] : [0, 0];
            } else if (conf.key === 'as._mv') {
                // Special handling for AS movement - collect ALL values from MVm
                let min = Infinity, max = -Infinity;
                for (const u of this.units) {
                    const mvm = u.as?.MVm;
                    if (mvm) {
                        for (const v of Object.values(mvm) as number[]) {
                            if (v < min) min = v;
                            if (v > max) max = v;
                        }
                    }
                }
                this.totalRangesCache['as._mv'] = min <= max ? [min, max] : [0, 0];
            } else {
                const allValues = this.getValidFilterValues(this.units, conf);
                if (allValues.length > 0) {
                    let min = allValues[0], max = allValues[0];
                    for (let i = 1; i < allValues.length; i++) {
                        const v = allValues[i];
                        if (v < min) min = v;
                        if (v > max) max = v;
                    }
                    this.totalRangesCache[conf.key] = [min, max];
                } else {
                    this.totalRangesCache[conf.key] = [0, 0];
                }
            }
        }
    }

    get isDataReady() { return this.dataService.isDataReady; }
    get units() { return this.isDataReady() ? this.dataService.getUnits() : []; }
    get summaries() { return this.isDataReady() ? this.dataService.getUnitSummaries() : []; }

    public setSortOrder(key: string) {
        this.selectedSort.set(normalizeUnitSearchPropertyKey(key));
    }

    public setSortDirection(direction: 'asc' | 'desc') {
        this.selectedSortDirection.set(direction);
    }

    private updateSearchTelemetry(snapshot: SearchTelemetrySnapshot): void {
        const logKey = `${snapshot.query}|${snapshot.unitCount}|${snapshot.resultCount}|${snapshot.sortKey}|${snapshot.sortDirection}`;
        const isNonEmptySearch = snapshot.query.trim().length > 0;
        const shouldLog = logKey !== this.lastSearchTelemetryLogKey
            && (snapshot.totalMs >= this.slowSearchTelemetryThresholdMs
                || (isNonEmptySearch && !this.hasLoggedNonEmptySearchTelemetry));

        if (shouldLog) {
            this.lastSearchTelemetryLogKey = logKey;
            if (isNonEmptySearch) this.hasLoggedNonEmptySearchTelemetry = true;
        }

        queueMicrotask(() => {
            this.searchTelemetryState.set(snapshot);

            if (shouldLog && this.lastSearchTelemetryLogKey === logKey) {
                const stageSummary = snapshot.stages
                    .map(stage => `${stage.name}=${stage.durationMs.toFixed(1)}ms`)
                    .join(', ');
                const usedHeapMiB = getUsedJsHeapMiB();
                const heapSummary = usedHeapMiB === null ? '' : `, heap=${usedHeapMiB.toFixed(1)}MiB`;
                const message = `Unit search telemetry: units=${snapshot.unitCount}, results=${snapshot.resultCount}, total=${snapshot.totalMs.toFixed(1)}ms${heapSummary}, query="${snapshot.query}" [${stageSummary}]`;
                this.logger.info(message);
            }
        });
    }

    private getIndexedUniverseNames(filterKey: string): string[] {
        return this.getDropdownOptionUniverse(filterKey).map(option => option.name);
    }

    private buildForcePackDropdownOptions(snapshot: AdvOptionsContextSnapshot, contextUnits: UnitSummary[]): { name: string; available: boolean }[] {
        const availablePackNames = getSnapshotForcePackNames(
            snapshot,
            contextUnits,
            unit => this.dataService.getForcePacksForUnit(unit),
        );

        return FORCE_PACK_OPTION_UNIVERSE.map(option => ({
            name: option.name,
            available: availablePackNames.has(option.name),
        }));
    }

    private getAvailableRangeForUnits(
        units: UnitSummary[],
        conf: AdvFilterConfig,
        fallbackRange: [number, number],
    ): [number, number] {
        let min = Infinity;
        let max = -Infinity;

        const includeValue = (value: number) => {
            if (value < min) min = value;
            if (value > max) max = value;
        };

        if (conf.key === 'bv') {
            for (const unit of units) {
                const adjustedBV = this.getAdjustedBV(unit);
                if (adjustedBV > 0) {
                    includeValue(adjustedBV);
                }
            }
        } else if (conf.key === 'as.PV') {
            for (const unit of units) {
                const adjustedPV = this.getAdjustedPV(unit);
                if (adjustedPV > 0) {
                    includeValue(adjustedPV);
                }
            }
        } else if (conf.key === 'as._mv') {
            for (const unit of units) {
                const movementValues = unit.as?.MVm;
                if (!movementValues) {
                    continue;
                }

                for (const value of Object.values(movementValues) as number[]) {
                    includeValue(value);
                }
            }
        } else {
            const ignoreSet = conf.ignoreValues ? new Set(conf.ignoreValues) : null;
            for (const unit of units) {
                const value = getProperty(unit, conf.key);
                if (typeof value !== 'number') {
                    continue;
                }
                if (ignoreSet?.has(value)) {
                    continue;
                }

                includeValue(value);
            }
        }

        return min <= max ? [min, max] : fallbackRange;
    }

    /**
     * Check if a unit belongs to a specific force pack by name.
     * Used for external filter evaluation in AST.
     * Matches by chassis+type+subtype combination.
     */
    public unitBelongsToForcePack(unit: UnitSummary, packName: string): boolean {
        return this.dataService.unitBelongsToForcePack(unit, packName);
    }

    private getUnitIdsForExternalFilters(
        eraFilterState?: FilterState[string],
        factionFilterState?: FilterState[string],
    ): ReadonlySet<string> | null {
        const resolvedEras = this.resolveEraNamesFromFilter(eraFilterState);
        const resolvedFactions = resolveDropdownNamesFromFilter(
            normalizeMultiStateSelection(factionFilterState?.value),
            this.dataService.getFactions().map(faction => faction.name),
            factionFilterState?.wildcardPatterns,
        );
        return this.availabilityQueries.getUnitIdsForSelection(resolvedEras, resolvedFactions);
    }

    private getUnitFilterKernelDependencies(): UnitFilterKernelDependencies {
        return {
            getProperty,
            getAdjustedBV: (unit: UnitSummary) => this.getAdjustedBV(unit),
            getAdjustedPV: (unit: UnitSummary) => this.getAdjustedPV(unit),
            getUnitIdsForExternalFilters: (eraFilterState, factionFilterState) =>
                this.getUnitIdsForExternalFilters(eraFilterState, factionFilterState),
            getPositiveFactionNames: (selectedFactionEntries, wildcardPatterns) => {
                const allFactionNames = this.dataService.getFactions().map(faction => faction.name);
                return getPositiveDropdownNamesFromFilter(selectedFactionEntries, allFactionNames, wildcardPatterns);
            },
            getUniqueMemberships: (unit, scope) => this.availabilityQueries.getUniqueMemberships(unit, scope),
            unitMatchesAvailabilityFrom: (unit, availabilityFromName, scope) =>
                this.availabilityQueries.unitMatchesAvailabilityFrom(unit, availabilityFromName, scope, this.useAllScopedMegaMekAvailabilityOptions()),
            unitMatchesAvailabilityRarity: (unit, rarityName, scope) =>
                this.availabilityQueries.unitMatchesAvailabilityRarity(unit, rarityName, scope, this.useAllScopedMegaMekAvailabilityOptions()),
            getForcePackLookupSet: packName => this.dataService.getForcePackLookupSet(packName),
            getIndexedUnitIds: (filterKey, value) => this.availabilityQueries.getIndexedUnitIds(filterKey, value, undefined, this.useAllScopedMegaMekAvailabilityOptions()),
            getIndexedASSpecials: unitUuid => this.searchIndex.getIndexedASSpecials(unitUuid),
        };
    }

    private executeSyncSearch(options: { ignoreFormationTarget?: boolean; ignoreNormalization?: boolean } = {}): {
        execution: UnitSearchExecutionResult;
        parseTelemetry: SearchTelemetryStage[];
    } {
        this.dataService.searchCorpusVersion();
        if (
            this.optionsService.options().availabilitySource === 'megamek'
            || isMegaMekRaritySortKey(this.selectedSort())
        ) {
            this.dataService.megaMekAvailabilityVersion();
        }

        // Depend on tagsVersion so we recompute when tags change (user tags or public tags)
        // This is needed because unit._tags/_publicTags are mutated in place, not via signals
        this.tagsVersion();

        const parseTelemetry: SearchTelemetryStage[] = [];
        const parsedQuery = measureStage(
            parseTelemetry,
            'parse-query',
            this.units.length,
            () => this.semanticParsedAST(),
        );
        let executionParsedQuery = options.ignoreFormationTarget
            ? stripSemanticFieldsFromParseResult(parsedQuery, FORMATION_TARGET_SEMANTIC_FIELDS)
            : parsedQuery;
        const uiOnlyFilterState = this.stripFormationTargetFilterState(
            this.getUiOnlyFilterState(this.getApplicableFilterState(this.filterState()), this.semanticFilterKeys()),
        );
        const resolvedUiEras = this.resolveEraNamesFromFilter(uiOnlyFilterState['era']);
        const uiEraNames = [...new Set([...resolvedUiEras.or, ...resolvedUiEras.and])];
        const manualUnique = normalizeTriStateBooleanFilterValue(uiOnlyFilterState['unique']?.value);
        const uiUniqueScope = manualUnique !== null || this.semanticFilterKeys().has('unique')
            ? this.buildUniqueScope(uiOnlyFilterState) : undefined;
        // A manual Unique selection applies to each typed alternative, just like an outer unique= clause.
        if (manualUnique !== null) {
            const ast = executionParsedQuery.ast;
            const value = manualUnique === 'or' ? 'yes' : 'no';
            const token = { field: 'unique', operator: '=' as const, values: [value], rawText: 'unique=' + value };
            executionParsedQuery = { ...executionParsedQuery, ast: {
                ...ast, operator: 'AND', children: [
                    ...(ast.operator === 'AND' ? ast.children : [ast]),
                    { type: 'filter', token, start: ast.end, end: ast.end },
                ],
            } };
            delete uiOnlyFilterState['unique'];
        }
        if (uiUniqueScope && requiresUnique(executionParsedQuery.ast)) {
            // Already checked on the matching tag, including Unknown when other memberships have RAT data.
            delete uiOnlyFilterState['availabilityFrom'];
            delete uiOnlyFilterState['availabilityRarity'];
        }
        const megaMekRaritySortScope = this.megaMekRaritySortScope();
        const megaMekRaritySortContext = this.megaMekRaritySortContext();
        const megaMekRaritySortScoreResolver = megaMekRaritySortContext === null
            ? null
            : this.unitAvailabilitySource.getMegaMekAvailabilityScoreResolver(megaMekRaritySortContext);

        const formationMatchers = new Map<string, (unit: UnitSummary) => boolean>();
        const execution = executeUnitSearch({
            units: this.units,
            parsedQuery: executionParsedQuery,
            searchTokens: this.searchTokens(),
            uiOnlyFilterState,
            uiOnlyFilterDependencies: this.getUnitFilterKernelDependencies(),
            // A typed Unique condition also uses the UI's era, faction and RAT selections.
            initialAvailabilityScope: uiEraNames.length ? { ...uiUniqueScope, eraNames: uiEraNames } : uiUniqueScope,
            gameSystem: this.gameService.currentGameSystem(),
            sortKey: this.selectedSort(),
            sortDirection: this.selectedSortDirection(),
            bvPvLimit: 0,
            forceTotalBvPv: 0,
            normalization: options.ignoreNormalization ? null : this.activeNormalization(),
            getAdjustedBV: (unit: UnitSummary) => this.getAdjustedBV(unit),
            getAdjustedPV: (unit: UnitSummary) => this.getAdjustedPV(unit),
            unitBelongsToEra: (unit: UnitSummary, eraName: string, scope?: AvailabilityFilterScope) => this.availabilityQueries.unitBelongsToEra(unit, eraName, scope),
            unitBelongsToFaction: (unit: UnitSummary, factionName: string, eraNames?: readonly string[]) => this.availabilityQueries.unitBelongsToFaction(unit, factionName, eraNames),
            unitMatchesAvailabilityFrom: (unit: UnitSummary, availabilityFromName: string, scope?: AvailabilityFilterScope) => this.availabilityQueries.unitMatchesAvailabilityFrom(unit, availabilityFromName, scope, this.useAllScopedMegaMekAvailabilityOptions()),
            unitMatchesAvailabilityRarity: (unit: UnitSummary, rarityName: string, scope?: AvailabilityFilterScope) => this.availabilityQueries.unitMatchesAvailabilityRarity(unit, rarityName, scope, this.useAllScopedMegaMekAvailabilityOptions()),
            unitBelongsToForcePack: (unit: UnitSummary, packName: string) => this.unitBelongsToForcePack(unit, packName),
            unitMatchesFormationTarget: (unit: UnitSummary, formationName: string) => {
                let matcher = formationMatchers.get(formationName);
                if (!matcher) {
                    matcher = this.prepareFormationTargetMatcher(formationName, this.gameService.currentGameSystem());
                    formationMatchers.set(formationName, matcher);
                }
                return matcher(unit);
            },
            getAllEraNames: () => this.dataService.getEras().map(era => era.name),
            getAllFactionNames: () => this.dataService.getFactions().map(faction => faction.name),
            getAllAvailabilityFromNames: () => [...MEGAMEK_AVAILABILITY_FROM_FILTER_OPTIONS],
            getAllAvailabilityRarityNames: () => [...MEGAMEK_AVAILABILITY_ALL_RARITY_OPTIONS],
            getAllFormationNames: () => this.getFormationTargetSemanticNames(this.gameService.currentGameSystem()),
            getDisplayName: (filterKey: string, value: string) => {
                const conf = getAdvancedFilterConfigByKey(filterKey);
                const fn = conf?.displayNameFn ?? this.displayNameFns[filterKey];
                return fn?.(value);
            },
            getIndexedUnitIds: (filterKey: string, value: string, scope?: AvailabilityFilterScope) => this.availabilityQueries.getIndexedUnitIds(filterKey, value, scope, this.useAllScopedMegaMekAvailabilityOptions()),
            getIndexedFilterValues: (filterKey: string) => this.availabilityQueries.getIndexedFilterValues(filterKey),
            getIndexedASSpecials: unitUuid => this.searchIndex.getIndexedASSpecials(unitUuid),
            availabilitySortScope: megaMekRaritySortScope,
            getMegaMekRaritySortScore: megaMekRaritySortScoreResolver
                ? (unit: UnitSummary) => megaMekRaritySortScoreResolver(unit)
                : undefined,
        });

        return {
            execution,
            parseTelemetry,
        };
    }

    private readonly uncappedSyncSearch = computed(() => this.executeSyncSearch());
    private readonly uncappedSyncSearchIgnoringFormationTarget = computed(() => this.executeSyncSearch({ ignoreFormationTarget: true }));
    private readonly uncappedSyncSearchIgnoringDirectSearchConstraints = computed(() => this.executeSyncSearch({
        ignoreFormationTarget: true,
        ignoreNormalization: true,
    }));

    syncFilteredUnits = computed(() => {
        const { execution, parseTelemetry } = this.uncappedSyncSearch();
        const budgetTelemetry: SearchTelemetryStage[] = [];
        const formationTelemetry: SearchTelemetryStage[] = [];
        const formationFilteredResults = this.applyFormationTargetFilter(execution.results, formationTelemetry);
        const cappedResults = this.applyRemainingBudgetLimit(formationFilteredResults, budgetTelemetry);

        this.updateSearchTelemetry({
            timestamp: Date.now(),
            query: this.searchText().trim(),
            gameSystem: this.gameService.currentGameSystem(),
            unitCount: execution.unitCount,
            resultCount: cappedResults.length,
            sortKey: this.selectedSort(),
            sortDirection: this.selectedSortDirection(),
            isComplex: execution.isComplex,
            stages: [...parseTelemetry, ...execution.telemetryStages, ...formationTelemetry, ...budgetTelemetry],
            totalMs: execution.totalMs,
        });

        return cappedResults;
    });

    /** Force generator eligibility uses the active search criteria but ignores the remaining BV/PV cap from unit search. */
    readonly forceGeneratorEligibleUnits = computed(() => {
        if (this.activeNormalization()) {
            return this.uncappedSyncSearchIgnoringDirectSearchConstraints().execution.results;
        }
        return this.hasSemanticFormationTarget()
            ? this.uncappedSyncSearchIgnoringFormationTarget().execution.results
            : this.uncappedSyncSearch().execution.results;
    });
    readonly filteredUnits = this.syncFilteredUnits;

    // Advanced filter options
    advOptions = computed(() => {
        if (!this.isDataReady()) return {};
        const state = this.stripFormationTargetFilterState(this.getApplicableFilterState(this.effectiveFilterState()));
        this.dataService.tagsVersion();
        this.tagsVersion();

        const advOptionsResult = buildUnitSearchAdvOptions({
            advancedFilters: ADVANCED_FILTERS.filter((filter) => (
                isFilterAvailableForAvailabilitySource(filter, this.optionsService.options().availabilitySource)
            )),
            state,
            units: this.units,
            queryText: this.searchText(),
            textSearch: this.effectiveTextSearch(),
            isComplexQuery: this.isComplexQuery(),
            totalRanges: this.totalRangesCache,
            dynamicInternalLabel: this.dynamicInternalLabel(),
            gameSystem: this.gameService.currentGameSystem(),
            getUnitFilterKernelDependencies: () => this.getUnitFilterKernelDependencies(),
            buildIndexedDropdownOptions: (conf, contextUnits, displayNameFn, contextUnitIds, availabilityMode) =>
                this.buildIndexedDropdownOptions(conf, contextUnits, displayNameFn, contextUnitIds, availabilityMode),
            buildForcePackDropdownOptions: (snapshot, contextUnits) => this.buildForcePackDropdownOptions(snapshot, contextUnits),
            buildCustomDropdownOptions: (conf, contextUnits, currentState) =>
                this.buildMegaMekAvailabilityDropdownOptions(conf, contextUnits, currentState),
            collectConstrainedMultistateAvailabilityNames: (filterKey, units, selection, isComponentFilter) =>
                collectConstrainedMultistateAvailabilityNames(filterKey, units, selection, isComponentFilter, this.searchIndex),
            getAvailableRangeForUnits: (units, conf, fallbackRange) => this.getAvailableRangeForUnits(units, conf, fallbackRange),
            getDisplayName: (filterKey, value) => {
                const conf = getAdvancedFilterConfigByKey(filterKey);
                const fn = conf?.displayNameFn ?? this.displayNameFns[filterKey];
                return fn?.(value);
            },
        });

        const advOptionsSnapshot = advOptionsResult.telemetry;
        const publishVersion = ++this.advOptionsTelemetryPublishVersion;
        const telemetryLogKey = `${advOptionsSnapshot.query}|${advOptionsSnapshot.gameSystem}|${advOptionsSnapshot.totalMs.toFixed(1)}`;
        const shouldLogTelemetry = advOptionsSnapshot.totalMs >= this.slowSearchTelemetryThresholdMs
            && telemetryLogKey !== this.lastAdvOptionsTelemetryLogKey;
        if (shouldLogTelemetry) {
            this.lastAdvOptionsTelemetryLogKey = telemetryLogKey;
        }
        queueMicrotask(() => {
            if (this.advOptionsTelemetryPublishVersion !== publishVersion) {
                return;
            }
            this.advOptionsTelemetryState.set(advOptionsSnapshot);
            if (shouldLogTelemetry && this.lastAdvOptionsTelemetryLogKey === telemetryLogKey) {
                const slowestFilters = [...advOptionsSnapshot.filters]
                    .sort((left, right) => right.durationMs - left.durationMs)
                    .slice(0, 6)
                    .map(stage => `${stage.key}=${stage.durationMs.toFixed(1)}ms`)
                    .join(', ');
                this.logger.info(
                    `Advanced filter options telemetry: total=${advOptionsSnapshot.totalMs.toFixed(1)}ms, `
                    + `units=${advOptionsSnapshot.textFilteredUnitCount.toLocaleString()}, query="${advOptionsSnapshot.query}" `
                    + `[${slowestFilters}]`,
                );
            }
        });

        return advOptionsResult.options;
    });


    private getValidFilterValues(units: UnitSummary[], conf: AdvFilterConfig): number[] {
        const ignoreSet = conf.ignoreValues ? new Set(conf.ignoreValues) : null;
        const vals: number[] = [];
        for (const u of units) {
            const v = getProperty(u, conf.key);
            if (typeof v === 'number' && (!ignoreSet || !ignoreSet.has(v))) {
                vals.push(v);
            }
        }
        return vals;
    }

    private loadFiltersFromUrlOnStartup() {
        effect(() => {
            const isDataReady = this.dataService.isDataReady();
            const indexesReady = this.dataService.runtimeSearchIndexesReady();
            const optionsInitialized = this.optionsService.initialized();
            if (isDataReady && indexesReady && optionsInitialized && !this.urlStateInitialized()) {
                const viewMode = resolveInitialUnitSearchViewMode(
                    this.urlService.initialParams,
                    this.optionsService.options().unitSearchViewMode,
                );
                this.applyParamsCore(this.urlService.initialParams, { viewMode });
                this.urlStateInitialized.set(true);
            }
        });
    }

    /**
     * Core logic for applying startup search/filter parameters.
     */
    private applyParamsCore(
        params: URLSearchParams,
        opts: { expandView?: boolean; viewMode?: UnitSearchViewMode } = {},
    ): void {
        const scalarState = parseUnitSearchScalarUrlState(params, opts);
        const requestedViewMode = opts.viewMode ?? scalarState.viewMode ?? 'list';
        const viewMode = requestedViewMode === 'table' && !scalarState.expanded
            ? 'list'
            : requestedViewMode;
        const searchParam = scalarState.searchText;

        if (scalarState.searchText) {
            this.searchText.set(scalarState.searchText);
        }

        if (scalarState.sortKey) {
            this.selectedSort.set(scalarState.sortKey);
        }

        if (scalarState.sortDirection) {
            this.selectedSortDirection.set(scalarState.sortDirection);
        }

        // UI filters (separate from semantic filters in q)
        const filtersParam = params.get('filters');
        let parsedFilterState: FilterState = {};
        if (filtersParam) {
            try {
                parsedFilterState = parseAndValidateCompactFiltersFromUrl(filtersParam, this.getDropdownValuesDependencies());
                this.filterState.set(parsedFilterState);
            } catch (error) {
                this.logger.warn('Failed to parse filters from URL: ' + error);
            }
        }

        // Public tags mapping (format: publicId1:tag1,publicId2:tag2)
        const ptParam = params.get('pt');
        const foreignTags = parsePublicTagsParam({
            ptParam,
            searchText: searchParam,
            filterState: parsedFilterState,
            gameSystem: this.gameService.currentGameSystem(),
            myPublicId: this.userStateService.publicId(),
            subscribedTags: this.publicTagsService.getSubscribedTags(),
        });
        if (foreignTags.length > 0) {
            this.pendingForeignTags.set(mergePublicTagReferences(this.pendingForeignTags(), foreignTags));
        }

        this.expandedView.set(scalarState.expanded);
        this.setViewMode(viewMode);

        if (scalarState.gunnery !== null) {
            this.pilotGunnerySkill.set(scalarState.gunnery);
        }

        if (scalarState.piloting !== null) {
            this.pilotPilotingSkill.set(scalarState.piloting);
        }

        if (scalarState.bvLimit !== null) {
            this.bvPvLimit.set(scalarState.bvLimit);
        }

        this.budgetMode.set(scalarState.budgetMode);
        if (scalarState.bvNormalization) {
            this.classicBvNormalizationSettings.set(scalarState.bvNormalization);
        }
        if (scalarState.pvNormalization) {
            this.alphaStrikePvNormalizationSettings.set(scalarState.pvNormalization);
        }
    }

    queryParameters = computed(() => {
        return buildUnitSearchQueryParameters({
            searchText: this.searchText(),
            filterState: this.getApplicableFilterState(this.filterState()),
            semanticKeys: this.semanticFilterKeys(),
            selectedSort: this.selectedSort(),
            selectedSortDirection: this.selectedSortDirection(),
            expanded: this.expandedView(),
            gunnery: this.pilotGunnerySkill(),
            piloting: this.pilotPilotingSkill(),
            bvLimit: this.bvPvLimit(),
            budgetMode: this.budgetMode(),
            bvNormalization: this.classicBvNormalizationSettings(),
            pvNormalization: this.alphaStrikePvNormalizationSettings(),
            publicTagsParam: this.publicTagsParam(),
            viewMode: this.viewMode(),
        });
    });

    setViewMode(viewMode: UnitSearchViewMode): void {
        this.viewMode.set(viewMode);
    }


    private updateUrlOnFiltersChange() {
        effect(() => {
            const queryParameters = this.queryParameters();
            if (!this.isInteractionReady()) {
                return;
            }
            this.urlService.setQueryParams(queryParameters);
        });
    }

    setFilter(key: string, value: unknown): void {
        key = normalizeUnitSearchPropertyKey(key);
        const conf = getAdvancedFilterConfigByKey(key);
        if (!conf) return;

        let filterValue = value;
        if (conf.type === AdvFilterType.DROPDOWN && conf.multistate) {
            filterValue = normalizeMultiStateSelection(filterValue);
        } else if (conf.type === AdvFilterType.BOOLEAN) {
            filterValue = normalizeTriStateBooleanFilterValue(filterValue);
        }

        let interacted = true;
        let atLeftBoundary = false;
        let atRightBoundary = false;

        if (conf.type === AdvFilterType.RANGE) {
            if (!isFilterRangeValue(filterValue)) return;
            // For range filters, check which boundaries the value matches.
            const option = this.advOptions()[key];
            const availableRange = option?.type === 'range' ? option.options : undefined;
            if (availableRange) {
                atLeftBoundary = filterValue[0] === availableRange[0];
                atRightBoundary = filterValue[1] === availableRange[1];
                // Only "not interacted" if BOTH boundaries match
                if (atLeftBoundary && atRightBoundary) {
                    interacted = false;
                }
            }
        } else if (conf.type === AdvFilterType.DROPDOWN) {
            if (conf.multistate) {
                // For multistate dropdowns, check if all states are false or object is empty
                const selection = normalizeMultiStateSelection(filterValue);
                filterValue = selection;
                if (Object.keys(selection).length === 0
                    || Object.values(selection).every(selectionValue => selectionValue.state === false)) {
                    interacted = false;
                }
            } else {
                // For regular dropdowns, if the value is an empty array, it's not interacted.
                if (Array.isArray(filterValue) && filterValue.length === 0) {
                    interacted = false;
                }
            }
        } else if (conf.type === AdvFilterType.BOOLEAN && filterValue === null) {
            interacted = false;
        }

        // Determine if we should sync this filter to semantic text:
        // 1. If autoConvertToSemantic is enabled: always sync
        // 2. If this filter already exists in semantic text: sync to keep them linked
        const shouldSyncToText = this.autoConvertToSemantic() || this.semanticFilterKeys().has(key);

        if (shouldSyncToText) {
            // Update the semantic text for this specific filter
            this.updateSemanticTextForFilter(key, filterValue, interacted);
        } else {
            // Just update filterState (UI-only filter)
            this.filterState.update(current => ({
                ...current,
                [key]: { value: filterValue, interactedWith: interacted }
            }));
        }
    }

    /**
     * Explicitly unset a filter, removing it from the filter state regardless
     * of boundary matching. Used when the user explicitly clears a range filter.
     */
    unsetFilter(key: string) {
        key = normalizeUnitSearchPropertyKey(key);
        const conf = getAdvancedFilterConfigByKey(key);
        if (!conf) return;

        const shouldSyncToText = this.autoConvertToSemantic() || this.semanticFilterKeys().has(key);

        if (shouldSyncToText) {
            // Remove the semantic token for this filter by passing non-interacted.
            // Use the available range as the value so boundary checks produce no token text.
            const option = this.advOptions()[key];
            const availableRange = option?.type === 'range' ? option.options : undefined;
            const resetValue = conf.type === AdvFilterType.RANGE
                ? (availableRange || this.totalRangesCache[key] || [0, 0])
                : conf.type === AdvFilterType.BOOLEAN
                    ? null
                    : [];
            this.updateSemanticTextForFilter(key, resetValue, false);
        } else {
            // Remove from filterState
            this.filterState.update(current => {
                const updated = { ...current };
                delete updated[key];
                return updated;
            });
        }
    }

    /**
     * Update the semantic text to reflect a filter value change.
     * This replaces/adds/removes the token for the specified filter key.
     */
    private updateSemanticTextForFilter(key: string, value: unknown, interacted: boolean): void {
        if (this.isSyncingToText) return; // Prevent re-entry

        this.isSyncingToText = true;
        try {
            const currentText = this.searchText();
            const gameSystem = this.gameService.currentGameSystem();

            // Parse current query using AST parser to get text search and existing tokens
            const parsed = parseSemanticQueryAST(currentText, gameSystem);

            const nextSemanticState = {
                ...tokensToFilterState(
                    parsed.tokens,
                    gameSystem,
                    this.totalRangesCache,
                ),
            } as FilterState;

            if (interacted) {
                nextSemanticState[key] = {
                    value,
                    interactedWith: true,
                };
            } else {
                delete nextSemanticState[key];
            }

            this.searchText.set(
                filterStateToSemanticText(
                    nextSemanticState,
                    parsed.textSearch,
                    this.totalRangesCache,
                ).trim()
            );

            // Also clear the filterState for this key since semantic is now the source of truth
            this.filterState.update(current => {
                const updated = { ...current };
                delete updated[key];
                return updated;
            });
        } finally {
            this.isSyncingToText = false;
        }
    }

    public resetFilters() {
        this.clearFilters();
    }

    private clearFilters() {
        this.searchText.set('');
        this.filterState.set({});
        this.selectedSort.set('');
        this.selectedSortDirection.set('asc');
        this.pilotGunnerySkill.set(4);
        this.pilotPilotingSkill.set(5);
        this.bvPvLimit.set(0);
        this.budgetMode.set(null);
        this.classicBvNormalizationSettings.set({
            targetBv: { min: 0, max: DEFAULT_CLASSIC_BV_NORMALIZATION_MAX },
            gunnery: { min: 0, max: 8 },
            piloting: { min: 0, max: 8 },
            maxDelta: DEFAULT_CLASSIC_BV_NORMALIZATION_MAX_DELTA,
        });
        this.alphaStrikePvNormalizationSettings.set({
            targetPv: { min: 0, max: DEFAULT_ALPHA_STRIKE_PV_NORMALIZATION_MAX },
            skill: { min: 0, max: 8 },
        });
    }

    public invalidateTagsCache(): void {
        // Increment version to trigger recomputation of tag-dependent computed signals
        this.tagsVersion.update(v => v + 1);
    }

    /**
     * Process pending foreign tags detected from URL.
     * Groups tags by publicId and shows import dialog for each group.
     * Must be called after the UI is ready and the dialog callback is set.
     */
    public async processPendingForeignTags(): Promise<void> {
        const pending = this.pendingForeignTags();
        if (pending.length === 0 || !this.showForeignTagDialogCallback) {
            return;
        }

        // Separate already-subscribed tags from those needing user action
        const alreadySubscribed: Array<{ publicId: string; tagName: string }> = [];
        const needsDialog: Array<{ publicId: string; tagName: string }> = [];

        for (const tag of pending) {
            if (this.publicTagsService.isTagSubscribed(tag.publicId, tag.tagName)) {
                alreadySubscribed.push(tag);
            } else {
                needsDialog.push(tag);
            }
        }

        // Add already-subscribed tags to filter state immediately
        if (alreadySubscribed.length > 0) {
            this.filterState.update(current => {
                const currentTags = current['_tags'];
                const currentSelection = (currentTags?.interactedWith ? currentTags.value : {}) as MultiStateSelection;
                const newSelection = { ...currentSelection };

                for (const { tagName } of alreadySubscribed) {
                    if (!newSelection[tagName]) {
                        newSelection[tagName] = { name: tagName, state: 'or', count: 1 };
                    }
                }

                return {
                    ...current,
                    ['_tags']: {
                        value: newSelection,
                        interactedWith: true
                    }
                };
            });
        }

        // If no tags need dialog, we're done
        if (needsDialog.length === 0) {
            this.pendingForeignTags.set([]);
            return;
        }

        // Group by publicId
        const byPublicId = new Map<string, string[]>();
        for (const { publicId, tagName } of needsDialog) {
            let tags = byPublicId.get(publicId);
            if (!tags) {
                tags = [];
                byPublicId.set(publicId, tags);
            }
            tags.push(tagName);
        }

        // Collect tags that were successfully imported
        const importedTags: string[] = [];

        // Process each group
        for (const [publicId, tagNames] of byPublicId) {
            try {
                const choice = await this.showForeignTagDialogCallback(publicId, tagNames);

                if (choice === 'ignore') {
                    // Do nothing
                    continue;
                } else if (choice === 'temporary') {
                    const success = await this.publicTagsService.importTemporary(publicId, tagNames);
                    if (success) {
                        importedTags.push(...tagNames);
                    }
                } else if (choice === 'subscribe') {
                    // Subscribe to each tag
                    for (const tagName of tagNames) {
                        const success = await this.publicTagsService.subscribe(publicId, tagName);
                        if (success) {
                            importedTags.push(tagName);
                        }
                    }
                }
            } catch (err) {
                this.logger.error('Failed to process foreign tags: ' + err);
            }
        }

        // Add imported tags to the filter state so they get evaluated
        if (importedTags.length > 0) {
            this.filterState.update(current => {
                const currentTags = current['_tags'];
                const currentSelection = (currentTags?.interactedWith ? currentTags.value : {}) as MultiStateSelection;
                const newSelection = { ...currentSelection };

                for (const tagName of importedTags) {
                    if (!newSelection[tagName]) {
                        newSelection[tagName] = { name: tagName, state: 'or', count: 1 };
                    }
                }

                return {
                    ...current,
                    ['_tags']: {
                        value: newSelection,
                        interactedWith: true
                    }
                };
            });
        }

        // Clear pending
        this.pendingForeignTags.set([]);

        // Refresh to apply the imported tags
        this.invalidateTagsCache();
    }

    setPilotSkills(gunnery: number, piloting: number) {
        this.pilotGunnerySkill.set(gunnery);
        this.pilotPilotingSkill.set(piloting);
    }

    setBudgetMode(mode: UnitSearchBudgetMode): void {
        this.budgetMode.set(mode);
    }

    setBvNormalizationSettings(settings: BvNormalizationSettings): void {
        this.classicBvNormalizationSettings.set(settings);
    }

    setPvNormalizationSettings(settings: PvNormalizationSettings): void {
        this.alphaStrikePvNormalizationSettings.set(settings);
    }

    getSearchResultPilotContext(unit: UnitSummary): UnitSearchNormalizationMatch {
        const normalization = this.activeNormalization();
        const normalizedMatch = normalization
            ? this.uncappedSyncSearch().execution.normalizationMatchesByUnitUuid.get(unit.uuid)
            : null;
        if (normalizedMatch) {
            return normalizedMatch;
        }
        if (normalization) {
            throw new Error(`Missing ${normalization.kind.toUpperCase()} normalization match for ${formatUnitName(unit, this.optionsService.options().displayUnitNameFormat)}.`);
        }

        const gunnery = this.pilotGunnerySkill();
        const piloting = getEffectivePilotingSkill(unit, this.pilotPilotingSkill());
        return this.gameService.isAlphaStrike()
            ? { kind: 'pv', adjustedValue: this.getAdjustedPV(unit), skill: gunnery }
            : { kind: 'bv', adjustedValue: this.getAdjustedBV(unit), gunnery, piloting };
    }

    getAdjustedBV(unit: UnitSummary): number {
        const gunnery = this.pilotGunnerySkill();
        const piloting = getEffectivePilotingSkill(unit, this.pilotPilotingSkill());
        // Use default skills - no adjustment needed
        if (gunnery === DEFAULT_GUNNERY_SKILL && piloting === DEFAULT_PILOTING_SKILL) {
            return unit.bv;
        }

        return calculateAdjustedBV(unit, unit.bv, gunnery, piloting);
    }

    getAdjustedPV(unit: UnitSummary): number {
        let skill = this.pilotGunnerySkill();
        // Use default skill - no adjustment needed
        if (skill === DEFAULT_GUNNERY_SKILL) {
            return unit.as.PV;
        }

        return adjustPointValueForSkill(unit.as.PV, skill);
    }


    public serializeCurrentSearchFilter(id: string, name: string, gameSystem: 'cbt' | 'as'): SerializedSearchFilter {
        const filter: SerializedSearchFilter = {
            id,
            name,
            timestamp: Date.now()
        };

        const q = this.searchText();
        if (q && q.trim().length > 0) filter.q = q.trim();

        const sort = this.selectedSort();
        if (sort && sort !== '') filter.sort = sort;

        const sortDir = this.selectedSortDirection();
        if (sortDir && sortDir !== 'asc') filter.sortDir = sortDir;

        const g = this.pilotGunnerySkill();
        if (typeof g === 'number' && g !== 4) filter.gunnery = g;

        const p = this.pilotPilotingSkill();
        if (typeof p === 'number' && p !== 5) filter.piloting = p;

        if (this.budgetMode() === 'force-limit') {
            filter.budgetMode = 'force-limit';
            if (this.bvPvLimit() > 0) filter.bvLimit = this.bvPvLimit();
            filter.gameSystem = gameSystem;
        } else if (this.activeBvNormalization()) {
            filter.budgetMode = 'bv-normalization';
            filter.bvNormalization = this.classicBvNormalizationSettings();
            filter.gameSystem = 'cbt';
        } else if (this.activePvNormalization()) {
            filter.budgetMode = 'pv-normalization';
            filter.pvNormalization = this.alphaStrikePvNormalizationSettings();
            filter.gameSystem = 'as';
        }

        // Save only interacted filters (UI filters, not from semantic text)
        const state = this.getApplicableFilterState(this.filterState());
        const savedFilters: Record<string, unknown> = {};
        for (const [key, val] of Object.entries(state)) {
            if (val.interactedWith) {
                savedFilters[key] = val.value;
            }
        }
        if (Object.keys(savedFilters).length > 0) {
            filter.filters = savedFilters;
        }

        // Determine if the search is game-specific by checking UI filters and sort
        // Semantic searches are game-agnostic (they support cross-game searching)
        const isGameSpecific = this.isSearchGameSpecific(savedFilters, sort);
        if (isGameSpecific) {
            filter.gameSystem = gameSystem;
        }

        return filter;
    }

    /**
     * Determine if a search filter configuration is specific to a game system.
     * Only UI filters (not semantic text) are considered game-specific.
     * Returns true if any filter or sort key is specific to a game mode.
     */
    private isSearchGameSpecific(savedFilters: Readonly<Record<string, unknown>>, sortKey?: string): boolean {
        // Check if sort key is game-specific
        if (sortKey) {
            const sortConfig = getAdvancedFilterConfigByKey(sortKey);
            if (sortConfig?.game) return true;
        }

        // Check if any saved filter is game-specific
        for (const filterKey of Object.keys(savedFilters)) {
            const filterConfig = getAdvancedFilterConfigByKey(filterKey);
            if (filterConfig?.game) return true;
        }

        return false;
    }

    public applySerializedSearchFilter(filter: SerializedSearchFilter): void {
        // Reset all filters first
        this.clearFilters();
        // Apply search text
        if (filter.q) {
            this.searchText.set(filter.q);
        }
        // Apply filters
        if (filter.filters) {
            for (const [key, value] of Object.entries(filter.filters)) {
                this.setFilter(key, value);
            }
        }
        // Apply sort
        if (filter.sort) this.setSortOrder(filter.sort);
        if (filter.sortDir) this.setSortDirection(filter.sortDir);

        // Apply pilot skills if provided
        if (typeof filter.gunnery === 'number' || typeof filter.piloting === 'number') {
            const g = typeof filter.gunnery === 'number' ? filter.gunnery : this.pilotGunnerySkill();
            const p = typeof filter.piloting === 'number' ? filter.piloting : this.pilotPilotingSkill();
            this.setPilotSkills(g, p);
        }

        if (filter.budgetMode === 'force-limit') {
            if (typeof filter.bvLimit === 'number' && Number.isInteger(filter.bvLimit) && filter.bvLimit >= 0) {
                this.bvPvLimit.set(filter.bvLimit);
            }
            this.setBudgetMode('force-limit');
        } else if (filter.budgetMode === 'bv-normalization'
            && filter.bvNormalization) {
            const bvNormalization = {
                ...filter.bvNormalization,
                maxDelta: filter.bvNormalization.maxDelta ?? DEFAULT_CLASSIC_BV_NORMALIZATION_MAX_DELTA,
            };
            if (isValidBvNormalizationSettings(bvNormalization)) {
                this.setBvNormalizationSettings(bvNormalization);
                this.setBudgetMode('bv-normalization');
            }
        } else if (filter.budgetMode === 'pv-normalization' && filter.pvNormalization) {
            if (isValidPvNormalizationSettings(filter.pvNormalization)) {
                this.setPvNormalizationSettings(filter.pvNormalization);
                this.setBudgetMode('pv-normalization');
            }
        }
    }
}
