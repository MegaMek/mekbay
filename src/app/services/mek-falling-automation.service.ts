// SPDX-License-Identifier: GPL-3.0-or-later

import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

import {
    FallingDamageDialogComponent,
    resolveAutomaticFallingDamage,
    type AcceptedFallingDamageDialogResult,
    type FallingDamageDialogData,
    type FallingDamageDialogResult,
} from '../components/falling-damage-dialog/falling-damage-dialog.component';
import {
    FallingNoticeDialogComponent,
    type FallingNoticeDialogData,
} from '../components/falling-notice-dialog/falling-notice-dialog.component';
import { DialogsService } from './dialogs.service';
import { OptionsService } from './options.service';

/** Presents the origin/next falling workflow while keeping runtime data neutral. */
@Injectable({ providedIn: 'root' })
export class MekFallingAutomationService {
    private readonly dialogs = inject(DialogsService);
    private readonly options = inject(OptionsService);

    async showNotice(data: FallingNoticeDialogData): Promise<void> {
        const notice = this.dialogs.createDialog<void, FallingNoticeDialogComponent, FallingNoticeDialogData>(
            FallingNoticeDialogComponent, { disableClose: true, data },
        );
        await firstValueFrom(notice.closed);
    }

    async resolve(
        data: FallingDamageDialogData,
        options: Readonly<{ interactive?: boolean; deferAutomaticNotice?: boolean }> = {},
    ): Promise<FallingDamageDialogResult | (AcceptedFallingDamageDialogResult & { noticePending: true }) | null> {
        const configured = this.options.cbtAutomationMode('fallingCheck');
        const mode = configured === 'yes' && options.interactive ? 'ask' : configured;
        switch (mode) {
            case 'no':
                return Object.freeze({ action: 'skip' });
            case 'yes': {
                const result = resolveAutomaticFallingDamage(data);
                if (options.deferAutomaticNotice) return { ...result, noticePending: true };
                await this.showNotice({ unitName: data.unitName, orientation: result.orientation });
                return result;
            }
            case 'ask': {
                const ref = this.dialogs.createDialog<FallingDamageDialogResult>(
                    FallingDamageDialogComponent,
                    { disableClose: false, data },
                );
                return (await firstValueFrom(ref.closed)) ?? null;
            }
        }
    }
}
