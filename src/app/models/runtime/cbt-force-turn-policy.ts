// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { endTurnCalculatesHeat, realPhasesEnabled, type OptionsService } from '../../services/options.service';
import type { CBTUnitSnapshot } from '../cbt-unit-snapshot';
import { isAntiMekAttack } from '../rules/anti-mek-attack-rules';
import { attackDeclarationOpen } from '../rules/turn-sequence';
import type { AttackerTargetingEdit } from './attacker-targeting-state';
import type { CBTUnitCommand } from './unit-command';

/** Applies the force's current turn options when accepting a sheet command. */
export class CBTForceTurnPolicy {
    constructor(private readonly getOptions: () => OptionsService | null) {}

    prepare(command: CBTUnitCommand): CBTUnitCommand {
        switch (command.type) {
            case 'declare-mek-movement':
            case 'declare-mek-action':
            case 'replace-turn-state': {
                const options = this.getOptions();
                return options && realPhasesEnabled(options) ? { ...command, realPhases: true } : command;
            }
            case 'set-pending-heat': {
                const options = this.getOptions();
                return options && endTurnCalculatesHeat(options) ? { ...command, follow: true } : command;
            }
            default: return command;
        }
    }

    targetEditLockReason(snapshot: CBTUnitSnapshot, edit: AttackerTargetingEdit): string | undefined {
        if (edit.kind === 'set-target-facts') return undefined;
        const action = edit.kind === 'set-action-selection' ? edit.target : null;
        const kind = action?.kind === 'intrinsic'
            ? snapshot.entity.intrinsicWeapons().find(row => row.id === action.actionId)?.kind : undefined;
        const phase = action && !isAntiMekAttack(kind) ? 'physical' : 'weapons';
        return this.declarationLockReason(snapshot, phase);
    }

    firingModeLockReason(snapshot: CBTUnitSnapshot, command: CBTUnitCommand): string | undefined {
        if (command.type === 'set-component-mode' && snapshot.state.attackerTargeting.components.get(command.componentId)?.selection) {
            return this.declarationLockReason(snapshot, 'weapons');
        }
        return undefined;
    }

    private declarationLockReason(snapshot: CBTUnitSnapshot, phase: 'weapons' | 'physical'): string | undefined {
        const options = this.getOptions();
        if (!options || !realPhasesEnabled(options) || attackDeclarationOpen(snapshot.state.turn.turnStep, phase)) return undefined;
        const declaration = phase === 'weapons' ? 'weapon' : 'physical attack';
        return `${snapshot.entity.displayName() || 'This unit'} already confirmed its ${declaration} declaration this turn.`;
    }
}
