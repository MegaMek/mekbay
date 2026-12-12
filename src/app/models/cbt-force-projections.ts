// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { CBTForceBattleValueBreakdown } from './cbt-force-battle-value';
import type { C3State } from './cbt-force.types';
import { hasMekRuntime,hasNonMekRuntime,type CBTMekUnitSnapshot,type CBTNonMekUnitSnapshot,type CBTUnitSnapshot } from './cbt-unit-snapshot';
import type { CBTUnitStore } from './cbt-unit-store';
import type { UnitModifierBreakdownEntry } from './combat-modifier';
import type { CBTForceMember } from './force-member.model';
import { canChangeAirborneGround,getMotiveModeLabel,getMotiveModesByUnit,motiveModeFactsForEntity,type MotiveModes } from './motiveModes.model';
import type { OptionalRules } from './options.model';
import { ATTACK_MOVEMENT_MODIFIER_BREAKDOWN_PRIORITY } from './rules/game-rules';
import type { TargetRegistrySnapshot } from './runtime/encounter-runtime';
import { projectMekEquipmentPanel,type EquipmentPanelSnapshot,type WeaponAttackContext } from './runtime/equipment-panel';
import type { MekMovementModeV2 } from './runtime/mek-movement-psr-v2';
import { projectMekRecordSheet,projectMekUnitStatus,type MekRecordSheetSnapshot,type MekUnitStatusSnapshot } from './runtime/mek-record-sheet';
import { mekAttackMovementModifier,projectMekTurnPanel,type MekTurnPanelSnapshot } from './runtime/mek-turn-panel';
import { canSwitchNonMekAirGroundState } from './runtime/non-mek-airborne-state';
import { projectNonMekEquipmentPanel } from './runtime/non-mek-equipment-panel';
import { projectNonMekRecordSheet,type NonMekRecordSheetSnapshot } from './runtime/non-mek-record-sheet';
import { createPristineNonMekUnitState,freezeNonMekUnitState,nonMekAttackMovementModifier,queryNonMekRuntime } from './runtime/non-mek-unit-instance';
import { createPristineMekState,freezeRuntimeState } from './runtime/runtime-state';
import { queryMekRuntime } from './runtime/unit-instance';

/** What the projections read from their force. */
export interface CBTForceProjectionSources {
    readonly unitStore: Pick<CBTUnitStore, 'mekUnit' | 'nonMekUnit'>;
    snapshot(instanceId: string): CBTUnitSnapshot | null;
    member(instanceId: string): CBTForceMember | null;
    targetRegistry(): TargetRegistrySnapshot;
    battleValueBreakdown(instanceId: string, pristine: boolean): CBTForceBattleValueBreakdown | null;
    pristineBattleValue(instanceId: string): number | null;
    currentBaseBattleValue(instanceId: string): number | null;
    c3State(instanceId: string): C3State;
    optionalRules(): OptionalRules;
    endTurnCalculatesHeat(): boolean;
    turnTracked(): boolean;
}

/**
 * The read side of a CBT force: what record sheets, equipment panels and attack numbers show for one unit,
 * projected from its Entity, runtime state and the force facts around it.
 */
export class CBTForceProjections {
    constructor(private readonly sources: CBTForceProjectionSources) {}

