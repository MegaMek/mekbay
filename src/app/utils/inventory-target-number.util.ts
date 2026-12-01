// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { AmmoEquipment } from '../models/equipment.model';
import type { ArtilleryRange, ArtilleryShotRange } from '../models/rules/artillery-range';
import { resolveAmmoWeaponProfile } from '../models/ammo-weapon-profile.model';
import {
    activeTargetCalculator,
    type TargetingTarget,
} from '../models/runtime/targeting-target';
import { CORE_2026_GAME_RULES, separateHeatFireModifier, SKILL_BREAKDOWN_PRIORITY, type C3DegradationSource, type CBTGameRules, type ToHitResolution } from '../models/rules/game-rules';
import { modifierTooltipLines, orderHitTargetTooltipLines } from './hit-target-tooltip.util';
import type { UnitModifierBreakdownEntry } from '../models/combat-modifier';
import type { TooltipLine } from '../components/tooltip/tooltip.component';
import { aerospaceRangeBracket, aerospaceRangeLimits, effectiveAerospaceMaximumBracket, isRangeBracketWithinMaximum } from './aerospace-range.util';
import type { ComponentId } from '../models/entity/entity-identifiers';
import type { EntityWeaponHitModifier } from '../models/entity/types/weapon';
import type {
    TnTargetNumberCalculatorState,
    TnRangeBracket,
    TnTargetUnitType,
} from '../models/target-number-calculator.model';

export interface TargetGuidanceCapabilities {
    readonly semiGuided: boolean;
    readonly narcCapableAboveWater: boolean;
    readonly narcCapableUnderwater: boolean;
}

export type NarcGuidanceUnavailableReason = 'ecm-shielded' | 'water-layer';

export interface TargetGuidanceResolution {
    readonly semiGuided: boolean;
    readonly narc: boolean;
    readonly narcRelevant: boolean;
    readonly narcUnavailableReason: NarcGuidanceUnavailableReason | null;
}

export function resolveTargetGuidance(
    calculator: TnTargetNumberCalculatorState | undefined,
    unitType: TnTargetUnitType | undefined,
    capabilities: TargetGuidanceCapabilities,
    gameRules: CBTGameRules = CORE_2026_GAME_RULES,
): TargetGuidanceResolution {
    const narcRelevant = calculator !== undefined
        && (calculator.narcAboveWater === true || calculator.narcUnderwater === true)
        && (capabilities.narcCapableAboveWater || capabilities.narcCapableUnderwater);
    const sameWaterLayer = calculator !== undefined
        && ((calculator.narcAboveWater === true && capabilities.narcCapableAboveWater)
            || (calculator.narcUnderwater === true && capabilities.narcCapableUnderwater));
    const narcUnavailableReason: NarcGuidanceUnavailableReason | null = !narcRelevant
        ? null
        : calculator.ecmShielded === true ? 'ecm-shielded'
            : !sameWaterLayer ? 'water-layer' : null;
    return {
        semiGuided: calculator?.tagged === true
            && capabilities.semiGuided
            && gameRules.allowsTagDesignation(unitType),
        narc: narcRelevant && narcUnavailableReason === null,
        narcRelevant,
        narcUnavailableReason,
    };
}

export interface InventoryTargetNumberAerospaceWeaponFacts {
    readonly capital: boolean;
    readonly maxRangeBracket: TnRangeBracket;
}

/** Immutable component-local input for inventory range and target-number projection. */
export interface InventoryTargetNumberComponentFacts {
    readonly componentId: ComponentId;
    readonly physical: boolean;
    readonly artilleryRange?: ArtilleryRange;
    readonly aerospaceWeapon: InventoryTargetNumberAerospaceWeaponFacts | null;
    /** A conventional platoon's range modifier at each hex distance, null out of range (TW p. 217). */
    readonly infantryRangeModifiers?: readonly (number | null)[] | null;
    /** An energy weapon fired underwater under rules that shift its range bracket (Core p.127). */
    readonly underwaterEnergy?: boolean;
}

export interface InventoryTargetDisplay {
    readonly min: string;
    readonly short: string;
    readonly medium: string;
    readonly long: string;
}

export interface InventoryTargetRangeSelection {
    range: TnRangeBracket;
    maximumRange: TnRangeBracket;
    outOfRange: boolean;
    outOfLongRange: boolean;
    outOfExtremeRange: boolean;
    minimumRangeModifier: number;
    distance: number;
    c3Distance: number | null;
    /** The range modifier at this distance, for attacks ranged hex by hex instead of by bracket. */
    rangeModifier?: number;
    artilleryMode?: ArtilleryShotRange['mode'];
}

