// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { DEFAULT_ORG_RULE_REGISTRY } from '../org-facts.util';
import type {
    OrgCIFormationRule,
    OrgComposedCountRule,
    OrgComposedPatternRule,
    OrgDefinition,
    OrgLeafCountRule,
    OrgPatternSpec,
    BuiltInTransportBucketValue,
} from '../org-types';
import {
    TRANSPORT_AF_CARRIER_BUCKETS,
    TRANSPORT_AF_OMNI_CARRIER_BUCKETS,
    TRANSPORT_BA_MEC_BUCKETS,
    TRANSPORT_BA_QUALIFIED_BUCKETS,
    TRANSPORT_BM_CARRIER_BUCKETS,
    TRANSPORT_BM_OMNI_CARRIER_BUCKETS,
    TRANSPORT_CV_CARRIER_BUCKETS,
    TRANSPORT_CV_OMNI_CARRIER_BUCKETS,
    TRANSPORT_NON_AF_NOVA_BUCKETS,
    TRANSPORT_NON_BM_NOVA_BUCKETS,
    TRANSPORT_NON_CV_NOVA_BUCKETS,
} from './common';

const singlePointTypes = ['BM', 'IM', 'BA', 'SC', 'WS', 'SS', 'JS', 'DA', 'DS', 'BD'] as const;

export const CLAN_POINT: OrgLeafCountRule = {
    kind: 'leaf-count',
    type: 'Point',
    modifiers: { '': 1 },
    commandRank: 'Point Commander',
    tier: 0,
    unitSelector: singlePointTypes,
    pointModel: 'fixed',
};

export const CLAN_PM_POINT: OrgLeafCountRule = {
    kind: 'leaf-count',
    type: 'Point',
    modifiers: { '': 5 },
    commandRank: 'Point Commander',
    tier: 0,
    unitSelector: 'PM',
    fragmentType: 'Unit',
    fragmentTier: -1,
    pointModel: 'fixed',
};

export const CLAN_CV_POINT: OrgLeafCountRule = {
    kind: 'leaf-count',
    type: 'Point',
    modifiers: { '': 2 },
    commandRank: 'Point Commander',
    tier: 0,
    unitSelector: ['CV', 'SV', 'AF', 'CF'],
    fragmentType: 'Unit',
    fragmentTier: -1,
    bucketBy: 'moveType',
    pointModel: 'fixed',
};

export const CLAN_CI_POINT: OrgCIFormationRule = {
    kind: 'ci-formation',
    type: 'Point',
    fragmentType: 'Squad',
    fragmentTier: 0,
    modifiers: { '': 5 },
    unitSelector: 'CI',
    commandRank: 'Point Commander',
    tier: 0,
    entries: [
        { moveClass: 'foot', counts: { '': 5 } },
        { moveClass: 'motorized', counts: { '': 5 } },
        { moveClass: 'scuba', counts: { '': 5 } },
        { moveClass: 'jump', counts: { '': 4 } },
        { moveClass: 'mechanized-vtol', counts: { '': 4 } },
        { moveClass: 'mechanized-hover', counts: { '': 4 } },
        { moveClass: 'mechanized-wheeled', counts: { '': 4 } },
        { moveClass: 'mechanized-tracked', counts: { '': 4 } },
        { moveClass: 'mechanized-submarine', counts: { '': 4 } },
    ],
};

export const CLAN_STAR: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Star',
    modifiers: {
        'Half ': 2,
        'Short ': 3,
        'Under-Strength ': 4,
        '': 5,
        'Reinforced ': 6,
        'Fortified ': 7,
    },
    commandRank: 'Star Commander',
    tier: 1,
    childRoles: [{ matches: ['Point'] }],
};

// CO p. 64 requires five Omni carriers and five MEC Points in a Clan Nova.
// AS:CE pp. 38, 121 also permits XMEC to ride ordinary ground carriers.
function novaPattern(
    carrier: readonly BuiltInTransportBucketValue[],
    carrierOmni: readonly BuiltInTransportBucketValue[],
    invalid: readonly BuiltInTransportBucketValue[],
    count: number,
    classic: boolean,
): OrgPatternSpec {
    return {
        copySize: count + 5,
        bucketGroups: {
            carrier, carrierOmni, invalid,
            qualifiedBa: classic ? TRANSPORT_BA_MEC_BUCKETS : TRANSPORT_BA_QUALIFIED_BUCKETS,
            mecBa: ['BA:mec'],
        },
        minSums: { carrier: count, qualifiedBa: 5, carrierOmni: classic ? 5 : 0 },
        maxSums: { carrier: count, qualifiedBa: 5, invalid: 0 },
        constraints: [{ left: 'sum:mecBa', op: '<=', right: 'sum:carrierOmni' }],
    };
}

