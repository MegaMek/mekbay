// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AiContentConsentService } from '../../services/ai-content-consent.service';

@Component({
    selector: 'ai-content-notice',
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <div class="ai-consent" role="group" aria-label="AI content">
            <p><strong>Intel text and pilot portraits may be AI-generated.</strong></p>
            <p>Rejecting hides Intel descriptions and disables portrait selection. Assigned portraits stay hidden until you accept.</p>
            <p>You can change this in Options → Advanced.</p>
            <div class="actions">
                <button type="button" class="bt-button" (click)="consent.set('accepted')">ACCEPT</button>
                <button type="button" class="bt-button" (click)="consent.set('rejected')">REJECT</button>
            </div>
        </div>
    `,
    styles: `
        :host {
            display: flex;
            overflow: auto;
            padding: 16px;
        }
        .ai-consent {
            margin: auto;
            max-width: 360px;
            padding: 16px 20px;
            border: 1px solid var(--border-color);
            background-color: var(--background-color-menu);
            box-shadow: 0 4px 16px rgba(0, 0, 0, 0.5);
            text-align: center;
            color: var(--text-color);
        }
        p {
            margin: 0 0 8px;
        }
        p + p {
            color: var(--text-color-secondary);
            font-size: 0.9em;
        }
        .actions {
            display: flex;
            justify-content: center;
            gap: 12px;
            margin-top: 12px;
        }
    `,
})
export class AiContentNoticeComponent {
    readonly consent = inject(AiContentConsentService);
}