export interface InventoryTargetNumberBreakdown {
    total: number;
    lines: TooltipLine[];
    rangeSelection: InventoryTargetRangeSelection;
}

export interface InventoryTargetNumberState {
    text: string;
    breakdown: InventoryTargetNumberBreakdown | null;
    rangeSelection: InventoryTargetRangeSelection | null;
}

export interface InventoryTargetNumberInput {
    targetNumberFacts: InventoryTargetNumberComponentFacts;
    display: InventoryTargetDisplay;
    extremeRange?: number | null;
    allowExtremeRange?: boolean;
    selectedAmmo?: AmmoEquipment | null;
    target: TargetingTarget | null;
    gunnerySkill: number;
    pilotingSkill: number;
    missingMovementModifier?: boolean;
    attackModifierBreakdown: readonly UnitModifierBreakdownEntry[];
    hitResolution: ToHitResolution;
    /** Effective weapon-specific target modifier, when ammunition changes it. */
    targetModifier?: number;
    /** Optional detail behind the effective target modifier. */
    targetModifierBreakdown?: readonly Readonly<{
        label: string;
        modifier: number;
        ignored?: true;
    }>[] | null;
    c3DegradationSource?: C3DegradationSource;
    gameRules?: CBTGameRules;
}

export function inventoryTargetAllowsC3(target: TargetingTarget): boolean {
    return activeTargetCalculator(target)?.indirectFire !== true;
}

export function inventoryTargetUsesC3(target: TargetingTarget): boolean {
    return target.useC3 === true && inventoryTargetAllowsC3(target);
}

export function inventoryTargetRangeSelection(input: Pick<InventoryTargetNumberInput, 'targetNumberFacts' | 'display' | 'extremeRange' | 'allowExtremeRange' | 'target' | 'selectedAmmo' | 'gameRules'>): InventoryTargetRangeSelection | null {
    const target = input.target;
    if (!target) return null;
    const c3Distance = inventoryTargetUsesC3(target) ? target.c3Distance ?? null : null;
    const rangeDistance = c3Distance === null ? target.distance : Math.min(target.distance, c3Distance);
    if (input.targetNumberFacts.physical) return { range: 'short', maximumRange: 'short', outOfRange: false, outOfLongRange: false, outOfExtremeRange: false, minimumRangeModifier: 0, distance: target.distance, c3Distance };

    if (input.targetNumberFacts.aerospaceWeapon) {
        return aerospaceTargetRangeSelection(input.targetNumberFacts.aerospaceWeapon, target, input.selectedAmmo ?? null, c3Distance);
    }

    const artillery = input.targetNumberFacts.artilleryRange;
    if (artillery) {
        const result = artillery.resolve(target.distance, (input.gameRules ?? CORE_2026_GAME_RULES).id,
            activeTargetCalculator(target)?.indirectFire === true, target.unitType, target.tnCalculator?.isAirborne);
        const beyondMaximum = target.distance > artillery.maximumHexes;
        return { range: result.range, maximumRange: 'long', outOfRange: result.outOfRange,
            outOfLongRange: beyondMaximum, outOfExtremeRange: beyondMaximum, minimumRangeModifier: 0,
            distance: target.distance, c3Distance: null, rangeModifier: result.rangeModifier, artilleryMode: result.mode };
    }

    const minimumRangeModifier = inventoryTargetMinimumRangeModifier(input.display.min, target.distance);

    const thresholds = (['short', 'medium', 'long'] as const)
        .map(range => ({ range, value: parseInventoryTargetNumberCell(input.display[range]) }))
        .filter((item): item is { range: 'short' | 'medium' | 'long'; value: number } => item.value !== null);
    if (thresholds.length === 0) return null;
    const normalMaximum = thresholds[thresholds.length - 1];
    const extremeRange = input.extremeRange ?? null;
    const underwaterEnergy = input.targetNumberFacts.underwaterEnergy === true;
    const extremeEnabled = input.allowExtremeRange === true
        && !underwaterEnergy
        && normalMaximum.range === 'long'
        && extremeRange !== null
        && extremeRange > normalMaximum.value;
    const maximumRange = extremeEnabled ? 'extreme' : normalMaximum.range;
    const maximumDistance = extremeEnabled ? extremeRange : normalMaximum.value;
    const outOfLongRange = target.distance > normalMaximum.value;
    const actualOutOfExtremeRange = extremeRange !== null && target.distance > extremeRange;
    const outOfRange = target.distance > maximumDistance;

    const closestUnitRange = thresholds.find(threshold => rangeDistance <= threshold.value)?.range ?? 'extreme';
    const range = c3Distance !== null && !outOfRange && outOfLongRange
        ? nextInventoryRangeBracket(closestUnitRange)
        : closestUnitRange;

    const infantryRangeModifiers = input.targetNumberFacts.infantryRangeModifiers;
    if (infantryRangeModifiers) {
        // A platoon's range modifier is read hex by hex; the bracket only names the band.
        const rangeModifier = infantryRangeModifiers[target.distance] ?? null;
        return {
            range: rangeModifier === null ? maximumRange : range,
            maximumRange,
            outOfRange: rangeModifier === null,
            outOfLongRange: rangeModifier === null,
            outOfExtremeRange: rangeModifier === null,
            minimumRangeModifier: 0,
            distance: target.distance,
            c3Distance: null,
            rangeModifier: rangeModifier ?? 0,
        };
    }

    if (underwaterEnergy) {
        // Core p.127: "always uses a range bracket one higher than its actual bracket ... in all rules aspects";
        // attacks at the weapon's long range (medium, without a long bracket) "cannot be made", a C3 network's shorter
        // bracket included, since C3 leaves maximum range unchanged (p.198). Minimum range is unchanged.
        const actualRange = thresholds.find(threshold => target.distance <= threshold.value)?.range;
        const blocked = outOfRange || actualRange === normalMaximum.range;
        return {
            range: blocked ? range : nextInventoryRangeBracket(range),
            maximumRange,
            outOfRange: blocked,
            outOfLongRange: blocked,
            outOfExtremeRange: blocked,
            minimumRangeModifier,
            distance: target.distance,
            c3Distance
        };
    }

    return {
        range,
        maximumRange,
        outOfRange,
        outOfLongRange,
        outOfExtremeRange: actualOutOfExtremeRange,
        minimumRangeModifier,
        distance: target.distance,
        c3Distance
    };
}

