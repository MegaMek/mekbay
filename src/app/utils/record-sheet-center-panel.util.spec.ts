// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import {
  isCenterPanelTarget,
  isPointInCenterPanel,
  resolveCenterPanelElements,
  resolveCenterPanelTables,
  showCenterPanelArtwork,
} from './record-sheet-center-panel.util';

describe('record-sheet-center-panel', () => {
  it('takes every table the sheet marks as its center panel, however they are placed', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    // A Mek sheet stacks two tables with a gap between them; a side chart is not part of the panel.
    const upper = centerTable(rect(10, 20, 100, 80));
    const lower = centerTable(rect(10, 110, 100, 60));
    const sideChart = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    sideChart.classList.add('referenceTable');
    sideChart.getBoundingClientRect = () => rect(10, 20, 100, 80);
    svg.append(upper, lower, sideChart);

    expect(resolveCenterPanelTables(svg)).toEqual([upper, lower]);
    expect(resolveCenterPanelElements(svg)).toEqual([upper, lower]);
    expect(isPointInCenterPanel(svg, 50, 150)).toBeTrue();
    expect(isPointInCenterPanel(svg, 50, 105)).toBeFalse();
  });

  it('shows the artwork in place of the tables and the tables in place of the artwork', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const upper = centerTable(rect(10, 20, 100, 80));
    const lower = centerTable(rect(10, 110, 100, 60));
    const artwork = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    artwork.id = 'fluff-image-injected';
    svg.append(upper, lower, artwork);

    showCenterPanelArtwork(svg, true);
    expect([upper, lower, artwork].map(element => element.style.display)).toEqual(['none', 'none', 'block']);
    expect(resolveCenterPanelElements(svg)).toEqual([upper, lower, artwork]);
    expect(isCenterPanelTarget(svg, artwork)).toBeTrue();

    showCenterPanelArtwork(svg, false);
    expect([upper, lower, artwork].map(element => element.style.display)).toEqual(['block', 'block', 'none']);
  });

  it('keeps the tables of a sheet that has no artwork', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const table = centerTable(rect(10, 20, 100, 80));
    svg.appendChild(table);

    showCenterPanelArtwork(svg, true);

    expect(table.style.display).toBe('block');
  });

  it('recognizes nested descendants but rejects unrelated SVG content', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const table = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    const nestedPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    const outside = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    table.classList.add('referenceTable');
    table.setAttribute('data-mekbay-region', 'center-panel');
    table.appendChild(nestedPath);
    svg.append(table, outside);

    expect(isCenterPanelTarget(svg, nestedPath)).toBeTrue();
    expect(isCenterPanelTarget(svg, table)).toBeTrue();
    expect(isCenterPanelTarget(svg, outside)).toBeFalse();
    expect(isCenterPanelTarget(svg, null)).toBeFalse();
  });

  it('does not treat an untransformed SVG bounding box as client coordinates', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const table = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    table.classList.add('referenceTable');
    table.setAttribute('data-mekbay-region', 'center-panel');
    table.getBoundingClientRect = () => rect(0, 0, 0, 0);
    table.getBBox = () => ({ x: 10, y: 20, width: 100, height: 80 } as DOMRect);
    table.getScreenCTM = () => null;
    svg.appendChild(table);

    expect(isPointInCenterPanel(svg, 50, 50)).toBeFalse();
  });
});

function centerTable(bounds: DOMRect): SVGGElement {
  const table = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  table.classList.add('referenceTable');
  table.setAttribute('data-mekbay-region', 'center-panel');
  table.getBoundingClientRect = () => bounds;
  return table;
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return { left, top, width, height, right: left + width, bottom: top + height } as DOMRect;
}