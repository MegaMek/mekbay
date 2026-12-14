// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injectable } from '@angular/core';
import { FactionsCatalogService } from './mulfactions-catalog.service';

/** Final MUL1 snapshot. Only initialized when the legacy source is selected. */
@Injectable({ providedIn: 'root' })
export class LegacyMulCatalogService extends FactionsCatalogService {
    protected override readonly mulSource = 'mul1';

    protected override get catalogKey(): string {
        return 'legacy-mul';
    }

    protected override get repositoryAssetPath(): string {
        return 'online-assets/static/legacy-mul.json';
    }
}
