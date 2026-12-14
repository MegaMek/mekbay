// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { OAuthProvider } from '../../models/account-auth.model';

@Component({
    selector: 'button[oauthProviderButton]',
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'bt-button provider-action-button',
        '[attr.data-provider]': 'provider()',
    },
    template: `
        @if (provider(); as name) {
            <img [src]="'/images/' + name + '.svg'" alt="" />
        }
        <ng-content select="svg" />
        <span><ng-content /></span>
    `,
    styleUrl: './oauth-provider-button.component.scss',
})
export class OAuthProviderButtonComponent {
    readonly provider = input<OAuthProvider>();
}
