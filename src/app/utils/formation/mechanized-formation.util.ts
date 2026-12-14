// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { GameSystem } from '../../models/common.model';
import type { Faction } from '../../models/factions.model';
import { parseASSpecials } from '../as-special-filter.util';
import { hasTransportSpecial } from '../org/org-facts.util';
import { isClan } from '../org/org-registry.util';
import type { OrgUnit } from '../org/org-types';
import { orgUnitFromFormationUnit } from '../org/org-unit-adapter.util';
import type { FormationUnitLike } from './formation-facts.util';

function capacity(unit: OrgUnit, token: 'CAR' | 'IT'): number {
    if (!('specials' in unit.as)) return 0;
    return parseASSpecials(unit.as.specials).occurrences.find(s => s.token === token)?.values[0]?.rank ?? 0;
}

// AS:CE pp. 38, 121. Each infantry unit must fit in one transport. External riders
// use one mount per carrier, independently of internal infantry transport space.
function canCarryAll(carriers: OrgUnit[], infantry: OrgUnit[]): boolean {
    const mounts = carriers.filter(unit => ['BM', 'IM', 'CV', 'SV'].includes(unit.as.TP)
        && !unit.subtype.includes('Fixed Wing Support Vehicle'));
    const omni = mounts.filter(unit => unit.omni || ('specials' in unit.as && unit.as.specials.includes('OMNI'))).length;
    const bays = carriers.map(unit => capacity(unit, 'IT')).filter(size => size > 0);
    const riders = infantry.map(unit => ({
        size: capacity(unit, 'CAR'),
        mec: hasTransportSpecial(unit, 'MEC'),
        xmec: hasTransportSpecial(unit, 'XMEC'),
    })).sort((a, b) => (b.size || Infinity) - (a.size || Infinity));

    function place(index: number, omniFree: number, otherFree: number): boolean {
        if (index === riders.length) return true;
        const { size, mec, xmec } = riders[index];
        // A larger rider has first claim on the least flexible compatible mount.
        if (xmec && otherFree) return place(index + 1, omniFree, otherFree - 1);
        if ((mec || xmec) && omniFree) return place(index + 1, omniFree - 1, otherFree);
        if (!size) return false;
        const tried = new Set<number>();
        for (let i = 0; i < bays.length; i++) {
            if (bays[i] < size || tried.has(bays[i])) continue;
            tried.add(bays[i]);
            bays[i] -= size;
            if (place(index + 1, omniFree, otherFree)) return true;
            bays[i] += size;
        }
        return false;
    }
    return place(0, omni, mounts.length - omni);
}

/** Transient combined formations can retain separate organizational groups. */
export function mechanizedCarriers(
    units: readonly FormationUnitLike[], system: GameSystem, faction: Faction,
): FormationUnitLike[] | undefined {
    const classic = system === GameSystem.CBT;
    // CO p. 64. Clan Novas are handled by their own Star/Point organization rules.
    if (classic && isClan(faction)) return;
    const count = faction.name.includes('Word of Blake') ? 6 : 4;
    if (classic && units.length !== count * 2) return;
    const infantry: OrgUnit[] = [];
    const transports: OrgUnit[] = [];
    const carriers = units.filter(member => {
        const unit = orgUnitFromFormationUnit(member);
        if (unit.as.TP !== 'BA' && unit.as.TP !== 'CI') {
            transports.push(unit);
            return true;
        }
        infantry.push(unit);
        return false;
    });
    if (!infantry.length || !carriers.length) return;
    if (classic) {
        if (infantry.length !== count || !transports.every(unit => unit.type === 'Mek')
            || !infantry.every(unit => unit.as.TP === 'BA' && (hasTransportSpecial(unit, 'MEC') || hasTransportSpecial(unit, 'XMEC')))
            || infantry.filter(unit => !hasTransportSpecial(unit, 'XMEC')).length > transports.filter(unit => unit.omni).length) return;
    } else if (!canCarryAll(transports, infantry)) return;
    return carriers;
}
