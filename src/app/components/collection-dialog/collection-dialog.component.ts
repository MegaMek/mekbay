// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { UnitNameService } from '../../services/unit-name.service';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import type { LoadForceEntry } from '../../models/load-force-entry.model';
import type { LoadOrganizationEntry } from '../../models/organization.model';
import type { UnitSummary, UnitTagEntry } from '../../models/unit-summary.model';
import { DataService } from '../../services/data.service';
import { ForcePersistenceService } from '../../services/force-persistence.service';
import { OrganizationStorageService } from '../../services/organization-storage.service';
import { DialogsService } from '../../services/dialogs.service';
import { GameService } from '../../services/game.service';
import { TagsService } from '../../services/tags.service';
import { TAG_MAX_LENGTH, TaggingService, validateTagName } from '../../services/tagging.service';
import { ToastService } from '../../services/toast.service';
import { UserStateService } from '../../services/userState.service';
import { UnitDetailsDialogComponent, type UnitDetailsDialogData } from '../unit-details-dialog/unit-details-dialog.component';
import { getChassisTagTargetUnits } from '../../utils/chassis-tag-target.util';
import { matchesSearch, parseSearchQuery } from '../../utils/search.util';
import { compareUnitsByName, naturalCompare } from '../../utils/sort.util';
import { shareUrlWithClipboardFallback } from '../../utils/clipboard.util';
import { buildShareUrl } from '../../utils/share-url.util';
import { buildPublicTagSearchQueryParameters } from '../../utils/unit-search-public-tags-url.util';
import { getUnitVariantGroupIdentity } from '../../utils/unit-variant.util';
import { removeAccents } from '../../utils/string.util';

type CollectionRowType = 'chassis' | 'name';

interface CollectionTagEntry extends UnitTagEntry {
    lowerTag: string;
    removalKey: string;
    pendingRemoval: boolean;
}

interface CollectionRow {
    key: string;
    rowType: CollectionRowType;
    unit: UnitSummary;
    title: string;
    subtitle: string;
    tags: CollectionTagEntry[];
}

interface ChassisOption {
    label: string;
    inputLabel: string;
    key: string;
    unit: UnitSummary;
    unitCount: number;
}

interface ModelOption {
    label: string;
    key: UnitSummary['uuid'];
    unit: UnitSummary;
}

interface QuickAddTarget {
    rowType: CollectionRowType;
    unit: UnitSummary;
    label: string;
}

interface PendingRemovedTag {
    key: string;
    rowKey: string;
    rowType: CollectionRowType;
    unit: UnitSummary;
    title: string;
    subtitle: string;
    tag: string;
    lowerTag: string;
    quantity: number;
}

interface QuickAddQuantityConflict {
    targetLabel: string;
    tag: string;
    currentQuantity: number;
    nextQuantity: number;
}

type CollectionExportValue = string | number;

@Component({
    selector: 'collection-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'fullscreen-dialog-host nopadding fullheight tv-fade'
    },
    templateUrl: './collection-dialog.component.html',
    styleUrls: [
        './collection-dialog.component.scss',
        './collection-quick-add.scss',
    ]
})
export class CollectionDialogComponent {
    readonly unitNames = inject(UnitNameService);
    private readonly dialogRef = inject(DialogRef<void>);
    private readonly dataService = inject(DataService);
    private readonly forcePersistence = inject(ForcePersistenceService);
    private readonly organizationStorage = inject(OrganizationStorageService);
    private readonly dialogsService = inject(DialogsService);
    private readonly gameService = inject(GameService);
    private readonly tagsService = inject(TagsService);
    private readonly taggingService = inject(TaggingService);
    private readonly toastService = inject(ToastService);
    private readonly userStateService = inject(UserStateService);
    private suppressEmptyHeaderTagChange = false;
    private readonly createdTagOptions = signal<string[]>([]);
    private organizationFilterLoadToken = 0;

    readonly addNewTagOptionValue = '__add_new_tag__';

    readonly tagFilter = signal('');
    readonly unitTextFilter = signal('');
    readonly advancedFiltersOpen = signal(false);
    readonly organizations = signal<LoadOrganizationEntry[]>([]);
    readonly organizationsLoading = signal(false);
    readonly organizationsLoaded = signal(false);
    readonly selectedOrganizationId = signal('');
    readonly organizationUnitCounts = signal<ReadonlyMap<string, number>>(new Map<string, number>());
    readonly organizationFilterLoading = signal(false);
    readonly selectedRows = signal<Set<string>>(new Set<string>());
    readonly massTag = signal('');
    readonly massQuantity = signal(1);
    readonly addChassisText = signal('');
    readonly addTag = signal('');
    readonly addQuantity = signal(1);
    readonly quickAddOpen = signal(false);
    readonly selectedAddChassisKey = signal('');
    readonly selectedAddModelUuids = signal<Set<UnitSummary['uuid']>>(new Set());
    readonly selectedQuickAddTargetType = signal<CollectionRowType | null>(null);
    readonly statusMessage = signal('');
    readonly pendingRemovedTags = signal<Record<string, PendingRemovedTag>>({});

