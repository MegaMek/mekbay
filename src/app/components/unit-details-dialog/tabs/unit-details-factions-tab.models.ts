// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { GENERAL_FACTIONS } from '../../../models/mulfactions.model';
import type { TooltipLine } from '../../tooltip/tooltip.component';
import {
    type MegaMekAvailabilityFrom,
    MEGAMEK_AVAILABILITY_RARITY_OPTIONS,
} from '../../../models/megamek/availability.model';

export const PREFIX_CATCH_ALL = 'Star League General';
export const PREFIX_CATCH_ALL_PREFIX = 'Star League';

export function isCatchAllFaction(name: string): boolean {
    return GENERAL_FACTIONS[name] !== undefined || name === PREFIX_CATCH_ALL;
}

export interface FactionMegaMekAvailability {
    source: MegaMekAvailabilityFrom;
    rarity: typeof MEGAMEK_AVAILABILITY_RARITY_OPTIONS[number];
    color: string;
    label: string;
}

export interface FactionNameWrapParts {
    head: string;
    middle: string;
    tail: string;
    hasMultipleWords: boolean;
}

export interface FactionAvailabilityItem {
    id: number;
    name: string;
    nameParts: FactionNameWrapParts;
    img: string;
    megaMekAvailability: FactionMegaMekAvailability[];
    megaMekTooltip: TooltipLine[] | null;
    isUnique?: boolean;
    isCatchAll?: boolean;
    collapsedFactions?: FactionAvailabilityItem[];
}

export interface FactionAvailability {
    eraId: string;
    eraName: string;
    eraShortName?: string;
    eraIcon?: string;
    eraImg?: string;
    eraYearFrom?: number;
    eraYearTo?: number;
    factions: FactionAvailabilityItem[];
}
