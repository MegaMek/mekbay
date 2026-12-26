// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { readEraKey } from '../../data/era-definitions';
import { UnitNameService } from '../../services/unit-name.service';
import { Component, inject, signal, effect, ChangeDetectionStrategy, computed, viewChild, type ElementRef, DestroyRef, afterNextRender, Injector, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { firstValueFrom, map, race } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { BaseDialogComponent } from '../base-dialog/base-dialog.component';
import { MeasureClampOverflowDirective } from '../../directives/measure-clamp-overflow.directive';
import { ForceListPagingDirective } from '../../directives/force-list-paging.directive';
import { DataService } from '../../services/data.service';
import { ForcePersistenceService } from '../../services/force-persistence.service';
import type { ForceListSession } from '../../models/force-list-session';
import { DialogsService } from '../../services/dialogs.service';
import { ToastService } from '../../services/toast.service';
import { Pipe, type PipeTransform } from "@angular/core";
import type { Force } from '../../models/force.model';
import { getForcePreviewUnitDisplay, getForcePreviewUnitPilotStats } from '../../models/force-preview.model';
import type { LoadForceEntry } from '../../models/load-force-entry.model';
import type { ForcePreviewGroup } from '../../models/force-preview.model';
import type { LoadOperationEntry } from '../../models/operation.model';
import type { SerializedOperation } from '../../models/operation.model';
import type { LoadOrganizationEntry } from '../../models/organization.model';
import { ConfirmDialogComponent, type ConfirmDialogData } from '../confirm-dialog/confirm-dialog.component';
import { SaveOperationDialogComponent, type OperationDialogData, type OperationDialogResult } from '../save-operation-dialog/save-operation-dialog.component';
import { OpPreviewComponent } from '../op-preview/op-preview.component';
import { OptionsService } from '../../services/options.service';
import { GameService } from '../../services/game.service';
import { ForceBuilderService } from '../../services/force-builder.service';
import { ForceWorkspaceStateService } from '../../services/force-workspace-state.service';
import { ForceDialogsService } from '../../services/force-dialogs.service';
import { ForceOperationService } from '../../services/force-operation.service';
import { OperationStorageService } from '../../services/operation-storage.service';
import { OrganizationStorageService } from '../../services/organization-storage.service';
import { GameSystem } from '../../models/common.model';
import { UnitIconComponent } from '../unit-icon/unit-icon.component';
import { CommanderIconComponent } from '../commander-icon/commander-icon.component';
import { ForceReservesPreviewComponent } from '../force-reserves-preview/force-reserves-preview.component';
import { type ResolvedPack, resolveForcePacks } from '../../utils/force-pack.util';
import { CustomizeForcePackDialogComponent, type CustomizeForcePackDialogData, type CustomizeForcePackDialogResult } from '../customize-force-pack-dialog/customize-force-pack-dialog.component';
import type { ForceAlignment } from '../../models/force-slot.model';
import { ForceAddModePickerDialogComponent, type ForceAddModePickerData, type ForceAddModePickerResult } from '../force-add-mode-picker-dialog/force-add-mode-picker-dialog.component';
import { FactionImgPipe } from '../../pipes/faction-img.pipe';
import { CleanModelStringPipe } from '../../pipes/clean-model-string.pipe';
import { sanitizeForceTags } from '../../models/force-serialization';
import { FormationAnalyzer } from '../../utils/formation/formation-analysis.util';
import {
    NOTE_PREVIEW_LINE_COUNT,
    hasVisibleNoteText,
} from '../../utils/note-preview.util';
import { NO_FORMATION_ID } from '../../utils/formation/formation-type.model';
import { SessionPersistenceService } from '../../services/session-persistence.service';
import { ForceTagsComponent, type ForceTagClickEvent } from '../force-tags/force-tags.component';
import { ForceTaggingService } from '../../services/force-tagging.service';
import { naturalCompare } from '../../utils/sort.util';
import type { Era } from '../../models/eras.model';
import type { Faction } from '../../models/factions.model';
import { CompactFilterMenuComponent } from '../compact-filter-menu/compact-filter-menu.component';
import { LoadingSpinnerComponent } from '../loading-spinner/loading-spinner.component';



@Pipe({
    name: 'formatTimestamp',
    pure: true // Pure pipes are only called when the input changes
})
export class FormatTimestamp implements PipeTransform {
    transform(timestamp: string | number | undefined): string {
        if (!timestamp) return '';
        const date = new Date(timestamp);
        const pad = (n: number) => n.toString().padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
    }
}

export type ForceLoadMode = 'load' | 'add' | 'insert' | 'operation';
export type ForceLoadTab = 'Hangar' | 'Force Packs' | 'TO&E' | 'Operations';

export interface ForceLoadDialogEnvelope {
    result: LoadForceEntry | ResolvedPack | LoadOperationEntry | Force;
    mode: ForceLoadMode;
    alignment: ForceAlignment;
}

export type ForceLoadDialogResult = ForceLoadDialogEnvelope | null;

export interface ForceLoadDialogData {
    initialTab?: ForceLoadTab;
}

type SortDirection = 'asc' | 'desc';
type SortOption = { key: string; label: string };
type HangarTagRecord = { id: string; label: string; count: number; ownedCount: number };
type FactionFilterOption = { id: number; name: string; img?: string; count: number };
type EraFilterOption = { id: string; name: string; img?: string; count: number; startYear: number };

const HANGAR_SORT_SESSION_KEY = 'mekbay:force-load-dialog:hangar-sort';
const HANGAR_SORT_DIRECTION_SESSION_KEY = 'mekbay:force-load-dialog:hangar-sort-direction';
const HANGAR_TAG_FILTER_SESSION_KEY = 'mekbay:force-load-dialog:hangar-tag-filter';
const HANGAR_FACTION_FILTER_SESSION_KEY = 'mekbay:force-load-dialog:hangar-faction-filter';
const HANGAR_ERA_FILTER_SESSION_KEY = 'mekbay:force-load-dialog:hangar-era-filter';
const HANGAR_FILTER_ALL = 'all';
const HANGAR_FILTER_UNFILED = 'unfiled';
const HANGAR_FILTER_CLASSIC = 'game-type:cbt';
const HANGAR_FILTER_ALPHA_STRIKE = 'game-type:as';
const HANGAR_FILTER_TAG_PREFIX = 'tag:';
const PACK_SORT_SESSION_KEY = 'mekbay:force-load-dialog:pack-sort';
const PACK_SORT_DIRECTION_SESSION_KEY = 'mekbay:force-load-dialog:pack-sort-direction';
const ORGANIZATION_SORT_SESSION_KEY = 'mekbay:force-load-dialog:organization-sort';
const ORGANIZATION_SORT_DIRECTION_SESSION_KEY = 'mekbay:force-load-dialog:organization-sort-direction';
const ORGANIZATION_FACTION_FILTER_SESSION_KEY = 'mekbay:force-load-dialog:organization-faction-filter';
const OPERATION_SORT_SESSION_KEY = 'mekbay:force-load-dialog:operation-sort';
const OPERATION_SORT_DIRECTION_SESSION_KEY = 'mekbay:force-load-dialog:operation-sort-direction';
const DEFAULT_HANGAR_SORT_KEY = 'timestamp';
const DEFAULT_HANGAR_SORT_DIRECTION: SortDirection = 'desc';
const DEFAULT_PACK_SORT_KEY = 'name';
const DEFAULT_PACK_SORT_DIRECTION: SortDirection = 'asc';
const DEFAULT_ORGANIZATION_SORT_KEY = 'timestamp';
const DEFAULT_ORGANIZATION_SORT_DIRECTION: SortDirection = 'desc';
const DEFAULT_OPERATION_SORT_KEY = 'timestamp';
const DEFAULT_OPERATION_SORT_DIRECTION: SortDirection = 'desc';

@Component({
    selector: 'force-load-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DecimalPipe, ScrollingModule, BaseDialogComponent, CleanModelStringPipe, FormatTimestamp, MeasureClampOverflowDirective, UnitIconComponent, OpPreviewComponent, FactionImgPipe, ForceTagsComponent, CompactFilterMenuComponent, LoadingSpinnerComponent, ForceReservesPreviewComponent, ForceListPagingDirective, CommanderIconComponent],
    templateUrl: './force-load-dialog.component.html',
    styleUrl: './force-load-dialog.component.css'
})
export class ForceLoadDialogComponent {
    readonly unitNames = inject(UnitNameService);
    readonly getUnitDisplay = getForcePreviewUnitDisplay;
    private dialogRef = inject(DialogRef<ForceLoadDialogResult>);
    private dialogData: ForceLoadDialogData | null = inject(DIALOG_DATA, { optional: true });
    private dataService = inject(DataService);
    private readonly forcePersistence = inject(ForcePersistenceService);
    private operationStorage = inject(OperationStorageService);
    private organizationStorage = inject(OrganizationStorageService);
    private destroyRef = inject(DestroyRef);
    private injector = inject(Injector);
    private sessionPersistenceService = inject(SessionPersistenceService);
    private forceTaggingService = inject(ForceTaggingService);
    forceBuilderService = inject(ForceBuilderService);
    private readonly forceWorkspace = inject(ForceWorkspaceStateService);
    private readonly forceDialogs = inject(ForceDialogsService);
    operationService = inject(ForceOperationService);
    optionsService = inject(OptionsService);
    gameService = inject(GameService);
    private dialogsService = inject(DialogsService);
    private toastService = inject(ToastService);
    readonly hangarAllFilter = HANGAR_FILTER_ALL;
    readonly hangarUnfiledFilter = HANGAR_FILTER_UNFILED;
    readonly hangarCBTFilter = HANGAR_FILTER_CLASSIC;
    readonly hangarAlphaStrikeFilter = HANGAR_FILTER_ALPHA_STRIKE;
    searchInput = viewChild<ElementRef<HTMLInputElement>>('searchInput');
    private hangarViewport = viewChild<CdkVirtualScrollViewport>('hangarViewport');
    mulFileInput = viewChild<ElementRef<HTMLInputElement>>('mulFileInput');

    readonly GameSystem = GameSystem;
    readonly getUnitPilotStats = getForcePreviewUnitPilotStats;
    readonly hangarMinBufferPx = 600;
    readonly hangarMaxBufferPx = 1200;
    private readonly hangarDefaultItemSize = 142;
    private readonly hangarItemSizeSignal = signal(this.hangarDefaultItemSize);
    readonly hangarItemSize = computed(() => this.hangarItemSizeSignal());
    private hangarHeightTrackingDebounceTimer: ReturnType<typeof setTimeout> | undefined;
    private readonly hangarMeasuredItemHeights = new Map<string, number>();

    readonly HANGAR_SORT_OPTIONS: { key: string; label: string }[] = [
        { key: 'timestamp', label: 'Date' },
        { key: 'name', label: 'Name' },
        { key: 'value', label: 'Value' },
        { key: 'faction', label: 'Faction' },
        { key: 'size', label: 'Size' },
    ];
    readonly PACK_SORT_OPTIONS: SortOption[] = [
        { key: 'name', label: 'Name' },
        { key: 'value', label: 'Value' },
        { key: 'size', label: 'Size' },
    ];
    readonly ORGANIZATION_SORT_OPTIONS: SortOption[] = [
        { key: 'timestamp', label: 'Date' },
        { key: 'name', label: 'Name' },
        { key: 'faction', label: 'Faction' },
        { key: 'forces', label: 'Forces' },
    ];
    readonly OPERATION_SORT_OPTIONS: SortOption[] = [
        { key: 'timestamp', label: 'Date' },
        { key: 'name', label: 'Name' },
        { key: 'forces', label: 'Forces' },
    ];

    hangarSort = signal<string>(this.getStoredSortKey(HANGAR_SORT_SESSION_KEY, this.HANGAR_SORT_OPTIONS, DEFAULT_HANGAR_SORT_KEY));
    hangarSortDirection = signal<SortDirection>(this.getStoredSortDirection(HANGAR_SORT_DIRECTION_SESSION_KEY, DEFAULT_HANGAR_SORT_DIRECTION));
    packSort = signal<string>(this.getStoredSortKey(PACK_SORT_SESSION_KEY, this.PACK_SORT_OPTIONS, DEFAULT_PACK_SORT_KEY));
    packSortDirection = signal<SortDirection>(this.getStoredSortDirection(PACK_SORT_DIRECTION_SESSION_KEY, DEFAULT_PACK_SORT_DIRECTION));
    organizationSort = signal<string>(this.getStoredSortKey(ORGANIZATION_SORT_SESSION_KEY, this.ORGANIZATION_SORT_OPTIONS, DEFAULT_ORGANIZATION_SORT_KEY));
    organizationSortDirection = signal<SortDirection>(this.getStoredSortDirection(ORGANIZATION_SORT_DIRECTION_SESSION_KEY, DEFAULT_ORGANIZATION_SORT_DIRECTION));
    organizationFactionFilter = signal<number | null>(this.getStoredNumberFilter(ORGANIZATION_FACTION_FILTER_SESSION_KEY));
    operationSort = signal<string>(this.getStoredSortKey(OPERATION_SORT_SESSION_KEY, this.OPERATION_SORT_OPTIONS, DEFAULT_OPERATION_SORT_KEY));
    operationSortDirection = signal<SortDirection>(this.getStoredSortDirection(OPERATION_SORT_DIRECTION_SESSION_KEY, DEFAULT_OPERATION_SORT_DIRECTION));

    /** Active sort options/state based on the current tab */
    activeSortOptions = computed(() => {
        switch (this.activeTab()) {
            case 'Force Packs':
                return this.PACK_SORT_OPTIONS;
            case 'TO&E':
                return this.ORGANIZATION_SORT_OPTIONS;
            case 'Operations':
                return this.OPERATION_SORT_OPTIONS;
            default:
                return this.HANGAR_SORT_OPTIONS;
        }
    });
    activeSort = computed(() => {
        switch (this.activeTab()) {
            case 'Force Packs':
                return this.packSort();
            case 'TO&E':
                return this.organizationSort();
            case 'Operations':
                return this.operationSort();
            default:
                return this.hangarSort();
        }
    });
    activeSortDirection = computed(() => {
        switch (this.activeTab()) {
            case 'Force Packs':
                return this.packSortDirection();
            case 'TO&E':
                return this.organizationSortDirection();
            case 'Operations':
                return this.operationSortDirection();
            default:
                return this.hangarSortDirection();
        }
    });

    forces = signal<LoadForceEntry[]>([]);
    selectedForce = signal<LoadForceEntry | null>(null);
    loading = signal<boolean>(true);
    readonly hangarComplete = signal(false);
    readonly hangarLoadingMore = signal(false);
    readonly hangarLoadingAll = signal(false);
    readonly hangarLoadError = signal('');
    private forceListSession?: ForceListSession;
    forceTagsVersion = signal(0);

    readonly tabs: readonly ForceLoadTab[] = ['Hangar', 'Force Packs', 'TO&E', 'Operations'];
    activeTab = signal<ForceLoadTab>(this.dialogData?.initialTab ?? this.tabs[0]);

    setActiveTab(tab: string): void {
        if (this.tabs.includes(tab as ForceLoadTab)) this.activeTab.set(tab as ForceLoadTab);
    }

    searchText = signal<string>('');

    gameTypeFilter = signal<'all' | GameSystem.CBT | GameSystem.AS>('all');
    hangarTagFilter = signal<string>(this.getStoredHangarTagFilter());
    hangarFactionFilter = signal<number | null>(this.getStoredNumberFilter(HANGAR_FACTION_FILTER_SESSION_KEY));
    hangarEraFilter = signal(readEraKey(this.sessionPersistenceService.getItem(HANGAR_ERA_FILTER_SESSION_KEY)) ?? null);
    readonly hangarRequiresComplete = computed(() => this.searchText().trim().length > 0
        || this.hangarTagFilter() !== HANGAR_FILTER_ALL
        || this.hangarFactionFilter() !== null || this.hangarEraFilter() !== null
        || this.hangarSort() !== DEFAULT_HANGAR_SORT_KEY
        || this.hangarSortDirection() !== DEFAULT_HANGAR_SORT_DIRECTION);

    private hangarCountSourceForces = computed(() => {
        const tokens = this.searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
        return this.forces().filter(force => this.matchesHangarSearch(force, tokens));
    });

    hangarGameTypeCounts = computed(() => {
        const counts = new Map<string, number>([
            [HANGAR_FILTER_ALL, 0],
            [GameSystem.CBT, 0],
            [GameSystem.AS, 0],
        ]);

        for (const force of this.hangarCountSourceForces()) {
            counts.set(HANGAR_FILTER_ALL, (counts.get(HANGAR_FILTER_ALL) ?? 0) + 1);
            const forceType = force.type || GameSystem.CBT;
            counts.set(forceType, (counts.get(forceType) ?? 0) + 1);
        }

        return counts;
    });

    hangarTagData = computed(() => {
        const counts = new Map<string, number>([
            [HANGAR_FILTER_UNFILED, 0],
        ]);
        const labels = new Map<string, string>();
        const ownedCounts = new Map<string, number>();

        for (const force of this.forces()) {
            const forceTags = this.getForceTags(force);
            if (forceTags.length === 0) {
                counts.set(HANGAR_FILTER_UNFILED, (counts.get(HANGAR_FILTER_UNFILED) ?? 0) + 1);
                continue;
            }

            const seen = new Set<string>();
            for (const tag of forceTags) {
                const tagId = this.getHangarTagFilterId(tag);
                if (seen.has(tagId)) {
                    continue;
                }

                seen.add(tagId);
                if (!labels.has(tagId)) {
                    labels.set(tagId, tag);
                }
                counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
                if (force.owned) {
                    ownedCounts.set(tagId, (ownedCounts.get(tagId) ?? 0) + 1);
                }
            }
        }

        return { counts, labels, ownedCounts };
    });

    hangarDisplayCounts = computed(() => {
        const counts = new Map<string, number>([
            [HANGAR_FILTER_ALL, 0],
            [GameSystem.CBT, 0],
            [GameSystem.AS, 0],
            [HANGAR_FILTER_UNFILED, 0],
        ]);

        for (const force of this.hangarCountSourceForces()) {
            counts.set(HANGAR_FILTER_ALL, (counts.get(HANGAR_FILTER_ALL) ?? 0) + 1);

            const forceType = force.type || GameSystem.CBT;
            counts.set(forceType, (counts.get(forceType) ?? 0) + 1);

            const forceTags = this.getForceTags(force);
            if (forceTags.length === 0) {
                counts.set(HANGAR_FILTER_UNFILED, (counts.get(HANGAR_FILTER_UNFILED) ?? 0) + 1);
                continue;
            }

            const seen = new Set<string>();
            for (const tag of forceTags) {
                const tagId = this.getHangarTagFilterId(tag);
                if (seen.has(tagId)) {
                    continue;
                }

                seen.add(tagId);
                counts.set(tagId, (counts.get(tagId) ?? 0) + 1);
            }
        }

        return counts;
    });

    hangarTags = computed<HangarTagRecord[]>(() => {
        const { labels, ownedCounts } = this.hangarTagData();
        const counts = this.hangarDisplayCounts();
        return Array.from(labels.entries())
            .map(([id, label]) => ({
                id,
                label,
                count: counts.get(id) ?? 0,
                ownedCount: ownedCounts.get(id) ?? 0,
            }))
            .sort((a, b) => naturalCompare(a.label, b.label));
    });

    activeHangarTagRecord = computed<HangarTagRecord | null>(() => {
        const filter = this.hangarTagFilter();
        if (filter === HANGAR_FILTER_ALL || filter === HANGAR_FILTER_UNFILED || this.isVirtualHangarTagFilter(filter)) {
            return null;
        }
        return this.hangarTags().find(tag => tag.id === filter) ?? null;
    });

    private hangarFacetSourceForces = computed(() => {
        const tagFilter = this.hangarTagFilter();
        return this.hangarCountSourceForces().filter(force => this.matchesHangarTagFilter(force, tagFilter));
    });

    hangarFactionOptions = computed<FactionFilterOption[]>(() => !this.hangarComplete() ? [] :
        this.buildFactionOptionsFromForces(
            this.hangarFacetSourceForces().filter(force => this.matchesForceEraFilter(force, this.hangarEraFilter())),
        ),
    );

    hangarEraOptions = computed<EraFilterOption[]>(() => !this.hangarComplete() ? [] :
        this.buildEraOptionsFromForces(
            this.hangarFacetSourceForces().filter(force => this.matchesForceFactionFilter(force, this.hangarFactionFilter())),
        ),
    );
    
    filteredForces = computed<LoadForceEntry[]>(() => {
        const factionFilter = this.hangarFactionFilter();
        const eraFilter = this.hangarEraFilter();
        const sortKey = this.hangarSort();
        const sortDir = this.hangarSortDirection();

        const filtered = this.hangarFacetSourceForces().filter(force =>
            this.matchesForceFactionFilter(force, factionFilter)
            && this.matchesForceEraFilter(force, eraFilter),
        );

        return this.sortItems(filtered, sortKey, sortDir);
    });
    
    // Force Packs
    packs = signal<ResolvedPack[]>([]);
    selectedPack = signal<ResolvedPack | null>(null);
    filteredPacks = computed<ResolvedPack[]>(() => {
        const tokens = this.searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
        const sortKey = this.packSort();
        const sortDir = this.packSortDirection();

        const filtered = tokens.length === 0
            ? [...this.packs()]
            : this.packs().filter(pack => {
                const hay = pack._searchText || '';
                return tokens.every(t => hay.indexOf(t) !== -1);
            });

        return this.sortItems(filtered, sortKey, sortDir);
    });

    // Operations
    operations = signal<LoadOperationEntry[]>([]);
    selectedOperation = signal<LoadOperationEntry | null>(null);
    operationsLoading = signal<boolean>(false);
    operationCreateBusy = signal<boolean>(false);
    private operationsLoaded = signal<boolean>(false);
    expandedForceNotes = signal<ReadonlySet<string>>(new Set<string>());
    expandedOperationNotes = signal<ReadonlySet<string>>(new Set<string>());
    overflowingForceNotes = signal<ReadonlySet<string>>(new Set<string>());
    overflowingOperationNotes = signal<ReadonlySet<string>>(new Set<string>());
    readonly notePreviewLineCount = NOTE_PREVIEW_LINE_COUNT;

    // Organizations
    organizations = signal<LoadOrganizationEntry[]>([]);
    selectedOrganization = signal<LoadOrganizationEntry | null>(null);
    organizationsLoading = signal<boolean>(false);
    private organizationsLoaded = signal<boolean>(false);
    private organizationCountSourceOrganizations = computed(() => {
        const tokens = this.searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
        return this.organizations().filter(org => {
            if (tokens.length === 0) return true;
            const hay = (org.name || '').toLowerCase();
            return tokens.every(t => hay.indexOf(t) !== -1);
        });
    });
    organizationFactionOptions = computed<FactionFilterOption[]>(() =>
        this.buildFactionOptionsFromOrganizations(this.organizationCountSourceOrganizations()),
    );
    filteredOperations = computed<LoadOperationEntry[]>(() => {
        const tokens = this.searchText().trim().toLowerCase().split(/\s+/).filter(Boolean);
        const typeFilter = this.gameTypeFilter();
        const sortKey = this.operationSort();
        const sortDir = this.operationSortDirection();

        const filtered = this.operations().filter(op => {
            // Game type filter: check if any of the operation's game types match
            if (typeFilter !== 'all') {
                const types = op.gameTypes;
                if (types.length > 0 && !types.includes(typeFilter)) return false;
            }
            // Text search filter
            if (tokens.length === 0) return true;
            const hay = [
                op.name || '',
                op.note || '',
                ...op.forces.map(f => f.name || ''),
            ].join(' ').toLowerCase();
            return tokens.every(t => hay.indexOf(t) !== -1);
        });

        return this.sortOperations(filtered, sortKey, sortDir);
    });

    canCreateOperation = computed<boolean>(() =>
        this.forceWorkspace.loadedForces().length >= 2 && !this.operationCreateBusy()
    );

    newOperationTitle = computed<string>(() => {
        if (this.operationCreateBusy()) {
            return 'Saving operation...';
        }
        const forceCount = this.forceWorkspace.loadedForces().length;
        if (forceCount >= 2) {
            return 'Create operation from deployed forces';
        }
        return forceCount === 1
            ? 'Deploy one more force to create an operation'
            : 'Deploy at least two forces to create an operation';
    });

    constructor() {
        // Load forces on init
        this.loadForces();
        this.destroyRef.onDestroy(() => this.forceListSession?.dispose());

        effect(() => {
            if (this.activeTab() === 'Hangar' && !this.loading() && !this.hangarComplete()
                && !this.hangarLoadError() && this.hangarRequiresComplete()) {
                untracked(() => { void this.loadAllForces(false); });
            }
        });

        effect(() => {
            this.ensureHangarTagFilterIsValid();
        });

        effect(() => {
            this.ensureHangarFacetFiltersAreValid();
        });

        effect(() => {
            this.ensureOrganizationFactionFilterIsValid();
        });

        effect(() => {
            this.persistSortState(HANGAR_SORT_SESSION_KEY, HANGAR_SORT_DIRECTION_SESSION_KEY, this.hangarSort(), this.hangarSortDirection());
        });

        effect(() => {
            this.sessionPersistenceService.setItem(HANGAR_TAG_FILTER_SESSION_KEY, this.hangarTagFilter());
        });

        effect(() => {
            this.persistOptionalFilter(HANGAR_FACTION_FILTER_SESSION_KEY, this.hangarFactionFilter());
        });

        effect(() => {
            this.persistOptionalFilter(HANGAR_ERA_FILTER_SESSION_KEY, this.hangarEraFilter());
        });

        effect(() => {
            this.persistSortState(PACK_SORT_SESSION_KEY, PACK_SORT_DIRECTION_SESSION_KEY, this.packSort(), this.packSortDirection());
        });

        effect(() => {
            this.persistSortState(ORGANIZATION_SORT_SESSION_KEY, ORGANIZATION_SORT_DIRECTION_SESSION_KEY, this.organizationSort(), this.organizationSortDirection());
        });

        effect(() => {
            this.persistOptionalFilter(ORGANIZATION_FACTION_FILTER_SESSION_KEY, this.organizationFactionFilter());
        });

        effect(() => {
            this.persistSortState(OPERATION_SORT_SESSION_KEY, OPERATION_SORT_DIRECTION_SESSION_KEY, this.operationSort(), this.operationSortDirection());
        });
        
        // Resolve force packs
        effect(() => {
            this.packs.set(resolveForcePacks(this.dataService));
        });

        // Load operations when tab changes to Operations
        effect(() => {
            if (this.activeTab() === 'Operations' && !this.operationsLoaded() && !this.operationsLoading()) {
                this.loadOperations();
            }
        });

        // Load organizations when tab changes to Organizations
        effect(() => {
            if (this.activeTab() === 'TO&E' && !this.organizationsLoaded() && !this.organizationsLoading()) {
                this.loadOrganizations();
            }
        });

        this.ensureHangarTagFilterIsValid();
        this.ensureHangarFacetFiltersAreValid();
        this.ensureOrganizationFactionFilterIsValid();
        this.setupHangarItemHeightTracking();
    }

    private setupHangarItemHeightTracking(): void {
        const DEBOUNCE_MS = 100;
        const SCROLL_DEBOUNCE_MS = 120;
        const MAX_GAP_CORRECTIONS = 3;
        let gapCorrectionPending: { destroy: () => void } | null = null;
        let gapCorrectionCount = 0;
        let scrollGapTimer: ReturnType<typeof setTimeout> | undefined;
        let currentViewportElement: HTMLElement | null = null;
        let viewportResizeObserver: ResizeObserver | null = null;
        let prevLayoutKey: string | undefined;
        let prevViewportWidth = 0;

        const isHangarVisible = () => this.activeTab() === 'Hangar' && !this.loading() && this.filteredForces().length > 0;

        const detectAndFixGap = () => {
            const viewport = this.hangarViewport();
            if (!viewport || !isHangarVisible()) {
                return;
            }

            const viewportElement = viewport.elementRef.nativeElement;
            const contentWrapper = viewportElement.querySelector('.cdk-virtual-scroll-content-wrapper') as HTMLElement | null;
            if (!contentWrapper) {
                return;
            }

            const viewportRect = viewportElement.getBoundingClientRect();
            const contentRect = contentWrapper.getBoundingClientRect();
            const gap = viewportRect.bottom - contentRect.bottom;
            const renderedRange = viewport.getRenderedRange();
            const dataLength = viewport.getDataLength();
            const isAtDataEnd = renderedRange.end >= dataLength;

            if (gap <= 1) {
                gapCorrectionCount = 0;
                return;
            }

            if (isAtDataEnd) {
                const renderedContentHeight = contentWrapper.offsetHeight;
                const transform = contentWrapper.style.transform || '';
                const match = transform.match(/translateY\((\d+(?:\.\d+)?)px\)/);
                const actualOffset = match ? parseFloat(match[1]) : renderedRange.start * this.hangarItemSize();
                const realTotalHeight = actualOffset + renderedContentHeight;
                const currentTotalHeight = dataLength * this.hangarItemSize();

                if (realTotalHeight < currentTotalHeight) {
                    viewport.setTotalContentSize(realTotalHeight);
                }
            } else {
                const currentOffset = viewport.measureScrollOffset();
                const correctedOffset = Math.max(0, currentOffset - gap - 1);
                viewport.scrollToOffset(correctedOffset);
            }

            if (gapCorrectionCount < MAX_GAP_CORRECTIONS) {
                gapCorrectionCount++;
                gapCorrectionPending?.destroy();
                gapCorrectionPending = afterNextRender(() => {
                    gapCorrectionPending = null;
                    detectAndFixGap();
                }, { injector: this.injector });
            }
        };

        const scheduleGapCheck = () => {
            gapCorrectionCount = 0;
            gapCorrectionPending?.destroy();
            gapCorrectionPending = afterNextRender(() => {
                gapCorrectionPending = null;
                detectAndFixGap();
            }, { injector: this.injector });
        };

        const measureHeights = () => {
            const viewport = this.hangarViewport();
            if (!viewport || !isHangarVisible()) {
                return;
            }

            const items = viewport.elementRef.nativeElement.querySelectorAll('.virtual-hangar-item') as NodeListOf<HTMLElement>;
            if (items.length === 0) {
                return;
            }

            for (const item of Array.from(items).slice(0, 100)) {
                const key = item.dataset['forceKey'];
                const height = Math.ceil(item.offsetHeight);
                if (key && height > 0) {
                    this.hangarMeasuredItemHeights.set(key, height);
                }
            }

            const heights = Array.from(this.hangarMeasuredItemHeights.values()).filter(height => height > 0);
            if (heights.length === 0) {
                return;
            }

            const averageHeight = Math.round(heights.reduce((sum, height) => sum + height, 0) / heights.length);
            if (averageHeight > 0 && this.hangarItemSizeSignal() !== averageHeight) {
                this.hangarItemSizeSignal.set(averageHeight);
            }

            scheduleGapCheck();
        };

        const debouncedMeasureHeights = (debounceMs = DEBOUNCE_MS) => {
            if (this.hangarHeightTrackingDebounceTimer) {
                clearTimeout(this.hangarHeightTrackingDebounceTimer);
            }
            this.hangarHeightTrackingDebounceTimer = setTimeout(() => {
                this.hangarHeightTrackingDebounceTimer = undefined;
                measureHeights();
            }, debounceMs);
        };

        effect(() => {
            const forces = this.filteredForces();
            const visible = this.activeTab() === 'Hangar' && !this.loading() && forces.length > 0;
            const forceTagsVersion = this.forceTagsVersion();
            const expandedForceNotes = this.expandedForceNotes();
            this.overflowingForceNotes();
            const { unitDisplayName, displayUnitNameFormat } = this.optionsService.options();
            const layoutKey = `${unitDisplayName}:${displayUnitNameFormat}:${forceTagsVersion}:${Array.from(expandedForceNotes).sort().join('|')}`;

            untracked(() => {
                if (!visible) {
                    this.hangarMeasuredItemHeights.clear();
                    this.hangarItemSizeSignal.set(this.hangarDefaultItemSize);
                    prevLayoutKey = undefined;
                    if (this.hangarHeightTrackingDebounceTimer) {
                        clearTimeout(this.hangarHeightTrackingDebounceTimer);
                        this.hangarHeightTrackingDebounceTimer = undefined;
                    }
                    gapCorrectionPending?.destroy();
                    gapCorrectionPending = null;
                    return;
                }

                if (prevLayoutKey !== undefined && prevLayoutKey !== layoutKey) {
                    this.hangarMeasuredItemHeights.clear();
                }
                prevLayoutKey = layoutKey;

                const activeKeys = new Set(forces.map((force, index) => this.getForceVirtualKey(index, force)));
                for (const key of this.hangarMeasuredItemHeights.keys()) {
                    if (!activeKeys.has(key)) {
                        this.hangarMeasuredItemHeights.delete(key);
                    }
                }
                if (this.hangarMeasuredItemHeights.size === 0 && this.hangarItemSizeSignal() !== this.hangarDefaultItemSize) {
                    this.hangarItemSizeSignal.set(this.hangarDefaultItemSize);
                }
            });

            if (visible) {
                debouncedMeasureHeights();
            }
        });

        const onViewportScroll = () => {
            if (scrollGapTimer) {
                clearTimeout(scrollGapTimer);
            }
            scrollGapTimer = setTimeout(() => {
                measureHeights();

                const viewport = this.hangarViewport();
                if (!viewport || !isHangarVisible()) {
                    return;
                }

                const scrollOffset = viewport.measureScrollOffset();
                const viewportSize = viewport.getViewportSize();
                const totalContentSize = viewport.getDataLength() * this.hangarItemSize();
                const distanceFromEnd = totalContentSize - scrollOffset - viewportSize;
                if (distanceFromEnd < viewportSize * 2) {
                    gapCorrectionCount = 0;
                    detectAndFixGap();
                }
            }, SCROLL_DEBOUNCE_MS);
        };

        effect(() => {
            const viewport = this.hangarViewport();
            const visible = this.activeTab() === 'Hangar' && !this.loading() && this.filteredForces().length > 0;

            untracked(() => {
                const nextViewportElement = viewport && visible ? viewport.elementRef.nativeElement : null;
                if (nextViewportElement === currentViewportElement) {
                    return;
                }

                if (currentViewportElement) {
                    currentViewportElement.removeEventListener('scroll', onViewportScroll);
                }
                viewportResizeObserver?.disconnect();
                viewportResizeObserver = null;
                prevViewportWidth = 0;

                currentViewportElement = nextViewportElement;
                if (currentViewportElement) {
                    currentViewportElement.addEventListener('scroll', onViewportScroll, { passive: true });
                    prevViewportWidth = currentViewportElement.clientWidth;
                    viewportResizeObserver = new ResizeObserver(() => {
                        const currentWidth = currentViewportElement?.clientWidth ?? 0;
                        if (currentWidth !== prevViewportWidth) {
                            this.hangarMeasuredItemHeights.clear();
                            prevViewportWidth = currentWidth;
                        }
                        debouncedMeasureHeights();
                    });
                    viewportResizeObserver.observe(currentViewportElement);
                }
            });
        });

        this.destroyRef.onDestroy(() => {
            if (this.hangarHeightTrackingDebounceTimer) {
                clearTimeout(this.hangarHeightTrackingDebounceTimer);
                this.hangarHeightTrackingDebounceTimer = undefined;
            }
            if (scrollGapTimer) {
                clearTimeout(scrollGapTimer);
            }
            if (currentViewportElement) {
                currentViewportElement.removeEventListener('scroll', onViewportScroll);
                currentViewportElement = null;
            }
            viewportResizeObserver?.disconnect();
            gapCorrectionPending?.destroy();
        });
    }

    private async loadForces(): Promise<void> {
        this.loading.set(true);
        try {
            const session = await this.forcePersistence.openForceList();
            if (this.destroyRef.destroyed) { session.dispose(); return; }
            this.forceListSession = session;
            await session.loadNext();
            this.publishForceList();
        } catch (error) {
            this.publishForceList();
            if (!this.destroyRef.destroyed) this.hangarLoadError.set(String(error));
        } finally {
            if (!this.destroyRef.destroyed) this.loading.set(false);
        }
    }

    private publishForceList(): void {
        const session = this.forceListSession;
        if (!session || this.destroyRef.destroyed) return;
        const entries = session.getEntries();
        for (const entry of entries) entry._searchText ??= this.computeSearchText(entry);
        this.forces.set(entries);
        this.hangarComplete.set(session.complete);
        this.ensureHangarTagFilterIsValid();
        this.clearFilteredOutSelections();
    }

    async loadMoreForces(): Promise<void> {
        if (this.loading() || this.hangarLoadingMore() || this.hangarLoadingAll() || this.hangarComplete()) return;
        if (!this.forceListSession) { await this.loadForces(); return; }
        this.hangarLoadingMore.set(true);
        this.hangarLoadError.set('');
        try {
            await this.forceListSession.loadNext();
            this.publishForceList();
        } catch (error) {
            this.publishForceList();
            if (!this.destroyRef.destroyed) this.hangarLoadError.set(String(error));
        } finally {
            if (!this.destroyRef.destroyed) this.hangarLoadingMore.set(false);
        }
    }

    async loadAllForces(explicit = true): Promise<void> {
        if (this.loading() || this.hangarLoadingAll() || this.hangarComplete()) return;
        if (!this.forceListSession) { await this.loadForces(); return; }
        this.hangarLoadingAll.set(true);
        this.hangarLoadError.set('');
        try {
            await this.forceListSession.loadAll(() => explicit
                || (this.activeTab() === 'Hangar' && this.hangarRequiresComplete()));
            this.publishForceList();
        } catch (error) {
            this.publishForceList();
            if (!this.destroyRef.destroyed) this.hangarLoadError.set(String(error));
        } finally {
            if (!this.destroyRef.destroyed) this.hangarLoadingAll.set(false);
        }
    }

    private computeSearchText(force: LoadForceEntry): string {
        let s = '';
        if (force.name) s += force.name + ' ';
        if (force.note) s += force.note + ' ';
        if (force.tags?.length) s += force.tags.join(' ') + ' ';
        for (const g of (force.groups || [])) {
            if (g.name) s += g.name + ' ';
            for (const ue of (g.units || [])) {
                if (ue.alias) s += ue.alias + ' ';
                if (ue.unit) {
                    if (ue.unit.model) s += ue.unit.model + ' ';
                    if (ue.unit.chassis) s += ue.unit.chassis + ' ';
                }
            }
        }
        return s.trim().toLowerCase();
    }

    private async loadOperations(selectOperationId?: string): Promise<void> {
        this.operationsLoading.set(true);
        try {
            const result = await this.operationStorage.listOperations();

            // Build a local force lookup from the already-loaded forces list
            const forceMap = new Map<string, LoadForceEntry>();
            for (const f of this.forces()) {
                if (f.instanceId) forceMap.set(f.instanceId, f);
            }

            // First pass: enrich all operations with local force data
            for (const op of (result || [])) {
                for (const fi of op.forces) {
                    if (!fi.name && forceMap.has(fi.instanceId)) {
                        const entry = forceMap.get(fi.instanceId)!;
                        fi.name = entry.name;
                        fi.type = entry.type;
                        fi.factionId = entry.faction?.id;
                        fi.eraId = entry.era?.id;
                        fi.bv = entry.bv;
                        fi.pv = entry.pv;
                        fi.forceTimestamp = entry.timestamp;
                        fi.exists = true;
                    }
                }
            }

            // Second pass: for local-only operations, collect force instanceIds
            // that are still missing metadata and request them from the cloud.
            const missingInstanceIds = new Set<string>();
            const localOnlyOps = (result || []).filter(op => op.local && !op.cloud);
            for (const op of localOnlyOps) {
                for (const fi of op.forces) {
                    if (!fi.name) {
                        missingInstanceIds.add(fi.instanceId);
                    }
                }
            }

            if (missingInstanceIds.size > 0) {
                const cloudInfo = await this.operationStorage.getForceInfoBulk(Array.from(missingInstanceIds));
                if (cloudInfo.size > 0) {
                    // Apply cloud enrichment to the still-missing forces
                    for (const op of localOnlyOps) {
                        for (const fi of op.forces) {
                            if (!fi.name && cloudInfo.has(fi.instanceId)) {
                                const info = cloudInfo.get(fi.instanceId)!;
                                fi.name = info.name;
                                fi.type = info.type;
                                fi.factionId = info.factionId;
                                fi.eraId = info.eraId;
                                fi.bv = info.bv;
                                fi.pv = info.pv;
                                fi.forceTimestamp = info.forceTimestamp;
                                fi.exists = true;
                            }
                        }
                    }
                }
            }

            const operations = result || [];
            this.operations.set(operations);
            if (selectOperationId) {
                this.revealOperation(selectOperationId);
            }
        } finally {
            this.operationsLoading.set(false);
            this.operationsLoaded.set(true);
        }
    }

    private revealOperation(operationId: string): void {
        const operation = this.operations().find(op => op.operationId === operationId) ?? null;
        this.selectedOperation.set(operation);
        if (operation && !this.filteredOperations().includes(operation)) {
            this.searchText.set('');
            this.gameTypeFilter.set('all');
        }
    }

    selectForce(force: LoadForceEntry) {
        this.selectedPack.set(null);
        this.selectedOperation.set(null);
        this.selectedForce.set(force);
    }

    getForceVirtualKey(index: number, force: LoadForceEntry): string {
        return force.instanceId || `${force.name || 'force'}::${force.timestamp || index}`;
    }

    trackForce = (index: number, force: LoadForceEntry) => this.getForceVirtualKey(index, force);

    selectPack(p: ResolvedPack) {
        this.selectedForce.set(null);
        this.selectedOperation.set(null);
        this.selectedPack.set(p);
    }

    selectOperation(op: LoadOperationEntry) {
        this.selectedForce.set(null);
        this.selectedPack.set(null);
        this.selectedOrganization.set(null);
        this.selectedOperation.set(op);
    }

    hasVisibleNote(note: string | null | undefined): boolean {
        return hasVisibleNoteText(note);
    }

    isForceNoteExpandable(force: LoadForceEntry): boolean {
        return this.overflowingForceNotes().has(this.getForceNoteKey(force));
    }

    onForceNoteOverflowChange(force: LoadForceEntry, isOverflowing: boolean): void {
        const noteKey = this.getForceNoteKey(force);

        this.overflowingForceNotes.update((current) => {
            if (current.has(noteKey) === isOverflowing) {
                return current;
            }

            const next = new Set(current);
            if (isOverflowing) {
                next.add(noteKey);
            } else {
                next.delete(noteKey);
            }
            return next;
        });

        if (!isOverflowing) {
            this.expandedForceNotes.update((current) => {
                if (!current.has(noteKey)) {
                    return current;
                }

                const next = new Set(current);
                next.delete(noteKey);
                return next;
            });
        }
    }

    isForceNoteExpanded(force: LoadForceEntry): boolean {
        return this.expandedForceNotes().has(this.getForceNoteKey(force));
    }

    toggleForceNote(force: LoadForceEntry, event?: Event): void {
        event?.stopPropagation();
        const noteKey = this.getForceNoteKey(force);
        this.expandedForceNotes.update((current) => {
            const next = new Set(current);
            if (next.has(noteKey)) {
                next.delete(noteKey);
            } else {
                next.add(noteKey);
            }
            return next;
        });
    }

    isOperationNoteExpanded(op: LoadOperationEntry): boolean {
        return this.expandedOperationNotes().has(this.getOperationNoteKey(op));
    }

    isOperationNoteExpandable(op: LoadOperationEntry): boolean {
        return this.overflowingOperationNotes().has(this.getOperationNoteKey(op));
    }

    onOperationNoteOverflowChange(op: LoadOperationEntry, isOverflowing: boolean): void {
        const noteKey = this.getOperationNoteKey(op);

        this.overflowingOperationNotes.update((current) => {
            if (current.has(noteKey) === isOverflowing) {
                return current;
            }

            const next = new Set(current);
            if (isOverflowing) {
                next.add(noteKey);
            } else {
                next.delete(noteKey);
            }
            return next;
        });

        if (!isOverflowing) {
            this.expandedOperationNotes.update((current) => {
                if (!current.has(noteKey)) {
                    return current;
                }

                const next = new Set(current);
                next.delete(noteKey);
                return next;
            });
        }
    }

    toggleOperationNote(op: LoadOperationEntry, event?: Event): void {
        event?.stopPropagation();
        const noteKey = this.getOperationNoteKey(op);
        this.expandedOperationNotes.update((current) => {
            const next = new Set(current);
            if (next.has(noteKey)) {
                next.delete(noteKey);
            } else {
                next.add(noteKey);
            }
            return next;
        });
    }

    selectOrganization(org: LoadOrganizationEntry) {
        this.selectedForce.set(null);
        this.selectedPack.set(null);
        this.selectedOperation.set(null);
        this.selectedOrganization.set(org);
    }

    onSearch(text: string) {
        this.searchText.set(text);
        this.clearFilteredOutSelections();
    }

    onGameTypeFilter(type: 'all' | GameSystem.CBT | GameSystem.AS) {
        this.gameTypeFilter.set(type);
        this.clearFilteredOutSelections();
    }

    getHangarGameTypeCount(type: 'all' | GameSystem.CBT | GameSystem.AS): number {
        return this.hangarGameTypeCounts().get(type) ?? 0;
    }

    setHangarTagFilter(filter: string) {
        this.hangarTagFilter.set(filter);
        this.clearFilteredOutSelections();
    }

    toggleHangarTagFilter(filter: string) {
        this.setHangarTagFilter(this.hangarTagFilter() === filter ? HANGAR_FILTER_ALL : filter);
    }

    setHangarFactionFilter(filter: number | null) {
        this.hangarFactionFilter.set(filter);
        this.clearFilteredOutSelections();
    }

    setHangarEraFilter(filter: string | null) {
        this.hangarEraFilter.set(filter);
        this.clearFilteredOutSelections();
    }

    setOrganizationFactionFilter(filter: number | null) {
        this.organizationFactionFilter.set(filter);
        this.clearFilteredOutSelections();
    }

    getHangarTagCount(filter: string): number {
        return this.hangarDisplayCounts().get(filter) ?? 0;
    }

    getHangarEmptyStateMessage(): string {
        if (!this.hangarComplete()) return 'The cloud list is not fully loaded.';
        if (this.searchText().trim().length > 0) {
            return 'No forces match the current search.';
        }

        if (this.hangarFactionFilter() !== null || this.hangarEraFilter() !== null) {
            return 'No forces match the selected filters.';
        }

        const activeTag = this.activeHangarTagRecord();
        if (activeTag) {
            return 'No forces with this tag yet.';
        }

        if (this.hangarTagFilter() === HANGAR_FILTER_CLASSIC) {
            return 'No BattleTech forces found.';
        }

        if (this.hangarTagFilter() === HANGAR_FILTER_ALPHA_STRIKE) {
            return 'No Alpha Strike forces found.';
        }

        if (this.hangarTagFilter() === HANGAR_FILTER_UNFILED) {
            return 'No untagged forces found.';
        }

        return 'No saved forces found.';
    }

    async onForceTagClick({ force, event }: ForceTagClickEvent): Promise<void> {
        event.stopPropagation();
        const forceEntry = force as LoadForceEntry;
        this.selectForce(forceEntry);

        const target = (event.currentTarget as HTMLElement) || (event.target as HTMLElement);
        const anchorElement = (target.closest('.add-tag-btn') as HTMLElement) || target;
        await this.forceTaggingService.openForceTagSelector([forceEntry], anchorElement, {
            availableTags: this.hangarTags().map(tag => tag.label),
            updateCloud: forceEntry.cloud,
            onTagsChanged: (updatedForce) => {
                const updatedForceEntry = updatedForce as LoadForceEntry;
                updatedForceEntry._searchText = this.computeSearchText(updatedForceEntry);
                this.forceTagsVersion.update(version => version + 1);
                this.forces.set([...this.forces()]);
                this.ensureHangarTagFilterIsValid();
                this.clearFilteredOutSelections();
            },
        });
    }

    private clearFilteredOutSelections() {
        // if selected force is filtered out, clear selection
        const selForce = this.selectedForce();
        if (selForce && this.hangarComplete() && !this.filteredForces().includes(selForce)) {
            this.selectedForce.set(null);
        }
        // if selected pack is filtered out, clear selection
        const selPack = this.selectedPack();
        if (selPack && !this.filteredPacks().includes(selPack)) {
            this.selectedPack.set(null);
        }
        // if selected operation is filtered out, clear selection
        const selOp = this.selectedOperation();
        if (selOp && !this.filteredOperations().includes(selOp)) {
            this.selectedOperation.set(null);
        }
        // if selected organization is filtered out, clear selection
        const selOrg = this.selectedOrganization();
        if (selOrg && !this.filteredOrganizations().includes(selOrg)) {
            this.selectedOrganization.set(null);
        }
    }

    setSortOrder(key: string) {
        switch (this.activeTab()) {
            case 'Force Packs':
                this.packSort.set(key);
                break;
            case 'TO&E':
                this.organizationSort.set(key);
                break;
            case 'Operations':
                this.operationSort.set(key);
                break;
            default:
                this.hangarSort.set(key);
                break;
        }
    }

    setSortDirection(dir: SortDirection) {
        switch (this.activeTab()) {
            case 'Force Packs':
                this.packSortDirection.set(dir);
                break;
            case 'TO&E':
                this.organizationSortDirection.set(dir);
                break;
            case 'Operations':
                this.operationSortDirection.set(dir);
                break;
            default:
                this.hangarSortDirection.set(dir);
                break;
        }
    }

    private getStoredSortKey(storageKey: string, options: readonly SortOption[], defaultKey: string): string {
        const stored = this.sessionPersistenceService.getItem(storageKey)?.trim();
        if (!stored) {
            return defaultKey;
        }
        return options.some(option => option.key === stored)
            ? stored
            : defaultKey;
    }

    private getStoredSortDirection(storageKey: string, defaultDirection: SortDirection): SortDirection {
        const stored = this.sessionPersistenceService.getItem(storageKey)?.trim();
        return stored === 'asc' || stored === 'desc'
            ? stored
            : defaultDirection;
    }

    private getStoredNumberFilter(storageKey: string): number | null {
        const stored = this.sessionPersistenceService.getItem(storageKey)?.trim();
        if (!stored) {
            return null;
        }
        const value = Number(stored);
        return Number.isInteger(value) ? value : null;
    }

    private persistSortState(sortKeyStorage: string, sortDirectionStorage: string, sortKey: string, sortDirection: SortDirection): void {
        this.sessionPersistenceService.setItem(sortKeyStorage, sortKey);
        this.sessionPersistenceService.setItem(sortDirectionStorage, sortDirection);
    }

    private persistOptionalFilter(storageKey: string, value: string | number | null): void {
        if (value == null) {
            this.sessionPersistenceService.removeItem(storageKey);
            return;
        }
        this.sessionPersistenceService.setItem(storageKey, String(value));
    }

    /** Shared sort comparator for forces and packs */
    private sortItems<T extends { name?: string; type?: GameSystem; bv?: number; pv?: number; faction?: Faction | null; factionId?: number; timestamp?: string; groups?: { units?: unknown[] }[]; units?: unknown[] }>(items: T[], sortKey: string, sortDir: SortDirection): T[] {
        const dir = sortDir === 'asc' ? 1 : -1;
        return items.sort((a, b) => {
            switch (sortKey) {
                case 'name':
                    return dir * naturalCompare(a.name || '', b.name || '');
                case 'value': {
                    const aVal = this.getForceValue(a);
                    const bVal = this.getForceValue(b);
                    return dir * (aVal - bVal);
                }
                case 'faction': {
                    const aFaction = this.getItemFactionName(a);
                    const bFaction = this.getItemFactionName(b);
                    return dir * naturalCompare(aFaction, bFaction);
                }
                case 'size': {
                    const aSize = a.groups
                        ? a.groups.reduce((sum, g) => sum + (g.units?.length || 0), 0)
                        : (a.units?.length || 0);
                    const bSize = b.groups
                        ? b.groups.reduce((sum, g) => sum + (g.units?.length || 0), 0)
                        : (b.units?.length || 0);
                    return dir * (aSize - bSize);
                }
                case 'timestamp':
                default:
                    return dir * ((a.timestamp || '').localeCompare(b.timestamp || ''));
            }
        });
    }

    private getItemFactionName(item: { faction?: Faction | null; factionId?: number }): string {
        if (item.faction?.name) {
            return item.faction.name;
        }
        return item.factionId != null
            ? (this.dataService.getFactionById(item.factionId)?.name ?? '')
            : '';
    }

    private sortOperations(items: LoadOperationEntry[], sortKey: string, sortDir: SortDirection): LoadOperationEntry[] {
        const dir = sortDir === 'asc' ? 1 : -1;
        return items.sort((a, b) => {
            switch (sortKey) {
                case 'name':
                    return dir * naturalCompare(a.name || '', b.name || '');
                case 'forces':
                    return dir * (a.forces.length - b.forces.length);
                case 'timestamp':
                default:
                    return dir * (a.timestamp - b.timestamp);
            }
        });
    }

    private sortOrganizations(items: LoadOrganizationEntry[], sortKey: string, sortDir: SortDirection): LoadOrganizationEntry[] {
        const dir = sortDir === 'asc' ? 1 : -1;
        return items.sort((a, b) => {
            switch (sortKey) {
                case 'name':
                    return dir * naturalCompare(a.name || '', b.name || '');
                case 'faction': {
                    const aFaction = a.factionId != null ? (this.dataService.getFactionById(a.factionId)?.name ?? '') : '';
                    const bFaction = b.factionId != null ? (this.dataService.getFactionById(b.factionId)?.name ?? '') : '';
                    return dir * naturalCompare(aFaction, bFaction);
                }
                case 'forces':
                    return dir * (a.forceCount - b.forceCount);
                case 'timestamp':
                default:
                    return dir * (a.timestamp - b.timestamp);
            }
        });
    }

    /** Pick the right point value: for hangar forces use per-entry type, for packs use current game system */
    private getForceValue(item: { type?: GameSystem; pv?: number; bv?: number }): number {
        const isAS = item.type != null
            ? item.type === GameSystem.AS   // Hangar: each force knows its own type
            : this.gameService.isAlphaStrike();       // Packs: use current game system
        return isAS ? (item.pv ?? 0) : (item.bv ?? 0);
    }

    getGameTypeLabel(type: GameSystem | undefined): string {
        return (type || GameSystem.CBT) === GameSystem.AS ? 'AS' : 'CBT';
    }

    getGroupName(group: ForcePreviewGroup): string {
        if (!group.name) {
            return FormationAnalyzer.getFormationName(group.formationId) || '';
        }
        return group.name;
    }

    getGroupFormationName(group: ForcePreviewGroup): string | null {
        if (!group.formationId) return null;
        if (group.formationId === NO_FORMATION_ID) return null;
        if (!group.name) return null; // We handle it in getGroupName
        const formationName = FormationAnalyzer.getFormationName(group.formationId);
        if (formationName && group.name.includes(formationName)) {
            return null;
        }
        return formationName;
    }

    getForceUnitCount(force: LoadForceEntry): number {
        return force.groups.reduce((sum, group) => sum + group.units.length, 0);
    }

    private matchesHangarSearch(force: LoadForceEntry, tokens: readonly string[]): boolean {
        if (tokens.length === 0) {
            return true;
        }

        const tagText = this.getForceTags(force).join(' ').toLowerCase();
        const hay = `${force._searchText || ''} ${tagText}`.trim();
        return tokens.every(t => hay.indexOf(t) !== -1);
    }

    private matchesHangarTagFilter(force: LoadForceEntry, filter: string): boolean {
        const forceType = force.type || GameSystem.CBT;
        const forceTags = this.getForceTags(force);

        switch (filter) {
            case HANGAR_FILTER_ALL:
                return true;
            case HANGAR_FILTER_CLASSIC:
                return forceType === GameSystem.CBT;
            case HANGAR_FILTER_ALPHA_STRIKE:
                return forceType === GameSystem.AS;
            case HANGAR_FILTER_UNFILED:
                return forceTags.length === 0;
            default:
                return forceTags.some(tag => this.getHangarTagFilterId(tag) === filter);
        }
    }

    private matchesForceFactionFilter(force: LoadForceEntry, filter: number | null): boolean {
        return filter == null || force.faction?.id === filter;
    }

    private matchesForceEraFilter(force: LoadForceEntry, filter: string | null): boolean {
        return filter == null || force.era?.id === filter;
    }

    private matchesOrganizationFactionFilter(org: LoadOrganizationEntry, filter: number | null): boolean {
        return filter == null || org.factionId === filter;
    }

    private buildFactionOptionsFromForces(forces: readonly LoadForceEntry[]): FactionFilterOption[] {
        const options = new Map<number, FactionFilterOption>();
        for (const force of forces) {
            this.addFactionOption(options, force.faction);
        }
        return this.sortFactionOptions(options);
    }

    private buildFactionOptionsFromOrganizations(organizations: readonly LoadOrganizationEntry[]): FactionFilterOption[] {
        const options = new Map<number, FactionFilterOption>();
        for (const org of organizations) {
            const faction = org.factionId != null ? this.dataService.getFactionById(org.factionId) : undefined;
            this.addFactionOption(options, faction);
        }
        return this.sortFactionOptions(options);
    }

    private addFactionOption(options: Map<number, FactionFilterOption>, faction: Faction | null | undefined): void {
        if (!faction) {
            return;
        }
        const existing = options.get(faction.id);
        if (existing) {
            existing.count += 1;
            return;
        }
        options.set(faction.id, {
            id: faction.id,
            name: faction.name,
            img: faction.img,
            count: 1,
        });
    }

    private sortFactionOptions(options: Map<number, FactionFilterOption>): FactionFilterOption[] {
        return Array.from(options.values())
            .sort((a, b) => naturalCompare(a.name, b.name) || a.id - b.id);
    }

    private buildEraOptionsFromForces(forces: readonly LoadForceEntry[]): EraFilterOption[] {
        const options = new Map<string, EraFilterOption>();
        for (const force of forces) {
            this.addEraOption(options, force.era);
        }
        return Array.from(options.values())
            .sort((a, b) => a.startYear - b.startYear || naturalCompare(a.name, b.name));
    }

    private addEraOption(options: Map<string, EraFilterOption>, era: Era | null | undefined): void {
        if (!era) {
            return;
        }
        const existing = options.get(era.id);
        if (existing) {
            existing.count += 1;
            return;
        }
        options.set(era.id, {
            id: era.id,
            name: era.name,
            img: era.img ?? era.icon,
            count: 1,
            startYear: era.years.from ?? Number.NEGATIVE_INFINITY,
        });
    }

    private getForceNoteKey(force: LoadForceEntry): string {
        return force.instanceId || `${force.name || 'force'}::${force.timestamp || ''}`;
    }

    private getOperationNoteKey(op: LoadOperationEntry): string {
        return String(op.operationId || `${op.name || 'operation'}::${op.timestamp || ''}`);
    }

    private getStoredHangarTagFilter(): string {
        const stored = this.sessionPersistenceService.getItem(HANGAR_TAG_FILTER_SESSION_KEY)?.trim();
        if (!stored) {
            return HANGAR_FILTER_ALL;
        }
        if (stored === GameSystem.CBT) {
            return HANGAR_FILTER_CLASSIC;
        }
        if (stored === GameSystem.AS) {
            return HANGAR_FILTER_ALPHA_STRIKE;
        }
        return stored;
    }

    private ensureHangarTagFilterIsValid(): void {
        if (!this.hangarComplete()) return;
        const activeTag = this.hangarTagFilter();
        if (activeTag === HANGAR_FILTER_ALL || this.isVirtualHangarTagFilter(activeTag)) {
            return;
        }
        if (activeTag === HANGAR_FILTER_UNFILED) {
            if (this.getHangarTagCount(HANGAR_FILTER_UNFILED) === 0) {
                this.hangarTagFilter.set(HANGAR_FILTER_ALL);
            }
            return;
        }
        if (!this.hangarTags().some(tag => tag.id === activeTag)) {
            this.hangarTagFilter.set(HANGAR_FILTER_ALL);
        }
    }

    private ensureHangarFacetFiltersAreValid(): void {
        if (this.loading() || !this.hangarComplete()) {
            return;
        }

        const factionFilter = this.hangarFactionFilter();
        if (factionFilter !== null && !this.hangarFactionOptions().some(option => option.id === factionFilter)) {
            this.hangarFactionFilter.set(null);
        }

        const eraFilter = this.hangarEraFilter();
        if (eraFilter !== null && !this.hangarEraOptions().some(option => option.id === eraFilter)) {
            this.hangarEraFilter.set(null);
        }
    }

    private ensureOrganizationFactionFilterIsValid(): void {
        if (!this.organizationsLoaded() && this.organizations().length === 0) {
            return;
        }

        const factionFilter = this.organizationFactionFilter();
        if (factionFilter !== null && !this.organizationFactionOptions().some(option => option.id === factionFilter)) {
            this.organizationFactionFilter.set(null);
        }
    }

    private isVirtualHangarTagFilter(filter: string): boolean {
        return filter === HANGAR_FILTER_CLASSIC || filter === HANGAR_FILTER_ALPHA_STRIKE;
    }

    private getHangarTagFilterId(tag: string): string {
        return `${HANGAR_FILTER_TAG_PREFIX}${tag.toLocaleLowerCase()}`;
    }

    private getForceTags(force: LoadForceEntry): string[] {
        return sanitizeForceTags(force.tags ?? []);
    }

    openMulFilePicker(): void {
        this.mulFileInput()?.nativeElement.click();
    }

    async onMulFileSelected(event: Event): Promise<void> {
        const input = event.currentTarget as HTMLInputElement | null;
        const file = input?.files?.[0];
        if (!file) {
            return;
        }

        try {
            const text = await file.text();
            const { parseMulForce } = await import('../../utils/mul-file.util');
            const forceName = file.name.replace(/\.mul$/i, '').trim() || 'Imported MUL Force';
            const { force, issues } = await parseMulForce(text, forceName, this.dataService, this.injector);

            const loadedCount = force.members().length;
            if (issues.length) {
                const errors = issues.filter(issue => issue.severity === 'error');
                const warnings = issues.filter(issue => issue.severity === 'warning');
                const details = [`Loaded ${loadedCount} of ${loadedCount + errors.length} units from MUL.`];
                if (errors.length) details.push('Skipped units', ...errors.map(issue => `• ${issue.message}`));
                if (warnings.length) details.push('Warnings', ...warnings.map(issue => `• ${issue.message}`));
                await this.dialogsService.showNotice(details.join('\n'), 'MUL Import Report');
            } else {
                this.toastService.showToast(`Loaded ${loadedCount} unit${loadedCount === 1 ? '' : 's'} from MUL.`, 'success');
            }
            await this.onLoadForce(force);
        } catch (err) {
            console.error('Failed to load MUL:', err);
            await this.dialogsService.showNotice(err instanceof Error ? err.message : 'Failed to load MUL.', 'MUL Import Failed');
        } finally {
            if (input) {
                input.value = '';
            }
        }
    }

    private async onLoadForce(force: Force): Promise<void> {
        if (this.forceWorkspace.loadedForces().length > 0) {
            const ref = this.dialogsService.createDialog<string>(ConfirmDialogComponent, {
                disableClose: true,
                data: <ConfirmDialogData<string>>{
                    title: 'Deploy Force',
                    message: 'You already have forces deployed. Would you like to replace them or add this force alongside them?',
                    buttons: [
                        { label: 'REPLACE', value: 'replace' },
                        { label: 'ADD', value: 'add' },
                        { label: 'CANCEL', value: 'cancel' },
                    ]
                }
            });
            const answer = await firstValueFrom(ref.closed);
            if (answer === 'replace') {
                this.dialogRef.close({ result: force, mode: 'load', alignment: 'friendly' });
            } else if (answer === 'add') {
                await this.onAddForce(force);
            }
            return;
        }
        this.dialogRef.close({ result: force, mode: 'load', alignment: 'friendly' });
    }

    async onLoad() {
        if (this.activeTab() === 'Operations') {
            await this.onLoadOperation();
            return;
        }
        if (this.activeTab() === 'TO&E') {
            this.onOpenOrganization();
            return;
        }
        // If forces are already loaded, ask the user whether to replace or append
        if (this.forceWorkspace.loadedForces().length > 0) {
            const ref = this.dialogsService.createDialog<string>(ConfirmDialogComponent, {
                disableClose: true,
                data: <ConfirmDialogData<string>>{
                    title: 'Deploy Force',
                    message: 'You already have forces deployed. Would you like to replace them or add this force alongside them?',
                    buttons: [
                        { label: 'REPLACE', value: 'replace' },
                        { label: 'ADD', value: 'add' },
                        { label: 'CANCEL', value: 'cancel' },
                    ]
                }
            });
            const answer = await firstValueFrom(ref.closed);
            if (answer === 'replace') {
                await this.closeWithMode('load', 'friendly');
            } else if (answer === 'add') {
                await this.onAdd();
            }
            return;
        }
        await this.closeWithMode('load', 'friendly');
    }

    async onAdd() {
        await this.onAddForce();
    }

    private async onAddForce(force?: Force): Promise<void> {
        const currentForce = this.forceWorkspace.smartCurrentForce();
        const showInsert = !!currentForce && currentForce.owned();
        const ref = this.dialogsService.createDialog<ForceAddModePickerResult>(
            ForceAddModePickerDialogComponent,
            {
                data: {
                    showInsert,
                    currentForceName: currentForce?.name,
                } as ForceAddModePickerData
            }
        );
        const result = await firstValueFrom(ref.closed);
        if (!result) return;
        if (result === 'insert') {
            if (force) {
                this.dialogRef.close({ result: force, mode: 'insert', alignment: 'friendly' });
                return;
            }
            await this.closeWithMode('insert', 'friendly');
        } else {
            if (force) {
                this.dialogRef.close({ result: force, mode: 'add', alignment: result });
                return;
            }
            await this.closeWithMode('add', result);
        }
    }

    async onLoadOperation() {
        const op = this.selectedOperation();
        if (!op) return;
        this.dialogRef.close({ result: op, mode: 'operation', alignment: 'friendly' });
    }

    async onNewOperation() {
        if (!this.canCreateOperation()) return;
        this.operationCreateBusy.set(true);
        try {
            const saved = await this.operationService.saveOperation();
            if (!saved) return;
            const operationId = this.operationService.currentOperation()?.operationId;
            if (operationId) {
                await this.loadOperations(operationId);
            }
        } finally {
            this.operationCreateBusy.set(false);
        }
    }

    async onDeleteOperation() {
        const op = this.selectedOperation();
        if (!op) return;
        const confirmed = await this.dialogsService.requestConfirmation(
            'Are you sure you want to delete this operation? This action cannot be undone.',
            'Delete Operation',
            'danger'
        );
        if (confirmed) {
            await this.operationStorage.deleteOperation(op.operationId);
            this.operations.update(ops => ops.filter(o => o !== op));
            this.selectedOperation.set(null);
        }
    }

    async onEditOperation(op: LoadOperationEntry, event: Event) {
        event.stopPropagation();

        const dialogData: OperationDialogData = {
            title: 'Edit Operation',
            name: op.name || '',
            note: op.note || '',
            forces: op.forces,
        };

        const ref = this.dialogsService.createDialog<OperationDialogResult | null>(
            SaveOperationDialogComponent,
            { data: dialogData }
        );
        const result = await firstValueFrom(ref.closed);
        if (!result) return;

        // Remove forces that no longer exist (not enriched)
        const existingForces = (result.forces || op.forces).filter(f => f.exists);

        // Reconstruct SerializedOperation with updated name/note
        const updatedOp: SerializedOperation = {
            operationId: op.operationId,
            name: result.name,
            note: result.note,
            timestamp: op.timestamp,
            forces: existingForces.map(f => {
                const originalForce = op.forces.find(of => of.instanceId === f.instanceId);
                return {
                    instanceId: f.instanceId,
                    alignment: f.alignment,
                    timestamp: originalForce?.timestamp || new Date().toISOString(),
                };
            }),
        };

        await this.operationStorage.saveOperation(updatedOp);

        // Update the local list reactively
        op.name = result.name;
        op.note = result.note;
        op.forces = existingForces.map(f => {
            const originalForce = op.forces.find(of => of.instanceId === f.instanceId);
            return {
                ...f,
                timestamp: originalForce?.timestamp || new Date().toISOString(),
            };
        });
        this.operations.set([...this.operations()]);
    }

    private async closeWithMode(mode: ForceLoadMode, alignment: ForceAlignment) {
        const force = this.selectedForce();
        const pack = this.selectedPack();
        
        if (force) {
            this.dialogRef.close({ result: force, mode, alignment });
            return;
        }
        
        if (pack) {
            // Loading a force pack - open customize dialog first
            const ref = this.dialogsService.createDialog<CustomizeForcePackDialogResult | null>(
                CustomizeForcePackDialogComponent,
                {
                    data: { pack } as CustomizeForcePackDialogData
                }
            );

            const result = await firstValueFrom(ref.closed);
            if (result?.units) {
                const customizedPack: ResolvedPack = {
                    ...pack,
                    units: result.units
                };
                this.dialogRef.close({ result: customizedPack, mode, alignment });
            }
            // If dismissed (null), stay on this dialog
        }
    }

    async onDelete() {
        if (this.activeTab() === 'Operations') {
            await this.onDeleteOperation();
            return;
        }
        if (this.activeTab() === 'TO&E') {
            await this.onDeleteOrganization();
            return;
        }
        const force = this.selectedForce();
        if (!force) return;
        if (!force.instanceId) return;

        const confirmed = await this.dialogsService.requestConfirmation(
            `Are you sure you want to delete "${force.name}"? This action cannot be undone.`,
            'Delete Force',
            'danger'
        );
        if (confirmed) {
            const deleted = await this.forceBuilderService.deleteForceByInstanceId(force.instanceId);
            if (!deleted) return;
            this.forceListSession?.remove(force.instanceId);
            this.forces.update(forces => forces.filter(f => f !== force));
            this.ensureHangarTagFilterIsValid();
            this.selectedForce.set(null);
        }
    }

    onClose() {
        this.dialogRef.close();
    }

    // ==================== Organizations ====================

    private async loadOrganizations(): Promise<void> {
        this.organizationsLoading.set(true);
        try {
            const result = await this.organizationStorage.listOrganizations();
            this.organizations.set(result || []);
        } finally {
            this.organizationsLoading.set(false);
            this.organizationsLoaded.set(true);
        }
    }

    filteredOrganizations = computed<LoadOrganizationEntry[]>(() => {
        const factionFilter = this.organizationFactionFilter();
        const sortKey = this.organizationSort();
        const sortDir = this.organizationSortDirection();

        const filtered = this.organizationCountSourceOrganizations()
            .filter(org => this.matchesOrganizationFactionFilter(org, factionFilter));

        return this.sortOrganizations(filtered, sortKey, sortDir);
    });

    getOrganizationEmptyStateMessage(): string {
        if (this.searchText().trim().length > 0) {
            return 'No organizations match the current search.';
        }

        if (this.organizationFactionFilter() !== null) {
            return 'No organizations match the selected faction.';
        }

        return 'No saved organizations found.';
    }

    async onOpenOrganization() {
        const org = this.selectedOrganization();
        if (!org) return;
        const ref = await this.forceDialogs.showForceOrgDialog(org.organizationId);
        await this.awaitOrgDialogOrForceLoad(ref);
    }

    async onNewOrganization() {
        const ref = await this.forceDialogs.showForceOrgDialog();
        await this.awaitOrgDialogOrForceLoad(ref);
    }

    /**
     * Waits for the org dialog to close, but also closes the load dialog
     * immediately if a force is loaded/added while the org dialog is open.
     */
    private async awaitOrgDialogOrForceLoad(ref: { closed: import('rxjs').Observable<unknown> }): Promise<void> {
        const reason = await firstValueFrom(
            race([
                ref.closed.pipe(map(() => 'closed' as const)),
                this.forceBuilderService.forceLoaded$.pipe(map(() => 'loaded' as const)),
            ]).pipe(takeUntilDestroyed(this.destroyRef))
        ).catch(() => null);
        // If forceLoaded$ fired, close the load dialog so the user
        // lands on the loaded forces when the org dialog is dismissed.
        if (reason === 'loaded') {
            this.dialogRef.close(null);
            return;
        }
        if (reason === 'closed') {
            await this.reloadOrganizations();
        }
    }

    async onDeleteOrganization() {
        const org = this.selectedOrganization();
        if (!org) return;
        const confirmed = await this.dialogsService.requestConfirmation(
            `Are you sure you want to delete "${org.name || 'Unnamed Organization'}"? This action cannot be undone.`,
            'Delete Organization',
            'danger'
        );
        if (confirmed) {
            await this.organizationStorage.deleteOrganization(org.organizationId);
            this.organizations.update(orgs => orgs.filter(o => o !== org));
            this.selectedOrganization.set(null);
        }
    }

    private async reloadOrganizations(): Promise<void> {
        this.organizationsLoading.set(true);
        try {
            const result = await this.organizationStorage.listOrganizations();
            const orgs = result || [];
            this.organizations.set(orgs);
            const prev = this.selectedOrganization();
            if (prev) {
                const match = orgs.find(o => o.organizationId === prev.organizationId);
                this.selectedOrganization.set(match ?? null);
            }
        } finally {
            this.organizationsLoading.set(false);
        }
    }
}
