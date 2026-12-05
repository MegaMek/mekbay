// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { clusterHits, expectedClusterHits } from './cluster-hit-table';

describe('clusterHits', () => {
  it('reads the printed columns at the roll boundaries', () => {
    expect(clusterHits(2, 6)).toBe(2);
    expect(clusterHits(12, 6)).toBe(6);
    expect(clusterHits(7, 40)).toBe(24);
  });

  it('uses the Total Warfare rack-8 column', () => {
    expect(Array.from({ length: 11 }, (_, i) => clusterHits(i + 2, 8)))
      .toEqual([3, 3, 4, 4, 5, 5, 5, 6, 6, 8, 8]);
  });

  it('returns zero for invalid rack sizes', () => {
    expect(clusterHits(7, 0)).toBe(0);
    expect(clusterHits(7, 2.5)).toBe(0);
  });

  it('splits sizes the table lacks at its largest smaller row, reading both parts on one roll', () => {
    expect(clusterHits(7, 31)).toBe(clusterHits(7, 30) + clusterHits(7, 1));
    expect(clusterHits(7, 45)).toBe(clusterHits(7, 40) + clusterHits(7, 5));
  });

  it('rejects rolls outside the 2d6 result range', () => {
    expect(() => clusterHits(1, 6)).toThrowError(RangeError);
    expect(() => clusterHits(13, 6)).toThrowError(RangeError);
    expect(() => clusterHits(7.5, 6)).toThrowError(RangeError);
  });
});

describe('expectedClusterHits', () => {
  it('weights the hits by the number of ways to roll each 2d6 total', () => {
    expect(expectedClusterHits(2)).toBe(51 / 36);
    expect(expectedClusterHits(8)).toBe(183 / 36);
    expect(expectedClusterHits(21)).toBe(490 / 36);
    expect(expectedClusterHits(30)).toBe(19);
    expect(expectedClusterHits(40)).toBe(914 / 36);
  });

  it('includes split columns inside and above the lookup range', () => {
    expect(expectedClusterHits(31)).toBe(20);
    expect(expectedClusterHits(45)).toBe(1028 / 36);
  });

  it('clamps modified rolls to the table and keeps separate means for each bonus', () => {
    for (const bonus of [-1, 0, 1, 2, 3] as const) {
      for (const size of [10, 12, 40, 45]) {
        let total = 0;
        for (let first = 1; first <= 6; first++) {
          for (let second = 1; second <= 6; second++) {
            total += clusterHits(Math.max(2, Math.min(12, first + second + bonus)), size);
          }
        }
        expect(expectedClusterHits(size, bonus)).toBe(total / 36);
      }
    }
  });
});