    readonly allRows = computed(() => {
        this.tagsService.version();
        this.dataService.tagsVersion();
        const pendingRemovedTags = this.pendingRemovedTags();

        const rows = new Map<string, CollectionRow>();

        for (const unit of this.dataService.getUnits()) {
            if (unit._chassisTags?.length) {
                const rowKey = this.getRowKey('chassis', unit);
                if (!rows.has(rowKey)) {
                    rows.set(rowKey, {
                        key: rowKey,
                        rowType: 'chassis',
                        unit,
                        title: this.getVariantGroupChassis(unit),
                        subtitle: unit.as.TP,
                        tags: this.toCollectionTags(unit._chassisTags, rowKey, pendingRemovedTags)
                    });
                }
            }

            if (unit._nameTags?.length) {
                const rowKey = this.getRowKey('name', unit);
                rows.set(rowKey, {
                    key: rowKey,
                    rowType: 'name',
                    unit,
                    title: this.getUnitDisplayName(unit),
                    subtitle: unit.as.TP,
                    tags: this.toCollectionTags(unit._nameTags, rowKey, pendingRemovedTags)
                });
            }
        }

        for (const pendingTag of Object.values(pendingRemovedTags)) {
            let row = rows.get(pendingTag.rowKey);
            if (!row) {
                row = {
                    key: pendingTag.rowKey,
                    rowType: pendingTag.rowType,
                    unit: pendingTag.unit,
                    title: pendingTag.title,
                    subtitle: pendingTag.subtitle,
                    tags: []
                };
                rows.set(pendingTag.rowKey, row);
            }

            if (!row.tags.some(tag => tag.lowerTag === pendingTag.lowerTag)) {
                row.tags.push({
                    tag: pendingTag.tag,
                    lowerTag: pendingTag.lowerTag,
                    quantity: pendingTag.quantity,
                    removalKey: pendingTag.key,
                    pendingRemoval: true
                });
            }
        }

        for (const row of rows.values()) {
            row.tags.sort((left, right) => naturalCompare(left.tag, right.tag));
        }

        return Array.from(rows.values())
            .sort((left, right) => naturalCompare(left.title, right.title) || naturalCompare(left.rowType, right.rowType));
    });

    readonly allTags = computed(() => {
        const tags = new Map<string, string>();
        for (const row of this.allRows()) {
            for (const tag of row.tags) {
                if (!tags.has(tag.lowerTag)) {
                    tags.set(tag.lowerTag, tag.tag);
                }
            }
        }

        return Array.from(tags.values()).sort(naturalCompare);
    });

    readonly organizationUntaggedRows = computed(() => {
        this.tagsService.version();
        this.dataService.tagsVersion();

        if (!this.selectedOrganizationId()) {
            return [];
        }

        const organizationUnitCounts = this.organizationUnitCounts();
        const taggedRowKeys = new Set(this.allRows().map(row => row.key));
        const rows = new Map<string, CollectionRow>();

        for (const unit of this.dataService.getUnits()) {
            const rowKey = this.getRowKey('name', unit);
            const chassisRowKey = this.getRowKey('chassis', unit);
            if ((organizationUnitCounts.get(rowKey) ?? 0) === 0
                || taggedRowKeys.has(rowKey)
                || taggedRowKeys.has(chassisRowKey)) {
                continue;
            }

            rows.set(rowKey, {
                key: rowKey,
                rowType: 'name',
                unit,
                title: this.getUnitDisplayName(unit),
                subtitle: unit.as.TP,
                tags: []
            });
        }

        return Array.from(rows.values())
            .sort((left, right) => naturalCompare(left.title, right.title));
    });

    readonly filterableRows = computed(() => {
        const organizationId = this.selectedOrganizationId();
        if (!organizationId) {
            return this.allRows();
        }

        const organizationUnitCounts = this.organizationUnitCounts();
        const taggedRows = this.allRows()
            .filter(row => (organizationUnitCounts.get(row.key) ?? 0) > 0);

        return [...taggedRows, ...this.organizationUntaggedRows()];
    });

    readonly filteredRows = computed(() => {
        const tagFilter = this.tagFilter().trim().toLowerCase();
        const unitTextFilter = this.unitTextFilter().trim();
        const textTokens = parseSearchQuery(unitTextFilter);

        let rows = this.filterableRows();
        if (tagFilter) {
            rows = rows.filter(row => row.tags.some(tag => tag.lowerTag === tagFilter));
        }

        if (textTokens.length > 0) {
            rows = rows.filter(row => matchesSearch(this.getRowSearchText(row), textTokens, true));
        }

        return rows;
    });

    readonly visibleUntaggedRows = computed(() => {
        return this.filteredRows().filter(row => row.tags.length === 0);
    });

    readonly firstUntaggedRowKey = computed(() => this.visibleUntaggedRows()[0]?.key ?? '');

    readonly showUntaggedSeparator = computed(() => {
        const untaggedCount = this.visibleUntaggedRows().length;
        return untaggedCount > 0 && untaggedCount < this.filteredRows().length;
    });

    readonly allVisibleUntaggedSelected = computed(() => {
        const rows = this.visibleUntaggedRows();
        if (rows.length === 0) {
            return false;
        }

        const selected = this.selectedRows();
        return rows.every(row => selected.has(row.key));
    });

    readonly selectedCount = computed(() => {
        const selected = this.selectedRows();
        return this.filteredRows().filter(row => selected.has(row.key)).length;
    });

    readonly allFilteredSelected = computed(() => {
        const rows = this.filteredRows();
        if (rows.length === 0) {
            return false;
        }
        const selected = this.selectedRows();
        return rows.every(row => selected.has(row.key));
    });

    readonly sortedOrganizations = computed(() => {
        return [...this.organizations()]
            .sort((left, right) => naturalCompare(left.name || 'Unnamed TO&E', right.name || 'Unnamed TO&E'));
    });

    readonly selectedOrganizationName = computed(() => {
        const selectedId = this.selectedOrganizationId();
        if (!selectedId) {
            return '';
        }

        return this.organizations().find(org => org.organizationId === selectedId)?.name || 'Selected TO&E';
    });

    readonly showOrganizationQuantityColumn = computed(() => this.selectedOrganizationId().length > 0);

    readonly chassisOptions = computed(() => {
        const options = new Map<string, ChassisOption>();
        const counts = new Map<string, number>();

        for (const unit of this.dataService.getUnits()) {
            const key = TagsService.getChassisTagKey(unit);
            counts.set(key, (counts.get(key) ?? 0) + 1);
            if (!options.has(key)) {
                const chassis = this.getVariantGroupChassis(unit);
                options.set(key, {
                    label: chassis,
                    inputLabel: chassis,
                    key,
                    unit,
                    unitCount: 0
                });
            }
        }

        const labelCounts = new Map<string, number>();
        for (const option of options.values()) {
            const lowerLabel = option.label.toLowerCase();
            labelCounts.set(lowerLabel, (labelCounts.get(lowerLabel) ?? 0) + 1);
        }

        for (const option of options.values()) {
            option.unitCount = counts.get(option.key) ?? 1;
            if ((labelCounts.get(option.label.toLowerCase()) ?? 0) > 1) {
                option.inputLabel = this.getVariantGroupInputLabel(option.unit);
            }
        }

        return Array.from(options.values())
            .sort((left, right) => naturalCompare(left.label, right.label)
                || naturalCompare(left.unit.as.TP, right.unit.as.TP)
                || Number(!!left.unit.omni) - Number(!!right.unit.omni));
    });

