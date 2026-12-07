// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Component, ChangeDetectionStrategy, computed } from '@angular/core';
import { AsVesselHeaderComponent } from './vessel-header.component';
import { AsLayoutBaseComponent } from './layout-base.component';
import type { SpecialAbilityState } from '../../../models/as-special-ability-state.model';

/*
 *
 * Large Vessel Card 2 (DropShip) layout component for Alpha Strike cards.
 * Used for: DA, DS, SC (second card)
 */

interface ArcDamage {
    label: string;
    shortLabel: string;
    dmgS: number | string;
    dmgM: number | string;
    dmgL: number | string;
    dmgE: number | string;
    capS?: number | string;
    capM?: number | string;
    capL?: number | string;
    capE?: number | string;
    scapS?: number | string;
    scapM?: number | string;
    scapL?: number | string;
    scapE?: number | string;
    mslS?: number | string;
    mslM?: number | string;
    mslL?: number | string;
    mslE?: number | string;
    specials?: string[];
}

/** Effective arc damage with crit damage reduction applied */
interface EffectiveArcDamage extends ArcDamage {
    effDmgS: string;
    effDmgM: string;
    effDmgL: string;
    effDmgE: string;
    effCapS: string;
    effCapM: string;
    effCapL: string;
    effCapE: string;
    effScapS: string;
    effScapM: string;
    effScapL: string;
    effScapE: string;
    effMslS: string;
    effMslM: string;
    effMslL: string;
    effMslE: string;
}