function aerospaceTargetRangeSelection(
    weapon: InventoryTargetNumberAerospaceWeaponFacts,
    target: TargetingTarget,
    selectedAmmo: AmmoEquipment | null,
    c3Distance: number | null
): InventoryTargetRangeSelection {
    // Runtime targets do not yet model altitude or map scale. An Aero target is
    // therefore the explicit signal that the entered distance is an A2A range;
    // all other targets use MegaMek's zero-distance A2G bracket rule.
    const usesAerospaceDistance = target.unitType === 'aero';
    const actualDistance = usesAerospaceDistance ? target.distance : 0;
    const effectiveDistance = c3Distance === null || !usesAerospaceDistance
        ? actualDistance
        : Math.min(actualDistance, c3Distance);
    const limits = aerospaceRangeLimits(weapon);
    const actualRange = aerospaceRangeBracket(actualDistance, limits);
    const effectiveRange = aerospaceRangeBracket(effectiveDistance, limits);
    const maximumRange = aerospaceMaximumRangeBracket(weapon, selectedAmmo);
    const outOfExtremeRange = actualRange === null;
    const outOfRange = outOfExtremeRange
        || !isRangeBracketWithinMaximum(actualRange, maximumRange);

    return {
        range: actualRange === 'extreme' && c3Distance !== null
            ? nextInventoryRangeBracket(effectiveRange ?? 'extreme')
            : effectiveRange ?? 'extreme',
        maximumRange,
        outOfRange,
        outOfLongRange: actualRange === 'extreme' || outOfExtremeRange,
        outOfExtremeRange,
        minimumRangeModifier: 0,
        distance: target.distance,
        c3Distance
    };
}

function aerospaceMaximumRangeBracket(
    weapon: InventoryTargetNumberAerospaceWeaponFacts,
    selectedAmmo: AmmoEquipment | null
): TnRangeBracket {
    return effectiveAerospaceMaximumBracket(weapon, resolveAmmoWeaponProfile(selectedAmmo));
}

