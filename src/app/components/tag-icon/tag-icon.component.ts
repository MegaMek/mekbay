// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, input } from '@angular/core';

const TAG = 'M3 4v7.6a1 1 0 0 0 .3.7l8.4 8.4a1 1 0 0 0 1.4 0l7.6-7.6a1 1 0 0 0 0-1.4L12.3 3.3a1 1 0 0 0-.7-.3H4a1 1 0 0 0-1 1z';
const HOLE = 'M7.6 6a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2z';

/**
 * The price tag that stands for tags, on units and forces alike: an outline, or `filled` once something is tagged.
 * It has no plus sign, so it never reads as "add unit". Consumers set its width and color.
 */
@Component({
    selector: 'tag-icon',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { 'aria-hidden': 'true' },
    template: `
        <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" focusable="false">
            @if (filled()) {
                <path fill="currentColor" fill-rule="evenodd" [attr.d]="solid" />
            } @else {
                <path [attr.d]="outline" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
                <circle cx="7.6" cy="7.6" r="1.6" fill="currentColor" />
            }
        </svg>
    `,
    styles: `
        :host { display: inline-flex; flex-shrink: 0; width: 22px; aspect-ratio: 1; }
        svg { display: block; width: 100%; height: 100%; }
    `,
})
export class TagIconComponent {
    readonly filled = input(false);
    protected readonly outline = TAG;
    protected readonly solid = `${TAG} ${HOLE}`;
}
