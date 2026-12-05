// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

/** Total Warfare p. 116. Each row lists the rack size followed by hits for rolls 2 through 12. */
const CLUSTER_HIT_TABLE: readonly (readonly number[])[] = [
    [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1], [2, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2],
    [3, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3], [4, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4],
    [5, 1, 2, 2, 3, 3, 3, 3, 4, 4, 5, 5], [6, 2, 2, 3, 3, 4, 4, 4, 5, 5, 6, 6],
    [7, 2, 2, 3, 4, 4, 4, 4, 6, 6, 7, 7], [8, 3, 3, 4, 4, 5, 5, 5, 6, 6, 8, 8],
    [9, 3, 3, 4, 5, 5, 5, 5, 7, 7, 9, 9], [10, 3, 3, 4, 6, 6, 6, 6, 8, 8, 10, 10],
    [11, 4, 4, 5, 7, 7, 7, 7, 9, 9, 11, 11], [12, 4, 4, 5, 8, 8, 8, 8, 10, 10, 12, 12],
    [13, 4, 4, 5, 8, 8, 8, 8, 11, 11, 13, 13], [14, 5, 5, 6, 9, 9, 9, 9, 11, 11, 14, 14],
    [15, 5, 5, 6, 9, 9, 9, 9, 12, 12, 15, 15], [16, 5, 5, 7, 10, 10, 10, 10, 13, 13, 16, 16],
    [17, 5, 5, 7, 10, 10, 10, 10, 14, 14, 17, 17], [18, 6, 6, 8, 11, 11, 11, 11, 14, 14, 18, 18],
    [19, 6, 6, 8, 11, 11, 11, 11, 15, 15, 19, 19], [20, 6, 6, 9, 12, 12, 12, 12, 16, 16, 20, 20],
    [21, 7, 7, 9, 13, 13, 13, 13, 17, 17, 21, 21], [22, 7, 7, 9, 14, 14, 14, 14, 18, 18, 22, 22],
    [23, 7, 7, 10, 15, 15, 15, 15, 19, 19, 23, 23], [24, 8, 8, 10, 16, 16, 16, 16, 20, 20, 24, 24],
    [25, 8, 8, 10, 16, 16, 16, 16, 21, 21, 25, 25], [26, 9, 9, 11, 17, 17, 17, 17, 21, 21, 26, 26],
    [27, 9, 9, 11, 17, 17, 17, 17, 22, 22, 27, 27], [28, 9, 9, 11, 17, 17, 17, 17, 23, 23, 28, 28],
    [29, 10, 10, 12, 18, 18, 18, 18, 23, 23, 29, 29], [30, 10, 10, 12, 18, 18, 18, 18, 24, 24, 30, 30],
    [40, 12, 12, 18, 24, 24, 24, 24, 32, 32, 40, 40],
];

/** TW p. 218: roll the fewest printed columns, balanced as in the 54-missile example (27 + 27). */
export function battleArmorMissileColumns(missiles: number): number[] {
    if (!Number.isSafeInteger(missiles) || missiles < 1) return [];
    // The table prints columns 1 through 30 and 40. Try the fewest 40s for each candidate roll count.
    for (let rolls = Math.ceil(missiles / 40); ; rolls++) {
        for (let forties = 0; forties <= rolls; forties++) {
            const other = rolls - forties;
            const remaining = missiles - 40 * forties;
            if (remaining < other || remaining > 30 * other) continue;
            return [
                ...Array<number>(forties).fill(40),
                ...Array.from({ length: other }, (_, index) =>
                    Math.floor(remaining / other) + Number(index < remaining % other)),
            ];
        }
    }
}

/** Returns the number of hits for a 2d6 roll and rack size. */
export function clusterHits(roll: number, rackSize: number): number {
    if (!Number.isInteger(roll) || roll < 2 || roll > 12) {
        throw new RangeError(`Cluster table roll must be an integer from 2 through 12; received ${roll}`);
    }
    if (!Number.isInteger(rackSize) || rackSize <= 0) return 0;
    const row = CLUSTER_HIT_TABLE.find(candidate => candidate[0] === rackSize);
    if (row) return row[roll - 1]!;
    // A size the table lacks splits at its largest smaller row, as MegaMek Compute.missilesHit does; the rules give no
    // column for it. Unlike MegaMek, which rolls the remainder again, one roll serves both parts.
    const largest = [...CLUSTER_HIT_TABLE].reverse().find(candidate => candidate[0]! < rackSize)!;
    return largest[roll - 1]! + clusterHits(roll, rackSize - largest[0]!);
}

export type ClusterRollBonus = -1 | 0 | 1 | 2 | 3;

/** Average hits, or average damage when the attack rounds its damage separately for each hit count. */
export function meanClusterResult(rackSize: number, bonus: ClusterRollBonus, damageByHits?: readonly number[]): number {
    let total = 0;
    for (let roll = 2; roll <= 12; roll++) {
        const outcomes = 6 - Math.abs(7 - roll);
        const hits = clusterHits(Math.max(2, Math.min(12, roll + bonus)), rackSize);
        total += outcomes * (damageByHits ? damageByHits[hits]! : hits);
    }
    return total / 36;
}

const largestTableRack = CLUSTER_HIT_TABLE.at(-1)![0]!;
const EXPECTED_HITS_BY_BONUS = ([-1, 0, 1, 2, 3] as const).map(bonus =>
    Array.from({ length: largestTableRack + 1 }, (_, rackSize) => meanClusterResult(rackSize, bonus)));

/** Mean hits on a successful attack with the given bonus to the 2d6 cluster roll. */
export function expectedClusterHits(rackSize: number, bonus: ClusterRollBonus = 0): number {
    if (!Number.isInteger(rackSize) || rackSize < 0) return 0;
    // A larger rack uses split columns. Add its mean to the lookup on first use.
    return EXPECTED_HITS_BY_BONUS[bonus + 1]![rackSize] ??= meanClusterResult(rackSize, bonus);
}
