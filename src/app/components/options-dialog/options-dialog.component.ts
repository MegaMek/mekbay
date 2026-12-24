// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, computed, effect, untracked, DestroyRef, type ElementRef, inject, signal, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { OptionsService } from '../../services/options.service';
import { BaseDialogComponent } from '../base-dialog/base-dialog.component';
import { DialogRef } from '@angular/cdk/dialog';
import { DbService } from '../../services/db.service';
import { UserStateService } from '../../services/userState.service';
import { DialogsService } from '../../services/dialogs.service';
import { isIOS } from '../../utils/platform.util';
import { LoggerService } from '../../services/logger.service';
import { GameService } from '../../services/game.service';
import type { GameSystem } from '../../models/common.model';
import type {
    AutomationMode,
    MouseWheelAction,
    AvailabilitySource,
    CBTAutomationKey,
    CBTOptionalRules,
    CBTUnitViewMode,
    DisplayUnitNameFormat,
    ForceViewerBVPVDisplay,
    ForceViewerBVPVDisplayDamage,
    LinearPickerLayout,
    RecordSheetDoubleTapZoomResetMode,
    RecordSheetGroupWeapons,
    RecordSheetPipLayout,
} from '../../models/options.model';
import { CBT_OPTIONAL_RULE_CHOICES, INITIATIVE_ORDER_CHOICES } from '../../models/options.model';
import { CBT_RULESET_LABELS } from '../../models/cbt-ruleset.model';
import { isBoundOptionalRule } from '../../models/runtime/bound-optional-rules';
import type { InitiativeOrderMode } from '../../models/rules/initiative-rules';
import { LobbyService } from '../../services/lobby.service';
import { ForceBuilderService } from '../../services/force-builder.service';
import type { PrintAllOptions } from '../../models/print-options.model';
import { SpriteStorageService } from '../../services/sprite-storage.service';
import { DataService } from '../../services/data.service';
import { PublicTagsService } from '../../services/public-tags.service';
import { PlayerNamesService } from '../../services/player-names.service';
import { TagsService } from '../../services/tags.service';
import { TaggingService } from '../../services/tagging.service';
import { ToastService } from '../../services/toast.service';
import { AccountAuthService } from '../../services/account-auth.service';
import { OAuthProviderButtonComponent } from '../oauth-provider-picker-dialog/oauth-provider-button.component';
import { OAuthProviderPickerDialogComponent, type OAuthProviderPickerDialogResult } from '../oauth-provider-picker-dialog/oauth-provider-picker-dialog.component';
import type { AiContentConsent, AvailableAuthProvider, LinkedOAuthProvider, OAuthProvider } from '../../models/account-auth.model';
import { AiContentConsentService } from '../../services/ai-content-consent.service';
import { RangeSliderComponent } from '../range-slider/range-slider.component';
import { naturalCompare } from '../../utils/sort.util';
import { AppUpdateService } from '../../services/app-update.service';
import { CatalogStorage } from '../../services/catalogs/catalog-storage.service';
import { deleteUnitCatalogDatabase } from '../../services/unit-catalog/unit-catalog-database';
import { DisplayNameService } from '../../services/display-name.service';
import { ModeSwitchComponent } from '../mode-switch/mode-switch.component';
import { RecordSheetPageLayoutSelectComponent } from '../print-options-dialog/record-sheet-page-layout-select.component';
import { copyTextToClipboard } from '../../utils/clipboard.util';
import { CustomUnitLibraryComponent } from '../custom-unit-library/custom-unit-library.component';
import { SubscriberCountComponent } from '../subscriber-count/subscriber-count.component';
import { TagIconComponent } from '../tag-icon/tag-icon.component';
import { UnitArtworkService } from '../../services/unit-artwork.service';
import { ProvidedFluffImageService } from '../../services/catalogs/provided-fluff-image.service';
import { CustomUnitsService } from '../../services/custom-units.service';
import { asUnitUuid, type UnitUuid } from '../../services/unit-catalog/unit-catalog.types';

type OptionsSectionId = 'General' | 'Search' | 'Account' | 'Tags' | 'My Custom Units' | 'Subscribed Units' | 'Classic BattleTech' | 'Alpha Strike' | 'Advanced' | 'Logs';

interface OptionsViewDefinition {
    id: OptionsSectionId;
    title: string;
    description?: string;
}

interface CBTAutomationOptionDefinition {
    readonly key: CBTAutomationKey;
    readonly label: string;
    readonly description: string;
}

const WIDE_LAYOUT_QUERY = '(min-width: 760px) and (min-height: 560px)';