export const CLAN_NOVA: OrgComposedPatternRule = {
    kind: 'composed-pattern',
    type: 'Nova',
    countsAs: 'Star',
    modifiers: { '': 2 },
    commandRank: 'Nova Commander',
    tier: 1.9,
    formationMatching: {
        ignoredChildRoles: [{ matches: ['Star'], onlyUnitTypes: ['BA'] }],
        notice: 'Battle Armor child groups are ignored for formation requirements. Mounted infantry in a Nova Formation may make weapon attacks. These mounted attacks use the attacker movement modifier of the transport along with an additional +2 Target Number modifier for being mounted.',
    },
    childRoles: [
        { matches: ['Star'], min: 1, max: 1, onlyUnitTypes: ['BA'] },
        { matches: ['Star'], min: 1, max: 1, onlyUnitTypes: ['BM', 'CV', 'AF', 'CF'] },
    ],
    bucketBy: 'transport',
    patterns: [
        novaPattern(TRANSPORT_BM_CARRIER_BUCKETS, TRANSPORT_BM_OMNI_CARRIER_BUCKETS, TRANSPORT_NON_BM_NOVA_BUCKETS, 5, false),
        novaPattern(TRANSPORT_CV_CARRIER_BUCKETS, TRANSPORT_CV_OMNI_CARRIER_BUCKETS, TRANSPORT_NON_CV_NOVA_BUCKETS, 10, false),
    ],
};

export const CLAN_BINARY: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Binary',
    modifiers: { '': 2 },
    commandRank: 'Star Captain',
    tier: 1.8,
    childRoles: [{ matches: ['Star'] }],
};

export const CLAN_TRINARY: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Trinary',
    modifiers: { '': 3 },
    commandRank: 'Star Captain',
    tier: 2,
    childRoles: [{ matches: ['Star'] }],
    alternativeCompositions: [
        {
            modifiers: { '': 2 },
            childRoles: [
                { matches: ['Binary'], min: 1 },
                { matches: ['Star'], min: 1 },
            ],
        },
    ],
};

export const CLAN_SUPERNOVA_BINARY: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Supernova Binary',
    countsAs: 'Binary',
    modifiers: { '': 2 },
    commandRank: 'Nova Captain',
    tier: 2.1,
    childRoles: [{ matches: ['Nova'] }],
};

export const CLAN_SUPERNOVA_TRINARY: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Supernova Trinary',
    countsAs: 'Trinary',
    modifiers: { '': 3 },
    commandRank: 'Nova Captain',
    tier: 2.5,
    childRoles: [{ matches: ['Nova'] }],
    alternativeCompositions: [
        {
            modifiers: { '': 2 },
            childRoles: [
                { matches: ['Supernova Binary'], min: 1 },
                { matches: ['Nova'], min: 1 },
            ],
        },
    ],
};

export const CLAN_CLUSTER: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Cluster',
    modifiers: { 'Under-Strength ': 2, '': 3, 'Reinforced ': 4, 'Strong ': 5 },
    commandRank: 'Star Colonel',
    tier: 3,
    childRoles: [{ matches: ['Binary', 'Trinary'] }],
};

export const CLAN_GALAXY: OrgComposedCountRule = {
    kind: 'composed-count',
    type: 'Galaxy',
    modifiers: { 'Under-Strength ': 2, '': 3, 'Reinforced ': 4, 'Strong ': 5 },
    commandRank: 'Galaxy Commander',
    tier: 4,
    childRoles: [{ matches: ['Cluster'] }],
};

function clanOrg(steelViper: boolean, classic: boolean): OrgDefinition {
    // Battle of Tukayyid p. 26. Steel Viper fields one aerospace fighter per Point.
    const nova: OrgComposedPatternRule = classic ? {
        ...CLAN_NOVA,
        childRoles: [CLAN_NOVA.childRoles[0], { ...CLAN_NOVA.childRoles[1], onlyUnitTypes: ['BM', 'CV', 'AF'] }],
        patterns: [
            novaPattern(TRANSPORT_BM_CARRIER_BUCKETS, TRANSPORT_BM_OMNI_CARRIER_BUCKETS, TRANSPORT_NON_BM_NOVA_BUCKETS, 5, true),
            novaPattern(TRANSPORT_CV_CARRIER_BUCKETS, TRANSPORT_CV_OMNI_CARRIER_BUCKETS, TRANSPORT_NON_CV_NOVA_BUCKETS, 10, true),
            novaPattern(TRANSPORT_AF_CARRIER_BUCKETS, TRANSPORT_AF_OMNI_CARRIER_BUCKETS, TRANSPORT_NON_AF_NOVA_BUCKETS, steelViper ? 5 : 10, true),
        ],
    } : CLAN_NOVA;
    return { registry: DEFAULT_ORG_RULE_REGISTRY, rules: [
        nova,
        CLAN_SUPERNOVA_BINARY,
        CLAN_SUPERNOVA_TRINARY,
        CLAN_CI_POINT,
        steelViper ? { ...CLAN_CV_POINT, unitSelector: ['CV', 'SV', 'CF'] } : CLAN_CV_POINT,
        CLAN_PM_POINT,
        steelViper ? { ...CLAN_POINT, unitSelector: [...singlePointTypes, 'AF'] } : CLAN_POINT,
        CLAN_STAR,
        CLAN_BINARY,
        CLAN_TRINARY,
        CLAN_CLUSTER,
        CLAN_GALAXY,
    ] };
}

export const CLAN_CORE_ORG = clanOrg(false, false);
export const CLAN_CBT_ORG = clanOrg(false, true);
export const STEEL_VIPER_ORG = clanOrg(true, false);
export const STEEL_VIPER_CBT_ORG = clanOrg(true, true);
