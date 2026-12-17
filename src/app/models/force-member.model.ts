// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { computed, signal } from '@angular/core';
import type { CBTForce } from './cbt-force.model';
import type { CBTRuleset } from './cbt-ruleset.model';
import type { ASForceUnit } from './as-force-unit.model';
import type { BaseEntity } from './entity/base-entity';
import type { UnitSummary } from './unit-summary.model';
import type { UnitUuid } from '../services/unit-catalog/unit-catalog.types';
import type { ForceViewerBVPVDisplayDamage, RecordSheetPipLayout } from './options.model';
import type { NonMekRecordSheetSnapshot } from './runtime/non-mek-record-sheet';
import type { DefenderPiloting } from './runtime/equipment-panel';
import { attackCrewSkills } from './runtime/crew-assignment';
import { effectiveEntityPilotingSkill } from './entity/utils/battle-value/skill-facts';
import { crewSkillsForUnit } from './unit-crew-policy';

import type { RecordSheetPageFormat } from '../utils/sheets/record-sheet-layout';

const MAX_RECORD_SHEET_PAGES = 2;

/** A direct CBT member. Its force owns the entity, rules, and sparse runtime. */
export class CBTForceMember {
    readonly kind: 'cbt';
    readonly id: string;
    readonly force: CBTForce;
    readonly entity: BaseEntity;
    #recordSheets: readonly SVGSVGElement[] = [];
    #recordSheetLoad: Promise<readonly SVGSVGElement[]> | null = null;
    #recordSheetPipLayout: RecordSheetPipLayout = 'classic';
    #recordSheetPageFormat: RecordSheetPageFormat = 'letter';
    #recordSheetCompact = false;
    #recordSheetShowQuirks = true;
    #recordSheetGroupWeapons = false;
    #recordSheetExtremeRange = false;
    #recordSheetArtwork: string | null = null;
    #recordSheetRuleset: CBTRuleset | undefined;
    readonly #recordSheetIndex = signal(0);
    readonly #runtime = signal<Readonly<{
        owner: object | null;
        revision: number | null;
    }>>(Object.freeze({ owner: null, revision: null }));
    readonly #battleValueRuntime = signal<Readonly<{
        owner: object | null;
        revision: number | null;
    }>>(Object.freeze({ owner: null, revision: null }));
    /**
     * Session-only edits (weapon selections, target facts, the target registry) replace the unit state without
     * advancing its durable revision; record-sheet projections carry that state and its edit context.
     */
    readonly #session = signal(0);
    readonly #tacticalInventoryExpandedRows = signal<ReadonlySet<string>>(new Set());

    /** Current entity + rules + sparse-runtime BV; only this unit can invalidate it. */
    readonly currentBaseBattleValue = computed(() => {
        this.#battleValueRuntime();
        return this.force.getUnitCurrentBaseBattleValue(this.id);
    });

    /** One reactive record-sheet projection per runtime revision and session edit (selections, targets). */
    readonly mekRecordSheetSnapshot = computed(() => {
        this.#runtime();
        this.#session();
        return this.force.getMekRecordSheetSnapshot(this.id);
    });

    /** One reactive non-Mek record-sheet projection per runtime revision and session edit (selections, targets). */
    readonly nonMekRecordSheetSnapshot = computed<NonMekRecordSheetSnapshot | null>(() => {
        this.#runtime();
        this.#session();
        return this.force.getNonMekRecordSheetSnapshot(this.id);
    });

    /** The rules this member plays; it changes only when its force switches rules. */
    readonly ruleset = computed<CBTRuleset | null>(() => {
        this.#runtime();
        return this.force.getUnitSnapshot(this.id)?.ruleset ?? null;
    });

    /** The defending pilot for a charge or DFA. A vacant crew station has no skill to compare. */
    readonly defenderPiloting = computed<DefenderPiloting | undefined>(() => {
        this.#runtime();
        const snapshot = this.force.getUnitSnapshot(this.id);
        if (!snapshot?.crewAssignment.positions.length) return undefined;
        const { piloting } = attackCrewSkills(this.entity, snapshot.crewAssignment);
        return { piloting, immobile: snapshot.query.hasCondition('immobile') };
    });

    /** Entity BV under the member's rules, before damage and force-level adjustments. */
    readonly pristineBattleValue = computed(() => {
        this.#battleValueRuntime();
        const value = this.force.getUnitPristineBattleValue(this.id);
        // Only a member dropped from its force has no bound rules to price its entity under.
        if (value === null) throw new Error(`CBT force member ${this.id} is no longer owned`);
        return value;
    });

    /** TAG + configured, intact C3 topology + skills over current base BV. */
    readonly adjustedBattleValue = computed(() => this.force.getUnitBattleValueBreakdown(this.id)?.adjusted ?? null);

    /** The same force adjustments over immutable Entity BV instead of runtime-damaged BV. */
    readonly pristineAdjustedBattleValue = computed(() =>
        this.force.getUnitBattleValueBreakdown(this.id, true)?.adjusted ?? null);

    /** Rounded current BV including TAG and C3, without skills. */
    readonly adjustedPreSkillBattleValue = computed(() =>
        this.force.getUnitBattleValueBreakdown(this.id)?.adjustedPreSkill ?? null);

    /** Rounded pristine BV including TAG and C3, without skills. */
    readonly pristineAdjustedPreSkillBattleValue = computed(() =>
        this.force.getUnitBattleValueBreakdown(this.id, true)?.adjustedPreSkill ?? null);

    readonly c3State = computed(() => this.force.getC3State(this.id));

    public tagBattleValue(): number | null {
        return this.force.getUnitBattleValueBreakdown(this.id)?.tag ?? null;
    }

    public c3BattleValue(): number | null {
        return this.force.getUnitBattleValueBreakdown(this.id)?.c3 ?? null;
    }

    public externalStoresBattleValue(): number | null {
        return this.force.getUnitBattleValueBreakdown(this.id)?.externalStores ?? null;
    }

    public skillBattleValue(): number | null {
        return this.force.getUnitBattleValueBreakdown(this.id)?.skills ?? null;
    }

    /** The currently visible page of this member's lazily generated sheet set. */
    public recordSheet(): SVGSVGElement | null {
        return this.#recordSheets[this.#recordSheetIndex()] ?? null;
    }

    public recordSheets(): readonly SVGSVGElement[] {
        return this.#recordSheets;
    }

    public loadRecordSheets(
        create: () => Promise<readonly SVGSVGElement[]>,
        pipLayout: RecordSheetPipLayout = 'classic',
        pageFormat: RecordSheetPageFormat = 'letter',
        showQuirks = true,
        fluffImageUrl: string | null = null,
        ruleset?: CBTRuleset,
        groupWeapons = false,
        extremeRange = false,
        compact = false,
    ): Promise<readonly SVGSVGElement[]> {
        if (this.#recordSheetPipLayout !== pipLayout || this.#recordSheetPageFormat !== pageFormat
            || this.#recordSheetCompact !== compact || this.#recordSheetShowQuirks !== showQuirks
            || this.#recordSheetArtwork !== fluffImageUrl || this.#recordSheetRuleset !== ruleset
            || this.#recordSheetGroupWeapons !== groupWeapons || this.#recordSheetExtremeRange !== extremeRange) {
            this.#recordSheetCompact = compact;
            this.#recordSheetGroupWeapons = groupWeapons;
            this.#recordSheetExtremeRange = extremeRange;
            this.#recordSheetRuleset = ruleset;
            this.#recordSheetArtwork = fluffImageUrl;
            this.#recordSheetShowQuirks = showQuirks;
            this.#recordSheetPipLayout = pipLayout;
            this.#recordSheetPageFormat = pageFormat;
            this.#recordSheets = [];
            this.#recordSheetLoad = null;
        }
        if (this.#recordSheets.length > 0) return Promise.resolve(this.#recordSheets);
        if (this.#recordSheetLoad) return this.#recordSheetLoad;

        const pending = create()
            .then(svgs => {
                if (svgs.length === 0) throw new Error('A record-sheet set cannot be empty');
                const pages = Object.freeze(svgs.slice(0, MAX_RECORD_SHEET_PAGES));
                if (this.#recordSheetLoad === pending) {
                    this.#recordSheets = pages;
                    this.#recordSheetIndex.set(0);
                }
                return pages;
            })
            .finally(() => {
                if (this.#recordSheetLoad === pending) this.#recordSheetLoad = null;
            });
        this.#recordSheetLoad = pending;
        return pending;
    }

    /** Cycles this member's presentation page without changing gameplay state. */
    public showNextRecordSheet(): SVGSVGElement | null {
        if (this.#recordSheets.length === 0) return null;
        this.#recordSheetIndex.update(index => (index + 1) % this.#recordSheets.length);
        return this.recordSheet();
    }

    /** Runtime-only presentation memory; never enters persistence or gameplay history. */
    public isTacticalInventoryRowExpanded(rowId: string): boolean {
        return this.#tacticalInventoryExpandedRows().has(rowId);
    }

    public setTacticalInventoryRowExpanded(rowId: string, expanded: boolean): void {
        const current = this.#tacticalInventoryExpandedRows();
        if (current.has(rowId) === expanded) return;
        const next = new Set(current);
        if (expanded) next.add(rowId);
        else next.delete(rowId);
        this.#tacticalInventoryExpandedRows.set(next);
    }

    public setTacticalInventoryRowsExpanded(rowIds: readonly string[]): void {
        this.#tacticalInventoryExpandedRows.set(new Set(rowIds));
    }

    public constructor(
        id: string,
        force: CBTForce,
        entity: BaseEntity,
    ) {
        this.kind = 'cbt';
        this.id = id;
        this.force = force;
        this.entity = entity;
        Object.freeze(this);
    }

    /** Invalidates projections that carry session-only state, after such an edit to this member. */
    public bindSessionEdit(): void {
        this.#session.update(revision => revision + 1);
    }

    /** Publishes a new runtime witness only when this exact member changed. */
    public bindRuntime(
        owner: object | null,
        revision: number | null,
        battleValueChanged = true,
    ): boolean {
        const current = this.#runtime();
        const changed = current.owner !== owner || current.revision !== revision;
        if (changed) this.#runtime.set(Object.freeze({ owner, revision }));
        if (battleValueChanged) {
            const battleValueCurrent = this.#battleValueRuntime();
            if (battleValueCurrent.owner !== owner || battleValueCurrent.revision !== revision) {
                this.#battleValueRuntime.set(Object.freeze({ owner, revision }));
            }
        }
        return changed;
    }

    public get rosterGroupId(): string {
        const groupId = this.force.getRosterGroupId(this.id);
        if (groupId === null) throw new Error(`CBT force member ${this.id} is no longer owned`);
        return groupId;
    }

    public getFormationEntity(): BaseEntity {
        return this.entity;
    }

    public commander(): boolean {
        return this.force.isUnitCommander(this.id);
    }

    public gunnerySkill(): number {
        this.#runtime();
        const primary = this.force.getUnitCrewProfile(this.id)?.positions[0];
        return primary ? crewSkillsForUnit(primary, this.entity.unitType(), this.entity.unitSubtype()).gunnery : Infinity;
    }

}

/** A real family narrowing used only by Mek-specific rules and UI. */
export type CBTMekForceMember = CBTForceMember & Readonly<{
    entity: BaseEntity & Readonly<{ entityType: 'Mek' }>;
}>;

export type ForceMember = ASForceUnit | CBTForceMember;
export type ForceMemberPresentationUnit = UnitSummary | BaseEntity;

export function isCBTForceMember(value: ForceMember | null | undefined): value is CBTForceMember {
    return value !== null
        && value !== undefined
        && 'kind' in value
        && value.kind === 'cbt';
}

export function isCBTMekForceMember(value: ForceMember | null | undefined): value is CBTMekForceMember {
    return isCBTForceMember(value) && value.entity.entityType === 'Mek';
}

/** Entity for loaded CBT members; lightweight catalog projection for Alpha Strike. */
export function forceMemberPresentationUnit(value: ForceMember): ForceMemberPresentationUnit {
    return isCBTForceMember(value) ? value.entity : value.getSummary();
}

/**
 * Explicit catalog boundary for search-derived metadata and cross-system admission.
 * CBT members never retain the returned projection.
 */
export function resolveForceMemberCatalogSummary(
    value: ForceMember,
    resolve: (uuid: UnitUuid) => UnitSummary | undefined,
): UnitSummary | undefined {
    if (!isCBTForceMember(value)) return value.getSummary();
    const uuid = value.force.getUnitUuid(value.id);
    return uuid ? resolve(uuid) : undefined;
}

export function forceMemberModel(value: ForceMember): string {
    return isCBTForceMember(value) ? value.entity.model() : value.getSummary().model;
}

/** Name of whoever holds the unit's first crew station: the pilot, never the rest of the crew. */
export function forceMemberAlias(value: ForceMember): string | undefined {
    const station = value.force.getUnitCrewPolicy(value.id).positions[0];
    return (station && value.force.getAssignedPerson(value.id, station.positionId)?.name) || undefined;
}

export function forceMemberDestroyed(value: ForceMember): boolean {
    if (!isCBTForceMember(value)) return value.destroyed;
    return value.force.getUnitDestroyed(value.id) ?? false;
}

export function forceMemberPilotStats(value: ForceMember): string {
    return value.force.getUnitCrewPolicy(value.id).positions.map(position => {
        const person = value.force.getAssignedPerson(value.id, position.positionId);
        if (!person) return '—';
        if (!isCBTForceMember(value)) return String(person.gunnery ?? 4);
        const skill = crewSkillsForUnit(person, value.entity.unitType(), value.entity.unitSubtype());
        if (value.entity.unitSubtype() === 'Land-Air BattleMek') {
            return `${person.gunnery ?? 4}/${person.piloting ?? 5} · ASF ${person.aeroGunnery ?? 4}/${person.aeroPiloting ?? 5}`;
        }
        return `${skill.gunnery}/${effectiveEntityPilotingSkill(value.entity, skill.piloting)}`;
    }).join(' · ');
}

/** Current skill-adjusted BV/PV for one visible force member. */
export function forceMemberAdjustedValue(
    value: ForceMember,
    damageMode: ForceViewerBVPVDisplayDamage,
): number {
    if (!isCBTForceMember(value)) return value.getBv();
    return damageMode === 'pristine'
        ? value.pristineAdjustedBattleValue() ?? value.pristineBattleValue()
        : value.adjustedBattleValue() ?? value.pristineBattleValue();
}

/** Rounded force-adjusted BV/PV without skills under the selected CBT damage policy. */
export function forceMemberAdjustedPreSkillValue(
    value: ForceMember,
    damageMode: ForceViewerBVPVDisplayDamage,
): number {
    if (!isCBTForceMember(value)) return value.getPreSkillBv();
    return damageMode === 'pristine'
        ? value.pristineAdjustedPreSkillBattleValue() ?? value.pristineBattleValue()
        : value.adjustedPreSkillBattleValue() ?? value.pristineBattleValue();
}