    readonly chassisSuggestions = computed(() => {
        const text = this.normalizeQuickAddSearchText(this.addChassisText());
        const selectedKey = this.selectedAddChassisKey();
        if (!text) {
            return this.chassisOptions().slice(0, 10);
        }

        const searchTokens = parseSearchQuery(this.addChassisText().trim());
        const exactSuggestions = this.chassisOptions()
            .filter(option => this.isExactQuickAddChassisMatch(option, text));
        const exactSuggestionKeys = new Set(exactSuggestions.map(option => option.key));
        const partialSuggestions = this.chassisOptions()
            .filter(option => !exactSuggestionKeys.has(option.key) && matchesSearch(this.getQuickAddChassisSearchText(option), searchTokens, true));
        const suggestions = [...exactSuggestions, ...partialSuggestions]
            .slice(0, 10);

        if (selectedKey && !suggestions.some(option => option.key === selectedKey)) {
            const selectedOption = this.chassisOptions().find(option => option.key === selectedKey);
            if (selectedOption) {
                suggestions.unshift(selectedOption);
            }
        }

        return suggestions.slice(0, 10);
    });

    readonly selectedAddChassisOption = computed(() => {
        const selectedKey = this.selectedAddChassisKey();
        if (selectedKey) {
            const option = this.chassisOptions().find(candidate => candidate.key === selectedKey);
            if (option) {
                return option;
            }
        }

        const text = this.normalizeQuickAddSearchText(this.addChassisText());
        if (!text) {
            return null;
        }

        return this.chassisOptions().find(option => this.normalizeQuickAddSearchText(option.inputLabel) === text) ?? null;
    });

    readonly quickAddModelOptions = computed((): ModelOption[] => {
        const option = this.selectedAddChassisOption();
        if (option) {
            return this.dataService.getUnits()
                .filter(unit => TagsService.getChassisTagKey(unit) === option.key)
                .sort(compareUnitsByName)
                .map(unit => this.toModelOption(unit, false));
        }

        if (!this.quickAddModelSearchActive()) {
            return [];
        }

        const searchTokens = parseSearchQuery(this.addChassisText().trim());
        return this.dataService.getUnits()
            .filter(unit => matchesSearch(this.getQuickAddModelSearchText(unit), searchTokens, true))
            .sort(compareUnitsByName)
            .slice(0, 30)
            .map(unit => this.toModelOption(unit, true));
    });

    readonly quickAddModelSearchActive = computed(() => {
        return this.addChassisText().trim().length > 0
            && !this.selectedAddChassisOption()
            && this.chassisSuggestions().length === 0;
    });

    readonly quickAddTargets = computed((): QuickAddTarget[] => {
        if (this.selectedQuickAddTargetType() === 'name') {
            const selectedUuids = this.selectedAddModelUuids();
            if (selectedUuids.size === 0) {
                return [];
            }

            return this.dataService.getUnits()
                .filter(unit => selectedUuids.has(unit.uuid))
                .sort(compareUnitsByName)
                .map(unit => ({
                    rowType: 'name',
                    unit,
                    label: this.getQuickAddUnitDisplayName(unit)
                }));
        }

        const option = this.selectedAddChassisOption();
        if (!option) {
            return [];
        }

        return [{
            rowType: 'chassis',
            unit: option.unit,
            label: option.inputLabel
        }];
    });

    readonly quickAddTarget = computed(() => this.quickAddTargets()[0] ?? null);

    readonly quickAddTargetType = computed((): CollectionRowType | null => {
        return this.quickAddTarget()?.rowType ?? null;
    });

    readonly quickAddTargetTypeLabel = computed(() => {
        const targets = this.quickAddTargets();
        if (targets.length === 0) {
            return '';
        }

        if (targets[0].rowType === 'name') {
            return targets.length === 1 ? 'UNIT TAG' : `UNIT TAGS (${targets.length})`;
        }

        return 'CHASSIS TAG';
    });

    readonly quickAddQuantityConflicts = computed((): QuickAddQuantityConflict[] => {
        this.tagsService.version();
        this.dataService.tagsVersion();
        const targets = this.quickAddTargets();
        const tag = this.addTag().trim();
        if (targets.length === 0 || !tag) {
            return [];
        }

        const nextQuantity = this.addQuantity();
        const conflicts: QuickAddQuantityConflict[] = [];
        for (const target of targets) {
            const existingTag = this.findQuickAddTargetTag(target, tag);
            if (!existingTag || existingTag.quantity === nextQuantity) {
                continue;
            }

            conflicts.push({
                targetLabel: target.label,
                tag: existingTag.tag,
                currentQuantity: existingTag.quantity,
                nextQuantity
            });
        }

        return conflicts;
    });

    readonly tagOptions = computed(() => {
        const tags = this.allTags();
        const lowerTags = new Set(tags.map(tag => tag.toLowerCase()));
        const createdTags = this.createdTagOptions()
            .filter(tag => !lowerTags.has(tag.toLowerCase()));

        return [...createdTags, ...tags].sort(naturalCompare);
    });

    readonly titleTagOptions = computed(() => {
        const tags = this.allTags();
        const selectedTag = this.tagFilter().trim();
        if (!selectedTag || tags.some(tag => tag.toLowerCase() === selectedTag.toLowerCase())) {
            return tags;
        }

        return [...tags, selectedTag]
            .sort(naturalCompare);
    });

    readonly selectedMassTagValue = computed(() => this.resolveSelectedTagValue(this.massTag()));

