// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Injectable } from '@angular/core';

import { ERA_DEFINITIONS } from '../data/era-definitions';
import type { Era } from '../models/eras.model';

/** Era metadata is static. Unit and faction membership lives in MulAvailabilityIndex. */
@Injectable({ providedIn: 'root' })
export class EraIndexService {
    private readonly eras: Era[] = [...ERA_DEFINITIONS];
    private readonly eraNameMap = new Map(this.eras.map(era => [era.name, era]));
    private readonly eraIdMap = new Map(this.eras.map(era => [era.id, era]));

    public getEras(): Era[] {
        return this.eras;
    }

    public getEraByName(name: string): Era | undefined {
        return this.eraNameMap.get(name);
    }

    public getEraById(id: string): Era | undefined {
        return this.eraIdMap.get(id);
    }
}