export function inventoryTargetNumberState(
    input: InventoryTargetNumberInput,
    rangeSelection: InventoryTargetRangeSelection | null = inventoryTargetRangeSelection(input)
): InventoryTargetNumberState {
    if (!rangeSelection) return { text: '', breakdown: null, rangeSelection };
    if (rangeSelection.outOfRange) return { text: 'X', breakdown: null, rangeSelection };
    const { hitModifier } = separateHeatFireModifier(input.hitResolution);
    if (hitModifier === 'Vs' || hitModifier === '*') {
        return { text: hitModifier, breakdown: null, rangeSelection };
    }
    if (hitModifier === null) return { text: '', breakdown: null, rangeSelection };
    const breakdown = inventoryTargetNumberBreakdown(input, rangeSelection);
    if (input.missingMovementModifier) return { text: 'M?', breakdown, rangeSelection };
    return { text: breakdown === null ? '' : breakdown.total.toString(), breakdown, rangeSelection };
}

export function inventoryTargetNumberBreakdown(
    input: InventoryTargetNumberInput,
    rangeSelection: InventoryTargetRangeSelection | null = inventoryTargetRangeSelection(input)
): InventoryTargetNumberBreakdown | null {
    const target = input.target;
    if (!target) return null;
    if (!rangeSelection) return null;
    const { hitModifier, hitModifierBreakdown, heatFireModifier: separatedHeatFireModifier } = separateHeatFireModifier(input.hitResolution);
    if (typeof hitModifier !== 'number') return null;
    if (input.missingMovementModifier) {
        return {
            total: 0,
            rangeSelection,
            lines: [{ value: 'Select movement to calculate TN', isHeader: true }]
        };
    }

    const physical = input.targetNumberFacts.physical;
    const skillLabel = physical ? 'Piloting' : 'Gunnery';
    const skill = physical ? input.pilotingSkill : input.gunnerySkill;
    const gameRules = input.gameRules ?? CORE_2026_GAME_RULES;
    const rangeModifier = rangeSelection.rangeModifier ?? inventoryTargetRangeModifier(rangeSelection.range);
    const c3Modifier = gameRules.resolveC3TargetingModifier(
        input.c3DegradationSource ?? 'none',
        c3RangeBracketImprovement(input, rangeSelection)
    );
    const c3ModifierValue = c3Modifier?.modifier ?? 0;
    const minimumRangeModifier = rangeSelection.minimumRangeModifier;
    const ammoToHitModifier = physical || !input.selectedAmmo
        ? 0
        : gameRules.resolveToHit({ subject: input.selectedAmmo, range: rangeSelection.range }).value;
    const numericAmmoToHitModifier = typeof ammoToHitModifier === 'number' ? ammoToHitModifier : 0;
    const heatFireModifier = physical ? 0 : separatedHeatFireModifier;
    const terms: TooltipLine[] = [
        { label: skillLabel, value: skill.toString(), priority: SKILL_BREAKDOWN_PRIORITY }
    ];

    terms.push(...modifierTooltipLines(input.attackModifierBreakdown, entry => formatInventoryTargetSignedModifier(entry.modifier)));

    const targetModifier = input.targetModifier ?? target.tnModifier;
    if (input.targetModifierBreakdown !== undefined && input.targetModifierBreakdown !== null) {
        terms.push({
            label: `Target ${target.letter}`,
            value: formatInventoryTargetSignedModifier(targetModifier),
            isHeader: true,
        });
        terms.push(...input.targetModifierBreakdown.map(modifier => ({
            label: modifier.label,
            value: formatInventoryTargetSignedModifier(modifier.modifier),
            nested: true,
            ...(modifier.ignored === true ? { ignored: true as const } : {}),
        })));
    } else if (targetModifier !== 0) {
        terms.push({ label: `Target (${target.letter})`, value: formatInventoryTargetSignedModifier(targetModifier) });
    }

    if (!physical) {
        terms.push({
            label: rangeSelection.artilleryMode ? `Artillery (${rangeSelection.artilleryMode})`
                : rangeSelection.rangeModifier !== undefined
                    ? `Range (${rangeSelection.distance} hex${rangeSelection.distance === 1 ? '' : 'es'})`
                    : `Range (${inventoryTargetRangeDisplayName(rangeSelection.range)})`,
            value: formatInventoryTargetSignedModifier(rangeModifier)
        });
        if (rangeSelection.c3Distance !== null) {
            terms.push({ label: 'C³ Distance', value: `${rangeSelection.c3Distance} (actual ${rangeSelection.distance})` });
        }
        if (c3Modifier) {
            terms.push({
                label: c3Modifier.label,
                value: formatInventoryTargetSignedModifier(c3Modifier.modifier),
                ...(c3Modifier.weakened && { weakened: true })
            });
        }
    }
    if (minimumRangeModifier !== 0) {
        terms.push({ label: 'Minimum Range', value: formatInventoryTargetSignedModifier(minimumRangeModifier), weakened: true });
    }
    terms.push(...modifierTooltipLines(hitModifierBreakdown, entry => formatInventoryTargetSignedModifier(entry.modifier)));
    if (numericAmmoToHitModifier !== 0 && input.selectedAmmo) {
        terms.push({ label: `Ammo (${input.selectedAmmo.shortName})`, value: formatInventoryTargetSignedModifier(numericAmmoToHitModifier) });
    }
    if (heatFireModifier !== 0) {
        terms.push({
            label: 'Heat - Fire Modifier',
            value: formatInventoryTargetSignedModifier(heatFireModifier),
            weakened: true,
            kind: 'heat'
        });
    }

    const attackModifier = input.attackModifierBreakdown.reduce((total, entry) => total + entry.modifier, 0);
    const equipmentHitModifier = hitModifierBreakdown.reduce((total, entry) => total + entry.modifier, 0);
    const total = skill + attackModifier + targetModifier + rangeModifier + c3ModifierValue + minimumRangeModifier + equipmentHitModifier + numericAmmoToHitModifier + heatFireModifier;
    return {
        total,
        lines: [
            ...orderHitTargetTooltipLines(terms),
            { isBreak: true },
            { label: 'Total', value: total.toString(), isHeader: true }
        ],
        rangeSelection
    };
}