    readonly selectedQuickAddTagValue = computed(() => {
        return this.resolveSelectedTagValue(this.addTag());
    });

    readonly selectedHeaderTag = computed(() => this.tagFilter().trim());

    readonly selectedHeaderTagLower = computed(() => this.selectedHeaderTag().toLowerCase());

    readonly selectedHeaderTagQuantityTotal = computed(() => {
        const lowerTag = this.selectedHeaderTagLower();
        if (!lowerTag) {
            return 0;
        }

        let total = 0;
        for (const row of this.filteredRows()) {
            for (const tag of row.tags) {
                if (tag.lowerTag === lowerTag && !tag.pendingRemoval) {
                    total += tag.quantity;
                }
            }
        }

        return total;
    });

    readonly canUseHeaderTagActions = computed(() => this.selectedHeaderTag().length > 0);

    readonly canAddQuickTag = computed(() => {
        return this.quickAddTargets().length > 0 && this.addTag().trim().length > 0;
    });

    readonly canApplyMassChange = computed(() => this.selectedCount() > 0 && this.massTag().trim().length > 0);

    readonly canRemoveMassTag = computed(() => {
        const lowerTag = this.massTag().trim().toLowerCase();
        if (!lowerTag || this.selectedCount() === 0) {
            return false;
        }

        return this.getSelectedVisibleRows()
            .some(row => row.tags.some(tag => tag.lowerTag === lowerTag && !tag.pendingRemoval));
    });

    close(): void {
        this.dialogRef.close();
    }

    toggleQuickAdd(): void {
        const nextOpen = !this.quickAddOpen();
        this.quickAddOpen.set(nextOpen);
    }

    async toggleAdvancedFilters(): Promise<void> {
        const nextOpen = !this.advancedFiltersOpen();
        this.advancedFiltersOpen.set(nextOpen);
        if (nextOpen) {
            await this.loadOrganizationsOnce();
        }
    }

    async onOrganizationFilterFocus(): Promise<void> {
        await this.loadOrganizationsOnce();
    }

    async onOrganizationFilterChange(event: Event): Promise<void> {
        const organizationId = (event.target as HTMLSelectElement).value;
        this.selectedOrganizationId.set(organizationId);
        this.clearMissingSelections();

        if (!organizationId) {
            this.organizationFilterLoadToken++;
            this.organizationFilterLoading.set(false);
            this.organizationUnitCounts.set(new Map<string, number>());
            return;
        }

        await this.loadOrganizationUnitCounts(organizationId);
    }

    onTagFilterChange(event: Event): void {
        const value = (event.target as HTMLSelectElement).value;
        if (this.suppressEmptyHeaderTagChange && !value) {
            return;
        }

        this.tagFilter.set(value);
        this.clearMissingSelections();
    }

    onUnitTextFilterInput(event: Event): void {
        this.unitTextFilter.set((event.target as HTMLInputElement).value);
        this.clearMissingSelections();
    }

    exportVisibleEntries(): void {
        const rows = this.filteredRows();
        if (rows.length === 0) {
            this.statusMessage.set('No collection entries to export.');
            return;
        }

        const includeOrganizationQuantity = this.showOrganizationQuantityColumn();
        const headers = includeOrganizationQuantity
            ? ['Name', 'Target Type', 'TP', 'TO&E Amount', 'Tags']
            : ['Name', 'Target Type', 'TP', 'Tags'];
        const csvRows = rows.map(row => {
            const values: CollectionExportValue[] = [
                row.title,
                row.rowType === 'chassis' ? 'Chassis' : 'Unit',
                row.subtitle,
            ];

            if (includeOrganizationQuantity) {
                values.push(this.getOrganizationRowQuantity(row));
            }

            values.push(this.formatTagsForExport(row.tags));
            return values;
        });

        const csv = [headers, ...csvRows]
            .map(row => row.map(value => this.escapeCsvValue(value)).join(','))
            .join('\r\n');
        const filename = this.getCollectionExportFilename(includeOrganizationQuantity);
        this.downloadTextFile(filename, csv, 'text/csv');
        this.statusMessage.set(`Exported ${rows.length} collection entr${rows.length === 1 ? 'y' : 'ies'}.`);
    }

    async shareSelectedTagLink(): Promise<void> {
        const tag = this.selectedHeaderTag();
        if (!tag) {
            return;
        }

        const publicId = this.userStateService.publicId();
        if (!publicId) {
            this.toastService.showToast('You need to be registered to share tags', 'error');
            return;
        }

        const shareUrl = this.buildTagShareUrl(publicId, tag);
        const shareTitle = `MekBay tag: ${tag}`;

        const result = await shareUrlWithClipboardFallback({ title: shareTitle, url: shareUrl });
        if (result === 'copied') {
            this.toastService.showToast('Tag link copied to clipboard.', 'success');
        }
    }

    async renameSelectedTag(): Promise<void> {
        const oldTag = this.selectedHeaderTag();
        if (!oldTag) {
            return;
        }

        this.suppressEmptyHeaderTagChange = true;
        try {
            const renamedTag = await this.taggingService.renameTag(oldTag);
            if (!renamedTag) {
                return;
            }

            this.replaceSelectedTagReferences(oldTag, renamedTag);
            this.statusMessage.set(`Renamed "${oldTag}" to "${renamedTag}".`);
        } finally {
            setTimeout(() => {
                this.suppressEmptyHeaderTagChange = false;
            }, 0);
        }
    }

    async onMassTagChange(event: Event): Promise<void> {
        const select = event.target as HTMLSelectElement;
        if (select.value !== this.addNewTagOptionValue) {
            this.massTag.set(select.value);
            return;
        }

        const previousTag = this.massTag();
        select.value = this.resolveSelectedTagValue(previousTag);
        const newTag = await this.promptForNewTag();
        if (!newTag) {
            this.massTag.set(previousTag);
            return;
        }

        this.massTag.set(newTag);
        select.value = newTag;
    }

    onMassQuantityInput(event: Event): void {
        if (this.isEmptyQuantityInput(event)) {
            return;
        }

        this.massQuantity.set(this.parseQuantity(event));
    }