    /** Total entity + runtime record-sheet projection; no SVG participates. */
    public mekRecordSheet(instanceId: string, pristine: boolean): MekRecordSheetSnapshot | null {
        const unit = this.sources.snapshot(instanceId);
        if (!unit || !hasMekRuntime(unit)) return null;
        const runtime = this.mekRuntime(unit, pristine);
        if (!runtime) return null;
        const { state, query } = runtime;
        const registry = this.sources.targetRegistry();
        const adjustedBattleValue = this.sources.battleValueBreakdown(instanceId, pristine)?.adjusted ?? null;
        const member = this.sources.member(instanceId);
        const pristineBattleValue = member?.pristineBattleValue() ?? this.sources.pristineBattleValue(instanceId);
        const battleValue = Object.freeze({
            pristine: pristineBattleValue,
            current: pristine ? pristineBattleValue
                : member?.currentBaseBattleValue() ?? this.sources.currentBaseBattleValue(instanceId),
            adjusted: adjustedBattleValue,
        });
        return Object.freeze({ ...projectMekRecordSheet(
            unit.entity,
            unit.index,
            unit.ruleset,
            state,
            query,
            registry,
            battleValue,
            this.sources.endTurnCalculatesHeat(),
            this.sources.optionalRules(),
        ), editContext: pristine ? Object.freeze({ ...unit.editContext, state }) : unit.editContext });
    }

    /** Small Entity + runtime projection for force-card condition badges. */
    public mekUnitStatus(instanceId: string): MekUnitStatusSnapshot | null {
        const unit = this.sources.snapshot(instanceId);
        return unit && hasMekRuntime(unit)
            ? projectMekUnitStatus(unit.index, unit.state, unit.query)
            : null;
    }

    /** Total non-Mek Entity + sparse-runtime record-sheet projection; no SVG participates. */
    public nonMekRecordSheet(instanceId: string, pristine: boolean): NonMekRecordSheetSnapshot | null {
        const unit = this.sources.snapshot(instanceId);
        if (!unit || !hasNonMekRuntime(unit)) return null;
        const runtime = this.nonMekRuntime(unit, pristine);
        if (!runtime) return null;
        const { state, query } = runtime;
        const adjustedBattleValue = this.sources.battleValueBreakdown(instanceId, pristine)?.adjusted ?? null;
        const pristineBattleValue = this.sources.pristineBattleValue(instanceId);
        if (adjustedBattleValue === null || pristineBattleValue === null) {
            throw new Error(`Non-Mek runtime ${instanceId} has no battle-value projection`);
        }
        return Object.freeze({ ...projectNonMekRecordSheet(
            unit.entity,
            unit.index,
            state,
            unit.ruleset,
            query,
            adjustedBattleValue,
            pristineBattleValue,
            this.sources.endTurnCalculatesHeat(),
            this.sources.turnTracked(),
        ), editContext: pristine ? Object.freeze({ ...unit.editContext, state }) : unit.editContext });
    }

    /**
     * Entity + runtime equipment projection; no summary, SVG, mount, or runtime owner escapes. `pristine` projects the
     * unit as a clean record sheet shows it.
     */
    public equipmentPanel(instanceId: string, pristine: boolean): EquipmentPanelSnapshot | null {
        const registry = this.sources.targetRegistry();
        const unit = this.sources.snapshot(instanceId);
        if (!unit) return null;
        if (hasMekRuntime(unit)) {
            const runtime = this.mekRuntime(unit, pristine);
            return runtime && projectMekEquipmentPanel(
                unit.entity,
                unit.index,
                unit.ruleset,
                runtime.query,
                registry,
                this.sources.optionalRules(),
            );
        }
        if (!hasNonMekRuntime(unit)) return null;
        const runtime = this.nonMekRuntime(unit, pristine);
        return runtime && projectNonMekEquipmentPanel(
            unit.entity,
            unit.index,
            unit.ruleset,
            runtime.state,
            runtime.query,
            registry,
            this.sources.optionalRules(),
        );
    }

    /** Entity + runtime turn projection; the legacy TurnState and sheet DOM are not inputs. */
    public mekTurnPanel(instanceId: string): MekTurnPanelSnapshot | null {
        const unit = this.sources.snapshot(instanceId);
        return unit && hasMekRuntime(unit) ? projectMekTurnPanel(
            unit.entity,
            unit.index,
            unit.ruleset,
            unit.query,
        ) : null;
    }