@Component({
    selector: 'g[as-layout-large-vessel-2]',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './layout-large-vessel-2.component.html',
    styleUrl: './layout-large-vessel-2.component.scss',
    imports: [
        AsVesselHeaderComponent,
    ],
    host: {
        '[class.interactive]': 'interactive()',
        '[class.monochrome]': 'cardStyle() === "default"',
    }
})
export class AsLayoutLargeVessel2Component extends AsLayoutBaseComponent {
    protected readonly columns = computed(() => this.hasCap() ? ['STD', 'CAP', 'SCAP', 'MSL'] : ['STD', 'SCAP', 'MSL']);
    protected readonly columnWidth = computed(() => 472.1 / (this.columns().length + 1));
    protected readonly tableHeight = computed(() => this.cardStyle() === 'default' ? 285.4 : 279.8);
    protected readonly rowHeight = computed(() => (this.tableHeight() - 15.68 - 35.26 - 37.5 - 38.05) / 4);
    protected readonly rangeRows = computed(() => [
        { label: `S (${this.toHitShort()}+)`, key: 'S' },
        { label: `M(${this.toHitMedium()}+)`, key: 'M' },
        { label: `L (${this.toHitLong()}+)`, key: 'L' },
        { label: `E (${this.toHitExtreme()}+)`, key: 'E' },
    ]);
    private readonly cellFont = '600 22.4px Roboto';
    protected readonly cellBaseline = computed(() => this.textBaseline(this.cellFont, 22.4) - 11.2);
    protected arcValue(arc: EffectiveArcDamage, column: string, range: string): string {
        const prefix = column === 'STD' ? 'effDmg' : column === 'CAP' ? 'effCap' : column === 'SCAP' ? 'effScap' : 'effMsl';
        return arc[`${prefix}${range}` as keyof EffectiveArcDamage] as string;
    }
    /** Each arc's specials along its SPE row, narrowed together when they overrun the row. */
    protected readonly arcSpecials = computed(() => this.arcDamageData().map(arc => {
        const specials = arc.specials ?? [];
        const runs = this.layoutTextRuns(
            specials.map<SpecialAbilityState>(special => ({ original: special, effective: special })),
            (item, index) => this.specialDisplayText(item, index === specials.length - 1),
            0, 0, Infinity, 0, this.cellFont, this.measureText(' ', this.cellFont));
        const last = runs.at(-1);
        return { runs, scale: last ? Math.min(1, (472.1 - this.columnWidth()) / (last.x + last.width)) : 1 };
    }));
    hasCap = computed<boolean>(() => {
        const stats = this.asStats();
        return stats.TP == 'WS' || stats.TP == 'SS' || stats.TP == 'JS';
    });
    /**
     * Get arc damage data from unit stats.
     * DropShips have arc-based damage (Nose, Aft, Left Side, Right Side).
     */
    arcDamageData = computed<ArcDamage[]>(() => {
        const stats = this.asStats();

        const d = this.dmgValue.bind(this);

        // Default damage values if no arc data
        if (!stats.usesArcs) {
            return [
                { label: 'NOSE ARC DAMAGE', shortLabel: 'NOSE', dmgS: '—', dmgM: '—', dmgL: '—', dmgE: '—' },
                { label: 'AFT ARC DAMAGE', shortLabel: 'AFT', dmgS: '—', dmgM: '—', dmgL: '—', dmgE: '—' },
                { label: 'LEFT SIDE DAMAGE', shortLabel: 'LS', dmgS: '—', dmgM: '—', dmgL: '—', dmgE: '—' },
                { label: 'RIGHT SIDE DAMAGE', shortLabel: 'RS', dmgS: '—', dmgM: '—', dmgL: '—', dmgE: '—' },
            ];
        }

        return [
            {
                label: 'NOSE ARC DAMAGE',
                shortLabel: 'NOSE',
                dmgS: d(stats.frontArc?.STD.dmgS),
                dmgM: d(stats.frontArc?.STD.dmgM),
                dmgL: d(stats.frontArc?.STD.dmgL),
                dmgE: d(stats.frontArc?.STD.dmgE),
                capS: d(stats.frontArc?.CAP.dmgS),
                capM: d(stats.frontArc?.CAP.dmgM),
                capL: d(stats.frontArc?.CAP.dmgL),
                capE: d(stats.frontArc?.CAP.dmgE),
                scapS: d(stats.frontArc?.SCAP.dmgS),
                scapM: d(stats.frontArc?.SCAP.dmgM),
                scapL: d(stats.frontArc?.SCAP.dmgL),
                scapE: d(stats.frontArc?.SCAP.dmgE),
                mslS: d(stats.frontArc?.MSL.dmgS),
                mslM: d(stats.frontArc?.MSL.dmgM),
                mslL: d(stats.frontArc?.MSL.dmgL),
                mslE: d(stats.frontArc?.MSL.dmgE),
                specials: stats.frontArc?.specials,
            },
            {
                label: 'AFT ARC DAMAGE',
                shortLabel: 'AFT',
                dmgS: d(stats.rearArc?.STD.dmgS),
                dmgM: d(stats.rearArc?.STD.dmgM),
                dmgL: d(stats.rearArc?.STD.dmgL),
                dmgE: d(stats.rearArc?.STD.dmgE),
                capS: d(stats.rearArc?.CAP.dmgS),
                capM: d(stats.rearArc?.CAP.dmgM),
                capL: d(stats.rearArc?.CAP.dmgL),
                capE: d(stats.rearArc?.CAP.dmgE),
                scapS: d(stats.rearArc?.SCAP.dmgS),
                scapM: d(stats.rearArc?.SCAP.dmgM),
                scapL: d(stats.rearArc?.SCAP.dmgL),
                scapE: d(stats.rearArc?.SCAP.dmgE),
                mslS: d(stats.rearArc?.MSL.dmgS),
                mslM: d(stats.rearArc?.MSL.dmgM),
                mslL: d(stats.rearArc?.MSL.dmgL),
                mslE: d(stats.rearArc?.MSL.dmgE),
                specials: stats.rearArc?.specials,
            },
            {
                label: 'LEFT SIDE DAMAGE',
                shortLabel: 'LS',
                dmgS: d(stats.leftArc?.STD.dmgS),
                dmgM: d(stats.leftArc?.STD.dmgM),
                dmgL: d(stats.leftArc?.STD.dmgL),
                dmgE: d(stats.leftArc?.STD.dmgE),
                capS: d(stats.leftArc?.CAP.dmgS),
                capM: d(stats.leftArc?.CAP.dmgM),
                capL: d(stats.leftArc?.CAP.dmgL),
                capE: d(stats.leftArc?.CAP.dmgE),
                scapS: d(stats.leftArc?.SCAP.dmgS),
                scapM: d(stats.leftArc?.SCAP.dmgM),
                scapL: d(stats.leftArc?.SCAP.dmgL),
                scapE: d(stats.leftArc?.SCAP.dmgE),
                mslS: d(stats.leftArc?.MSL.dmgS),
                mslM: d(stats.leftArc?.MSL.dmgM),
                mslL: d(stats.leftArc?.MSL.dmgL),
                mslE: d(stats.leftArc?.MSL.dmgE),
                specials: stats.leftArc?.specials,
            },
            {
                label: 'RIGHT SIDE DAMAGE',
                shortLabel: 'RS',
                dmgS: d(stats.rightArc?.STD.dmgS),
                dmgM: d(stats.rightArc?.STD.dmgM),
                dmgL: d(stats.rightArc?.STD.dmgL),
                dmgE: d(stats.rightArc?.STD.dmgE),
                capS: d(stats.rightArc?.CAP.dmgS),
                capM: d(stats.rightArc?.CAP.dmgM),
                capL: d(stats.rightArc?.CAP.dmgL),
                capE: d(stats.rightArc?.CAP.dmgE),
                scapS: d(stats.rightArc?.SCAP.dmgS),
                scapM: d(stats.rightArc?.SCAP.dmgM),
                scapL: d(stats.rightArc?.SCAP.dmgL),
                scapE: d(stats.rightArc?.SCAP.dmgE),
                mslS: d(stats.rightArc?.MSL.dmgS),
                mslM: d(stats.rightArc?.MSL.dmgM),
                mslL: d(stats.rightArc?.MSL.dmgL),
                mslE: d(stats.rightArc?.MSL.dmgE),
                specials: stats.rightArc?.specials,
            },
        ];
    });