    onMassQuantityBlur(event: Event): void {
        this.massQuantity.set(this.parseQuantity(event));
    }

    onAddChassisInput(event: Event): void {
        this.addChassisText.set((event.target as HTMLInputElement).value);
        this.clearQuickAddTargetSelection();
    }

    async onAddTagChange(event: Event): Promise<void> {
        const select = event.target as HTMLSelectElement;
        if (select.value !== this.addNewTagOptionValue) {
            this.addTag.set(select.value);
            return;
        }

        const previousTag = this.addTag();
        select.value = this.resolveSelectedTagValue(previousTag);
        const newTag = await this.promptForNewTag();
        if (!newTag) {
            this.addTag.set(previousTag);
            return;
        }

        this.addTag.set(newTag);
        select.value = newTag;
    }

    onAddQuantityInput(event: Event): void {
        if (this.isEmptyQuantityInput(event)) {
            return;
        }

        this.addQuantity.set(this.parseQuantity(event));
    }

    onAddQuantityBlur(event: Event): void {
        this.addQuantity.set(this.parseQuantity(event));
    }

    onRowQuantityInput(row: CollectionRow, tag: CollectionTagEntry, event: Event): void {
        if (tag.pendingRemoval) {
            return;
        }

        const quantity = this.parseQuantity(event);
        void this.tagsService.setTagQuantity([row.unit], tag.tag, row.rowType, quantity);
    }

    async removeTag(row: CollectionRow, tag: CollectionTagEntry): Promise<void> {
        if (tag.pendingRemoval) {
            return;
        }

        const pendingTag = this.createPendingRemovedTag(row, tag);
        this.addPendingRemovedTags([pendingTag]);

        try {
            await this.tagsService.modifyTag([row.unit], tag.tag, row.rowType, 'remove');
            this.statusMessage.set(`Marked ${tag.tag} for removal from ${row.title}.`);
        } catch {
            this.clearPendingRemovedTags([pendingTag.key]);
            this.statusMessage.set(`Could not remove ${tag.tag} from ${row.title}.`);
        }
    }

    async restoreTag(row: CollectionRow, tag: CollectionTagEntry): Promise<void> {
        const pendingTag = this.pendingRemovedTags()[tag.removalKey];
        const quantity = pendingTag?.quantity ?? tag.quantity;
        const unitsToTag = row.rowType === 'chassis'
            ? getChassisTagTargetUnits([row.unit], this.dataService.getUnits())
            : [row.unit];

        try {
            await this.tagsService.modifyTag(unitsToTag, tag.tag, row.rowType, 'add', quantity);
            this.clearPendingRemovedTags([tag.removalKey]);
            this.statusMessage.set(`Restored "${tag.tag}" to "${row.title}".`);
        } catch {
            this.statusMessage.set(`Could not restore "${tag.tag}" to "${row.title}".`);
        }
    }

    selectSuggestion(option: ChassisOption): void {
        this.addChassisText.set(option.inputLabel);
        this.selectedAddChassisKey.set(option.key);
        this.selectedAddModelUuids.set(new Set());
        this.selectedQuickAddTargetType.set('chassis');
    }

    selectAllModels(): void {
        const option = this.selectedAddChassisOption();
        if (!option) {
            return;
        }

        this.addChassisText.set(option.inputLabel);
        this.selectedAddChassisKey.set(option.key);
        this.selectedAddModelUuids.set(new Set());
        this.selectedQuickAddTargetType.set('chassis');
    }

    toggleModelSuggestion(option: ModelOption, event: Event): void {
        const checked = (event.target as HTMLInputElement).checked;
        let selectedCount = 0;
        this.selectedAddModelUuids.update(current => {
            const next = new Set(current);
            if (checked) {
                next.add(option.key);
            } else {
                next.delete(option.key);
            }
            selectedCount = next.size;
            return next;
        });

        this.selectedQuickAddTargetType.set(selectedCount > 0
            ? 'name'
            : (this.selectedAddChassisOption() ? 'chassis' : null));
    }

    isSelectedAddChassisOption(option: ChassisOption): boolean {
        return this.selectedAddChassisOption()?.key === option.key;
    }

    isAllModelsSelected(): boolean {
        return this.selectedQuickAddTargetType() !== 'name' && !!this.selectedAddChassisOption();
    }

    isSelectedAddModelOption(option: ModelOption): boolean {
        return this.selectedQuickAddTargetType() === 'name' && this.selectedAddModelUuids().has(option.key);
    }

    toggleRow(row: CollectionRow, event: Event): void {
        const checked = (event.target as HTMLInputElement).checked;
        this.selectedRows.update(current => {
            const next = new Set(current);
            if (checked) {
                next.add(row.key);
            } else {
                next.delete(row.key);
            }
            return next;
        });
    }

    toggleAllFiltered(event: Event): void {
        const checked = (event.target as HTMLInputElement).checked;
        this.setRowsSelected(this.filteredRows(), checked);
    }

    toggleAllVisibleUntagged(event: Event): void {
        const checked = (event.target as HTMLInputElement).checked;
        this.setRowsSelected(this.visibleUntaggedRows(), checked);
    }

    private setRowsSelected(rows: readonly CollectionRow[], selected: boolean): void {
        this.selectedRows.update(current => {
            const next = new Set(current);
            for (const row of rows) {
                if (selected) {
                    next.add(row.key);
                } else {
                    next.delete(row.key);
                }
            }
            return next;
        });
    }

    isRowSelected(row: CollectionRow): boolean {
        return this.selectedRows().has(row.key);
    }

    showUnitDetails(row: CollectionRow): void {
        const unitList = row.rowType === 'chassis'
            ? this.getChassisUnitList(row.unit)
            : [row.unit];

        this.dialogsService.createDialog(UnitDetailsDialogComponent, {
            data: {
                unitList,
                unitIndex: 0
            } satisfies UnitDetailsDialogData
        });
    }

