// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { computed, type Injector, signal } from '@angular/core';
import type { UnitSummary } from './unit-summary.model';
import { AsAbilityLookupService } from '../services/as-ability-lookup.service';
import {
    type ASSerializedState,
    type ASSerializedUnit,
    type ConditionData,
} from './force-serialization';
import type { ASForce } from './as-force.model';
import {
    applyForceUnitOwnerC3Position,
    type ForceUnit,
} from './force-unit.model';
import type { UnitGroup } from './force.model';
import { ASForceUnitState } from './as-force-unit-state.model';
import type { ASCustomPilotAbility } from './pilot-abilities.model';
import { adjustPointValueForSkill } from '../utils/pv-skill-adjustment.util';
import type { SpecialAbilityState } from './as-special-ability-state.model';
import type { ASAbilityCriticalHitRollResolution, ASAbilityEffectContext, ASAbilityEffectMode, ASAbilityEffectRef, ASAbilityRollModifierComment, ASMovementDisplayValue } from './as-ability-effects.model';
import {
    applyCriticalHitCountEffects,
    applyCriticalHitRollModifierEffects,
    collectCriticalHitRollModifierCommentsEffects,
    applyHeatForPenaltiesEffects,
    applyHeatTrackMaxEffects,
    applyShutdownThresholdEffects,
    applyMovementDisplayEffects,
    applyMovementInchesEffects,
    hasRegisteredASAbilityEffect,
    resolveCriticalHitRollResultEffects,
    resolveASAbilityEffects,
} from '../utils/as-ability-effect-engine.util';
import { isAerospace, isAerospaceMovementMode, isGroundMovementMode } from '../utils/as-common.util';
import {
    resolveAlphaStrikeTagEcmCapabilitySummary,
    type UnitTagEcmCapabilitySummary,
} from './unit-capability-summary.model';
import type { C3Component } from './c3-network.model';
import type { UnitConditionKey } from './unit-condition.model';
import { uuidv7 } from '../utils/uuid.util';
import {
    AS_MOVEMENT_MODE_DEFINITIONS, asAirMovementType, asUnitStatusDefinition, canEndMovementAirborne, isASFlightToken,
    type ASMovementOption, type ASMovementTokenMode, type ASUnitStatusId,
} from './as-turn-markers.model';

/** Represents either a standard ability (by ID) or a custom ability (object) */
export type AbilitySelection = string | ASCustomPilotAbility;


export class ASForceUnit implements ForceUnit {
    protected readonly unit: UnitSummary;
    protected readonly state: ASForceUnitState;
    protected readonly abilityLookup: AsAbilityLookupService;
    private readonly _forceRef = signal<ASForce>(null!);

    id = uuidv7();
    updatedTs = 0;
    disabledSaving = false;

    get force(): ASForce { return this._forceRef(); }
    set force(value: ASForce) { this._forceRef.set(value); }

    readonly readOnly = computed(() => this.force.readOnly());
    readonly pilot = computed(() => this.force.getAssignedPerson(this.id, 'pilot'));
    readonly commander = computed(() => this.pilot()?.commander === true);
    private readonly _formationAbilities = signal<string[]>([]);

    readonly alias = computed(() => this.pilot()?.name);
    readonly pilotSkill = computed(() => this.pilot()?.gunnery ?? 4);
    readonly manualPilotAbilities = computed<readonly AbilitySelection[]>(() => this.pilot()?.abilities ?? []);
    readonly formationAbilities = this._formationAbilities.asReadonly();
    readonly pilotAbilities = computed<AbilitySelection[]>(() => {
        const manualAbilities = this.manualPilotAbilities();
        const mergedAbilities: AbilitySelection[] = [...manualAbilities];
        const seenAbilityIds = new Set(
            manualAbilities
                .filter((ability): ability is string => typeof ability === 'string')
        );

        for (const abilityId of this._formationAbilities()) {
            if (seenAbilityIds.has(abilityId)) {
                continue;
            }
            mergedAbilities.push(abilityId);
            seenAbilityIds.add(abilityId);
        }

        return mergedAbilities;
    });

    constructor(unit: UnitSummary,
        force: ASForce,
        injector: Injector
    ) {
        this.unit = unit;
        this.force = force;
        this.state = new ASForceUnitState(this);
        this.resetStatuses();
        this.abilityLookup = injector.get(AsAbilityLookupService);
    }

    getDisplayName(): string {
        return `${this.unit.chassis} ${this.unit.model}`.trim();
    }

    get modified(): boolean {
        return this.state.modified();
    }

    setModified(): void {
        if (this.disabledSaving) return;
        this.state.modified.set(true);
        this.updatedTs = Date.now();
        this.force.emitChanged();
    }

    get destroyed(): boolean {
        return this.state.destroyed();
    }

    getConditions(): ReadonlyMap<UnitConditionKey, ConditionData | undefined> {
        if (!this.crewVacant()) return this.state.conditions();
        return new Map([...this.state.conditions(), ['abandoned', undefined], ['immobile', undefined]]);
    }

    isC3EndpointOperational(_componentIndex: number, _component?: C3Component): boolean {
        return !this.destroyed && !this.crewVacant();
    }

    isC3Jammed(): boolean {
        return false;
    }

    get c3Position() {
        return this.state.c3Position;
    }

    [applyForceUnitOwnerC3Position](pos: { x: number; y: number } | null): void {
        this.state.c3Position.set(pos === null ? null : { x: pos.x, y: pos.y });
    }

    setFormationCommander(value: boolean, markModified = true): void {
        if (this.commander() === value) return;
        if (!this.force.updatePilotProfile(this, { commander: value ? true : undefined })) return;
        if (markModified) this.setModified();
    }

    getSummary(): UnitSummary {
        return this.unit;
    }

    getFormationSummary(): UnitSummary {
        return this.unit;
    }

    getC3Specials(): readonly string[] {
        return this.unit.as.specials ?? [];
    }

    getC3Presentation() {
        return Object.freeze({
            chassis: this.unit.chassis,
            model: this.unit.model,
            icon: this.unit.icon,
            tons: this.unit.tons,
            walk: this.unit.walk,
        });
    }

    getTagEcmCapabilitySummary(): UnitTagEcmCapabilitySummary {
        return resolveAlphaStrikeTagEcmCapabilitySummary(this.getSummary().as.specials);
    }

    getGroup(): UnitGroup<ForceUnit> | null {
        return this.force.groups().find(group => group.units().some(unit => unit === this)) ?? null;
    }
    
    public getBaseBv = computed<number>(() => {
        return this.unit.as.PV;
    });

    public getPreSkillBv = computed<number>(() => this.getBaseBv());

    getBv = computed<number>(() => {
        const adjustedPv = this.adjustedPv();
        if (adjustedPv !== null) {
            return adjustedPv;
        }
        return this.getBaseBv();
    })

    public adjustedPv = computed<number>(() => {
        if (this.crewVacant()) return 0;
        return adjustPointValueForSkill(
            this.getBaseBv(),
            this.pilotSkill()
        );
    });

    public readonly crewVacant = computed(() => this.force.getUnitCrewPolicy(this.id).kind !== 'none' && !this.pilot());

    getHeat = computed<number>(() => {
        return this.state.heat();
    });

    /**
     * Get preview heat including pending changes.
     */
    previewHeat = computed<number>(() => {
        return Math.max(0, this.state.heat() + this.state.pendingHeat());
    });

    setHeat(heat: number): void {
        this.state.heat.set(heat);
        this.setModified();
    }

    // ===== State Access Methods =====

    /**
     * Get the unit's state for direct access.
     */
    getState(): ASForceUnitState {
        return this.state;
    }

    /**
     * Check if there are uncommitted changes.
     */
    isDirty = computed<boolean>(() => {
        return this.state.isDirty();
    });

