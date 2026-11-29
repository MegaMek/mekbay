// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { inject, Injectable } from '@angular/core';
import type { AiContentConsent } from '../models/account-auth.model';
import { LoggerService } from './logger.service';
import { UserStateService } from './userState.service';
import { WsService } from './ws.service';

/** The account's answer to the AI-generated content notice: kept on this device and sent to the account. */
@Injectable({ providedIn: 'root' })
export class AiContentConsentService {
    private readonly userStateService = inject(UserStateService);
    private readonly wsService = inject(WsService);
    private readonly logger = inject(LoggerService);

    /** Undefined until the user answers; only then the notice is shown. */
    readonly consent = this.userStateService.aiContentConsent;

    async set(consent: AiContentConsent): Promise<void> {
        await this.userStateService.setAiContentConsent(consent);

        try {
            await this.wsService.waitForWebSocket();
            const response = await this.wsService.sendAndWaitForResponse(
                { action: 'setAiContentConsent', consent },
                { suppressGlobalError: true },
            );
            if (response?.['success'] !== true) {
                this.logger.warn('The AI content choice was saved locally but not confirmed by the server.');
            }
        } catch (err) {
            this.logger.warn(`The AI content choice could not be saved to the server: ${err}`);
        }
    }
}