    async addTagToSelected(): Promise<void> {
        const tag = this.massTag().trim();
        if (!this.validateLocalTag(tag)) {
            return;
        }

        const selectedRows = this.getSelectedVisibleRows();
        const quantity = this.massQuantity();
        for (const [rowType, units] of this.groupRowsByType(selectedRows)) {
            const unitsToTag = rowType === 'chassis' ? getChassisTagTargetUnits(units, this.dataService.getUnits()) : units;
            await this.tagsService.modifyTag(unitsToTag, tag, rowType, 'add', quantity);
        }

        this.clearPendingRemovalsForRows(selectedRows, tag);

        this.statusMessage.set(`Added "${tag}" to ${selectedRows.length} selected entries.`);
    }

    async removeTagFromSelected(): Promise<void> {
        const tag = this.massTag().trim();
        if (!tag) {
            return;
        }

        const selectedRows = this.getSelectedVisibleRows();
        const pendingTags = this.createPendingRemovedTagsForRows(selectedRows, tag);
        if (pendingTags.length === 0) {
            this.statusMessage.set(`No selected entries have "${tag}".`);
            return;
        }

        this.addPendingRemovedTags(pendingTags);

        try {
            for (const [rowType, units] of this.groupRowsByType(selectedRows)) {
                await this.tagsService.modifyTag(units, tag, rowType, 'remove');
            }

            this.statusMessage.set(`Marked "${tag}" for removal from ${pendingTags.length} selected entries.`);
        } catch {
            this.clearPendingRemovedTags(pendingTags.map(pendingTag => pendingTag.key));
            this.statusMessage.set(`Could not remove "${tag}" from the selected entries.`);
        }
    }

    async addQuickTag(): Promise<void> {
        const targets = this.quickAddTargets();
        const tag = this.addTag().trim();
        const quantityConflicts = this.quickAddQuantityConflicts();
        if (targets.length === 0 || !this.validateLocalTag(tag)) {
            return;
        }

        if (quantityConflicts.length > 0) {
            const confirmed = await this.dialogsService.requestConfirmation(
                this.getQuickAddQuantityConflictMessage(quantityConflicts, tag),
                'Update Tag Quantity',
                'info'
            );
            if (!confirmed) {
                this.statusMessage.set(targets.length === 1
                    ? `No changes made to "${quantityConflicts[0].tag}" on ${targets[0].label}.`
                    : `No changes made to "${tag}" on ${targets.length} selected units.`);
                return;
            }
        }

        const rowType = targets[0].rowType;
        const unitsToTag = rowType === 'chassis'
            ? getChassisTagTargetUnits([targets[0].unit], this.dataService.getUnits())
            : targets.map(target => target.unit);
        await this.tagsService.modifyTag(unitsToTag, tag, rowType, 'add', this.addQuantity());
        this.clearPendingRemovedTags(targets.map(target => this.getRemovalKey(this.getRowKey(target.rowType, target.unit), tag)));
        if (targets.length > 1) {
            this.statusMessage.set(`Applied "${tag}" to ${targets.length} selected units.`);
        } else if (quantityConflicts.length > 0) {
            this.statusMessage.set(`Updated "${quantityConflicts[0].tag}" on ${targets[0].label} from ${quantityConflicts[0].currentQuantity} to ${quantityConflicts[0].nextQuantity}.`);
        } else {
            this.statusMessage.set(`Added "${tag}" to ${targets[0].label}.`);
        }
        this.addChassisText.set('');
        this.clearQuickAddTargetSelection();
    }

    private getSelectedVisibleRows(): CollectionRow[] {
        const selected = this.selectedRows();
        return this.filteredRows().filter(row => selected.has(row.key));
    }

    private groupRowsByType(rows: CollectionRow[]): Map<CollectionRowType, UnitSummary[]> {
        const grouped = new Map<CollectionRowType, UnitSummary[]>();
        for (const row of rows) {
            const units = grouped.get(row.rowType) ?? [];
            units.push(row.unit);
            grouped.set(row.rowType, units);
        }
        return grouped;
    }

    private clearMissingSelections(): void {
        const visibleKeys = new Set(this.filteredRows().map(row => row.key));
        this.selectedRows.update(current => {
            const next = new Set<string>();
            for (const key of current) {
                if (visibleKeys.has(key)) {
                    next.add(key);
                }
            }
            return next;
        });
    }

    private async loadOrganizationsOnce(): Promise<void> {
        if (this.organizationsLoaded() || this.organizationsLoading()) {
            return;
        }

        this.organizationsLoading.set(true);
        try {
            const organizations = await this.organizationStorage.listOrganizations();
            this.organizations.set(organizations || []);
            this.organizationsLoaded.set(true);
        } catch {
            this.statusMessage.set('Could not load TO&E filters.');
        } finally {
            this.organizationsLoading.set(false);
        }
    }

    private async loadOrganizationUnitCounts(organizationId: string): Promise<void> {
        const loadToken = ++this.organizationFilterLoadToken;
        this.organizationFilterLoading.set(true);
        this.organizationUnitCounts.set(new Map<string, number>());

        try {
            const organization = await this.organizationStorage.getOrganization(organizationId);
            if (!organization) {
                if (loadToken === this.organizationFilterLoadToken) {
                    this.statusMessage.set('Could not find the selected TO&E.');
                }
                return;
            }

            const forceInstanceIds = organization.forces.map(force => force.instanceId).filter(Boolean);
            const forces = await this.forcePersistence.getLoadForceEntriesByIds(forceInstanceIds);
            if (loadToken !== this.organizationFilterLoadToken) {
                return;
            }

            const forceByInstanceId = new Map(forces.map(force => [force.instanceId, force]));
            this.organizationUnitCounts.set(this.countOrganizationUnits(organization.forces.map(force => force.instanceId), forceByInstanceId));
            this.clearMissingSelections();
        } catch {
            if (loadToken === this.organizationFilterLoadToken) {
                this.statusMessage.set('Could not load units from the selected TO&E.');
            }
        } finally {
            if (loadToken === this.organizationFilterLoadToken) {
                this.organizationFilterLoading.set(false);
            }
        }
    }

