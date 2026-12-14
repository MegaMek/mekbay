// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { GameSystem } from '../../models/common.model';
import type { Era } from '../../models/eras.model';
import { getFactionAffinity, type Faction } from '../../models/factions.model';
import {
	CC_CORE_ORG,
	CLAN_CORE_ORG,
	CLAN_CBT_ORG,
	STEEL_VIPER_ORG,
	STEEL_VIPER_CBT_ORG,
	COMSTAR_CORE_ORG,
	DC_CORE_ORG,
	IS_CORE_ORG,
	MH_CORE_ORG,
	SLDF_CORE_ORG,
	SOCIETY_CORE_ORG,
	WD_CORE_ORG,
} from './definitions';
import type { OrgDefinition } from './org-types';

export interface OrgDefinitionRegistryEntry {
	readonly match: (faction: Faction, era?: Era | null) => boolean;
	readonly org: OrgDefinition;
	readonly classic?: OrgDefinition;
}

export function isSteelViper(faction: Faction | null): boolean {
	return faction?.name.includes('Steel Viper') ?? false;
}

export function isClan(faction: Faction): boolean {
	if (getFactionAffinity(faction).includes('Clan')) {
		return true;
	}
	if (faction.name.includes('Escorpi') || faction.name.includes('Scorpion Empire') || faction.name.includes('Dragoons')) {
		return true;
	}
	return false;
}

export const ORG_DEFINITION_REGISTRY: readonly OrgDefinitionRegistryEntry[] = [
	{ match: (faction) => faction.name.includes('ComStar') || faction.name.includes('Word of Blake'), org: COMSTAR_CORE_ORG },
	{ match: (faction) => faction.name.includes('Society'), org: SOCIETY_CORE_ORG },
	{ match: (faction) => faction.name.includes('Marian Hegemony'), org: MH_CORE_ORG },
	{ match: (faction, era) => faction.name.includes('Dragoons') && (era?.years.to ?? Number.POSITIVE_INFINITY) <= 3050, org: IS_CORE_ORG },
	{ match: (faction) => faction.name.includes('Dragoons'), org: WD_CORE_ORG },
	{ match: (faction) => faction.name.includes('Capellan Confederation'), org: CC_CORE_ORG },
	{ match: (faction) => faction.name.includes('Draconis'), org: DC_CORE_ORG },
	{ match: (faction) => faction.name.includes('Free Rasalhague Republic'), org: DC_CORE_ORG },
	{ match: isSteelViper, org: STEEL_VIPER_ORG, classic: STEEL_VIPER_CBT_ORG },
	{ match: isClan, org: CLAN_CORE_ORG, classic: CLAN_CBT_ORG },
	{ match: (faction) => faction.name.includes('Star League') || faction.name.includes('Terran Hegemony'), org: SLDF_CORE_ORG },
];

export const DEFAULT_ORG_DEFINITION: OrgDefinition = IS_CORE_ORG;

export function resolveOrgDefinition(
	faction: Faction,
	era?: Era | null,
	system?: GameSystem,
): OrgDefinition {
	const entry = ORG_DEFINITION_REGISTRY.find(candidate => candidate.match(faction, era));
	if (system === GameSystem.CBT && entry?.classic) return entry.classic;
	return entry?.org ?? DEFAULT_ORG_DEFINITION;
}