function c3RangeBracketImprovement(
    input: InventoryTargetNumberInput,
    effectiveSelection: InventoryTargetRangeSelection
): number {
    if (effectiveSelection.c3Distance === null) return 0;
    const target = input.target;
    if (!target) return 0;
    const actualSelection = inventoryTargetRangeSelection({
        ...input,
        target: { ...target, c3Distance: undefined }
    });
    if (actualSelection?.range === 'extreme' && !actualSelection.outOfRange) {
        return Math.max(0,
            c3RangeBracketIndex(actualSelection)
            - c3RangeBracketIndex(effectiveSelection));
    }
    const c3Selection = inventoryTargetRangeSelection({
        ...input,
        target: {
            ...target,
            distance: Math.min(target.distance, effectiveSelection.c3Distance),
            c3Distance: undefined
        }
    });
    if (!actualSelection || !c3Selection) return 0;

    return Math.max(0,
        c3RangeBracketIndex(actualSelection)
        - c3RangeBracketIndex(c3Selection));
}

function c3RangeBracketIndex(selection: InventoryTargetRangeSelection): number {
    return selection.outOfRange
        ? inventoryRangeBracketIndex(selection.maximumRange) + 1
        : inventoryRangeBracketIndex(selection.range);
}

function inventoryRangeBracketIndex(range: TnRangeBracket): number {
    switch (range) {
        case 'short': return 0;
        case 'medium': return 1;
        case 'long': return 2;
        case 'extreme': return 3;
    }
}

function nextInventoryRangeBracket(range: TnRangeBracket): TnRangeBracket {
    switch (range) {
        case 'short': return 'medium';
        case 'medium': return 'long';
        case 'long':
        case 'extreme': return 'extreme';
    }
}

export function parseInventoryTargetNumberCell(value: string): number | null {
    const text = value.trim();
    if (!/^[-+]?\d+(?:\.\d+)?$/.test(text)) return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : null;
}

export function formatInventoryTargetSignedModifier(value: number): string {
    return value >= 0 ? `+${value}` : value.toString();
}

export function formatPhysicalHitModifier(
    modifier: EntityWeaponHitModifier | undefined,
): string {
    if (modifier === undefined) return '—';
    if (modifier === 'versus') return 'Vs';
    if (modifier === 'variable') return '*';
    return formatInventoryTargetSignedModifier(modifier);
}

function inventoryTargetMinimumRangeModifier(minimumRangeText: string, distance: number): number {
    const min = parseInventoryTargetNumberCell(minimumRangeText);
    if (min === null || min <= 0 || distance > min) return 0;
    return (min - distance) + 1;
}

/** A range bracket's to-hit modifier (TW pp. 109, 235-236). */
export function inventoryTargetRangeModifier(range: TnRangeBracket): number {
    switch (range) {
        case 'medium': return 2;
        case 'long': return 4;
        case 'extreme': return 6;
        default: return 0;
    }
}

function inventoryTargetRangeDisplayName(range: TnRangeBracket): string {
    switch (range) {
        case 'short': return 'Short';
        case 'medium': return 'Medium';
        case 'long': return 'Long';
        case 'extreme': return 'Extreme';
    }
}