    /**
     * Get the remaining armor (max - effective damage).
     */
    remainingArmor = computed<number>(() => {
        return Math.max(0, this.unit.as.Arm - (this.state.armor() + this.state.pendingArmor()));
    });

    /**
     * Get the remaining internal structure (max - effective damage).
     */
    remainingInternal = computed<number>(() => {
        return Math.max(0, this.unit.as.Str - (this.state.internal() + this.state.pendingInternal()));
    });

    /**
     * Check if unit is destroyed.
     * Destroyed when:
     * a) Internal structure is fully damaged
     * b) Engine gets 2nd hit (3rd for vessels)
     * c) Crew gets more than 1 hit
     * d) Thrust reaches 0 (for units with Th)
     */
    isDestroyed = computed<boolean>(() => {
        // Check if internal is fully damaged
        const maxInternal = this.unit.as.Str;
        if (this.state.internal() >= maxInternal) return true;
        
        // Check engine hits
        const engineHits = this.state.getCommittedCritHits('engine');
        const engineDestroyThreshold = this.isVessel() ? 3 : 2;
        if (engineHits >= engineDestroyThreshold) return true;
        
        const crewHits = this.state.getCommittedCritHits('crew');
        if (crewHits > 1) return true;
        
        return false;
    });

    /**
     * Get pending crit change for a given key.
     */
    getPendingCritChange(key: string): number {
        return this.state.getPendingCritChange(key);
    }

    /**
     * Get committed crit hits for a given key.
     */
    getCommittedCritHits(key: string): number {
        return this.state.getCommittedCritHits(key);
    }

    private baseHeatForMode(mode: ASAbilityEffectMode): number {
        if (mode === 'previewNoHeat') {
            return 0;
        }
        if (mode === 'preview') {
            return this.state.heat() + this.state.pendingHeat();
        }
        return this.state.heat();
    }

    private activeAbilityEffectRefs(): ASAbilityEffectRef[] {
        const refs: ASAbilityEffectRef[] = [];

        for (const ability of this.manualPilotAbilities()) {
            if (typeof ability === 'string') {
                refs.push({ source: 'pilot', id: ability });
            }
        }

        for (const abilityId of this._formationAbilities()) {
            const pilotRef: ASAbilityEffectRef = { source: 'pilot', id: abilityId };
            if (hasRegisteredASAbilityEffect(pilotRef)) {
                refs.push(pilotRef);
            }

            const commandRef: ASAbilityEffectRef = { source: 'command', id: abilityId };
            if (hasRegisteredASAbilityEffect(commandRef)) {
                refs.push(commandRef);
            }
        }

        for (const special of this.unit.as.specials ?? []) {
            const tag = this.normalizeSpecialEffectId(special);
            const specialRef: ASAbilityEffectRef = { source: 'special', id: tag };
            if (hasRegisteredASAbilityEffect(specialRef)) {
                refs.push(specialRef);
            }
        }

        return refs;
    }