const OPTIONS_VIEW_DEFINITIONS: readonly OptionsViewDefinition[] = [
    {
        id: 'General',
        title: 'General',
        description: 'Default game system, display preferences, and printing behavior.'
    },
    {
        id: 'Account',
        title: 'Account',
        description: 'OAuth providers, sign-in recovery, and account identity details.'
    },
    {
        id: 'Search',
        title: 'Search',
        description: 'Availability data, rarity matching, filter behavior, and expanded search layout.'
    },
    {
        id: 'Tags',
        title: 'Tags',
        description: 'Share your tags, copy public links, and manage subscriptions.'
    },
    { id: 'My Custom Units', title: 'My Custom Units', description: 'Your designs, cloud sync, and subscriber counts.' },
    { id: 'Subscribed Units', title: 'Subscribed Units', description: 'Manage designs you follow from other players.' },
    {
        id: 'Classic BattleTech',
        title: 'Classic BattleTech',
        description: 'Rules, unit views, record sheet appearance, automation, and navigation.'
    },
    {
        id: 'Alpha Strike',
        title: 'Alpha Strike',
        description: 'Card appearance, Alpha Strike rules automation, and printing behavior.'
    },
    {
        id: 'Advanced',
        title: 'Advanced',
        description: 'Input behavior, cached data, local storage, and maintenance actions.'
    },
    {
        id: 'Logs',
        title: 'Logs',
        description: 'Recent in-app log messages for diagnostics and troubleshooting.'
    },
];

const FORCE_GEN_FAILURE_SEARCH_WINDOW_MIN_MS = 300;
const FORCE_GEN_FAILURE_SEARCH_WINDOW_MAX_MS = 10_000;
const FORCE_GEN_FAILURE_SEARCH_WINDOW_STEP_MS = 100;
const CBT_AUTOMATION_MODES: ReadonlyArray<{ readonly value: AutomationMode; readonly label: string }> = [
    { value: 'yes', label: 'Auto' },
    { value: 'ask', label: 'Ask' },
    { value: 'no', label: 'No' },
];
const CBT_AUTOMATION_OPTIONS: readonly CBTAutomationOptionDefinition[] = [
    {
        key: 'pilotSkillCheck',
        label: 'Piloting skill checks',
        description: 'Resolve end-of-phase Piloting Skill Rolls. "No" keeps the warnings available but skips them when the phase closes.',
    },
    {
        key: 'heatAndDissipationResolution',
        label: 'Heat and dissipation',
        description: 'Calculate and apply heat and cooling at end of turn.',
    },
    {
        key: 'heatEffectsCheck',
        label: 'Heat effects',
        description: 'Resolve shutdown, ammunition explosion, life support, and aerospace heat checks after end-turn heat is applied. Pilot damage also follows its own setting.',
    },
    {
        key: 'pilotHitsAndConsciousnessCheck',
        label: 'Pilot hits and consciousness',
        description: 'Apply pilot injuries from head hits and heat. Check consciousness for new wounds, including hits marked on the sheet, and roll for recovery. Core combat checks wait until phase end.',
    },
    {
        key: 'internalExplosionsCheck',
        label: 'Internal explosions',
        description: 'Resolve explosions from ammunition and equipment. Manual critical hits ask for confirmation on both Ask and Auto.',
    },
    {
        key: 'criticalHitChanceCheck',
        label: 'Critical hit chance',
        description: 'Resolve checks that can cause critical hits.',
    },
    {
        key: 'breachAndFloodCheck',
        label: 'Breach and flood',
        description: 'Resolve armor breaches and flooding effects.',
    },
    {
        key: 'fallingCheck',
        label: 'Falling',
        description: 'Resolve fall orientation, hit locations, and damage before the seatbelt check.',
    },
];


@Component({
    selector: 'options-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [DatePipe, NgTemplateOutlet, BaseDialogComponent, OAuthProviderButtonComponent, RangeSliderComponent, ModeSwitchComponent, CustomUnitLibraryComponent, SubscriberCountComponent, TagIconComponent, RecordSheetPageLayoutSelectComponent],
    templateUrl: './options-dialog.component.html',
    styleUrls: [
        './options-dialog.component.scss',
        './options-account.scss',
    ]
})
export class OptionsDialogComponent {
    logger = inject(LoggerService)
    optionsService = inject(OptionsService);
    gameSystem = inject(GameService);
    dbService = inject(DbService);
    readonly artwork = inject(UnitArtworkService);
    readonly providedImages = inject(ProvidedFluffImageService);
    private readonly customUnits = inject(CustomUnitsService);
    private readonly catalogStorage = inject(CatalogStorage);
    dialogRef = inject(DialogRef<OptionsDialogComponent>);
    userStateService = inject(UserStateService);
    dialogsService = inject(DialogsService);
    spriteStorageService = inject(SpriteStorageService);
    dataService = inject(DataService);
    publicTagsService = inject(PublicTagsService);
    readonly playerNames = inject(PlayerNamesService);
    tagsService = inject(TagsService);
    taggingService = inject(TaggingService);
    toastService = inject(ToastService);
    accountAuthService = inject(AccountAuthService);
    appUpdateService = inject(AppUpdateService);
    displayNameService = inject(DisplayNameService);
    readonly aiContentConsent = inject(AiContentConsentService);
    destroyRef = inject(DestroyRef);
    isIOS = isIOS();
    modalClass = 'wide options-dialog-modal';
    sections = OPTIONS_VIEW_DEFINITIONS;
    activeTab = signal<OptionsSectionId>('General');
    mobileDetailOpen = signal(false);
    isWideLayout = signal(typeof window !== 'undefined' ? window.matchMedia(WIDE_LAYOUT_QUERY).matches : true);
    currentViewDefinition = computed(() => this.sections.find(section => section.id === this.activeTab())!);
    currentViewDescription = computed(() => this.currentViewDefinition().description);
    mobileHeaderTitle = computed(() => this.mobileDetailOpen() ? this.currentViewDefinition().title : 'Options');
    forceGenFailureSearchWindowMinMs = FORCE_GEN_FAILURE_SEARCH_WINDOW_MIN_MS;
    forceGenFailureSearchWindowMaxMs = FORCE_GEN_FAILURE_SEARCH_WINDOW_MAX_MS;
    forceGenFailureSearchWindowStepMs = FORCE_GEN_FAILURE_SEARCH_WINDOW_STEP_MS;
    cbtAutomationModes = CBT_AUTOMATION_MODES;
    cbtAutomationOptions = CBT_AUTOMATION_OPTIONS;
    readonly initiativeOrderChoices = INITIATIVE_ORDER_CHOICES;
    readonly rulesetLabels = CBT_RULESET_LABELS;
    /** A lobby sets the rules (and Initiative settings) its players use. */
    readonly inLobby = inject(LobbyService).hasLobby;
    private readonly forceBuilder = inject(ForceBuilderService);
    readonly cbtOptionalRules = CBT_OPTIONAL_RULE_CHOICES;
    forceGenFailureSearchWindowMs = computed(() => this.normalizeForceGenFailureSearchWindowMs(this.optionsService.options().forceGenerator.failureSearchWindowMs));