    private countOrganizationUnits(forceInstanceIds: string[], forceByInstanceId: ReadonlyMap<string, LoadForceEntry>): ReadonlyMap<string, number> {
        const counts = new Map<string, number>();
        for (const forceInstanceId of forceInstanceIds) {
            const force = forceByInstanceId.get(forceInstanceId);
            if (!force) {
                continue;
            }

            for (const group of force.groups) {
                for (const forceUnit of group.units) {
                    const unit = forceUnit.unit;
                    if (!unit) {
                        continue;
                    }

                    this.incrementCount(counts, this.getRowKey('name', unit));
                    this.incrementCount(counts, this.getRowKey('chassis', unit));
                }
            }
        }

        return counts;
    }

    private incrementCount(counts: Map<string, number>, key: string): void {
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    getOrganizationRowQuantity(row: CollectionRow): number {
        return this.organizationUnitCounts().get(row.key) ?? 0;
    }

    getCollectionEmptyStateMessage(): string {
        if (this.organizationFilterLoading()) {
            return 'LOADING TO&E UNITS...';
        }

        if (this.selectedOrganizationId()) {
            return 'NO COLLECTION ENTRIES IN SELECTED TO&E';
        }

        return 'NO COLLECTION ENTRIES';
    }

    private formatTagsForExport(tags: readonly CollectionTagEntry[]): string {
        return tags
            .map(tag => `${tag.tag} x${tag.quantity}${tag.pendingRemoval ? ' (pending removal)' : ''}`)
            .join('; ');
    }

    private escapeCsvValue(value: CollectionExportValue): string {
        const text = String(value);
        if (!/[",\r\n]/.test(text)) {
            return text;
        }

        return `"${text.replace(/"/g, '""')}"`;
    }

    private getCollectionExportFilename(includeOrganizationQuantity: boolean): string {
        const parts = ['mekbay-collection'];
        const tag = this.selectedHeaderTag();
        if (tag) {
            parts.push(tag);
        }

        if (includeOrganizationQuantity) {
            parts.push(this.selectedOrganizationName() || 'toe');
        }

        return `${this.sanitizeFilename(parts.join('-'))}.csv`;
    }

    private sanitizeFilename(value: string): string {
        return value
            .trim()
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .replace(/^[. -]+|[. -]+$/g, '')
            .slice(0, 80) || 'mekbay-collection';
    }

    private downloadTextFile(filename: string, content: string, mimeType: string): void {
        const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        URL.revokeObjectURL(url);
    }

    private toCollectionTags(
        tags: UnitTagEntry[],
        rowKey: string,
        pendingRemovedTags: Record<string, PendingRemovedTag>
    ): CollectionTagEntry[] {
        return tags
            .map(tag => {
                const removalKey = this.getRemovalKey(rowKey, tag.tag);
                return {
                    ...tag,
                    lowerTag: tag.tag.toLowerCase(),
                    removalKey,
                    pendingRemoval: !!pendingRemovedTags[removalKey]
                };
            })
            .sort((left, right) => naturalCompare(left.tag, right.tag));
    }

    private createPendingRemovedTag(row: CollectionRow, tag: CollectionTagEntry): PendingRemovedTag {
        return {
            key: tag.removalKey,
            rowKey: row.key,
            rowType: row.rowType,
            unit: row.unit,
            title: row.title,
            subtitle: row.subtitle,
            tag: tag.tag,
            lowerTag: tag.lowerTag,
            quantity: tag.quantity
        };
    }

    private createPendingRemovedTagsForRows(rows: CollectionRow[], tag: string): PendingRemovedTag[] {
        const lowerTag = tag.trim().toLowerCase();
        const pendingTags: PendingRemovedTag[] = [];

        for (const row of rows) {
            const rowTag = row.tags.find(entry => entry.lowerTag === lowerTag && !entry.pendingRemoval);
            if (rowTag) {
                pendingTags.push(this.createPendingRemovedTag(row, rowTag));
            }
        }

        return pendingTags;
    }

    private addPendingRemovedTags(tags: PendingRemovedTag[]): void {
        if (tags.length === 0) {
            return;
        }

        this.pendingRemovedTags.update(current => {
            const next = { ...current };
            for (const tag of tags) {
                next[tag.key] = tag;
            }
            return next;
        });
    }

    private clearPendingRemovalsForRows(rows: CollectionRow[], tag: string): void {
        const keys = rows.map(row => this.getRemovalKey(row.key, tag));
        this.clearPendingRemovedTags(keys);
    }

    private clearPendingRemovedTags(keys: string[]): void {
        if (keys.length === 0) {
            return;
        }

        this.pendingRemovedTags.update(current => {
            const next = { ...current };
            for (const key of keys) {
                delete next[key];
            }
            return next;
        });
    }

    private clearQuickAddTargetSelection(): void {
        this.selectedAddChassisKey.set('');
        this.selectedAddModelUuids.set(new Set());
        this.selectedQuickAddTargetType.set(null);
    }

    private getRowKey(rowType: CollectionRowType, unit: UnitSummary): string {
        if (rowType === 'chassis') {
            return `chassis:${TagsService.getChassisTagKey(unit)}`;
        }

        return `uuid:${unit.uuid}`;
    }

    private getRemovalKey(rowKey: string, tag: string): string {
        return `${rowKey}::${tag.trim().toLowerCase()}`;
    }

    private getRowSearchText(row: CollectionRow): string {
        if (row.rowType === 'chassis') {
            return `${row.unit.chassis ?? row.title} ${row.unit.as.TP} ${row.unit.omni ? 'omni' : ''}`;
        }

        return row.unit._searchKey || `${row.unit.chassis ?? ''} ${row.unit.model ?? ''}`;
    }

    private getQuickAddModelSearchText(unit: UnitSummary): string {
        return this.unitNames.name(unit);
    }

    private getQuickAddChassisSearchText(option: ChassisOption): string {
        return `${option.inputLabel} ${option.label} ${option.unit.chassis ?? ''}`;
    }

    private isExactQuickAddChassisMatch(option: ChassisOption, normalizedText: string): boolean {
        return [option.inputLabel, option.label, option.unit.chassis ?? '']
            .some(value => this.normalizeQuickAddSearchText(value) === normalizedText);
    }

    private normalizeQuickAddSearchText(value: string): string {
        return removeAccents(value.trim().toLowerCase());
    }

    private getChassisUnitList(unit: UnitSummary): UnitSummary[] {
        const chassisKey = TagsService.getChassisTagKey(unit);
        return this.dataService.getUnits()
            .filter(candidate => TagsService.getChassisTagKey(candidate) === chassisKey)
            .sort((left, right) => (left.year ?? 0) - (right.year ?? 0) || compareUnitsByName(left, right));
    }

    private getUnitDisplayName(unit: UnitSummary): string {
        return this.unitNames.name(unit);
    }

    private getQuickAddUnitDisplayName(unit: UnitSummary): string {
        return unit.model ? this.getUnitDisplayName(unit) : `${this.unitNames.chassis(unit)} (Standard)`;
    }

    private getVariantGroupChassis(unit: UnitSummary): string {
        const chassis = getUnitVariantGroupIdentity(unit).chassis;
        return chassis === unit.chassis ? this.unitNames.chassis(unit) : chassis;
    }

    private getVariantGroupInputLabel(unit: UnitSummary): string {
        return `${this.getVariantGroupChassis(unit)} [${unit.as.TP}${unit.omni ? ' omni' : ''}]`;
    }

    private toModelOption(unit: UnitSummary, includeChassis: boolean): ModelOption {
        return {
            label: includeChassis ? this.getQuickAddUnitDisplayName(unit) : (unit.model || '(Standard)'),
            key: unit.uuid,
            unit
        };
    }

    private getQuickAddQuantityConflictMessage(conflicts: QuickAddQuantityConflict[], tag: string): string {
        if (conflicts.length === 1) {
            const conflict = conflicts[0];
            return `${conflict.targetLabel} already has "${conflict.tag}" with quantity ${conflict.currentQuantity}. Adding it again will change quantity to ${conflict.nextQuantity}.`;
        }

        return `${conflicts.length} selected units already have "${tag}" with a different quantity. Adding it again will update them to quantity ${this.addQuantity()}.`;
    }

    private async promptForNewTag(): Promise<string | null> {
        const newTag = await this.dialogsService.prompt(
            'Enter the new tag name:',
            'Add New Tag',
            '',
            `Maximum ${TAG_MAX_LENGTH} characters.`
        );

        const trimmedTag = newTag?.trim() ?? '';
        if (!trimmedTag) {
            return null;
        }

        const validationError = validateTagName(trimmedTag);
        if (validationError) {
            await this.dialogsService.showError(validationError, 'Invalid Tag');
            return null;
        }

        const selectedTag = this.allTags().find(tag => tag.toLowerCase() === trimmedTag.toLowerCase()) ?? trimmedTag;
        this.createdTagOptions.update(tags => this.addUniqueTag(tags, selectedTag));
        return selectedTag;
    }

    private resolveSelectedTagValue(tag: string): string {
        if (!tag) {
            return '';
        }

        return this.tagOptions().find(option => option.toLowerCase() === tag.toLowerCase()) ?? tag;
    }

    private buildTagShareUrl(publicId: string, tag: string): string {
        const queryParameters = buildPublicTagSearchQueryParameters({
            publicId,
            tagName: tag,
            gameSystem: this.gameService.currentGameSystem(),
        });

        return buildShareUrl(window.location.origin || '', queryParameters);
    }

    private replaceSelectedTagReferences(oldTag: string, newTag: string): void {
        this.tagFilter.set(newTag);
        this.massTag.update(tag => this.replaceMatchingTag(tag, oldTag, newTag));
        this.addTag.update(tag => this.replaceMatchingTag(tag, oldTag, newTag));
        this.createdTagOptions.update(tags => this.addUniqueTag(
            tags.filter(tag => tag.toLowerCase() !== oldTag.toLowerCase()),
            newTag
        ));
    }

    private replaceMatchingTag(tag: string, oldTag: string, newTag: string): string {
        return tag.trim().toLowerCase() === oldTag.toLowerCase() ? newTag : tag;
    }

    private addUniqueTag(tags: string[], tag: string): string[] {
        if (tags.some(existingTag => existingTag.toLowerCase() === tag.toLowerCase())) {
            return tags;
        }

        return [tag, ...tags];
    }

    private findChassisTag(unit: UnitSummary, tag: string): UnitTagEntry | null {
        const lowerTag = tag.trim().toLowerCase();
        return (unit._chassisTags ?? []).find(entry => entry.tag.trim().toLowerCase() === lowerTag) ?? null;
    }

    private findNameTag(unit: UnitSummary, tag: string): UnitTagEntry | null {
        const lowerTag = tag.trim().toLowerCase();
        return (unit._nameTags ?? []).find(entry => entry.tag.trim().toLowerCase() === lowerTag) ?? null;
    }

    private findQuickAddTargetTag(target: QuickAddTarget, tag: string): UnitTagEntry | null {
        return target.rowType === 'chassis'
            ? this.findChassisTag(target.unit, tag)
            : this.findNameTag(target.unit, tag);
    }

    private parseQuantity(event: Event): number {
        const input = event.target as HTMLInputElement;
        const parsed = Number.parseInt(input.value, 10);
        const quantity = Number.isFinite(parsed) ? Math.max(1, parsed) : 1;
        if (input.value !== String(quantity)) {
            input.value = String(quantity);
        }
        return quantity;
    }

    private isEmptyQuantityInput(event: Event): boolean {
        return (event.target as HTMLInputElement).value.trim().length === 0;
    }

    private validateLocalTag(tag: string): boolean {
        const validationError = validateTagName(tag);
        if (validationError) {
            this.statusMessage.set(validationError);
            return false;
        }

        if (tag.length > TAG_MAX_LENGTH) {
            this.statusMessage.set(`Tag is too long. Maximum length is ${TAG_MAX_LENGTH} characters.`);
            return false;
        }

        return true;
    }
}
