// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { TestBed } from '@angular/core/testing';

import { PageViewerPresentationService } from './page-viewer-presentation.service';

describe('PageViewerPresentationService', () => {
    let service: PageViewerPresentationService;

    beforeEach(() => {
        TestBed.configureTestingModule({
            providers: [PageViewerPresentationService]
        });

        service = TestBed.inject(PageViewerPresentationService);
    });

    it('updates selected wrapper classes using the current unit id', () => {
        const selectedWrapper = document.createElement('div');
        selectedWrapper.dataset['unitId'] = 'unit-a';
        const otherWrapper = document.createElement('div');
        otherWrapper.dataset['unitId'] = 'unit-b';
        otherWrapper.classList.add('selected');

        service.updateSelectedPageHighlight([selectedWrapper, otherWrapper], 'unit-a');

        expect(selectedWrapper.classList.contains('selected')).toBeTrue();
        expect(otherWrapper.classList.contains('selected')).toBeFalse();
    });

    it('toggles fluff visibility on displayed unit svgs', () => {
        const svg = createSheetSvg();
        const displayedUnits = [{ recordSheet: () => svg }] as never[];

        service.setDisplayedFluffImageVisibility(displayedUnits, true);

        expect(getFluffElement(svg)?.style.display).toBe('block');
        expect(getReferenceTable(svg)?.style.display).toBe('none');

        service.setDisplayedFluffImageVisibility(displayedUnits, false);

        expect(getFluffElement(svg)?.style.display).toBe('none');
        expect(getReferenceTable(svg)?.style.display).toBe('block');
    });

    it('applies fluff visibility to shadow wrapper svgs', () => {
        const wrapper = document.createElement('div');
        const svg = createSheetSvg();
        wrapper.appendChild(svg);

        service.setShadowFluffImageVisibility([wrapper as HTMLDivElement], true);

        expect(getFluffElement(svg)?.style.display).toBe('block');
        expect(getReferenceTable(svg)?.style.display).toBe('none');
    });
});

function createSheetSvg(): SVGSVGElement {
    const svgNs = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNs, 'svg');
    const artwork = document.createElementNS(svgNs, 'image');
    artwork.setAttribute('id', 'fluff-image-injected');
    svg.appendChild(artwork);

    const referenceTable = document.createElementNS(svgNs, 'g');
    referenceTable.classList.add('referenceTable');
    referenceTable.setAttribute('data-mekbay-region', 'center-panel');
    svg.appendChild(referenceTable);

    return svg as SVGSVGElement;
}

function getFluffElement(svg: SVGSVGElement): SVGElement | null {
    return svg.getElementById('fluff-image-injected') as SVGElement | null;
}

function getReferenceTable(svg: SVGSVGElement): SVGGraphicsElement | null {
    return svg.querySelector('.referenceTable');
}
