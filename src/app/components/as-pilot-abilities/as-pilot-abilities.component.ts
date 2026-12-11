// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, computed, DestroyRef, effect, Injector, input, linkedSignal, untracked } from '@angular/core';
import { ComponentPortal } from '@angular/cdk/portal';
import { PILOT_ABILITIES, type PilotAbility, type ASCustomPilotAbility, getAbilityLimitsForSkill, type PilotAbilityLimits, getAbilityDetails, formatSummaryMovement } from '../../models/pilot-abilities.model';
import type { ASForceUnit } from '../../models/as-force-unit.model';
import { COMMAND_ABILITIES } from '../../models/command-abilities.model';
import type { UnitGroup } from '../../models/force.model';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import { DialogsService } from '../../services/dialogs.service';
import { AbilityDropdownPanelComponent, type AbilityDropdownOption } from './ability-dropdown-panel.component';
import { CustomAbilityDialogComponent } from './custom-ability-dialog.component';
import { outputToObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { GameSystem, formatRulesReference, type RulesReference } from '../../models/common.model';
import type { ASUnitTypeCode } from '../../models/unit-summary.model';
import {
    FormationAbilityAssignmentUtil,
    type FormationAssignmentPreview,
    type FormationEffectPreview,
    type FormationSharedPoolPreview,
    type FormationWideAbilityDescriptor,
} from '../../utils/formation/formation-ability-assignment.util';
import { OptionsService } from '../../services/options.service';

/** Represents either a standard ability (by ID) or a custom ability (object) */
export type AbilitySelection = string | ASCustomPilotAbility;

export interface ASPilotAbilitiesData {
    /** The unit this pilot is assigned to, or the person's own id in reserve. */
    unitId: string;
    pilotAbilities: AbilitySelection[];
    formationAbilities?: string[];
    /** The unit's group; formation abilities are offered only with one. */
    group?: UnitGroup<ASForceUnit> | null;
    /** The unit's AS type code (e.g. 'BM', 'CV') for filtering abilities by unitTypeFilter. */
    unitTypeCode?: ASUnitTypeCode;
}

export interface ASPilotAbilitiesResult {
    pilotAbilities: AbilitySelection[];
    formationAbilities: string[];
    formationAbilityOverrides?: Map<string, string[]>;
}

interface FormationEffectCardView {
    key: string;
    title: string;
    countLabel: string;
    effects: FormationEffectPreview[];
}

/** The Alpha Strike part of the pilot dialog: special pilot abilities and formation abilities. */
@Component({
    selector: 'as-pilot-abilities',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './as-pilot-abilities.component.html',
    styleUrl: './as-pilot-abilities.component.scss'
})
export class ASPilotAbilitiesComponent {
    readonly data = input.required<ASPilotAbilitiesData>();
    /** The pilot's Skill as edited in the dialog; it sets how many abilities fit. */
    readonly skill = input.required<number>();
    /** The commander choice as edited in the dialog; it decides commander-only formation abilities. */
    readonly commander = input(false);

    private overlayManager = inject(OverlayManagerService);
    private dialogsService = inject(DialogsService);
    private injector = inject(Injector);
    private destroyRef = inject(DestroyRef);
    private readonly optionsService = inject(OptionsService);
    readonly formatRuleReference = formatRulesReference;

    /** Three slots, the most any Skill allows. */
    selectedAbilities = linkedSignal<(AbilitySelection | null)[]>(() =>
        Array.from({ length: 3 }, (_, slot) => this.data().pilotAbilities[slot] ?? null));
    selectedFormationAbilities = linkedSignal<string[]>(() => [...(this.data().formationAbilities ?? [])]);
    formationAbilityOverrides = signal<Map<string, string[]>>(new Map());
    openDropdown = signal<number | null>(null);
    openFormationDropdownKey = signal<string | null>(null);

    abilityLimits = computed<PilotAbilityLimits>(() => {
        return getAbilityLimitsForSkill(this.skill());
    });

    currentAbilityCount = computed(() => {
        return this.selectedAbilities().filter(a => a !== null).length;
    });

    effectiveCommanderUnitId = computed<string | null>(() => {
        const { group, unitId } = this.data();
        if (this.commander()) {
            return unitId;
        }

        return group?.units().find((unit) =>
            unit.id !== unitId && unit.commander()
        )?.id ?? null;
    });

    formationPreview = computed<FormationAssignmentPreview | null>(() => {
        const group = this.data().group;
        if (!group) {
            return null;
        }

        return FormationAbilityAssignmentUtil.previewGroupFormationAssignments(group, {
            abilityOverrides: this.buildFormationAbilityOverrides(),
            commanderUnitId: this.effectiveCommanderUnitId(),
        });
    });

    formationEffectPreviews = computed<FormationEffectPreview[]>(() => {
        return [...(this.formationPreview()?.effectPreviews ?? [])];
    });

    formationWideAbilities = computed<FormationWideAbilityDescriptor[]>(() => {
        const preview = this.formationPreview();
        if (!preview || !preview.eligibleUnitIds.includes(this.data().unitId)) {
            return [];
        }

        return [...preview.formationWideAbilities];
    });

    formationEffectCards = computed<FormationEffectCardView[]>(() => {
        const cards = new Map<string, FormationEffectCardView>();

        for (const effect of this.formationEffectPreviews()) {
            if (!this.shouldDisplayFormationEffect(effect)) {
                continue;
            }

            const existingCard = cards.get(effect.descriptor.sourceFormationId);
            const countLabels = existingCard?.countLabel ? existingCard.countLabel.split(' · ') : [];
            const nextCountLabel = this.getFormationEffectCountLabel(effect);
            const mergedCountLabels = countLabels.includes(nextCountLabel)
                ? countLabels
                : [...countLabels, nextCountLabel];

            if (existingCard) {
                existingCard.effects.push(effect);
                existingCard.countLabel = mergedCountLabels.join(' · ');
                continue;
            }

            cards.set(effect.descriptor.sourceFormationId, {
                key: effect.descriptor.sourceFormationId,
                title: effect.descriptor.copiedFromFormationName
                    ? `${effect.descriptor.sourceFormationName} (copying ${effect.descriptor.copiedFromFormationName})`
                    : effect.descriptor.sourceFormationName,
                countLabel: nextCountLabel,
                effects: [effect],
            });
        }

        return [...cards.values()];
    });

    formationSharedPoolPreviews = computed<FormationSharedPoolPreview[]>(() => {
        return [...(this.formationPreview()?.sharedPoolPreviews ?? [])];
    });

    hasResettableFormationAssignments = computed<boolean>(() => {
        const overrides = this.buildFormationAbilityOverrides();
        if (!overrides) {
            return false;
        }

        return this.data().group!.units().some((unit) => {
            const requestedAbilityIds = overrides.has(unit.id)
                ? overrides.get(unit.id) ?? []
                : unit.formationAbilities();
            return requestedAbilityIds.length > 0;
        });
    });

    remainingCost = computed(() => {
        return this.abilityLimits().maxCost - this.totalCost();
    });

    totalCost = computed(() => this.calculateTotalCost(this.selectedAbilities()));

    constructor() {
        let enforcedSkill: number | undefined;
        effect(() => {
            const skill = this.skill();
            // Abilities loaded over the limits stay, shown in red, until the Skill changes.
            if (enforcedSkill !== undefined && enforcedSkill !== skill) {
                untracked(() => this.enforceAbilityLimits());
            }
            enforcedSkill = skill;
        });

        // Cleanup overlays when dialog is destroyed
        this.destroyRef.onDestroy(() => {
            this.closeDropdownOverlay();
            this.closeFormationDropdownOverlay();
            this.closeCustomAbilityOverlay();
        });
    }

    /** What the dialog saves: the chosen abilities and this group's formation assignments. */
    result(): ASPilotAbilitiesResult {
        const data = this.data();
        return {
            pilotAbilities: this.selectedAbilities().filter((ability): ability is AbilitySelection => ability !== null),
            formationAbilities: [...(this.formationPreview()?.assignmentsByUnitId.get(data.unitId) ?? this.selectedFormationAbilities())],
            formationAbilityOverrides: this.buildFormationAbilityOverrides(),
        };
    }

    /** Type guard: check if an ability selection is a custom ability */
    isCustomAbility(ability: AbilitySelection | null): ability is ASCustomPilotAbility {
        return ability !== null && typeof ability === 'object';
    }

    /** Get display info for any ability selection */
    getAbilityDisplayInfo(ability: AbilitySelection | null): { name: string; cost: number; summary: string; isCustom: boolean; rulesRef?: RulesReference[]; unitTypeInvalid: boolean } | null {
        if (!ability) return null;
        
        if (this.isCustomAbility(ability)) {
            return {
                name: ability.name,
                cost: ability.cost,
                summary: ability.summary,
                isCustom: true,
                unitTypeInvalid: false
            };
        }
        
        const standardAbility = this.getAbilityById(ability);
        if (!standardAbility) return null;
        
        const details = getAbilityDetails(standardAbility, GameSystem.AS);
        const unitTypeCode = this.data().unitTypeCode;
        const unitTypeInvalid = !!(unitTypeCode && details.unitTypeFilter?.length && !details.unitTypeFilter.includes(unitTypeCode));
        return {
            name: standardAbility.name,
            cost: standardAbility.cost,
            summary: formatSummaryMovement(details.summary, this.optionsService.options().ASUseHex)[0],
            isCustom: false,
            rulesRef: details.rulesRef,
            unitTypeInvalid
        };
    }

    private closeDropdownOverlay(): void {
        this.overlayManager.closeManagedOverlay('ability-dropdown');
        this.openDropdown.set(null);
    }

    private closeFormationDropdownOverlay(): void {
        this.overlayManager.closeManagedOverlay('formation-ability-dropdown');
        this.openFormationDropdownKey.set(null);
    }

    private closeCustomAbilityOverlay(): void {
        this.overlayManager.closeManagedOverlay('custom-ability-dialog');
    }

    private buildFormationAbilityOverrides(): Map<string, string[]> | undefined {
        if (!this.data().group) {
            return undefined;
        }

        const overrides = new Map<string, string[]>();
        for (const [unitId, abilityIds] of this.formationAbilityOverrides()) {
            overrides.set(unitId, [...abilityIds]);
        }
        overrides.set(this.data().unitId, [...new Set(this.selectedFormationAbilities())]);
        return overrides;
    }

    getAbilityById(id: string | null): PilotAbility | undefined {
        if (!id) return undefined;
        return PILOT_ABILITIES.find(a => a.id === id);
    }

    isAbilitySelected(id: string): boolean {
        return this.selectedAbilities().some(ability => ability === id);
    }

    private buildPilotAbilityDropdownOption(ability: PilotAbility): AbilityDropdownOption {
        const details = getAbilityDetails(ability, GameSystem.AS);
        const unitTypeCode = this.data().unitTypeCode;
        const unitTypeRestricted = !!(unitTypeCode && details.unitTypeFilter?.length && !details.unitTypeFilter.includes(unitTypeCode));

        return {
            id: ability.id,
            name: ability.name,
            cost: ability.cost,
            summary: formatSummaryMovement(details.summary, this.optionsService.options().ASUseHex)[0] ?? '',
            rulesRef: details.rulesRef ?? [],
            unitTypeRestricted,
            unitTypeLabel: details.unitType,
        };
    }

    private getFormationDropdownOptionById(id: string): AbilityDropdownOption | null {
        const pilotAbility = this.getAbilityById(id);
        if (pilotAbility) {
            return this.buildPilotAbilityDropdownOption(pilotAbility);
        }

        const commandAbility = COMMAND_ABILITIES.find((ability) => ability.id === id);
        if (!commandAbility) {
            return null;
        }

        return {
            id: commandAbility.id,
            name: commandAbility.name,
            cost: 0,
            summary: commandAbility.summary[0] ?? '',
            rulesRef: commandAbility.rulesRef,
        };
    }

    getFormationAbilityDisplayInfo(id: string): { name: string; summary: string; rulesRef?: RulesReference[] } | null {
        const ability = this.getFormationDropdownOptionById(id);
        if (!ability) {
            return null;
        }

        return {
            name: ability.name,
            summary: ability.summary,
            rulesRef: ability.rulesRef,
        };
    }

    /** Check if another ability slot can be used */
    canAddMoreAbilities(): boolean {
        return this.currentAbilityCount() < this.abilityLimits().maxAbilities;
    }

    /** Remove abilities that exceed current skill limits */
    private enforceAbilityLimits(): void {
        const limits = this.abilityLimits();
        const abilities = [...this.selectedAbilities()];
        let changed = false;

        // Remove abilities beyond max count (from the end)
        const activeAbilities = abilities.filter(a => a !== null);
        if (activeAbilities.length > limits.maxAbilities) {
            let removed = 0;
            for (let i = abilities.length - 1; i >= 0 && removed < activeAbilities.length - limits.maxAbilities; i--) {
                if (abilities[i] !== null) {
                    abilities[i] = null;
                    removed++;
                    changed = true;
                }
            }
        }

        // Check if total cost exceeds limit and remove from end
        let totalCost = this.calculateTotalCost(abilities);
        while (totalCost > limits.maxCost) {
            for (let i = abilities.length - 1; i >= 0; i--) {
                if (abilities[i] !== null) {
                    abilities[i] = null;
                    changed = true;
                    break;
                }
            }
            totalCost = this.calculateTotalCost(abilities);
        }

        if (changed) {
            this.selectedAbilities.set(abilities);
        }
    }

    private calculateTotalCost(abilities: (AbilitySelection | null)[]): number {
        return abilities.reduce((sum, ability) => {
            if (!ability) return sum;
            if (this.isCustomAbility(ability)) {
                return sum + ability.cost;
            }
            const standardAbility = this.getAbilityById(ability);
            return sum + (standardAbility?.cost || 0);
        }, 0);
    }

    toggleDropdown(slot: number, trigger: HTMLButtonElement): void {
        if (this.openDropdown() === slot) {
            this.closeDropdownOverlay();
            return;
        }

        // Close any existing dropdown first
        this.closeFormationDropdownOverlay();
        this.closeDropdownOverlay();

        // Get disabled ability IDs (standard abilities already selected in other slots)
        const disabledIds = this.selectedAbilities()
            .filter((ability, idx): ability is string => 
                ability !== null && typeof ability === 'string' && idx !== slot
            );

        const portal = new ComponentPortal(AbilityDropdownPanelComponent, null, this.injector);
        
        const { componentRef } = this.overlayManager.createManagedOverlay(
            'ability-dropdown',
            trigger,
            portal,
            {
                closeOnOutsideClick: true,
                panelClass: 'ability-dropdown-overlay',
                matchTriggerWidth: true,
                anchorActiveSelector: '.dropdown-option:first-child'
            }
        );

        componentRef.setInput('abilities', PILOT_ABILITIES.map((ability) => this.buildPilotAbilityDropdownOption(ability)));
        componentRef.setInput('disabledIds', disabledIds);
        componentRef.setInput('remainingCost', this.remainingCost());

        // Handle standard ability selection - cleanup when dialog closes
        outputToObservable(componentRef.instance.selected).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((abilityId: string) => {
            this.selectAbility(slot, abilityId);
            this.closeDropdownOverlay();
        });

        // Handle custom ability request - cleanup when dialog closes
        outputToObservable(componentRef.instance.addCustom).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
            this.closeDropdownOverlay();
            this.openCustomAbilityDialog(slot);
        });

        this.openDropdown.set(slot);
    }

    getFormationDropdownAbilities(effect: FormationEffectPreview): AbilityDropdownOption[] {
        return effect.descriptor.abilityIds
            .map((abilityId) => this.getFormationDropdownOptionById(abilityId))
            .filter((ability): ability is AbilityDropdownOption => ability !== null);
    }

    getFormationEffectSlots(effect: FormationEffectPreview): (string | null)[] {
        const assignedAbilityIds = this.getFormationEffectAssignedAbilityIds(effect);

        switch (effect.descriptor.group.selection) {
            case 'choose-one':
                return [assignedAbilityIds[0] ?? null];
            case 'choose-each':
                return Array.from({ length: effect.maxPerUnit }, (_, index) => assignedAbilityIds[index] ?? null);
            case 'all':
                return Array.from({ length: Math.max(effect.descriptor.abilityIds.length, 1) }, (_, index) => assignedAbilityIds[index] ?? null);
            default:
                return assignedAbilityIds.length > 0 ? [...assignedAbilityIds] : [null];
        }
    }

    private canSelectFormationAbility(effect: FormationEffectPreview, slot: number, abilityId: string): boolean {
        const assignedAbilityIds = this.getFormationEffectAssignedAbilityIds(effect);
        const currentAbilityId = assignedAbilityIds[slot] ?? null;
        if (currentAbilityId === abilityId) {
            return true;
        }

        if (assignedAbilityIds.includes(abilityId)) {
            return false;
        }

        if (effect.descriptor.group.selection === 'all') {
            return this.canToggleFormationEffect(effect);
        }

        return this.canToggleFormationAbility(effect, abilityId);
    }

    getFormationDropdownDisabledIds(effect: FormationEffectPreview, slot: number): string[] {
        return effect.descriptor.abilityIds.filter((abilityId) => {
            const option = this.getFormationDropdownOptionById(abilityId);
            return option?.unitTypeRestricted === true
                || !this.canSelectFormationAbility(effect, slot, abilityId);
        });
    }

    canOpenFormationAbilitySlot(effect: FormationEffectPreview, slot: number): boolean {
        if (this.isFormationEffectAutoAssigned(effect)) {
            return false;
        }

        return this.getFormationDropdownAbilities(effect)
            .some((ability) => !ability.unitTypeRestricted && this.canSelectFormationAbility(effect, slot, ability.id));
    }

    toggleFormationDropdown(effect: FormationEffectPreview, slot: number, triggerButton: HTMLButtonElement): void {
        const dropdownKey = `${effect.descriptor.key}:${slot}`;
        if (this.openFormationDropdownKey() === dropdownKey) {
            this.closeFormationDropdownOverlay();
            return;
        }

        this.closeDropdownOverlay();
        this.closeFormationDropdownOverlay();

        const abilities = this.getFormationDropdownAbilities(effect);
        if (abilities.length === 0) {
            return;
        }

        const portal = new ComponentPortal(AbilityDropdownPanelComponent, null, this.injector);
        const { componentRef } = this.overlayManager.createManagedOverlay(
            'formation-ability-dropdown',
            new ElementRef(triggerButton),
            portal,
            {
                closeOnOutsideClick: true,
                panelClass: 'ability-dropdown-overlay',
                matchTriggerWidth: true,
                anchorActiveSelector: '.dropdown-option:first-child'
            }
        );

        componentRef.setInput('abilities', abilities);
        componentRef.setInput('disabledIds', this.getFormationDropdownDisabledIds(effect, slot));
        componentRef.setInput('remainingCost', Number.MAX_SAFE_INTEGER);
        componentRef.setInput('allowCustom', false);
        componentRef.setInput('showCost', false);

        outputToObservable(componentRef.instance.selected)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe((abilityId: string) => {
                this.selectFormationAbility(effect, slot, abilityId);
                this.closeFormationDropdownOverlay();
            });

        this.openFormationDropdownKey.set(dropdownKey);
    }

    selectFormationAbility(effect: FormationEffectPreview, slot: number, abilityId: string): void {
        if (!this.canSelectFormationAbility(effect, slot, abilityId)) {
            return;
        }

        const nextAbilityIds = new Set(this.selectedFormationAbilities());

        switch (effect.descriptor.group.selection) {
            case 'all':
                effect.descriptor.abilityIds.forEach((effectAbilityId) => nextAbilityIds.add(effectAbilityId));
                break;
            case 'choose-one':
                effect.descriptor.abilityIds.forEach((effectAbilityId) => nextAbilityIds.delete(effectAbilityId));
                nextAbilityIds.add(abilityId);
                break;
            case 'choose-each': {
                const assignedAbilityIds = this.getFormationEffectAssignedAbilityIds(effect);
                const nextAssignedAbilityIds = [...assignedAbilityIds];
                nextAssignedAbilityIds[slot] = abilityId;
                effect.descriptor.abilityIds.forEach((effectAbilityId) => nextAbilityIds.delete(effectAbilityId));
                nextAssignedAbilityIds
                    .filter((selectedAbilityId): selectedAbilityId is string => !!selectedAbilityId)
                    .forEach((selectedAbilityId) => nextAbilityIds.add(selectedAbilityId));
                break;
            }
        }

        this.selectedFormationAbilities.set([...nextAbilityIds]);
    }

    removeFormationAbility(effect: FormationEffectPreview, slot: number): void {
        const nextAbilityIds = new Set(this.selectedFormationAbilities());

        if (effect.descriptor.group.selection === 'all' || effect.descriptor.group.selection === 'choose-one') {
            effect.descriptor.abilityIds.forEach((effectAbilityId) => nextAbilityIds.delete(effectAbilityId));
        } else {
            const abilityId = this.getFormationEffectAssignedAbilityIds(effect)[slot];
            if (!abilityId) {
                return;
            }
            nextAbilityIds.delete(abilityId);
        }

        this.selectedFormationAbilities.set([...nextAbilityIds]);
    }

    private openCustomAbilityDialog(slot: number, existingAbility?: ASCustomPilotAbility): void {
        const portal = new ComponentPortal(CustomAbilityDialogComponent, null, this.injector);
        
        const { componentRef } = this.overlayManager.createManagedOverlay(
            'custom-ability-dialog',
            null, // centered
            portal,
            {
                hasBackdrop: true,
                backdropClass: 'cdk-overlay-dark-backdrop',
                closeOnOutsideClick: true
            }
        );

        // Set initial ability if editing
        if (existingAbility) {
            componentRef.setInput('initialAbility', existingAbility);
        }

        // Handle submission - cleanup when dialog closes
        outputToObservable(componentRef.instance.submitted).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((customAbility: ASCustomPilotAbility) => {
            this.selectAbility(slot, customAbility);
            this.closeCustomAbilityOverlay();
        });

        // Handle cancellation - cleanup when dialog closes
        outputToObservable(componentRef.instance.cancelled).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
            this.closeCustomAbilityOverlay();
        });
    }

    /** Opens the edit dialog for a custom ability in the specified slot */
    editCustomAbility(slot: number): void {
        const ability = this.selectedAbilities()[slot];
        if (this.isCustomAbility(ability)) {
            this.openCustomAbilityDialog(slot, ability);
        }
    }

    selectAbility(slot: number, ability: AbilitySelection | null): void {
        // For standard abilities, don't allow selecting an already selected one
        if (typeof ability === 'string' && this.isAbilitySelected(ability) && this.selectedAbilities()[slot] !== ability) {
            return;
        }

        const abilities = [...this.selectedAbilities()];
        abilities[slot] = ability;
        this.selectedAbilities.set(abilities);
    }

    removeAbility(slot: number): void {
        const abilities = [...this.selectedAbilities()];
        abilities[slot] = null;
        this.selectedAbilities.set(abilities);
    }

    isFormationEffectEligible(effect: FormationEffectPreview): boolean {
        return effect.candidateUnitIds.includes(this.data().unitId);
    }

    shouldDisplayFormationEffect(effect: FormationEffectPreview): boolean {
        if (effect.descriptor.group.distribution === 'commander') {
            return this.commander();
        }

        if (effect.descriptor.group.excludeCommander) {
            return !this.commander();
        }

        return true;
    }

    isFormationEffectCardIneligible(effects: readonly FormationEffectPreview[]): boolean {
        return effects.every((effect) => !this.isFormationEffectEligible(effect));
    }

    getFormationEffectCountLabel(effect: FormationEffectPreview): string {
        const labels = [`${effect.recipientUnitIds.length}/${effect.recipientLimit ?? effect.candidateUnitIds.length}`];
        const copiedPools = new Set(effect.descriptor.copiedSharedPoolByAbilityId?.values() ?? []);
        for (const pool of copiedPools) {
            if (pool.resolvedLevel !== null) {
                labels.push(`source pool level ${pool.resolvedLevel}`);
            } else if (pool.totalUsesPerScenario !== null) {
                labels.push(`source pool ${pool.totalUsesPerScenario} uses`);
            } else {
                labels.push('source shared pool');
            }
        }
        return labels.join(' · ');
    }

    getFormationEffectAssignedAbilityIds(effect: FormationEffectPreview): string[] {
        return [...(effect.assignedByUnitId.get(this.data().unitId) ?? [])];
    }

    isFormationEffectAutoAssigned(effect: FormationEffectPreview): boolean {
        if (effect.descriptor.group.selection !== 'all') {
            return false;
        }

        switch (effect.descriptor.group.distribution) {
            case 'all':
            case 'conditional':
            case 'remainder':
            case 'role-filtered':
            case 'commander':
                return true;
            default:
                return false;
        }
    }

    canToggleFormationEffect(effect: FormationEffectPreview): boolean {
        const assignedAbilityIds = this.getFormationEffectAssignedAbilityIds(effect);
        if (assignedAbilityIds.length > 0) {
            return true;
        }

        if (!this.isFormationEffectEligible(effect)) {
            return false;
        }

        return effect.recipientLimit == null || effect.recipientUnitIds.length < effect.recipientLimit;
    }

    canToggleFormationAbility(effect: FormationEffectPreview, abilityId: string): boolean {
        if (!this.isFormationEffectEligible(effect)) {
            return false;
        }

        const assignedAbilityIds = this.getFormationEffectAssignedAbilityIds(effect);
        if (assignedAbilityIds.includes(abilityId)) {
            return true;
        }

        const abilityAssignmentLimit = effect.descriptor.maxAssignmentsByAbilityId?.get(abilityId);
        if (abilityAssignmentLimit !== undefined) {
            let assignedCount = 0;
            effect.assignedByUnitId.forEach((unitAbilityIds) => {
                if (unitAbilityIds.includes(abilityId)) {
                    assignedCount += 1;
                }
            });
            if (assignedCount >= abilityAssignmentLimit) {
                return false;
            }
        }

        if (effect.descriptor.group.selection === 'choose-one') {
            const otherRecipients = effect.recipientUnitIds.some((unitId) => unitId !== this.data().unitId);
            if (otherRecipients && effect.lockedAbilityId && effect.lockedAbilityId !== abilityId) {
                return false;
            }
        }

        if (assignedAbilityIds.length >= effect.maxPerUnit) {
            return false;
        }

        if (effect.recipientLimit != null && effect.recipientUnitIds.length >= effect.recipientLimit && assignedAbilityIds.length === 0) {
            return false;
        }

        if (effect.descriptor.group.distribution === 'fixed-pairs') {
            const assignedCount = effect.recipientUnitIds.filter((unitId) =>
                (effect.assignedByUnitId.get(unitId) ?? []).includes(abilityId)
            ).length;
            if (assignedCount >= 2) {
                return false;
            }

            const distinctAbilityIds = new Set(
                effect.recipientUnitIds.flatMap((unitId) => effect.assignedByUnitId.get(unitId) ?? [])
            );
            if (!distinctAbilityIds.has(abilityId) && distinctAbilityIds.size >= (effect.descriptor.group.count ?? 0)) {
                return false;
            }
        }

        return true;
    }

    getFormationSelectionLabel(effect: FormationEffectPreview): string {
        switch (effect.descriptor.group.selection) {
            case 'choose-one':
                return 'Choose one ability for each recipient set';
            case 'choose-each':
                return effect.maxPerUnit > 1
                    ? `Choose up to ${effect.maxPerUnit} abilities per recipient`
                    : 'Each recipient chooses individually';
            case 'all':
                return 'Assign all listed abilities together';
            default:
                return effect.descriptor.group.selection;
        }
    }

    getFormationDistributionLabel(effect: FormationEffectPreview): string {
        switch (effect.descriptor.group.distribution) {
            case 'all':
                return 'All eligible units';
            case 'half-round-down':
                return `Up to half (${effect.recipientLimit ?? 0})`;
            case 'half-round-up':
                return `Up to half (${effect.recipientLimit ?? 0})`;
            case 'percent-75':
                return `75% of eligible units (${effect.recipientLimit ?? 0})`;
            case 'up-to-50-percent':
                return `Up to 50% (${effect.recipientLimit ?? 0})`;
            case 'fixed':
                return `Up to ${effect.descriptor.group.count ?? 0} units`;
            case 'fixed-pairs':
                return `${effect.descriptor.group.count ?? 0} pairs`;
            case 'conditional':
                return effect.descriptor.group.condition ?? 'Conditional';
            case 'remainder':
                return 'Remaining eligible units';
            case 'role-filtered':
                return `${effect.descriptor.group.roleFilter ?? 'Matching'} role units`;
            case 'commander':
                return 'Commander only';
            default:
                return effect.descriptor.group.distribution;
        }
    }

    getFormationEffectSummary(effect: FormationEffectPreview): string {
        return `${this.getFormationSelectionLabel(effect)}. ${this.getFormationDistributionLabel(effect)}.`;
    }

    getFormationRequirementsFilterNotice(
        preview: FormationAssignmentPreview,
        fallback = 'Some structurally attached units are ignored when checking formation bonus eligibility.',
    ): string {
        const notice = preview.requirementsFilterNotice ?? fallback;
        return preview.requirementsFilterCompositionName
            ? `${preview.requirementsFilterCompositionName}: ${notice}`
            : notice;
    }

    getFormationEffectUnavailableText(effect: FormationEffectPreview): string {
        const preview = this.formationPreview();
        if (preview && !preview.eligibleUnitIds.includes(this.data().unitId)) {
            return this.getFormationRequirementsFilterNotice(
                preview,
                'This unit is excluded from formation bonus eligibility by the group structure.',
            );
        }

        if (effect.descriptor.group.excludeCommander && this.commander()) {
            return 'Commander units cannot receive this formation bonus.';
        }

        switch (effect.descriptor.group.distribution) {
            case 'commander':
                return 'Only the selected commander can receive this formation bonus.';
            case 'role-filtered':
                return `Only ${effect.descriptor.group.roleFilter ?? 'matching'} role units can receive this formation bonus.`;
            case 'conditional':
                return effect.descriptor.group.condition ?? 'This unit does not satisfy the formation bonus condition.';
            case 'remainder':
                return 'Only units not already assigned an earlier formation bonus in this sequence can receive this effect.';
            default:
                return 'This unit is not eligible for this formation bonus.';
        }
    }

    getFormationSharedPoolNotice(pool: FormationSharedPoolPreview): string {
        const abilityNames = pool.descriptor.abilityIds
            .map((abilityId) => this.getFormationAbilityDisplayInfo(abilityId)?.name ?? abilityId)
            .join(', ');
        const details: string[] = [];

        if (pool.resolvedLevel !== null) {
            details.push(`level ${pool.resolvedLevel}`);
        }
        if (pool.totalUsesPerScenario !== null) {
            details.push(`${pool.totalUsesPerScenario} total uses per scenario`);
        }
        if (pool.stacksWithIndividualAbility) {
            details.push('stacks with an individual ability');
        }
        if (pool.maxUsesPerUnitPerScenario !== null) {
            details.push(`up to ${pool.maxUsesPerUnitPerScenario} uses per unit per scenario`);
        }

        const detailText = details.length > 0 ? ` (${details.join('; ')})` : '';
        return `${abilityNames} is a shared formation pool ability${detailText}. It is not assigned to individual units.`;
    }

    getFormationWideAbilitySummary(ability: FormationWideAbilityDescriptor): string[] {
        return formatSummaryMovement(ability.ability.summary, this.optionsService.options().ASUseHex);
    }

    async confirmResetFormationAssignments(): Promise<void> {
        const group = this.data().group;
        if (!group || !this.hasResettableFormationAssignments()) {
            return;
        }

        this.closeDropdownOverlay();
        this.closeFormationDropdownOverlay();
        this.closeCustomAbilityOverlay();

        const confirmed = await this.dialogsService.requestConfirmation(
            'This will clear all stored formation ability assignments for every unit in this group. Automatic formation bonuses will be recalculated immediately and may still appear afterward. Continue?',
            'Reset Formation Assignments',
            'warning',
        );

        if (!confirmed) {
            return;
        }

        const overrides = new Map<string, string[]>();
        for (const unit of group.units()) {
            overrides.set(unit.id, []);
        }

        this.formationAbilityOverrides.set(overrides);
        this.selectedFormationAbilities.set([]);
    }
}
