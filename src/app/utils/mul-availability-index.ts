// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ERA_DEFINITIONS } from '../data/era-definitions';
import type { Era } from '../models/eras.model';
import type { Faction } from '../models/factions.model';
import { MULFACTION_EXTINCT, MULFACTION_NONE, MULFACTION_UNIQUE, type MulAvailabilityAsset } from '../models/mulfactions.model';
import type { AvailabilitySource } from '../models/options.model';
import type { UnitSummary } from '../models/unit-summary.model';
import { isUnitIntroducedByEra } from './unit-introduction.util';

type UnitUuid = UnitSummary['uuid'];
export type MulSource = Exclude<AvailabilitySource, 'megamek'>;
type AvailabilityUnit = Pick<UnitSummary, 'uuid' | 'mul2id' | 'year'> & Partial<Pick<UnitSummary, 'mul1id'>>;
const EMPTY_MEMBERSHIP: ReadonlySet<UnitUuid> = new Set<UnitUuid>();

/** Expand the compact feed once per catalog, including units absent from the local library. */
export function expandMulFactions({ factions, availability }: MulAvailabilityAsset, source: MulSource = 'mul'): Faction[] {
    const result: Faction[] = factions.map(faction => ({ ...faction, eras: {} }));
    const byId = new Map(result.map(faction => [faction.id, faction]));
    const extinct: Faction = {
        id: MULFACTION_EXTINCT, name: 'Extinct', group: 'Other', img: '/images/factions/extinct.png', eras: {},
    };
    const sets = availability.d.map(ids => ids.map(id => {
        const faction = byId.get(id);
        if (!faction) throw new Error(`Unknown MUL faction ${id}`);
        return faction;
    }));
    const active = new Set<string>();
    for (const [uid, pairs] of Object.entries(availability.u)) {
        active.clear();
        for (const [eraId, index] of pairs) {
            active.add(eraId);
            for (const faction of sets[index]) {
                (faction.eras[eraId] ??= new Set()).add(uid);
            }
        }
        // MUL1 records Extinct explicitly. Only MUL2 needs gaps derived from later eras.
        if (source === 'mul1') continue;
        let seen = false;
        for (const { id } of ERA_DEFINITIONS) {
            if (active.has(id)) seen = true;
            else if (seen) (extinct.eras[id] ??= new Set()).add(uid);
        }
    }
    if (source === 'mul') result.push(extinct);
    result.push({
        id: MULFACTION_NONE, name: 'None', group: 'Other', img: '/images/factions/none.png', eras: {},
    });
    return result;
}

/** Resolves external MUL references once; every runtime membership contains unit UUIDs. */
export class MulAvailabilityIndex {
    private readonly uniqueByUnit = new Map<UnitUuid, { eraId: string; factionId: number }[]>();
    private readonly eraUnits = new Map<string, Set<UnitUuid>>();
    private readonly factionEraUnits = new Map<number, Map<string, Set<UnitUuid>>>();
    private readonly factionUnits = new Map<number, Set<UnitUuid>>();
    private readonly eraIdsByName = new Map<string, string>();
    private readonly factionIdsByName = new Map<string, number>();