    private normalizeSpecialEffectId(special: string): string {
        return special.trim().replace(/\(.+$/, '').toUpperCase();
    }

    private abilityEffectContext(mode: ASAbilityEffectMode): ASAbilityEffectContext {
        return {
            mode,
            unit: this.unit,
            abilityRefs: this.activeAbilityEffectRefs(),
        };
    }

    private activeAbilityEffects(mode: ASAbilityEffectMode) {
        return resolveASAbilityEffects(this.abilityEffectContext(mode).abilityRefs);
    }

    effectiveHeatForPenalties(mode: ASAbilityEffectMode = 'committed'): number {
        const baseHeat = this.baseHeatForMode(mode);
        const context = this.abilityEffectContext(mode);
        return Math.max(0, applyHeatForPenaltiesEffects(this.activeAbilityEffects(mode), baseHeat, context));
    }

    shutdownHeatThreshold(mode: ASAbilityEffectMode = 'committed'): number {
        const context = this.abilityEffectContext(mode);
        return Math.max(1, applyShutdownThresholdEffects(this.activeAbilityEffects(mode), 4, context));
    }

    heatTrackLevels(mode: ASAbilityEffectMode = 'committed'): number[] {
        const context = this.abilityEffectContext(mode);
        const maxHeatLevel = Math.max(0, applyHeatTrackMaxEffects(this.activeAbilityEffects(mode), 3, context));
        return Array.from({ length: maxHeatLevel + 1 }, (_, index) => index);
    }

    heatToHitModifier(mode: ASAbilityEffectMode = 'committed'): number {
        return Math.max(0, this.effectiveHeatForPenalties(mode));
    }

    private effectiveCritHits(key: string, hits: number, mode: ASAbilityEffectMode): number {
        const context = this.abilityEffectContext(mode);
        return Math.max(0, applyCriticalHitCountEffects(this.activeAbilityEffects(mode), hits, { ...context, key }));
    }

    criticalHitRollModifier(
        key: string,
        baseModifier: number = 0,
        mode: ASAbilityEffectMode = 'committed',
    ): number {
        const context = this.abilityEffectContext(mode);
        return applyCriticalHitRollModifierEffects(this.activeAbilityEffects(mode), baseModifier, { ...context, key });
    }

    criticalHitRollModifierComments(
        key: string,
        baseModifier: number = 0,
        mode: ASAbilityEffectMode = 'committed',
    ): ASAbilityRollModifierComment[] {
        const context = this.abilityEffectContext(mode);
        return collectCriticalHitRollModifierCommentsEffects(this.activeAbilityEffects(mode), baseModifier, { ...context, key });
    }

    criticalHitRollResolution(
        key: string,
        roll: number,
        mode: ASAbilityEffectMode = 'committed',
    ): ASAbilityCriticalHitRollResolution | undefined {
        const context = this.abilityEffectContext(mode);
        return resolveCriticalHitRollResultEffects(this.activeAbilityEffects(mode), { ...context, key, roll });
    }

    movementDisplayValue(
        movementMode: string,
        baseInches: number,
        displayKind: 'movement' | 'sprint' = 'movement',
        mode: ASAbilityEffectMode = 'committed',
    ): ASMovementDisplayValue {
        const context = this.abilityEffectContext(mode);
        return applyMovementDisplayEffects(
            this.activeAbilityEffects(mode),
            { baseInches },
            {
                ...context,
                movementMode,
                displayKind,
                isAerospace: this.isAerospace(),
                isVehicle: this.isVehicle(),
                isImmobilized: this.isImmobilized(),
            },
        );
    }

    /**
     * Set pending heat delta.
     * @param delta Heat delta from committed heat (can be negative to reduce pending)
     */
    setPendingHeat(delta: number): void {
        this.state.pendingHeat.set(delta);
        this.setModified();
    }

    /**
     * Set pending damage (will be distributed to armor first, then internal).
     */
    setPendingDamage(totalDamage: number): void {
        this.state.setPendingDamage(totalDamage);
        this.setModified();
    }

    /**
     * Set pending armor damage directly.
     * @param damage Armor damage delta (positive = damage, negative = heal)
     */
    setPendingArmorDamage(damage: number): void {
        const maxArmor = this.unit.as.Arm;
        const committed = this.state.armor();
        // Clamp to valid range: can't heal more than committed, can't damage beyond max
        const clamped = Math.max(-committed, Math.min(maxArmor - committed, damage));
        this.state.pendingArmor.set(clamped);
        this.setModified();
    }

    /**
     * Set pending structure damage directly.
     * @param damage Structure damage delta (positive = damage, negative = heal)
     */
    setPendingStructureDamage(damage: number): void {
        const maxInternal = this.unit.as.Str;
        const committed = this.state.internal();
        // Clamp to valid range: can't heal more than committed, can't damage beyond max
        const clamped = Math.max(-committed, Math.min(maxInternal - committed, damage));
        this.state.pendingInternal.set(clamped);
        this.setModified();
    }

    /**
     * Commit all pending changes.
     */
    commitPending(): void {
        this.state.commit();
        
        // Update destroyed signal based on computed destruction state
        this.state.destroyed.set(this.isDestroyed());
        
        this.setModified();
    }

    /**
     * Discard all pending changes.
     */
    discardPending(): void {
        this.state.discardPending();
        this.setModified();
    }

    setMovement(mode: ASMovementTokenMode | null): void {
        if (isASFlightToken(mode)) {
            this.state.setStatus('airborne', mode === 'airborne');
            this.state.movement.set('activated');
        } else {
            const airType = this.airMovementType();
            if (mode === 'hover' || mode === 'liftoff') {
                this.state.setStatus('airborne', true);
            } else if (mode && airType && this.state.statuses().has('airborne') && !canEndMovementAirborne(airType, mode, this.effectiveMovement()[airType])) {
                this.state.setStatus('airborne', false);
            }
            this.state.movement.set(mode);
        }
        this.setModified();
    }

    setStatus(id: ASUnitStatusId, active: boolean): void {
        if (id === 'airmech-mode' || id === 'fighter-mode') {
            this.state.setStatus(id === 'airmech-mode' ? 'fighter-mode' : 'airmech-mode', false);
            this.state.setStatus('airborne', active);
            this.state.movement.set(null);
        }
        if (id === 'vehicle-mode') this.state.movement.set(null);
        if (id === 'airborne' && active) {
            const airType = this.airMovementType();
            const mode = this.state.movement();
            if (airType && mode && mode !== 'activated' && !canEndMovementAirborne(airType, mode, this.effectiveMovement()[airType])) this.state.movement.set(null);
        } else if (id === 'airborne' && ['hover', 'liftoff'].includes(this.state.movement() ?? '')) {
            this.state.movement.set(null);
        }
        this.state.setStatus(id, active);
        this.setModified();
    }

    /** Atmospheric aerospace units and units whose primary movement is VTOL or WiGE start airborne. */
    private resetStatuses(): void {
        const airType = asAirMovementType(this.unit.as);
        this.state.statuses.set(new Map());
        if (airType && this.unit.as.MVm[airType] > 0 && (this.isAerospace() || airType === this.unit.as.MVp)) this.state.setStatus('airborne', true);
    }

    /** Whether ending the turn does anything for this unit. */
    needsEndTurn = computed<boolean>(() => this.state.isDirty() || this.state.hasTurnMarkers() || this.isShutdown());

    /**
     * End Phase: a unit that began it shut down from heat restarts with no heat (Cooling Down, step 4, p. 53), pending
     * changes take effect, the movement mode is cleared and timed statuses run down.
     */
    endTurn(): void {
        if (this.isShutdown()) {
            this.state.heat.set(0);
            this.state.pendingHeat.set(0);
        }
        this.state.clearTurnMarkers();
        this.commitPending();
    }

    repairAll(): void {
        this.state.destroyed.set(false);
        this.state.setConditions([]);
        this.state.armor.set(0);
        this.state.internal.set(0);
        this.state.heat.set(0);
        this.state.crits.set([]);
        this.state.pendingArmor.set(0);
        this.state.pendingInternal.set(0);
        this.state.pendingHeat.set(0);
        this.state.pendingCrits.set([]);
        // Reset consumable and exhausted abilities
        this.state.consumedAbilities.set({});
        this.state.pendingConsumed.set({});
        this.state.exhaustedAbilities.set(new Set());
        this.state.pendingExhausted.set(new Set());
        this.state.pendingRestored.set(new Set());
        this.state.movement.set(null);
        this.resetStatuses();
        this.setModified();
    }

    /**
     * Set pending critical hits by delta.
     * Positive delta = add damage, negative delta = heal.
     */
    setPendingCritHits(key: string, delta: number): void {
        this.state.setPendingCritHits(key, delta);
        this.setModified();
    }

    /**
     * Set pending consumed delta for an ability.
     * Positive delta = consume more, negative delta = restore.
     */
    setPendingConsumedDelta(abilityKey: string, delta: number): void {
        this.state.setPendingConsumedDelta(abilityKey, delta);
        this.setModified();
    }

    /**
     * Set an ability as pending exhausted.
     */
    setPendingExhaust(abilityKey: string): void {
        this.state.setPendingExhaust(abilityKey);
        this.setModified();
    }

    /**
     * Set an ability as pending restored from exhausted.
     */
    setPendingRestore(abilityKey: string): void {
        this.state.setPendingRestore(abilityKey);
        this.setModified();
    }

    setPilotName(name: string | undefined): void {
        if (this.force.updatePilotProfile(this, { name })) this.setModified();
    }

    setPilotSkill(skill: number): void {
        if (this.force.updatePilotProfile(this, { gunnery: skill })) this.setModified();
    }

    setPilotAbilities(abilities: AbilitySelection[]): void {
        if (this.force.updatePilotProfile(this, { abilities })) this.setModified();
    }

    setFormationAbilities(abilities: string[], markModified: boolean = true): void {
        const normalizedAbilities = [...new Set(abilities.filter((abilityId) => typeof abilityId === 'string' && abilityId.length > 0))];
        const currentAbilities = this._formationAbilities();
        if (normalizedAbilities.length === currentAbilities.length
            && normalizedAbilities.every((abilityId, index) => abilityId === currentAbilities[index])) {
            return;
        }

        this._formationAbilities.set(normalizedAbilities);
        if (markModified) {
            this.setModified();
        }
    }

    public getPilotSkill = computed<number>(() => {
        return this.pilotSkill();
    });

    public getPilotStats = computed<number>(() => {
        return this.pilotSkill();
    });

    public update(data: ASSerializedUnit) {
        if (data.updatedTs !== undefined) {
            this.updatedTs = data.updatedTs;
        }
        this._formationAbilities.set([...(data.formationAbilities ?? [])]);
        // Update state (includes pending)
        if (data.state) {
            this.state.update(data.state);
        }
    }

    public serialize(): ASSerializedUnit {
        // Build consumed map with [committed, pending] format
        const consumed: Record<string, [number, number]> = {};
        for (const [key, value] of Object.entries(this.state.consumedAbilities())) {
            const pending = this.state.pendingConsumed()[key] ?? 0;
            consumed[key] = [value, pending];
        }
        // Add pending-only entries
        for (const [key, value] of Object.entries(this.state.pendingConsumed())) {
            if (!consumed[key]) {
                consumed[key] = [0, value];
            }
        }
        
        const heat: [number, number] = [this.state.heat(), this.state.pendingHeat()];
        const armor: [number, number] = [this.state.armor(), this.state.pendingArmor()];
        const internal: [number, number] = [this.state.internal(), this.state.pendingInternal()];
        const crits = this.state.crits().map(({ key, timestamp }): [string, number] => [key, timestamp]);
        const pendingCrits = this.state.pendingCrits()
            .map(({ key, timestamp }): [string, number] => [key, timestamp]);
        const hasExhausted = this.state.exhaustedAbilities().size > 0
            || this.state.pendingExhausted().size > 0
            || this.state.pendingRestored().size > 0;
        const conditions = this.state.conditionsForSerialization();
        const state: ASSerializedState = {
            ...(this.state.modified() ? { modified: true } : {}),
            ...(this.state.destroyed() ? { destroyed: true } : {}),
            ...(conditions === undefined ? {} : { conditions }),
            ...(this.state.c3Position() === null ? {} : { c3Position: this.state.c3Position()! }),
            ...(heat[0] === 0 && heat[1] === 0 ? {} : { heat }),
            ...(armor[0] === 0 && armor[1] === 0 ? {} : { armor }),
            ...(internal[0] === 0 && internal[1] === 0 ? {} : { internal }),
            ...(crits.length === 0 ? {} : { crits }),
            ...(pendingCrits.length === 0 ? {} : { pCrits: pendingCrits }),
            ...(Object.keys(consumed).length === 0 ? {} : { consumed }),
            ...(hasExhausted
                ? { exhausted: [
                    [...this.state.exhaustedAbilities()],
                    [...this.state.pendingExhausted()],
                    [...this.state.pendingRestored()],
                ] as [string[], string[], string[]] }
                : {}),
            ...(this.state.movement() === null ? {} : { move: this.state.movement()! }),
            ...(this.state.statuses().size === 0 ? {} : { statuses: [...this.state.statuses()] }),
        };
        const formationAbilities = this._formationAbilities();
        const hashCanary = this.getSummary().sourceHashCanary;
        return {
            id: this.id,
            uuid: this.getSummary().uuid,
            ...(hashCanary === undefined ? {} : { sourceHashCanary: hashCanary }),
            ...(Object.keys(state).length === 0 ? {} : { state }),
            ...(this.updatedTs === 0 ? {} : { updatedTs: this.updatedTs }),
            ...(formationAbilities.length === 0 ? {} : { formationAbilities: [...formationAbilities] }),
        };
    }

    /** Materializes a row already sanitized by ASForce's force-record boundary. */
    public static deserialize(
        data: ASSerializedUnit,
        force: ASForce,
        unit: UnitSummary,
        injector: Injector
    ): ASForceUnit {
        if (unit.uuid !== data.uuid) {
            throw new Error('Serialized Alpha Strike unit does not match its catalog summary');
        }
        const fu = new ASForceUnit(unit, force, injector);
        fu.id = data.id;
        
        fu._formationAbilities.set([...(data.formationAbilities ?? [])]);
        if (data.updatedTs !== undefined) {
            fu.updatedTs = data.updatedTs;
        }
        if (data.state !== undefined) fu.state.update(data.state);
        return fu;
    }

    isVessel = computed<boolean>(() => {
        const type = this.unit.as.TP;
        return type === 'DA' || type === 'DS' || type === 'SC' || type === 'WS' || type === 'SS' || type === 'JS';
    });

    isAerospace = computed<boolean>(() => {
        const type = this.unit.as.TP;
        const movements = this.unit.as.MVm;
        return isAerospace(type, movements);
    });

    readonly usesAerospaceMovement = computed(() => this.isAerospace() || this.state.statuses().has('fighter-mode'));

    private movementInCurrentForm(movement: Record<string, number>): Record<string, number> {
        const statuses = this.state.statuses();
        if ('g' in movement && !statuses.has('airborne')) movement = { ...movement, g: Math.min(2, movement['g']) };
        if (this.unit.as.TP !== 'BM' || (!('a' in movement) && !statuses.has('vehicle-mode'))) return movement;
        const flight = this.airMovementType();
        return Object.fromEntries(Object.entries(movement).filter(([mode]) => flight ? mode === flight
            : mode !== 'a' && mode !== 'g' && (mode !== 'j' || !statuses.has('vehicle-mode'))));
    }

    readonly currentMovement = computed(() => this.movementInCurrentForm(this.effectiveMovement()));

    isVehicle = computed<boolean>(() => {
        const type = this.unit.as.TP;
        return type === 'CV' || type === 'SV';
    });

    // ===== Movement & TMM Calculations =====

    /**
     * Core movement calculation logic.
     * @param heat Heat level to apply
     * @param mpHits MP critical hits count (for non-vehicles)
     * @param orderedCrits Ordered crits array (for vehicles)
     */
    public calculateMovement(
        heat: number,
        mpHits: number,
        orderedCrits: { key: string; timestamp: number }[],
        effectMode: ASAbilityEffectMode = 'committed',
        isShutdown: boolean = false,
    ): { [mode: string]: number } {
        const mvm = this.unit.as.MVm;
        if (!mvm) return {};

        const entries = Object.entries(mvm);
        if (entries.length === 0) return {};

        // Normalize: ensure ground movement ('') exists when only jump is present
        if (mvm[''] === undefined && mvm['j'] !== undefined) {
            if (this.unit.as.TP === 'BM' || (entries.length === 1 && entries[0][0] === 'j')) {
                entries.unshift(['', mvm['j']]);
            }
        }

        // Build result with '' first if present
        const result: { [mode: string]: number } = {};
        let baseGroundMovementValue: number | undefined;
        const crewVacant = this.crewVacant();

        for (const [mode, inches] of entries) {
            if (crewVacant) {
                if (mode === '') baseGroundMovementValue = 0;
                else result[mode] = 0;
                continue;
            }

            const baseMove = mode === 'qw' && this.state.statuses().has('vehicle-mode') ? inches + 2 : inches;
            let reducedInches: number;
            if (this.isAerospace()) {
                reducedInches = this.applyAerospaceThrustReductionWithCrits(inches, orderedCrits);
            } else if (this.isVehicle()) {
                reducedInches = this.applyVehicleMotiveReductionWithCrits(inches, orderedCrits);
            } else {
                reducedInches = this.applyMpHitsReduction(baseMove, mpHits);
            }
            
            const groundUnitMove = !this.isAerospace() && !isAerospaceMovementMode(mode);
            if (groundUnitMove && isShutdown) {
                reducedInches = 0;
            } else {
                if (groundUnitMove && isGroundMovementMode(mode)) {
                    // Apply heat reduction only to ground movement
                    reducedInches -= heat * 2;
                }

                reducedInches = applyMovementInchesEffects(
                    this.activeAbilityEffects(effectMode),
                    reducedInches,
                    {
                        ...this.abilityEffectContext(effectMode),
                        movementMode: mode,
                        heat,
                        isAerospace: this.isAerospace(),
                        isVehicle: this.isVehicle(),
                        isImmobilized: false,
                    },
                );
            }

            reducedInches = Math.max(0, reducedInches);

            if (mode === '') {
                baseGroundMovementValue = reducedInches;
            } else {
                result[mode] = reducedInches;
            }
        }

        // Insert ground value first if present
        if (baseGroundMovementValue !== undefined) {
            return { '': baseGroundMovementValue, ...result };
        }

        return result;
    }

    /**
     * Get effective movement values in inches after applying committed crits and heat.
     */
    effectiveMovement = computed<{ [mode: string]: number }>(() => {
        return this.calculateMovement(
            this.effectiveHeatForPenalties('committed'),
            this.effectiveCritHits('mp', this.state.getCommittedCritHits('mp'), 'committed'),
            this.state.getCommittedCritsOrdered(),
            'committed',
            this.isShutdown()
        );
    });

    /**
     * Get preview movement values including pending changes.
     */
    previewMovement = computed<{ [mode: string]: number }>(() => {
        return this.calculateMovement(
            this.effectiveHeatForPenalties('preview'),
            this.effectiveCritHits('mp', this.state.getPreviewCritHits('mp'), 'preview'),
            this.state.getPreviewCritsOrdered(),
            'preview',
            this.previewShutdown()
        );
    });

    /**
     * Get preview movement values including pending changes but ignoring heat effects.
     */
    previewMovementNoHeat = computed<{ [mode: string]: number }>(() => {
        return this.calculateMovement(
            0,
            this.effectiveCritHits('mp', this.state.getPreviewCritHits('mp'), 'previewNoHeat'),
            this.state.getPreviewCritsOrdered(),
            'previewNoHeat',
            false
        );
    });

    isShutdown = computed<boolean>(() => {
        const heat = this.getState().heat();
        return heat >= this.shutdownHeatThreshold('committed');
    });

    /**
     * Preview shutdown state including pending heat.
     */
    previewShutdown = computed<boolean>(() => {
        const heat = this.getState().heat() + this.getState().pendingHeat();
        return heat >= this.shutdownHeatThreshold('preview');
    });

    /**
     * Check if unit is immobilized (all movement values are 0 or shutdown).
     */
    isImmobilized = computed<boolean>(() => {
        if (this.isShutdown()) {
            return true;
        }
        const movement = this.currentMovement();
        const entries = Object.entries(movement);
        if (entries.length === 0) return false;

        return entries.every(([, inches]) => inches <= 0);
    });

    /**
     * Preview immobilized state including pending changes.
     */
    previewImmobilized = computed<boolean>(() => {
        if (this.previewShutdown()) {
            return true;
        }
        const movement = this.movementInCurrentForm(this.previewMovement());
        const entries = Object.entries(movement);
        if (entries.length === 0) return false;

        return entries.every(([, inches]) => inches <= 0);
    });

    /**
     * Core TMM calculation logic.
     * @param isImmobilized Whether the unit is immobilized
     * @param heat Heat level for TMM penalty
     * @param mpHits MP critical hits count (for non-vehicles)
     * @param orderedCrits Ordered crits array (for vehicles)
     */
    private calculateTmm(
        movement: Readonly<Record<string, number>>,
        isImmobilized: boolean,
        heat: number,
        mpHits: number,
        orderedCrits: { key: string; timestamp: number }[]
    ): { [mode: string]: number } {
        // Immobilized units have TMM of -4
        if (isImmobilized) {
            return { '': -4 };
        }

        const stats = this.unit.as;
        if (stats.TMM == null || this.isAerospace()) return {};
        const base = this.isVehicle()
            ? stats.TMM - this.calculateVehicleTmmPenaltyWithCrits(orderedCrits)
            : this.applyMpHitsTmmReduction(stats.TMM, mpHits);
        const halves = this.isVehicle()
            ? orderedCrits.filter(crit => crit.key === 'motive2' || crit.key === 'engine').length
            : mpHits;
        const rating = (prefix: string, loss: number) => {
            const special = stats.specials?.find(entry => entry.startsWith(prefix));
            return special ? Math.max(0, Number(special.slice(prefix.length)) - loss) : 0;
        };
        const values: Record<string, number> = {};
        for (const mode of Object.keys(movement)) {
            if (isAerospaceMovementMode(mode)) continue;
            let value = Math.max(0, base - (mode !== 'j' && heat >= 2 ? 1 : 0));
            if (mode === 'j') value += rating('JMPS', halves) - rating('JMPW', 0);
            if (mode === 's') value += rating('SUBS', halves) - rating('SUBW', halves);
            if (mode === '' || value !== values['']) values[mode] = value;
        }
        return values;
    }

    /**
     * Get effective TMM values after applying committed crits and heat.
     * Returns { [mode: string]: number }
     * Modes with the same TMM are merged (e.g., if ground and jump have same TMM, only '' is returned).
     */
    effectiveTmm = computed<{ [mode: string]: number }>(() => {
        return this.calculateTmm(
            this.currentMovement(),
            this.isImmobilized(),
            this.effectiveHeatForPenalties('committed'),
            this.effectiveCritHits('mp', this.state.getCommittedCritHits('mp'), 'committed'),
            this.state.getCommittedCritsOrdered()
        );
    });

    /**
     * Get preview TMM values including pending changes.
     */
    previewTmm = computed<{ [mode: string]: number }>(() => {
        return this.calculateTmm(
            this.movementInCurrentForm(this.previewMovement()),
            this.previewImmobilized(),
            this.effectiveHeatForPenalties('preview'),
            this.effectiveCritHits('mp', this.state.getPreviewCritHits('mp'), 'preview'),
            this.state.getPreviewCritsOrdered()
        );
    });

    /**
     * A ground unit that is shut down or has no Move left is immobile and gets no movement this turn (p. 32).
     * Aerospace units are left out: they get no target movement modifier in flight (p. 187).
     */
    private readonly immobileThisTurn = computed<boolean>(() => !this.usesAerospaceMovement()
        && (this.isImmobilized() || [...this.state.statuses().keys()].some(id => asUnitStatusDefinition(id).immobile)));

    private movementOption(mode: ASMovementTokenMode, tmm: number | null): ASMovementOption {
        // Infantry always has a +0 attacker movement modifier (p. 42); sprinting still rules out attacking.
        const infantry = this.unit.as.TP === 'CI' || this.unit.as.TP === 'BA';
        const gliding = this.unit.as.specials?.includes('GLD') && (mode === 'ground' || mode === 'minimum' || mode === 'liftoff' || mode === 'land');
        const attackMode = gliding ? 'jump' : mode;
        const attack = attackMode === 'jump' && this.pilotAbilities().includes('jumping_jack')
            ? 1 : AS_MOVEMENT_MODE_DEFINITIONS[attackMode].attackModifier;
        return { mode, tmm, attack: infantry && attack !== null ? 0 : attack };
    }

    private readonly airMovementType = computed(() => asAirMovementType(this.unit.as, this.state.statuses()));

    readonly groundMovementMode = computed(() => {
        if (this.usesAerospaceMovement()) return undefined;
        const air = this.airMovementType();
        if (air && this.state.statuses().has('airborne')) return air;
        return Object.keys(this.currentMovement()).find(mode => mode !== 'v' && isGroundMovementMode(mode));
    });

    private aerospaceMovementOptions(hull: 'a' | 'i' | 'p'): ASMovementOption[] {
        const type = this.unit.as.TP;
        const dropShip = type === 'DA' || type === 'DS';
        const groundedAttack = dropShip ? -1 : 0;
        const aloft = this.state.statuses().has('airborne');
        const thrust = this.isShutdown() ? 0 : this.effectiveMovement()[hull] ?? 0;
        const options: ASMovementOption[] = [];
        if (aloft) {
            options.push({ mode: 'airborne', tmm: null, airborneModifier: dropShip ? 0 : 2, attack: 0,
                ...(type === 'SC' ? { airToAirModifier: 1 } : {}) });
        }
        options.push({ mode: 'grounded', tmm: type === 'DS' ? -4 : 0, attack: type === 'DS' ? -2 : groundedAttack });
        if (!aloft && hull === 'a' && thrust > 0) {
            options.push({ mode: 'taxi', tmm: 0, attack: groundedAttack },
                { mode: 'standstill', tmm: 0, attack: groundedAttack - 1 });
        } else if (hull !== 'a' && aloft) {
            options.push(this.movementOption('hover', 0));
        }
        if ((!aloft || this.state.movement() === 'liftoff') && thrust >= (hull === 'i' ? 1 : 2)) {
            options.push(this.movementOption('liftoff', 0));
        }
        return options;
    }

    movementOptions = computed<ASMovementOption[]>(() => {
        const airType = this.airMovementType();
        if (airType === 'a' || airType === 'i' || airType === 'p') return this.aerospaceMovementOptions(airType);
        if (this.isAerospace()) return [this.movementOption('activated', null)];
        if (this.immobileThisTurn()) return [];
        const movement = this.currentMovement();
        const statuses = this.state.statuses();
        const airMech = statuses.has('airmech-mode');
        const aloft = statuses.has('airborne');
        const tmm = this.effectiveTmm();
        const groundMode = this.groundMovementMode();
        const option = (mode: ASMovementTokenMode, value: number): ASMovementOption => {
            for (const status of statuses.keys()) value = asUnitStatusDefinition(status).tmm?.(value) ?? value;
            const result = this.movementOption(mode, value);
            if (airMech) return { ...result, airborneModifier: 1, attack: result.attack === null ? null : result.attack + 2 };
            if (aloft && airType && mode !== 'standstill' && mode !== 'liftoff' && canEndMovementAirborne(airType, mode, movement[airType])) {
                return { ...result, airborneModifier: 1 };
            }
            return result;
        };
        const options = [option('standstill', 0)];
        if (groundMode !== undefined || movement['j'] > 0) options.push(option('minimum', 0));
        const groundTmm = groundMode !== undefined && movement[groundMode] > 0 ? tmm[groundMode] ?? tmm[''] ?? 0 : undefined;
        if (groundTmm !== undefined) options.push(option('ground', groundTmm));
        if (movement['j'] > 0) {
            options.push(option('jump', (tmm['j'] ?? tmm[''] ?? 0) + 1));
        }
        if (groundTmm !== undefined) options.push(option('sprint', groundTmm));
        if (movement['s'] > 0 && groundMode !== 's') {
            const subTmm = tmm['s'] ?? tmm[''] ?? 0;
            options.push(option('submerge', subTmm), option('sub-sprint', subTmm));
        }
        if (airType && (aloft || this.state.movement() === 'land')) options.push(option('land', tmm[airType] ?? tmm[''] ?? 0));
        if (airType && (!aloft || this.state.movement() === 'liftoff') && this.effectiveMovement()[airType] >= (airType === 'g' ? 4 : 2)) {
            options.push(option('liftoff', tmm[airType] ?? tmm[''] ?? 0));
        }
        return options;
    });

    /** Flight status applies before activation and carries over to the next turn. */
    readonly flightMovement = computed(() => {
        const mode = this.state.statuses().has('airborne') ? 'airborne' : 'grounded';
        return this.movementOptions().find(option => option.mode === mode);
    });

    /**
     * The unit's movement mode this turn with its current modifiers: Immobile on its own when the unit cannot move,
     * otherwise the mode the player declared, or null when none is declared.
     */
    declaredMovement = computed<ASMovementOption | null>(() => {
        if (this.immobileThisTurn()) return this.movementOption('immobile', -4);
        const declaration = this.state.movement();
        if (declaration === null) return null;
        const mode = declaration === 'activated' ? this.flightMovement()?.mode ?? declaration : declaration;
        return this.movementOptions().find(option => option.mode === mode) ?? null;
    });

    /**
     * What the unit's own attacks take this turn from its declared movement mode and its statuses (p. 44), and what
     * keeps it from attacking at all: being shut down (pp. 53, 90) or sprinting (p. 38).
     */
    attackState = computed<{ modifier: number; blockedBy: string | null }>(() => {
        const statuses = [...this.state.statuses().keys()].map(asUnitStatusDefinition);
        const movement = this.declaredMovement() ?? this.flightMovement();
        const blockedBy = this.isShutdown() ? 'Shutdown'
            : statuses.find(status => status.attack === null)?.label
            ?? (movement?.attack === null ? AS_MOVEMENT_MODE_DEFINITIONS[movement.mode].label : null);
        const movementModifier = movement ? movement.attack ?? 0 : this.state.statuses().has('airmech-mode') ? 2 : 0;
        const modifier = movementModifier + statuses.reduce((sum, status) => sum + (status.attack ?? 0), 0);
        return { modifier, blockedBy };
    });

    /**
     * Applies MP hit reduction to movement.
     * Each hit halves movement (rounded down), but always reduces by at least 2".
     */
    private applyMpHitsReduction(inches: number, mpHits: number): number {
        let current = inches;
        for (let i = 0; i < mpHits && current > 0; i++) {
            const halved = Math.floor(current / 2);
            const reduction = Math.max(2, current - halved);
            current = Math.max(0, current - reduction);
        }
        return current;
    }

    /**
     * Applies MP critical hits to TMM. Each hit halves the current TMM, rounded
     * down, and minimum reduces by 1.
     */
    private applyMpHitsTmmReduction(tmm: number, mpHits: number): number {
        let current = tmm;
        for (let i = 0; i < mpHits && current > 0; i++) {
            const halved = Math.floor(current / 2);
            const reduction = Math.max(1, current - halved);
            current = Math.max(0, current - reduction);
        }
        return current;
    }

    /**
     * Apply vehicle motive critical hits to movement value with provided crits.
     */
    private applyVehicleMotiveReductionWithCrits(
        baseInches: number,
        orderedCrits: { key: string; timestamp: number }[]
    ): number {
        let current = baseInches;

        for (const crit of orderedCrits) {
            if (current <= 0) break;

            switch (crit.key) {
                case 'motive1':
                    current = Math.max(0, current - 2);
                    break;
                case 'engine':
                case 'motive2': {
                    let newCurrent = Math.floor(current / 2);
                    if (newCurrent > 0 && (current - newCurrent) < 2) {
                        newCurrent = Math.max(0, current - 2);
                    }
                    current = newCurrent;
                    break;
                }
                case 'motive3':
                    current = 0;
                    break;
            }
        }
        return current;
    }

    /**
     * Apply aerospace Thrust critical hits to movement value with provided crits.
     * 
     * Rules:
     * - Thruster Hit: -1 Thrust. Can only occur ONCE per unit; subsequent thruster crits are ignored.
     * - Engine Hit (Fighters/Fixed-Wing): 
     *   1st hit = half current thrust (round down, min 1 lost)
     *   2nd hit = thrust reduced to 0 (destroyed)
     * - Engine Hit (DropShips/Small Craft):
     *   1st hit = -25% of ORIGINAL thrust (round normally, min 1 lost)
     *   2nd hit = -50% of ORIGINAL thrust (round normally, min 1 lost)
     *   3rd hit = thrust reduced to 0 (destroyed)
     * 
     * Order matters: each crit is applied when it occurs, affecting subsequent calculations.
     */
    private applyAerospaceThrustReductionWithCrits(
        baseInches: number,
        orderedCrits: { key: string; timestamp: number }[]
    ): number {
        let current = baseInches;
        let engineHitCount = 0;
        let thrusterHitApplied = false;
        
        for (const crit of orderedCrits) {
            if (current <= 0) break;
            
            switch (crit.key) {
                case 'engine':
                    engineHitCount++;
                    if (this.isVessel()) {
                        // DropShips/Small Craft rules - percentages based on ORIGINAL thrust
                        if (engineHitCount === 1) {
                            // 1st hit: -25% of original THR (round normally, minimum 1 lost)
                            const reduction = Math.max(1, Math.round(baseInches * 0.25));
                            current = Math.max(0, current - reduction);
                        } else if (engineHitCount === 2) {
                            // 2nd hit: -50% of original THR (round normally, minimum 1 lost)
                            const reduction = Math.max(1, Math.round(baseInches * 0.50));
                            current = Math.max(0, current - reduction);
                        } else if (engineHitCount >= 3) {
                            // 3rd hit: THR = 0 (crash/destroyed)
                            current = 0;
                        }
                    } else {
                        // Aerospace Fighters/Conventional Fighters/Fixed-Wing Support Vehicles
                        if (engineHitCount === 1) {
                            // 1st hit: half current thrust (round down, minimum 1 lost)
                            const halfThrust = Math.floor(current / 2);
                            const reduction = Math.max(1, current - halfThrust);
                            current = Math.max(0, current - reduction);
                        } else if (engineHitCount >= 2) {
                            // 2nd hit: thrust = 0 (crash/destroyed)
                            current = 0;
                        }
                    }
                    break;
                case 'thruster':
                    // Thruster hit can only occur once; subsequent hits are "No Critical Hit"
                    if (!thrusterHitApplied) {
                        thrusterHitApplied = true;
                        current = Math.max(0, current - 1);
                    }
                    break;
            }
        }

        return current;
    }

    /**
     * Calculate total TMM penalty from vehicle motive critical hits with provided crits.
     */
    private calculateVehicleTmmPenaltyWithCrits(
        orderedCrits: { key: string; timestamp: number }[]
    ): number {
        const baseTmm = this.unit.as.TMM ?? 0;
        let currentTmm = baseTmm;

        for (const crit of orderedCrits) {
            switch (crit.key) {
                case 'motive1':
                    currentTmm = Math.max(0, currentTmm - 1);
                    break;
                case 'engine':
                case 'motive2': {
                    let newTmm = Math.floor(currentTmm / 2);
                    if (newTmm > 0 && newTmm >= currentTmm) {
                        newTmm = Math.max(0, currentTmm - 1);
                    }
                    currentTmm = newTmm;
                    break;
                }
            }
        }
        return baseTmm - currentTmm;
    }


    // ===== Damage Calculations =====

    /**
     * Core damage calculation logic.
     * @param base Base damage value
     * @param weaponHits Weapon critical hits count (for non-vehicles)
     * @param orderedCrits Ordered crits array (for vehicles)
     */
    private calculateDamage(
        base: string,
        weaponHits: number,
        orderedCrits: { key: string; timestamp: number }[]
    ): string {
        if (this.crewVacant()) return '0';
        if (this.isVehicle()) {
            return this.calculateVehicleDamageReductionWithCrits(base, orderedCrits);
        }
        return this.reduceDamageValue(base, weaponHits);
    }

    /**
     * Get effective Short range damage after applying committed crits.
     */
    effectiveDamageS = computed<string>(() => {
        const base = this.unit.as.dmg.dmgS;
        return this.calculateDamage(
            base,
            this.state.getCommittedCritHits('weapons'),
            this.state.getCommittedCritsOrdered()
        );
    });

    /**
     * Get effective Medium range damage after applying committed crits.
     */
    effectiveDamageM = computed<string>(() => {
        const base = this.unit.as.dmg.dmgM;
        return this.calculateDamage(
            base,
            this.state.getCommittedCritHits('weapons'),
            this.state.getCommittedCritsOrdered()
        );
    });

    /**
     * Get effective Long range damage after applying committed crits.
     */
    effectiveDamageL = computed<string>(() => {
        const base = this.unit.as.dmg.dmgL;
        return this.calculateDamage(
            base,
            this.state.getCommittedCritHits('weapons'),
            this.state.getCommittedCritsOrdered()
        );
    });

    /**
     * Get effective Extreme range damage after applying committed crits.
     */
    effectiveDamageE = computed<string>(() => {
        const base = this.unit.as.dmg.dmgE;
        return this.calculateDamage(
            base,
            this.state.getCommittedCritHits('weapons'),
            this.state.getCommittedCritsOrdered()
        );
    });

    /**
     * Get preview Short range damage including pending crits.
     */
    previewDamageS = computed<string>(() => {
        const base = this.unit.as.dmg.dmgS;
        return this.calculateDamage(
            base,
            this.state.getPreviewCritHits('weapons'),
            this.state.getPreviewCritsOrdered()
        );
    });

    /**
     * Get preview Medium range damage including pending crits.
     */
    previewDamageM = computed<string>(() => {
        const base = this.unit.as.dmg.dmgM;
        return this.calculateDamage(
            base,
            this.state.getPreviewCritHits('weapons'),
            this.state.getPreviewCritsOrdered()
        );
    });

    /**
     * Get preview Long range damage including pending crits.
     */
    previewDamageL = computed<string>(() => {
        const base = this.unit.as.dmg.dmgL;
        return this.calculateDamage(
            base,
            this.state.getPreviewCritHits('weapons'),
            this.state.getPreviewCritsOrdered()
        );
    });

    /**
     * Get preview Extreme range damage including pending crits.
     */
    previewDamageE = computed<string>(() => {
        const base = this.unit.as.dmg.dmgE;
        return this.calculateDamage(
            base,
            this.state.getPreviewCritHits('weapons'),
            this.state.getPreviewCritsOrdered()
        );
    });

    /**
     * Check if all effective damage values are at minimum (0 or '-').
     * Used to determine if a weapon critical hit would have any effect.
     */
    isAllDamageAtMinimum = computed<boolean>(() => {
        return this.isDamageAtMinimum(this.effectiveDamageS()) &&
               this.isDamageAtMinimum(this.effectiveDamageM()) &&
               this.isDamageAtMinimum(this.effectiveDamageL()) &&
               this.isDamageAtMinimum(this.effectiveDamageE());
    });

    /**
     * Check if all preview damage values are at minimum (0 or '-').
     */
    isAllPreviewDamageAtMinimum = computed<boolean>(() => {
        return this.isDamageAtMinimum(this.previewDamageS()) &&
               this.isDamageAtMinimum(this.previewDamageM()) &&
               this.isDamageAtMinimum(this.previewDamageL()) &&
               this.isDamageAtMinimum(this.previewDamageE());
    });

    /**
     * Check if a single damage value is at minimum (0 or '-').
     */
    private isDamageAtMinimum(value: string): boolean {
        return value === '0' || value === '-' || value === '';
    }

    /**
     * Vehicle damage reduction using ordered crits:
     *   - Engine hit: 50% of current damage value (floor, min 0)
     *   - Weapon hit: -1 per hit using position scale (1→0*→0)
     * Order matters - effects are applied sequentially.
     */
    private calculateVehicleDamageReductionWithCrits(
        base: string,
        orderedCrits: { key: string; timestamp: number }[]
    ): string {
        // Handle special cases
        if (base === '-' || base === '') return base;

        // Track as string to handle 0* properly
        let current = base;

        for (const crit of orderedCrits) {
            if (current === '0') break; // Already at minimum

            switch (crit.key) {
                case 'engine':
                    // Engine hit: 50% reduction (convert to number, reduce, convert back)
                    current = this.applyEngineHitToValue(current);
                    break;
                case 'weapons':
                    // Weapon hit: use position scale (1→0*→0)
                    current = this.reduceDamageValue(current, 1);
                    break;
            }
        }

        return current;
    }

    /**
     * Apply engine hit reduction (50%, floor) to a single damage value.
     * Handles 0* specially: 0* → 0
     */
    private applyEngineHitToValue(value: string): string {
        if (value === '0' || value === '-' || value === '') return value;
        if (value === '0*') return '0';
        
        const numericValue = parseInt(value, 10);
        if (isNaN(numericValue) || numericValue < 0) return value;
        
        const reduced = Math.floor(numericValue / 2);
        return reduced.toString();
    }

    /**
     * Reduce a single damage value by weapon hits.
     * Uses damage scale: 9 8 7 6 5 4 3 2 1 0* 0
     * Non-numeric values (like '-') are returned unchanged.
     */
    private reduceDamageValue(value: string, weaponHits: number): string {
        value = value.trim();
        
        // Handle special values
        if (value === '-' || value === '') return value;
        if (value === '0*') {
            // 0* is at position 1 in the scale (0=0, 1=0*)
            // After weaponHits reductions, if position <= 0, return '0'
            const newPosition = Math.max(0, 1 - weaponHits);
            return newPosition === 0 ? '0' : '0*';
        }
        if (value === '0') return '0'; // Already at minimum
        
        // Parse numeric value
        const numericValue = parseInt(value, 10);
        if (isNaN(numericValue) || numericValue < 0) {
            // Non-numeric, return as-is
            return value;
        }
        
        // Position in sequence: value + 1 (so 1 -> position 2, 9 -> position 10)
        const position = numericValue + 1;
        const newPosition = Math.max(0, position - weaponHits);
        
        // Convert back to string
        if (newPosition === 0) return '0';
        if (newPosition === 1) return '0*';
        return (newPosition - 1).toString();
    }

    /**
     * Get committed weapon hits (affects damage).
     */
    weaponHits = computed<number>(() => {
        return this.getState().getCommittedCritHits('weapons');
    });

    /**
     * Get effective specials with weapon hit reduction applied.
     * Returns both original and effective values for each special.
     * Uses displaysDamage property from ability definitions to determine reduction.
     * Also tracks exhausted/consumed state for interactive abilities.
     * 
     * For vehicles, applies engine and weapon crits in order:
     *   - Engine hit: 50% reduction to all damage values
     *   - Weapon hit: -1 per hit using position scale (1→0*→0)
     */
    effectiveSpecials = computed<SpecialAbilityState[]>(() => {
        const specials = this.unit.as.specials || [];
        const unitState = this.getState();
        return specials.map(special => {
            let effective: string;
            
            if (this.isVehicle()) {
                // For vehicles, apply crits in order
                effective = this.applyVehicleCritsToSpecial(special);
            } else {
                // For non-vehicles, just apply weapon hits
                const hits = this.weaponHits();
                effective = hits > 0 ? this.applyWeaponHitsToSpecial(special, hits) : special;
            }

            // Handle LAM special: populate g and a movement values from effectiveMovement
            if (effective.startsWith('LAM')) {
                const effectiveMv = this.effectiveMovement();
                const gVal = effectiveMv['g'];
                const aVal = effectiveMv['a'];
                if (gVal !== undefined || aVal !== undefined) {
                    const parts: string[] = [];
                    if (gVal !== undefined) parts.push(`${gVal}″g`);
                    if (aVal !== undefined) parts.push(`${aVal}a`);
                    effective = `LAM (${parts.join('/')})`;
                }
            }

            const state: SpecialAbilityState = { original: special, effective };
            
            // Add exhausted/consumed state if we have a force unit
            const parsed = this.abilityLookup.parseAbility(special);
            const ability = parsed.ability;

            
            if (ability?.canExhaust) {
                state.isExhausted = unitState.isAbilityEffectivelyExhausted(special);
            }
            
            if (ability?.consumable && parsed.consumableMax) {
                state.maxCount = parsed.consumableMax;
                state.consumedCount = unitState.getEffectiveConsumedCount(special);
            }
            
            return state;
        });
    });
    /**
     * Apply vehicle crits to a special ability in order.
     * Engine hit: 50% reduction to damage values.
     * Weapon hit: -1 using position scale (1→0*→0).
     */
    protected applyVehicleCritsToSpecial(special: string): string {
        const orderedCrits = this.getState().getCommittedCritsOrdered();
        if (orderedCrits.length === 0) return special;
        
        let result = special;
        
        for (const crit of orderedCrits) {
            switch (crit.key) {
                case 'engine':
                    // Engine hit: 50% reduction to all damage values
                    result = this.applyEngineHitToSpecial(result);
                    break;
                case 'weapons':
                    // Weapon hit: -1 using position scale
                    result = this.applyWeaponHitsToSpecial(result, 1);
                    break;
            }
        }
        
        return result;
    }

    /**
     * Apply engine hit (50% reduction) to a special ability's damage values.
     * Only affects abilities with displaysDamage: true.
     */
    protected applyEngineHitToSpecial(special: string): string {
        // Handle TUR(...) or similar bracketed patterns
        const bracketMatch = special.match(/^([A-Za-z]+)\((.+)\)$/);
        if (bracketMatch) {
            const prefix = bracketMatch[1].toUpperCase();
            const content = bracketMatch[2];
            const items = content.split(',').map(s => s.trim());
            
            const processedItems = items.map((item, index) => {
                // First item: if it's a damage pattern (no letters, just #/#/#), always reduce
                if (index === 0 && this.isDamagePatternOnly(item)) {
                    return this.applyEngineHitToAllNumbers(item);
                }
                // Other items: check if ability has displaysDamage
                return this.processItemByEngineHit(item);
            });
            
            return `${prefix}(${processedItems.join(',')})`;
        }
        
        // Handle regular special (no brackets)
        return this.processItemByEngineHit(special);
    }

    /**
     * Process an item based on whether its ability has displaysDamage: true.
     * If displaysDamage is true, apply 50% reduction to ALL numbers.
     */
    protected processItemByEngineHit(item: string): string {
        const ability = this.abilityLookup.lookupAbility(item);
        if (ability?.displaysDamage) {
            return this.applyEngineHitToAllNumbers(item);
        }
        return item;
    }

    /**
     * Apply engine hit (50% reduction, floor) to ALL numeric values in a string.
     * Handles 0* specially: 0* → 0.
     */
    protected applyEngineHitToAllNumbers(item: string): string {
        // Handle 0* specially
        const placeholder = '\x00ZEROSTAR\x00';
        let result = item.replace(/0\*/g, placeholder);
        
        // Replace all numbers with their reduced values (50%, floor)
        result = result.replace(/\d+/g, (match) => {
            const value = parseInt(match, 10);
            return Math.floor(value / 2).toString();
        });
        
        // Restore 0* placeholders as '0' (0* / 2 = 0)
        result = result.replace(new RegExp(placeholder, 'g'), '0');
        
        return result;
    }

    /**
     * Apply weapon hit reduction to a single special ability.
     * Uses displaysDamage property from ability lookup to determine if reduction applies.
     * For TUR(...) with comma-separated items:
     *   - First item with #/#/# pattern gets reduced (turret damage)
     *   - Remaining items checked via displaysDamage lookup
     */
    protected applyWeaponHitsToSpecial(special: string, weaponHits: number): string {
        // Handle TUR(...) or similar bracketed patterns
        const bracketMatch = special.match(/^([A-Za-z]+)\((.+)\)$/);
        if (bracketMatch) {
            const prefix = bracketMatch[1].toUpperCase();
            const content = bracketMatch[2];
            const items = content.split(',').map(s => s.trim());
            
            const processedItems = items.map((item, index) => {
                // First item: if it's a damage pattern (no letters, just #/#/#), always reduce
                if (index === 0 && this.isDamagePatternOnly(item)) {
                    return this.reduceAllNumbers(item, weaponHits);
                }
                // Other items: check if ability has displaysDamage
                return this.processItemByDisplaysDamage(item, weaponHits);
            });
            
            return `${prefix}(${processedItems.join(',')})`;
        }
        
        // Handle regular special (no brackets)
        return this.processItemByDisplaysDamage(special, weaponHits);
    }

    /**
     * Check if an item is a pure damage pattern without letters (e.g., "1/1/1", "0-star/2/2")
     */
    protected isDamagePatternOnly(item: string): boolean {
        return /^(\d+|0\*|-)\/(\d+|0\*|-)\/(\d+|0\*|-)(\/(\d+|0\*|-))?$/.test(item);
    }

    /**
     * Process an item based on whether its ability has displaysDamage: true.
     * If displaysDamage is true, reduce ALL numbers in the item.
     * Otherwise, return unchanged.
     */
    protected processItemByDisplaysDamage(item: string, weaponHits: number): string {
        const ability = this.abilityLookup.lookupAbility(item);
        if (ability?.displaysDamage) {
            return this.reduceAllNumbers(item, weaponHits);
        }
        return item;
    }

    /**
     * Reduce ALL numeric values in a string by weapon hits.
     * Works on any format: "FLK1/2/3", "TOR3/2/1", "IF2", etc.
     */
    protected reduceAllNumbers(item: string, weaponHits: number): string {
        // Handle 0* specially - it's a token that shouldn't be split
        // First, temporarily replace 0* with a placeholder
        const placeholder = '\x00ZEROSTAR\x00';
        let result = item.replace(/0\*/g, placeholder);
        
        // Replace all numbers with their reduced values
        result = result.replace(/\d+/g, (match) => {
            return this.reduceDamageValue(match, weaponHits);
        });
        
        // Restore 0* placeholders, but also reduce them
        const reducedZeroStar = this.reduceDamageValue('0*', weaponHits);
        result = result.replace(new RegExp(placeholder, 'g'), reducedZeroStar);
        
        return result;
    }
}