    // Helper to convert 0 or "0" to em-dash
    private dmgValue(val: number | string | undefined): number | string {
        if (val === undefined || val === null || val === 0 || val === '0' || val === '') {
            return '—';
        }
        if (typeof val === 'string') {
            return parseInt(val, 10);
        }
        return val;
    }

    /**
     * Get effective arc damage with crit damage reduction applied.
     * Vessel weapon criticals reduce column damage by 50% per hit (halving each time).
     */
    effectiveArcDamageData = computed<EffectiveArcDamage[]>(() => {
        const arcs = this.arcDamageData();
        const forceUnit = this.forceUnit();
        
        return arcs.map(arc => {
            // Get crit hits for each column using column names
            const stdCrits = forceUnit?.getCommittedCritHits(`${arc.shortLabel}-STD`) ?? 0;
            const capCrits = forceUnit?.getCommittedCritHits(`${arc.shortLabel}-CAP`) ?? 0;
            const scapCrits = forceUnit?.getCommittedCritHits(`${arc.shortLabel}-SCAP`) ?? 0;
            const mslCrits = forceUnit?.getCommittedCritHits(`${arc.shortLabel}-MSL`) ?? 0;
            return {
                ...arc,
                effDmgS: this.applyVesselCritReduction(arc.dmgS, stdCrits),
                effDmgM: this.applyVesselCritReduction(arc.dmgM, stdCrits),
                effDmgL: this.applyVesselCritReduction(arc.dmgL, stdCrits),
                effDmgE: this.applyVesselCritReduction(arc.dmgE, stdCrits),
                effCapS: this.applyVesselCritReduction(arc.capS, capCrits),
                effCapM: this.applyVesselCritReduction(arc.capM, capCrits),
                effCapL: this.applyVesselCritReduction(arc.capL, capCrits),
                effCapE: this.applyVesselCritReduction(arc.capE, capCrits),
                effScapS: this.applyVesselCritReduction(arc.scapS, scapCrits),
                effScapM: this.applyVesselCritReduction(arc.scapM, scapCrits),
                effScapL: this.applyVesselCritReduction(arc.scapL, scapCrits),
                effScapE: this.applyVesselCritReduction(arc.scapE, scapCrits),
                effMslS: this.applyVesselCritReduction(arc.mslS, mslCrits),
                effMslM: this.applyVesselCritReduction(arc.mslM, mslCrits),
                effMslL: this.applyVesselCritReduction(arc.mslL, mslCrits),
                effMslE: this.applyVesselCritReduction(arc.mslE, mslCrits),
            };
        });
    });

    /**
     * Apply vessel weapon crit reduction: 25% reduction per crit hit. 4 hits = 100% reduction.
     * @param baseValue The base damage value (number or string)
     * @param critHits Number of crit hits applied
     * @returns The adjusted damage value as a string
     */
    private applyVesselCritReduction(baseValue: number | string | undefined, critHits: number): string {
        // If it's already a string (like '—') or not a number, return as-is
        if (baseValue === undefined || baseValue === null || typeof baseValue === 'string') {
            return String(baseValue ?? '—');
        }
        
        if (critHits <= 0) return String(baseValue);
        
        // Apply 25% reduction per hit, 1 hit = 25%, 2 hits = 50%, 3 hits = 75%, 4 hits = 100%
        const effectiveCrits = Math.min(critHits, 4);
        const reductionFactor = 1 - (effectiveCrits * 0.25);
        const reducedValue = Math.floor(baseValue * reductionFactor);
        
        return reducedValue <= 0 ? '0' : String(reducedValue);
    }
}