    constructor(
        units: readonly AvailabilityUnit[],
        eras: readonly Era[],
        factions: readonly Faction[],
        readonly source: MulSource = 'mul',
    ) {
        const unitsByMulId = new Map<string, UnitUuid[]>();
        for (const { mul1id, mul2id, uuid } of units) {
            const id = source === 'mul1' ? (mul1id && mul1id > 0 ? String(mul1id) : null) : mul2id;
            if (!id) continue;
            const matches = unitsByMulId.get(id);
            if (matches) matches.push(uuid);
            else unitsByMulId.set(id, [uuid]);
        }

        const assigned = new Set<UnitUuid>();
        for (const era of eras) {
            this.eraIdsByName.set(era.name, era.id);
            this.eraUnits.set(era.id, new Set());
        }
        for (const faction of factions) {
            this.factionIdsByName.set(faction.name, faction.id);
            const memberships = new Map<string, Set<UnitUuid>>();
            const all = new Set<UnitUuid>();
            this.factionEraUnits.set(faction.id, memberships);
            this.factionUnits.set(faction.id, all);
            if (faction.id === MULFACTION_NONE) continue;
            for (const [eraId, references] of Object.entries(faction.eras)) {
                if (!references.size) continue;
                const members = new Set<UnitUuid>();
                memberships.set(eraId, members);
                const visible = faction.id === MULFACTION_EXTINCT ? undefined : this.eraUnits.get(eraId);
                const tagged = faction.unique?.[eraId];
                const unique = tagged && new Set(tagged);
                for (const uid of references) {
                    for (const uuid of unitsByMulId.get(uid) ?? []) {
                        members.add(uuid);
                        all.add(uuid);
                        assigned.add(uuid);
                        visible?.add(uuid);
                        if (source === 'mul1' ? faction.id === MULFACTION_UNIQUE : unique?.has(uid)) {
                            const pairs = this.uniqueByUnit.get(uuid) ?? [];
                            pairs.push({ eraId, factionId: faction.id });
                            this.uniqueByUnit.set(uuid, pairs);
                        }
                    }
                }
            }
        }

        if (source === 'mul1') {
            // In the original catalog Extinct overrides other entries for era-only filtering.
            for (const [eraId, visible] of this.eraUnits) {
                for (const uuid of this.getFactionEraUnitUuids(MULFACTION_EXTINCT, eraId)) visible.delete(uuid);
            }
        }

        const none = this.factionEraUnits.get(MULFACTION_NONE);
        if (none) {
            const unlisted = this.factionUnits.get(MULFACTION_NONE)!;
            for (const unit of units) {
                if (assigned.has(unit.uuid)) continue;
                for (const era of eras) {
                    if (!isUnitIntroducedByEra(unit, era)) continue;
                    let members = none.get(era.id);
                    if (!members) {
                        members = new Set();
                        none.set(era.id, members);
                    }
                    members.add(unit.uuid);
                    unlisted.add(unit.uuid);
                    this.eraUnits.get(era.id)!.add(unit.uuid);
                }
            }
        }
    }

    /** MUL1 used a single Unique category. MUL2 tags a specific faction in a specific era. */
    getUniqueMemberships(uuid: UnitUuid): readonly { eraId: string; factionId: number }[] {
        return this.uniqueByUnit.get(uuid) ?? [];
    }

    getEraUnitUuids(eraId: string): ReadonlySet<UnitUuid> {
        return this.eraUnits.get(eraId) ?? EMPTY_MEMBERSHIP;
    }

    factionExistsInEra(factionId: number, eraId: string): boolean {
        return this.factionEraUnits.get(factionId)?.has(eraId) ?? false;
    }

    getFactionEraUnitUuids(factionId: number, eraId: string): ReadonlySet<UnitUuid> {
        return this.factionEraUnits.get(factionId)?.get(eraId) ?? EMPTY_MEMBERSHIP;
    }

    getFactionUnitUuids(factionId: number, eraIds?: ReadonlySet<string>): ReadonlySet<UnitUuid> {
        if (!eraIds) return this.factionUnits.get(factionId) ?? EMPTY_MEMBERSHIP;
        if (eraIds.size === 1) return this.getFactionEraUnitUuids(factionId, eraIds.values().next().value!);
        const result = new Set<UnitUuid>();
        for (const eraId of eraIds) {
            for (const uuid of this.getFactionEraUnitUuids(factionId, eraId)) result.add(uuid);
        }
        return result;
    }

    unitBelongsToFaction(uuid: UnitUuid, factionId: number, eraIds?: ReadonlySet<string>): boolean {
        if (!eraIds) return this.getFactionUnitUuids(factionId).has(uuid);
        for (const eraId of eraIds) {
            if (this.getFactionEraUnitUuids(factionId, eraId).has(uuid)) return true;
        }
        return false;
    }

    unitBelongsToNamedFactionEra(uuid: UnitUuid, eraNames: readonly string[], factionNames: readonly string[]): boolean {
        for (const eraName of eraNames) {
            const eraId = this.eraIdsByName.get(eraName);
            if (eraId === undefined) continue;
            for (const factionName of factionNames) {
                const factionId = this.factionIdsByName.get(factionName);
                if (factionId !== undefined && this.getFactionEraUnitUuids(factionId, eraId).has(uuid)) return true;
            }
        }
        return false;
    }

    getNamedFactionEraUnitUuids(eraNames: readonly string[], factionNames: readonly string[]): Set<UnitUuid> {
        const result = new Set<UnitUuid>();
        for (const eraName of eraNames) {
            const eraId = this.eraIdsByName.get(eraName);
            if (eraId === undefined) continue;
            for (const factionName of factionNames) {
                const factionId = this.factionIdsByName.get(factionName);
                if (factionId === undefined) continue;
                for (const uuid of this.getFactionEraUnitUuids(factionId, eraId)) result.add(uuid);
            }
        }
        return result;
    }
}