    uuidInput = viewChild<ElementRef<HTMLInputElement>>('uuidInput');
    subscriptionInput = viewChild<ElementRef<HTMLInputElement>>('subscriptionInput');
    userUuid = computed(() => this.userStateService.uuid() || '');
    userPublicId = computed(() => this.userStateService.publicId() || 'Not registered');
    userDisplayName = computed(() => this.userStateService.displayName() || '');
    showUserUuid = signal(false);
    displayNameError = signal('');
    displayNameSaving = signal(false);
    displayNameGenerating = signal(false);
    private displayNameSaveVersion = 0;
    subscribedTags = computed(() => {
        this.publicTagsService.version(); // depend on version for reactivity
        return this.publicTagsService.getSubscribedTags();
    });
    userOwnTags = computed(() => {
        this.tagsService.version(); // depend on version for reactivity
        const nameTags = this.tagsService.getNameTags();
        const chassisTags = this.tagsService.getChassisTags();
        const allTags = new Set([...Object.keys(nameTags), ...Object.keys(chassisTags)]);
        return Array.from(allTags).sort(naturalCompare);
    });
    showSubscriptionInput = signal(false);
    subscriptionError = signal('');
    userUuidError = '';
    canvasMemorySize = signal(0);
    unitIconsCount = signal(0);
    readonly artworkCollectionReady = signal(false);
    readonly purgingArtwork = signal(false);
    readonly artworkError = signal('');
    private readonly storedUnitUuids = signal<ReadonlySet<UnitUuid>>(new Set());
    readonly unusedArtworkUuids = computed(() => {
        if (!this.artworkCollectionReady()) return [];
        const collection = new Set([...this.storedUnitUuids(), ...this.dataService.getUnits().map(unit => unit.uuid),
            ...this.customUnits.records().map(unit => unit.uuid)]);
        return [...this.artwork.records().keys()].filter(uuid => !collection.has(uuid));
    });
    unitsCount = computed(() => this.dataService.getUnits().length);
    equipmentCount = computed(() => this.dataService.getEquipmentRegistry().size);

    /** Subscriber counts for own tags: tagId (lowercase) -> count */
    tagSubscriberCounts = signal<Record<string, number>>({});
    /** Whether subscriber counts are loading */
    subscriberCountsLoading = signal(false);
    availableAuthProviders = computed<AvailableAuthProvider[]>(() => {
        const providers = this.userStateService.availableAuthProviders();
        if (providers.length > 0) {
            return providers;
        }

        return [
            { provider: 'google', label: 'Google', enabled: false },
            { provider: 'apple', label: 'Apple', enabled: false },
            { provider: 'discord', label: 'Discord', enabled: false },
        ];
    });
    linkedOAuthProviders = this.userStateService.oauthProviders;
    userHasOAuth = this.userStateService.hasOAuth;
    oauthActionInFlight = this.accountAuthService.authInFlight;
    logoutInFlight = signal(false);
    enabledAuthProviders = computed<AvailableAuthProvider[]>(() => this.availableAuthProviders().filter(provider => provider.enabled));
    linkableAuthProviders = computed<AvailableAuthProvider[]>(() => this.availableAuthProviders().filter(provider => !this.isProviderLinked(provider.provider)));
    hasEnabledAuthProviders = computed(() => this.enabledAuthProviders().length > 0);

    constructor() {
        this.setupLayoutModeTracking();
        this.updateCanvasMemorySize();
        this.updateUnitIconsCount();
        this.loadTagSubscriberCounts();
        effect(() => {
            if (this.activeTab() !== 'Advanced') return;
            this.customUnits.records();
            untracked(() => void this.refreshArtworkCollection().catch(error => this.artworkError.set(String(error))));
        });
    }