    /** The attacker facts every target number for this unit's weapons shares. */
    public weaponAttackContext(instanceId: string, panel: EquipmentPanelSnapshot | null): WeaponAttackContext | null {
        const unit = this.sources.snapshot(instanceId);
        if (!unit || !panel) return null;
        const mek = hasMekRuntime(unit) ? unit : null;
        const nonMek = hasNonMekRuntime(unit) ? unit : null;
        const movementMode: MotiveModes | null = mek
            ? mek.query.mekMovementPsrState().movement?.mode ?? null
            : nonMek?.state.turn.movement?.mode ?? null;
        const airborne = mek ? mek.query.turnState().airborne === true : nonMek?.state.turn.airborne === true;
        const modifier = (mode: MotiveModes, isAirborne: boolean): number => mek
            ? mekAttackMovementModifier(mode as MekMovementModeV2, isAirborne, mek.query.conversionMode())
            : nonMekAttackMovementModifier(unit.entity, mode);
        const facts = motiveModeFactsForEntity(unit.entity);
        const movementModifier = movementMode === null ? 0 : modifier(movementMode, airborne);
        const attackModifierBreakdown: readonly UnitModifierBreakdownEntry[] = Object.freeze(movementModifier === 0
            ? []
            : [Object.freeze({
                label: getMotiveModeLabel(movementMode!, facts, airborne),
                modifier: movementModifier,
                priority: ATTACK_MOVEMENT_MODIFIER_BREAKDOWN_PRIORITY,
            })]);
        // Without declared movement the shown numbers miss a modifier whenever the unit could have moved with one.
        const airborneStates = (mek ? canChangeAirborneGround(facts) : canSwitchNonMekAirGroundState(unit.entity))
            ? [false, true]
            : [airborne];
        const c3 = this.sources.c3State(instanceId);
        return Object.freeze({
            gunnery: panel.crew.gunnery,
            pilotingSkill: panel.crew.piloting,
            movementMode,
            attackModifierBreakdown,
            missingMovementModifier: movementMode === null && airborneStates.some(isAirborne =>
                getMotiveModesByUnit(facts, isAirborne).some(mode => modifier(mode, isAirborne) !== 0)),
            allowExtremeRange: this.sources.optionalRules().extremeRange === true,
            c3Available: c3 !== 'none',
            c3DegradationSource: c3 === 'degraded' ? 'unit' : 'none',
        });
    }

    /**
     * A Mek's state and query; `pristine` gives the Mek as built, for clean sheets and their equipment panel: intact
     * mechanics reprojected (resetting sheet fields leaves damage-derived values behind), full ammo bins, rows in order.
     */
    private mekRuntime(unit: CBTMekUnitSnapshot, pristine: boolean) {
        const owned = this.sources.unitStore.mekUnit(unit.instanceId);
        if (!owned) return null;
        if (!pristine) return { state: unit.state, query: unit.query };
        const state = freezeRuntimeState({
            ...createPristineMekState(),
            ammo: new Map([...unit.state.ammo].map(([id, ammo]) => [id, { ...ammo, shotsSpent: 0 }])),
            equipmentRowOrder: unit.state.equipmentRowOrder,
        });
        return { state, query: queryMekRuntime(owned.mechanics(), state) };
    }

    /** A non-Mek's state and query; `pristine` gives it as built, as `mekRuntime` does a Mek. */
    private nonMekRuntime(unit: CBTNonMekUnitSnapshot, pristine: boolean) {
        const owned = this.sources.unitStore.nonMekUnit(unit.instanceId);
        if (!owned) return null;
        if (!pristine) return { state: unit.state, query: owned.query() };
        const state = freezeNonMekUnitState({
            ...createPristineNonMekUnitState(unit.entity),
            ammo: new Map([...unit.state.ammo].map(([id, ammo]) => [id, { ...ammo, shotsSpent: 0 }])),
            equipmentRowOrder: unit.state.equipmentRowOrder,
        });
        return { state, query: queryNonMekRuntime(owned.mechanics(), state) };
    }
}
