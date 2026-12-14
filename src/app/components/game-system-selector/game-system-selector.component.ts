// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

import { GameSystem } from '../../models/common.model';
import { ModeSwitchComponent } from '../mode-switch/mode-switch.component';

@Component({
    selector: 'game-system-selector',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [ModeSwitchComponent],
    templateUrl: './game-system-selector.component.html',
    styleUrl: './game-system-selector.component.scss',
    host: { '[class.loading]': 'disabled()' },
})
export class GameSystemSelectorComponent {
    readonly isAlphaStrike = input.required<boolean>();
    readonly disabled = input.required<boolean>();
    readonly systemChange = output<GameSystem>();
    protected readonly GameSystem = GameSystem;

    protected select(system: GameSystem): void {
        if (!this.disabled()) this.systemChange.emit(system);
    }
}