    private setupLayoutModeTracking(): void {
        if (typeof window === 'undefined') {
            return;
        }

        const mediaQuery = window.matchMedia(WIDE_LAYOUT_QUERY);
        const updateLayout = (matches: boolean) => this.isWideLayout.set(matches);
        updateLayout(mediaQuery.matches);

        const onChange = (event: MediaQueryListEvent) => updateLayout(event.matches);
        mediaQuery.addEventListener('change', onChange);
        this.destroyRef.onDestroy(() => mediaQuery.removeEventListener('change', onChange));
    }

    selectDesktopSection(sectionId: OptionsSectionId): void {
        this.activeTab.set(sectionId);
        this.mobileDetailOpen.set(false);
    }

    openMobileSection(sectionId: OptionsSectionId): void {
        this.activeTab.set(sectionId);
        this.mobileDetailOpen.set(true);
    }

    onMobileBack(): void {
        if (this.mobileDetailOpen()) {
            this.mobileDetailOpen.set(false);
        } else {
            this.onClose();
        }
    }

    /**
     * Load subscriber counts for the user's own tags.
     * Uses a flag to prevent using results if the dialog is closed before completion.
     */
    private loadTagSubscriberCounts(): void {
        let cancelled = false;
        this.destroyRef.onDestroy(() => { cancelled = true; });

        this.subscriberCountsLoading.set(true);
        this.publicTagsService.getOwnTagSubscriberCounts().then(counts => {
            if (cancelled) return;
            if (counts) {
                this.tagSubscriberCounts.set(counts);
            }
            this.subscriberCountsLoading.set(false);
        }).catch(() => {
            if (cancelled) return;
            this.subscriberCountsLoading.set(false);
        });
    }

    /**
     * Get subscriber count for a specific tag.
     * @param tagName The tag name (display name, not necessarily lowercase)
     * @returns Subscriber count, or 0 if not found
     */
    getSubscriberCount(tagName: string): number {
        return this.tagSubscriberCounts()[tagName.toLowerCase()] || 0;
    }

    updateCanvasMemorySize() {
        this.dbService.getCanvasStoreSize().then(size => {
            this.canvasMemorySize.set(size);
        });
    }

    async updateUnitIconsCount() {
        const count = await this.spriteStorageService.getIconCount();
        this.unitIconsCount.set(count);
    }

    formatBytes(bytes: number, decimals = 2) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const dm = decimals < 0 ? 0 : decimals;
        const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return parseFloat((bytes / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
    }

    onClose() {
        this.dialogRef.close();
    }

    restartToUpdate(): void {
        void this.appUpdateService.restartForUpdate();
    }

    onGameSystemChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as GameSystem;
        this.optionsService.setOption('gameSystem', value);
    }

    async onAvailabilitySourceChange(event: Event) {
        const select = event.target as HTMLSelectElement;
        const value = select.value as AvailabilitySource;
        select.disabled = true;
        try {
            if (value === 'megamek' && this.dataService.isDataReady()
                && !await this.dataService.ensureMegaMekAvailabilityCatalogInitialized()) {
                this.toastService.showToast('MegaMek availability data could not be loaded.', 'error');
                return;
            }
            await this.optionsService.setOption('availabilitySource', value);
        } catch {
            this.toastService.showToast('Could not change the availability source.', 'error');
        } finally {
            select.value = this.optionsService.options().availabilitySource;
            select.disabled = false;
        }
    }

