// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { CBTGameRules } from '../../models/rules/game-rules';
import { splitTargetCalculatorByOwner, type TargetingTarget } from '../../models/runtime/targeting-target';
import {
    calculateTargetTnModifierBreakdown, isStaticTargetType, TN_TARGET_UNIT_TYPE_OPTIONS,
    type TnTargetNumberCalculatorState,
} from '../../models/target-number-calculator.model';
import { unitBuildingLevelNumber, unitWaterDepthNumber } from '../../models/unit-cover.model';
import { getUnitConditionDefinition, NARC_CONDITION_COLOR } from '../../models/unit-status-presentation';
import { resolveTargetGuidance, type TargetGuidanceCapabilities } from '../../utils/inventory-target-number.util';
import { TN_STEALTH_CHOICES, stealthChoiceId, stealthChoiceLabel, stealthChoiceModifiers } from './tn-stealth-choices';

export interface TargetModifierPill {
    label: string;
    modifier?: number;
    clear?: TnTargetNumberCalculatorState;
    accentColor?: string;
    invalidReason?: string;
    custom?: boolean;
}

/** Show the selected facts even when their effect depends on the weapon, range, or attack resolution. */
export function targetConditionPills(
    target: TargetingTarget, rules: CBTGameRules, capabilities: TargetGuidanceCapabilities,
): TargetModifierPill[] {
    const state = target.tnCalculator ?? {};
    const type = target.unitType;
    const staticTarget = isStaticTargetType(type);
    const useCalculator = target.manualTnModifier === undefined;
    const breakdown = useCalculator
        ? calculateTargetTnModifierBreakdown({ ...state, unitType: type, range: target.distance }, rules)
        : [];
    const effects = new Map(breakdown.map(entry => [entry.id, entry]));
    const pills: TargetModifierPill[] = [];
    function add(label: string, clear?: TnTargetNumberCalculatorState, modifier?: number,
        style?: Pick<TargetModifierPill, 'accentColor' | 'invalidReason' | 'custom'>) {
        const editable = clear && !(target.readOnly && splitTargetCalculatorByOwner(clear).encounter);
        pills.push({ label, ...(editable && { clear }), ...(modifier !== undefined && { modifier }), ...style });
    }

    const tagged = state.tagged && rules.allowsTagDesignation(type);
    if (tagged) {
        add('Tagged', { tagged: false, ...(state.spotterDeclaredAttacks === 'tag' && { spotterDeclaredAttacks: true }) },
            undefined, useCalculator && capabilities.semiGuided ? { accentColor: getUnitConditionDefinition('tagged').color } : undefined);
    }
    for (const key of ['narcAboveWater', 'narcUnderwater'] as const) {
        if (!state[key]) continue;
        const guidance = resolveTargetGuidance({ [key]: true, ecmShielded: state.ecmShielded }, type, capabilities, rules);
        const label = key === 'narcUnderwater' ? 'NARC (underwater)' : state.narcUnderwater ? 'NARC (above water)' : 'NARC';
        add(label, { [key]: false }, undefined, useCalculator ? {
            ...(guidance.narcRelevant && { accentColor: NARC_CONDITION_COLOR }),
            ...(guidance.narcUnavailableReason && { invalidReason: guidance.narcUnavailableReason === 'ecm-shielded'
                ? 'NARC guidance is suppressed by ECM' : 'NARC guidance is unavailable across this water layer' }),
        } : undefined);
    }
    if (state.ecmShielded) add('ECM shielded', { ecmShielded: false });
    if (state.angelEcm) add('Hostile Angel ECM', { angelEcm: false });
    if (state.targetLevelDifference) {
        const level = state.targetLevelDifference;
        add(`Target level ${level > 0 ? '+' : ''}${level}`, { targetLevelDifference: 0 });
    }

    const stealthId = stealthChoiceId(state.stealth, state.stealthSystem);
    const stealth = state.stealth && TN_STEALTH_CHOICES.find(choice => choice.id === stealthId);
    if (state.stealth) add(stealth ? stealthChoiceLabel(stealth, type) : 'Stealth', { stealth: false, stealthSystem: undefined });
    if (type && type !== 'mek-biped') {
        const identity = TN_TARGET_UNIT_TYPE_OPTIONS.find(option => option.value === type)!;
        add(identity.label, undefined, effects.get('battle-armor')?.modifier);
    }
    if (type === 'vtol-wige' && state.vtol) add('VTOL rotorcraft', { vtol: false });
    if (type === 'vehicle' && !state.waterDepth && state.surfaceVessel) add('Surface vessel', { surfaceVessel: false });
    if (!staticTarget) {
        if (state.isAirborne) add('Airborne', { isAirborne: false }, effects.get('airborne')?.modifier);
        const movement = state.targetMovementBracket;
        const moved = movement && movement !== '0-2' ? movement : state.targetMovementDistance;
        if (moved) {
            add(`Moved ${moved}`, {
                targetMovementBracket: '0-2', targetMovementDistance: 0,
                ...(stealth && stealth.movementProfile && { stealth: stealthChoiceModifiers(stealth, 0) }),
            }, effects.get('target-movement')?.modifier);
        }
        if (state.skidding && rules.supportsSkidding) add('Skidding', { skidding: false }, effects.get('skidding')?.modifier);
        if (state.prone) add('Prone', { prone: false }, effects.get('prone')?.modifier);
    }
    if (staticTarget || state.immobile) add('Immobile', staticTarget ? undefined : { immobile: false }, effects.get('immobile')?.modifier);
    if (state.interveningWoods && state.interveningWoods !== 'none') {
        add(state.interveningWoods === 'light1' ? '1 light wood in LOS' : '2 light woods or 1 heavy in LOS',
            { interveningWoods: 'none' }, effects.get('intervening-woods')?.modifier);
    }
    const partial = effects.get('partial-cover');
    if (state.waterDepth) {
        add(`Depth ${unitWaterDepthNumber(state.waterDepth)}`, { waterDepth: undefined }, partial?.modifier);
    } else if (state.buildingCover) {
        add(`Building lv${unitBuildingLevelNumber(state.buildingCover)}`, {
            buildingCover: undefined, shelteringBuilding: undefined, buildingCf: undefined, levelsBelowRoof: undefined,
            insideTargetBuilding: undefined, infantryBuildingType: undefined,
        }, effects.get('building-cover')?.modifier ?? partial?.modifier);
        if (state.insideTargetBuilding) add('Inside same building', { insideTargetBuilding: undefined });
        if (state.shelteringBuilding) add(`Shelter ${state.shelteringBuilding.location}`, { shelteringBuilding: undefined });
        if (state.levelsBelowRoof) add(`Levels to roof ${state.levelsBelowRoof}`, state.shelteringBuilding ? undefined : { levelsBelowRoof: undefined });
        if (state.buildingCf !== undefined) add(`Building CF ${state.buildingCf}`, state.shelteringBuilding ? undefined : { buildingCf: undefined });
    } else {
        if (state.targetHexCover && state.targetHexCover !== 'none' && type !== 'terrain') {
            add(state.targetHexCover === 'heavy' ? 'Heavy Wood' : 'Light Wood', { targetHexCover: 'none' }, effects.get('target-hex-cover')?.modifier);
        }
        if (state.partialCover && !staticTarget) add('Partial Cover', { partialCover: false }, partial?.modifier);
    }
    if ((state.buildingCover || type === 'building') && state.infantryBuildingType) {
        add(`Building type: ${state.infantryBuildingType}`, { infantryBuildingType: undefined });
    }
    if (state.secondaryTarget) add('Secondary', { secondaryTarget: false }, effects.get('secondary-target')?.modifier);
    if (state.secondaryTargetSideBack && rules.supportsSecondaryTargetSideBack) {
        add('Secondary (Side/Back)', { secondaryTargetSideBack: false }, effects.get('secondary-target-side-back')?.modifier);
    }
    if (state.largeTarget) add('Large', { largeTarget: false }, effects.get('large-target')?.modifier);
    if (state.customModifier) {
        const label = useCalculator ? 'Custom' : `Custom (${state.customModifier > 0 ? '+' : ''}${state.customModifier})`;
        add(label, { customModifier: undefined }, effects.get('custom')?.modifier, { custom: true });
    }
    if (state.indirectFire) {
        add('Indirect', { indirectFire: false }, effects.get('indirect-fire')?.modifier);
        if (state.spotterMoveMode && state.spotterMoveMode !== 'stationary') {
            add(`Spotter ${state.spotterMoveMode}`, { spotterMoveMode: 'stationary' }, effects.get('spotter-movement')?.modifier);
        }
        if (state.spotterDeclaredAttacks) {
            add(state.spotterDeclaredAttacks === 'tag' && tagged ? 'Spotter attacked after TAG' : 'Spotter attacked',
                { spotterDeclaredAttacks: false }, effects.get('spotter-declared-attack')?.modifier);
        }
    }
    return pills;
}
