// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import type { BaseEntity } from '../../models/entity/base-entity';
import { MekEntity } from '../../models/entity/entities/mek/mek-entity';
import { calculateMekEquipmentWeightDetails } from '../../models/entity/utils/weight/mek-weight';
import type { BattleValueDetail } from '../../models/entity/utils/battle-value/bv-calculator';
import { calculateEntityWeightBreakdown } from '../../models/entity/utils/weight/entity-weight';
import { CORE_2026_RULESET, type CBTRuleset } from '../../models/cbt-ruleset.model';
export interface ConstructionBreakdownRow {
    readonly label: string;
    readonly calculation?: string;
    readonly value?: number;
    readonly depth?: number;
}
export interface ConstructionBreakdownData {
    readonly title: string;
    readonly unit: string;
    readonly total: number;
    readonly rows: readonly ConstructionBreakdownRow[];
}


export function constructionBreakdown(
    entity: BaseEntity,
    kind: 'bv' | 'weight' | 'cost',
    ruleset: CBTRuleset = CORE_2026_RULESET,
): ConstructionBreakdownData {
    if (kind === 'bv') {
        const rows: ConstructionBreakdownRow[] = [];
        const append = (details: readonly BattleValueDetail[], depth: number) => {
            for (const detail of details) {
                rows.push({ label: detail.type, calculation: detail.calculation, value: detail.total ?? detail.delta, depth });
                if (detail.details) append(detail.details, depth + 1);
            }
        };
        append(entity.battleValueDetails(ruleset), 0);
        return { title: 'Battle Value breakdown', unit: 'BV', total: entity.battleValue(ruleset), rows };
    }
    if (kind === 'cost') {
        const cost = entity.costDetails();
        return { title: 'Construction cost breakdown', unit: 'C-Bills', total: cost.total,
            rows: cost.steps.map(step => ({ label: step.type, value: step.subtotal,
                calculation: step.amount === undefined ? `× ${step.factor}` : `+ ${step.amount.toLocaleString('en-US')}` })) };
    }
    const weight = calculateEntityWeightBreakdown(entity);
    const rows: ConstructionBreakdownRow[] = [];
    const mek = entity instanceof MekEntity ? entity : undefined;
    // Only what adds weight is listed; a row that explains itself stays even at zero.
    const append = (values: object, depth = 0) => {
        for (const [key, value] of Object.entries(values)) {
            if (key === 'rounded' || key === 'exact' || key === 'trooper') continue;
            if (typeof value === 'number') {
                const calculation = mek && key === 'heatSinks'
                    ? `${mek.heatSinkCount()} installed; ${mek.mountedEngine().weightFreeHeatSinks} weight-free with engine` : undefined;
                if (value === 0 && !calculation) continue;
                rows.push({ label: key.replace(/([A-Z])/g, ' $1').replace(/^./, ch => ch.toUpperCase()), calculation, value, depth });
                if (mek && key === 'equipment') for (const { mount, tonnage } of calculateMekEquipmentWeightDetails(mek)) {
                    rows.push({ label: `${mount.displayName(true)} · ${mount.location}`, value: tonnage, depth: depth + 1 });
                }
            } else if (Array.isArray(value)) for (const suit of value) {
                rows.push({ label: `Trooper ${suit.trooper + 1}`, value: suit.exact, depth });
                append(suit, depth + 1);
            }
        }
    };
    append(weight);
    if (weight.rounded !== weight.exact) rows.push({ label: 'Rounding', value: weight.rounded - weight.exact });
    return { title: 'Weight breakdown', unit: 't', total: weight.rounded, rows };
}
