// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import type { AvailableAuthProvider, OAuthProvider } from '../../models/account-auth.model';
import { OAuthProviderButtonComponent } from './oauth-provider-button.component';

export interface OAuthProviderPickerDialogData {
    title: string;
    message: string;
    providers: AvailableAuthProvider[];
    actionLabel?: string;
    dismissLabel?: string;
}

export type OAuthProviderPickerDialogResult = OAuthProvider | 'dismiss';

@Component({
    selector: 'oauth-provider-picker-dialog',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [OAuthProviderButtonComponent],
    host: {
        class: 'fullscreen-dialog-host glass'
    },
    template: `
    <div class="content">
        <h2>{{ data.title }}</h2>
        <p class="subtitle">{{ data.message }}</p>

        <div class="provider-actions">
            @for (provider of data.providers; track provider.provider) {
            <button oauthProviderButton class="provider-login-button picker" [provider]="provider.provider"
                (click)="pick(provider.provider)">
                {{ data.actionLabel ?? 'Sign in' }} with {{ provider.label }}
            </button>
            }
        </div>

        <div class="dialog-actions">
            <button class="bt-button" (click)="dismiss()">{{ data.dismissLabel ?? 'DISMISS' }}</button>
        </div>
    </div>
    `,
    styles: [`
        .content {
            display: block;
            width: min(460px, calc(100dvw - 32px));
            max-width: 460px;
        }

        h2 {
            margin: 8px 0 10px;
            text-align: center;
        }

        .subtitle {
            margin: 0 0 18px;
            color: var(--text-color-secondary);
            text-align: center;
            line-height: 1.45;
        }

        .provider-actions {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            align-items: stretch;
            gap: 0.75rem;
        }

        .provider-actions > .provider-action-button:last-child:nth-child(odd):not(:first-child) {
            grid-column: 1 / -1;
            width: min(100%, calc((100% - 0.75rem) / 2));
            justify-self: center;
        }

        .dialog-actions {
            display: flex;
            justify-content: center;
            margin-top: 16px;
        }

        .dialog-actions .bt-button {
            min-width: 120px;
            padding: 8px 14px;
        }

        @media (max-width: 520px) {
            .provider-actions {
                grid-template-columns: 1fr;
            }

            .provider-actions > .provider-action-button:last-child:nth-child(odd):not(:first-child) {
                grid-column: auto;
                width: 100%;
                justify-self: stretch;
            }
        }
    `]
})
export class OAuthProviderPickerDialogComponent {
    private dialogRef = inject(DialogRef<OAuthProviderPickerDialogResult, OAuthProviderPickerDialogComponent>);
    readonly data = inject<OAuthProviderPickerDialogData>(DIALOG_DATA);

    pick(provider: OAuthProvider) {
        this.dialogRef.close(provider);
    }

    dismiss() {
        this.dialogRef.close('dismiss');
    }
}
