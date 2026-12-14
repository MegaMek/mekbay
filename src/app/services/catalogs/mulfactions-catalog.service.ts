// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injectable } from '@angular/core';

import {
    MUL_AVAILABILITY_PATH,
    type MulAvailabilityAsset,
    type MULFaction,
    type RawMULFactions,
} from '../../models/mulfactions.model';
import { expandMulFactions, type MulSource } from '../../utils/mul-availability-index';
import { normalizeLooseText } from '../../utils/string.util';
import { naturalCompare } from '../../utils/sort.util';
import {
    CatalogBaseService,
    type PreparedCatalogTransport,
} from './catalog-base.service';

export interface PreparedFactionsCatalog {
    readonly transport: PreparedCatalogTransport<RawMULFactions>;
    readonly factions: MULFaction[];
    readonly factionNameMap: ReadonlyMap<string, MULFaction>;
    readonly normalizedFactionNameMap: ReadonlyMap<string, MULFaction>;
    readonly factionIdMap: ReadonlyMap<number, MULFaction>;
}

@Injectable({
    providedIn: 'root'
})
export class FactionsCatalogService extends CatalogBaseService<RawMULFactions, RawMULFactions, MulAvailabilityAsset> {
    protected readonly mulSource: MulSource = 'mul';
    private factions: MULFaction[] = [];
    private factionNameMap: ReadonlyMap<string, MULFaction> = new Map();
    private normalizedFactionNameMap: ReadonlyMap<string, MULFaction> = new Map();
    private factionIdMap: ReadonlyMap<number, MULFaction> = new Map();

    protected override get catalogKey(): string {
        return 'factions';
    }

    protected override get repositoryAssetPath(): string {
        return MUL_AVAILABILITY_PATH;
    }

    public getFactions(): MULFaction[] {
        return this.factions;
    }

    public getFactionByName(name: string): MULFaction | undefined {
        return this.factionNameMap.get(name)
            ?? this.normalizedFactionNameMap.get(normalizeLooseText(name));
    }

    public getFactionById(id: number): MULFaction | undefined {
        return this.factionIdMap.get(id);
    }

    public async prepareRemoteCatalog(
        previous?: PreparedFactionsCatalog,
        signal?: AbortSignal,
    ): Promise<PreparedFactionsCatalog> {
        return this.prepareCatalog(await this.prepareRemoteTransport(previous?.transport, signal));
    }

    /** Rebuilds exact runtime state from an immutable application bundle. */
    public prepareBundledCatalog(data: RawMULFactions): PreparedFactionsCatalog {
        return this.prepareCatalog({ source: 'bundle', data });
    }

    public commitPreparedCatalog(candidate: PreparedFactionsCatalog): void {
        this.factions = candidate.factions;
        this.factionNameMap = candidate.factionNameMap;
        this.normalizedFactionNameMap = candidate.normalizedFactionNameMap;
        this.factionIdMap = candidate.factionIdMap;
        this.markPreparedCatalogCommitted(candidate.transport.data);
    }

    protected override hasHydratedData(): boolean {
        return this.factions.length > 0;
    }

    protected override hydrate(data: RawMULFactions): void {
        this.commitPreparedCatalog(this.prepareCatalog({ source: 'cache', data }));
    }

    private prepareCatalog(transport: PreparedCatalogTransport<RawMULFactions>): PreparedFactionsCatalog {
        const factions = expandMulFactions(transport.data, this.mulSource)
            .sort((left, right) => naturalCompare(left.name, right.name));
        const factionNameMap = new Map<string, MULFaction>();
        const normalizedFactionNameMap = new Map<string, MULFaction>();
        const factionIdMap = new Map<number, MULFaction>();
        for (const faction of factions) {
            if (!faction.name || !Number.isSafeInteger(faction.id)
                || factionIdMap.has(faction.id) || factionNameMap.has(faction.name)) {
                throw new Error(`Invalid or duplicate faction catalog entry: ${faction.id}`);
            }
            factionNameMap.set(faction.name, faction);

            const normalizedName = normalizeLooseText(faction.name);
            if (normalizedName && !normalizedFactionNameMap.has(normalizedName)) {
                normalizedFactionNameMap.set(normalizedName, faction);
            }

            factionIdMap.set(faction.id, faction);
        }
        return Object.freeze({
            transport,
            factions,
            factionNameMap,
            normalizedFactionNameMap,
            factionIdMap,
        });
    }

    protected override normalizeFetchedData(data: MulAvailabilityAsset, assetHash: string): RawMULFactions {
        return { ...data, assetHash };
    }

    protected override getDatasetSize(data: RawMULFactions): number {
        return data.factions.length;
    }
}