    onMegaMekAvailabilityFiltersUseAllScopedOptionsChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('megaMekAvailabilityFiltersUseAllScopedOptions', value);
    }

    onColorSchemeChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'default' | 'night';
        this.optionsService.setOption('colorScheme', value);
    }

    async onCBTRulesChange(useCore2026: boolean) {
        const value = useCore2026 ? 'core-2026' : 'total-warfare';
        if (!await this.confirmRulesSwitch(`switches to ${CBT_RULESET_LABELS[value]}`, 'Change Rules System?')) return;
        await this.forceBuilder.switchCBTRules(value);
    }

    onRecordSheetPaperSizeChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as PrintAllOptions['paperSize'];
        void this.optionsService.setPrintOption('paperSize', value);
    }

    onRecordSheetCenterPanelContentChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as PrintAllOptions['recordSheetCenterPanelContent'];
        void this.optionsService.setPrintOption('recordSheetCenterPanelContent', value);
    }

    onRecordSheetDoubleTapZoomResetChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as RecordSheetDoubleTapZoomResetMode;
        this.optionsService.setOption('recordSheetDoubleTapZoomReset', value);
    }

    onRecordSheetPipLayoutChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as RecordSheetPipLayout;
        this.optionsService.setOption('recordSheetPipLayout', value);
    }

    onRecordSheetGroupWeaponsChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as RecordSheetGroupWeapons;
        this.optionsService.setOption('recordSheetGroupWeapons', value);
    }

    onAllowMultipleActiveSheetsChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('allowMultipleActiveSheets', value);
    }

    onPickerStyleChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'radial' | 'linear';
        this.optionsService.setOption('pickerStyle', value);
    }

    onLinearPickerLayoutChange(event: Event) {
        this.optionsService.setOption('linearPickerLayout', (event.target as HTMLSelectElement).value as LinearPickerLayout);
    }

    onUnitDisplayNameChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'chassisModel' | 'alias' | 'both';
        this.optionsService.setOption('unitDisplayName', value);
    }

    onDisplayUnitNameFormatChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as DisplayUnitNameFormat;
        this.optionsService.setOption('displayUnitNameFormat', value);
    }

    onForceViewerBVPVDisplayChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as ForceViewerBVPVDisplay;
        this.optionsService.setOption('forceViewerBVPVDisplay', value);
    }

    onForceViewerBVPVDisplayDamageChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as ForceViewerBVPVDisplayDamage;
        this.optionsService.setOption('forceViewerBVPVDisplayDamage', value);
    }

    onAutoConvertFiltersChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('automaticallyConvertFiltersToSemantic', value);
    }

    onunitSearchExpandedViewLayoutChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'panel-list-filters' | 'filters-list-panel';
        this.optionsService.setOption('unitSearchExpandedViewLayout', value);
    }

    onMouseWheelActionChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as MouseWheelAction;
        this.optionsService.setOption('mouseWheelAction', value);
    }

    onCanvasInputChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'all' | 'touch' | 'pen';
        this.optionsService.setOption('canvasInput', value);
    }

    onPerformanceModeChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('performanceMode', value);
    }

    onForceSyncConflictDialogChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('enableForceSyncConflictDialog', value);
    }

    onAiContentConsentChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as AiContentConsent;
        void this.aiContentConsent.set(value);
    }

    onSwipeToNextSheetChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'vertical' | 'horizontal' | 'disabled';
        this.optionsService.setOption('swipeToNextSheet', value);
    }

    onTrackPhaseAndTurn(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('trackPhaseAndTurn', value);
    }

    onRealPhasesChange(event: Event): void {
        this.optionsService.setOption('realPhases', (event.target as HTMLSelectElement).value === 'true');
    }

    onAttackResolutionChange(event: Event): void {
        this.optionsService.setOption('attackResolution', (event.target as HTMLSelectElement).value === 'true');
    }

    onInitiativeOrderChange(event: Event): void {
        this.optionsService.setOption('initiativeOrder', (event.target as HTMLSelectElement).value as InitiativeOrderMode);
    }

    onInitiativeDieChange(event: Event): void {
        this.optionsService.setOption('initiativeDie', (event.target as HTMLSelectElement).value === 'true');
    }

    onCBTUnitViewModeChange(event: Event): void {
        const mode = (event.target as HTMLSelectElement).value as CBTUnitViewMode;
        this.optionsService.setOption('cbtUnitViewMode', mode);
    }

    onCbtAutomationModeChange(key: CBTAutomationKey, value: AutomationMode) {
        this.optionsService.setCbtAutomationMode(key, value);
    }

    async onCBTOptionalRuleChange(key: keyof CBTOptionalRules, event: Event) {
        const input = event.target as HTMLInputElement;
        // Read before confirming: another switch finishing meanwhile re-renders the checkbox from the options.
        const value = input.checked;
        // A rule bound into units switches every loaded force, as the rules system does; one they cannot all switch
        // to, or the player declines, stays as it was.
        const confirmed = !isBoundOptionalRule(key)
            || await this.confirmRulesSwitch(value ? 'plays this rule' : 'stops playing this rule', 'Change Optional Rule?');
        if (!confirmed || !await this.forceBuilder.setOptionalRule(key, value)) {
            input.checked = this.optionsService.options().CBTOptionalRules[key];
        }
    }

    /** Switching the rules every loaded force plays restarts undo, so the player confirms it first. */
    private confirmRulesSwitch(change: string, title: string): Promise<boolean> {
        return this.dialogsService.requestConfirmation(
            `Every loaded force ${change} now. Undo starts over, and state the new rules don't support is dropped.`,
            title,
            'warning',
        );
    }

    onASUseHexChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('ASUseHex', value);
    }

    onASUnifiedDamagePickerChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('ASUnifiedDamagePicker', value);
    }

    onASUseAutomationsChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value === 'true';
        this.optionsService.setOption('ASUseAutomations', value);
    }

    onVehiclesCriticalHitTableChange(event: Event) {
        const value = (event.target as HTMLSelectElement).value as 'default' | 'scouringSands';
        this.optionsService.setOption('ASVehiclesCriticalHitTable', value);
    }

    onForceGenFailureSearchWindowMsChange(value: number) {
        const nextValue = this.normalizeForceGenFailureSearchWindowMs(value);
        this.optionsService.updateForceGeneratorOptions((options) => ({
            ...options,
            failureSearchWindowMs: nextValue,
        }));
    }

    private normalizeForceGenFailureSearchWindowMs(value: number): number {
        const numericValue = Number.isFinite(value) ? value : FORCE_GEN_FAILURE_SEARCH_WINDOW_MIN_MS;
        const clampedValue = Math.min(FORCE_GEN_FAILURE_SEARCH_WINDOW_MAX_MS, Math.max(FORCE_GEN_FAILURE_SEARCH_WINDOW_MIN_MS, numericValue));
        const snappedValue = Math.round(clampedValue / FORCE_GEN_FAILURE_SEARCH_WINDOW_STEP_MS) * FORCE_GEN_FAILURE_SEARCH_WINDOW_STEP_MS;

        return Math.min(FORCE_GEN_FAILURE_SEARCH_WINDOW_MAX_MS, Math.max(FORCE_GEN_FAILURE_SEARCH_WINDOW_MIN_MS, snappedValue));
    }

    selectAll(event: FocusEvent) {
        const input = event.target as HTMLInputElement;
        input.select();
    }

    toggleUserUuidVisibility() {
        this.showUserUuid.update(value => !value);
    }

    async copyUserUuid(): Promise<void> {
        try {
            await copyTextToClipboard(this.userUuid());
            this.toastService.showToast('User identifier copied to clipboard.', 'success');
        } catch {
            this.toastService.showToast('Failed to copy user identifier.', 'error');
        }
    }

    private async refreshArtworkCollection(): Promise<void> {
        this.artworkCollectionReady.set(false);
        await Promise.all([this.artwork.initialize(), this.providedImages.initialize(), this.customUnits.initialize(), this.dataService.requireApplicationCatalogReady()]);
        // Include persisted designs from every account, including subscriptions not yet projected into search.
        const uuids = new Set<UnitUuid>();
        for (const row of await this.dbService.listCustomUnits()) {
            if (row && typeof row === 'object' && 'uuid' in row && typeof row.uuid === 'string') {
                try { uuids.add(asUnitUuid(row.uuid)); } catch { /* Ignore unrecognizable persisted records. */ }
            }
        }
        this.storedUnitUuids.set(uuids);
        this.artworkCollectionReady.set(true);
        this.artworkError.set('');
    }

    async onPurgeArtwork(unusedOnly = false): Promise<void> {
        if (this.purgingArtwork()) return;
        this.purgingArtwork.set(true);
        try {
            if (unusedOnly) await this.refreshArtworkCollection();
            const candidates = unusedOnly ? this.unusedArtworkUuids() : undefined;
            if (candidates?.length === 0) return;
            const confirmed = await this.dialogsService.requestConfirmation(
                unusedOnly ? `Delete artwork for ${candidates!.length} units absent from your collection? This cannot be undone.`
                    : 'Delete all custom unit artwork stored on this device? This cannot be undone.',
                unusedOnly ? 'Purge unused custom images' : 'Purge custom images', 'danger');
            if (!confirmed) return;
            if (unusedOnly) {
                // A unit may have been imported or subscribed to while the confirmation was open.
                await this.refreshArtworkCollection();
                const stillUnused = new Set(this.unusedArtworkUuids());
                await this.artwork.purge(candidates!.filter(uuid => stillUnused.has(uuid)));
            } else await this.artwork.purge();
        } catch (error) {
            this.artworkError.set(error instanceof Error ? error.message : String(error));
        } finally { this.purgingArtwork.set(false); }
    }

    async onPurgeProvidedImages(): Promise<void> {
        if (this.purgingArtwork()) return;
        this.purgingArtwork.set(true);
        try {
            const confirmed = await this.dialogsService.requestConfirmation(
                'Delete downloaded provided images from this device? They will download again when needed.',
                'Purge provided images', 'danger');
            if (!confirmed) return;
            await this.providedImages.purge();
            this.artworkError.set('');
        } catch (error) {
            this.artworkError.set(error instanceof Error ? error.message : String(error));
        } finally { this.purgingArtwork.set(false); }
    }

    async onPurgeCanvas() {
        const confirmed = await this.dialogsService.requestConfirmation(
            'Are you sure you want to delete all drawings? This action cannot be undone.',
            'Confirm Purge Drawings',
            'danger'
        );
        if (confirmed) {
            await this.dbService.clearCanvasStore();
            this.updateCanvasMemorySize();
        }
    }

    async onPurgeIcons() {
        const confirmed = await this.dialogsService.requestConfirmation(
            'Are you sure you want to delete all stored unit icons? They will be re-downloaded as needed.',
            'Confirm Purge Unit Icons',
            'info'
        );
        if (confirmed) {
            await this.spriteStorageService.clearSpritesStore();
            await this.updateUnitIconsCount();
            await this.spriteStorageService.reinitialize();
            await this.updateUnitIconsCount();
        }
    }

    async onPurgeCatalogs() {
        const confirmed = await this.dialogsService.requestConfirmation(
            'Are you sure you want to delete the downloaded catalogs? MekBay will keep your forces, tags, and other local user data, then reload and download fresh catalog data.',
            'Confirm Purge Catalogs',
            'info'
        );

        if (confirmed) {
            await Promise.all([
                this.dbService.clearCatalogCaches(),
                this.catalogStorage.clear(),
                deleteUnitCatalogDatabase(),
            ]);
            window.location.reload();
        }
    }

    async onUserUuidKeydown(event: KeyboardEvent) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.userUuidError = '';
            this.resetUserUuidInput();
        }
    }

    private resetUserUuidInput() {
        const uuidInput = this.uuidInput();
        if (!uuidInput) return;
        this.userUuidError = '';
        const el = uuidInput.nativeElement;
        el.value = this.userUuid();
        el.blur();
    }

    async queueDisplayNameSave(input: HTMLInputElement): Promise<void> {
        const version = ++this.displayNameSaveVersion;
        this.displayNameSaving.set(true);
        this.displayNameError.set('');
        try {
            const savedName = await this.displayNameService.save(input.value);
            if (version === this.displayNameSaveVersion) input.value = savedName;
        } catch (error) {
            if (version === this.displayNameSaveVersion) {
                this.displayNameError.set(error instanceof Error
                    ? error.message
                    : 'Could not save the display name.');
            }
        } finally {
            if (version === this.displayNameSaveVersion) this.displayNameSaving.set(false);
        }
    }

    onDisplayNameKeydown(event: KeyboardEvent, input: HTMLInputElement): void {
        if (event.key === 'Escape') {
            event.preventDefault();
            input.value = this.userDisplayName();
            this.displayNameError.set('');
            void this.queueDisplayNameSave(input);
        } else if (event.key === 'Enter') {
            event.preventDefault();
            input.blur();
            void this.queueDisplayNameSave(input);
        }
    }

    async fillRandomDisplayName(input: HTMLInputElement): Promise<void> {
        if (this.displayNameGenerating()) return;
        this.displayNameGenerating.set(true);
        try {
            input.value = await this.displayNameService.generate();
            this.displayNameError.set('');
            await this.queueDisplayNameSave(input);
        } finally {
            this.displayNameGenerating.set(false);
        }
    }

    async onSetUuid(value: string) {
        if (this.userHasOAuth()) {
            this.userUuidError = 'User Identifier changes are disabled for OAuth-connected accounts.';
            this.resetUserUuidInput();
            return;
        }

        this.userUuidError = '';
        const trimmed = value.trim();
        if (trimmed === this.userUuid()) {
            // No change
            return;
        }
        if (trimmed.length === 0) {
            // Generate a new UUID if input is empty
            const confirmed = await this.dialogsService.requestConfirmation(
                'Are you sure you want to generate a new User Identifier? This will disconnect you from your cloud data. Your local data will remain intact.',
                'Confirm New Identifier', 'danger');
            if (!confirmed) {
                this.resetUserUuidInput();
                return;
            }
            await this.userStateService.createNewUUID();
            window.location.reload();
            return;
        }
        try {
            const confirmed = await this.dialogsService.requestConfirmation(
                'Are you sure you want to set a new User Identifier? This will disconnect you from your cloud data. Your local data will remain intact.',
                'Confirm New Identifier', 'danger');
            if (!confirmed) {
                this.resetUserUuidInput();
                return;
            }
            await this.userStateService.setUuid(trimmed);
            window.location.reload();
        } catch (error: unknown) {
            this.userUuidError = error instanceof Error && error.message
                ? error.message
                : 'An unknown error occurred.';
            return;
        }
    }

    async onLogout() {
        if (!this.userHasOAuth() || this.logoutInFlight() || this.oauthActionInFlight()) {
            return;
        }

        const choice = await this.dialogsService.choose<'keep' | 'delete' | 'cancel'>(
            'Log Out',
            'Logging out resets your local User Identifier and personal settings. Would you also like to delete local forces, local tags, saved searches, and custom units (including local subscription copies)? Other saved data and images will stay on this device. Your linked OAuth providers remain attached to your account. The app will reload with a fresh anonymous User Identifier.',
            [
                { label: 'KEEP LOCAL DATA', value: 'keep' },
                { label: 'DELETE LOCAL DATA', value: 'delete', class: 'danger' },
                { label: 'CANCEL', value: 'cancel' },
            ],
            'cancel',
        );
        if (choice === 'cancel') return;

        this.logoutInFlight.set(true);

        try {
            await this.dbService.clearLocalSession(choice === 'delete');
            await this.userStateService.createFreshSession();
            window.location.reload();
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Failed to log out.';
            this.logger.error(`Logout failed: ${message}`);
            this.toastService.showToast(message, 'error');
            this.logoutInFlight.set(false);
        }
    }

    async onUnsubscribePublicTag(publicId: string, tagName: string) {
        await this.publicTagsService.unsubscribeWithConfirmation(publicId, tagName);
    }

    onShowSubscriptionInput() {
        this.showSubscriptionInput.set(true);
        this.subscriptionError.set('');
        // Focus input after render
        setTimeout(() => {
            this.subscriptionInput()?.nativeElement.focus();
        }, 0);
    }

    onCancelSubscription() {
        this.showSubscriptionInput.set(false);
        this.subscriptionError.set('');
        const input = this.subscriptionInput();
        if (input) input.nativeElement.value = '';
    }

    async onSubscriptionKeydown(event: KeyboardEvent) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            this.onCancelSubscription();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const input = this.subscriptionInput();
            if (input) {
                await this.onAddSubscription(input.nativeElement.value);
            }
        }
    }

    async onAddSubscription(value: string) {
        this.subscriptionError.set('');
        const trimmed = value.trim();
        
        if (!trimmed) {
            this.subscriptionError.set('Please enter a subscription in the format publicId:tagName');
            return;
        }

        // Parse publicId:tagName format
        const colonIndex = trimmed.indexOf(':');
        if (colonIndex === -1) {
            this.subscriptionError.set('Invalid format. Use publicId:tagName (e.g., abc123:MyTag)');
            return;
        }

        const publicId = trimmed.substring(0, colonIndex).trim();
        const tagName = trimmed.substring(colonIndex + 1).trim();

        if (!publicId || !tagName) {
            this.subscriptionError.set('Both publicId and tagName are required');
            return;
        }

        // Check if trying to subscribe to own tags
        if (publicId === this.userPublicId()) {
            this.subscriptionError.set('You cannot subscribe to your own tags');
            return;
        }

        // Check if already subscribed
        if (this.publicTagsService.isTagSubscribed(publicId, tagName)) {
            this.subscriptionError.set('Already subscribed to this tag');
            return;
        }

        try {
            const result = await this.publicTagsService.subscribe(publicId, tagName);
            if (result.success) {
                this.showSubscriptionInput.set(false);
                const input = this.subscriptionInput();
                if (input) input.nativeElement.value = '';
            } else {
                // Show specific error from server if available
                if (result.error === 'User not found') {
                    this.subscriptionError.set('Invalid public ID. The user does not exist.');
                } else if (result.error === 'Tag not found') {
                    this.subscriptionError.set('Tag not found. The tag does not exist for this user.');
                } else if (result.error === 'Cannot subscribe to your own tags') {
                    this.subscriptionError.set('You cannot subscribe to your own tags');
                } else {
                    this.subscriptionError.set(result.error || 'Failed to subscribe. The tag may not exist or is not public.');
                }
            }
        } catch (error: unknown) {
            this.subscriptionError.set(error instanceof Error && error.message
                ? error.message
                : 'Failed to subscribe');
        }
    }

    async onCopyTagLink(tagName: string) {
        const publicId = this.userPublicId();
        if (publicId === 'Not registered') {
            this.toastService.showToast('You need to be registered to share tags', 'error');
            return;
        }
        const link = `${publicId}:${tagName}`;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(link);
            } else {
                // Fallback for older browsers (iOS < 13.4, older Firefox)
                const textArea = document.createElement('textarea');
                textArea.value = link;
                textArea.style.position = 'fixed';
                textArea.style.opacity = '0';
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                document.execCommand('copy');
                document.body.removeChild(textArea);
            }
            this.toastService.showToast(`Copied: ${link}`, 'success');
        } catch {
            this.toastService.showToast('Failed to copy to clipboard', 'error');
        }
    }

    async onDeleteTag(tagName: string) {
        const confirmed = await this.dialogsService.requestConfirmation(
            `Are you sure you want to delete the tag "${tagName}"? This will remove the tag from all units.`,
            'Delete Tag',
            'danger'
        );
        if (!confirmed) return;

        await this.tagsService.deleteTag(tagName);
        this.toastService.showToast(`Tag "${tagName}" deleted`, 'success');
    }

    async onRenameTag(tagName: string) {
        await this.taggingService.renameTag(tagName);
    }

    isProviderLinked(provider: OAuthProvider): boolean {
        return this.linkedOAuthProviders().some(linkedProvider => linkedProvider.provider === provider);
    }

    getProviderLabel(provider: OAuthProvider): string {
        return this.accountAuthService.getProviderLabel(provider);
    }

    isProviderEnabled(provider: OAuthProvider): boolean {
        return this.availableAuthProviders().some(availableProvider => availableProvider.provider === provider && availableProvider.enabled);
    }

    getProviderIdentity(provider: LinkedOAuthProvider): string {
        return provider.displayName || provider.email || `${this.getProviderLabel(provider.provider)} account`;
    }

    async showProviderSignInDialog(): Promise<void> {
        if (this.userHasOAuth()) {
            return;
        }

        const providers = this.enabledAuthProviders();
        if (providers.length === 0) {
            await this.dialogsService.showNotice(
                'Provider sign-in is not available yet because no OAuth providers are configured on this server.',
                'Provider Sign-In Unavailable'
            );
            return;
        }

        const ref = this.dialogsService.createDialog<OAuthProviderPickerDialogResult>(OAuthProviderPickerDialogComponent, {
            disableClose: true,
            data: {
                title: 'Sign In',
                message: 'Choose a provider to recover the MekBay UUID already linked to that account.',
                providers,
            }
        });
        const choice = (await firstValueFrom(ref.closed)) ?? 'dismiss';

        if (choice === 'dismiss') {
            return;
        }

        await this.accountAuthService.loginWithProvider(choice);
    }

    onLinkProvider(provider: OAuthProvider) {
        void this.accountAuthService.linkProvider(provider, false);
    }

    onReplaceProvider(provider: OAuthProvider) {
        void this.accountAuthService.linkProvider(provider, true);
    }

    onUnlinkProvider(provider: OAuthProvider) {
        void this.accountAuthService.unlinkProvider(provider);
    }
}
