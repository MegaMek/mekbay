// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import {
    getVisualCamoTnModifiers,
    TN_CHAMELEON_MODIFIERS,
    TN_CHAMELEON_NULL_SIGNATURE_MODIFIERS,
    TN_NULL_SIGNATURE_MODIFIERS,
    TN_STANDARD_STEALTH_MODIFIERS,
    type TnVisualCamoSystem,
    type TnStealthState,
    type TnStealthModifiers,
    type TnStealthSystem,
    type TnTargetUnitType,
} from '../../models/target-number-calculator.model';

export type TnStealthChoiceId = 'none' | 'custom' | TnStealthSystem;

interface TnStealthChoice {
    readonly id: TnStealthChoiceId;
    readonly label: string;
    readonly infantryLabel?: string;
    readonly profile?: TnStealthModifiers;
    readonly movementProfile?: TnVisualCamoSystem;
    readonly targetTypes?: readonly TnTargetUnitType[];
}

const INFANTRY_IGNORES_STEALTH = { short: 0, medium: 0, long: 0 } as const;
const TN_MEK_TARGET_TYPES: readonly TnTargetUnitType[] = ['mek-biped', 'mek-quad', 'mek-tripod'];
const TN_STEALTH_ARMOR_TARGET_TYPES: readonly TnTargetUnitType[] = [
    ...TN_MEK_TARGET_TYPES,
    'vehicle',
    'vtol-wige',
    'aero',
];
const TN_BATTLE_ARMOR_TARGET_TYPES: readonly TnTargetUnitType[] = ['battle-armor'];
const TN_MIMETIC_CAMO_TARGET_TYPES: readonly TnTargetUnitType[] = ['battle-armor', 'infantry'];
export const TN_STEALTH_CHOICES: readonly TnStealthChoice[] = [
    { id: 'none', label: 'No Stealth' },
    { id: 'stealth-armor', label: 'Stealth', profile: TN_STANDARD_STEALTH_MODIFIERS, targetTypes: TN_STEALTH_ARMOR_TARGET_TYPES },
    { id: 'null-signature', label: 'Null Signature', profile: TN_NULL_SIGNATURE_MODIFIERS, targetTypes: TN_MEK_TARGET_TYPES },
    { id: 'chameleon', label: 'Chameleon LPS', profile: TN_CHAMELEON_MODIFIERS, targetTypes: TN_MEK_TARGET_TYPES },
    { id: 'chameleon-null', label: 'Chameleon + Null Signature', profile: TN_CHAMELEON_NULL_SIGNATURE_MODIFIERS, targetTypes: TN_MEK_TARGET_TYPES },
    { id: 'ba-basic', label: 'BA Stealth (Basic/Prototype)', profile: { short: 0, medium: 1, long: 2, conventionalInfantry: INFANTRY_IGNORES_STEALTH }, targetTypes: TN_BATTLE_ARMOR_TARGET_TYPES },
    { id: 'ba-standard', label: 'BA Stealth', profile: { short: 1, medium: 1, long: 2, conventionalInfantry: INFANTRY_IGNORES_STEALTH }, targetTypes: TN_BATTLE_ARMOR_TARGET_TYPES },
    { id: 'ba-improved', label: 'BA Stealth (Improved)', profile: { short: 1, medium: 2, long: 3, conventionalInfantry: INFANTRY_IGNORES_STEALTH }, targetTypes: TN_BATTLE_ARMOR_TARGET_TYPES },
    { id: 'mimetic', label: 'BA Mimetic', infantryLabel: 'Camo (Sneak/Dermal)', movementProfile: 'mimetic', targetTypes: TN_MIMETIC_CAMO_TARGET_TYPES },
    { id: 'simple-camo', label: 'Simple Camo', movementProfile: 'simple-camo', targetTypes: TN_BATTLE_ARMOR_TARGET_TYPES },
];

export function stealthChoiceSupportsUnitType(choice: TnStealthChoice, unitType: TnTargetUnitType): boolean {
    return !choice.targetTypes || choice.targetTypes.includes(unitType);
}

export function stealthChoiceProfile(state: TnStealthState | undefined): TnStealthModifiers | undefined {
    if (!state) return undefined;
    return state === true ? TN_STANDARD_STEALTH_MODIFIERS : state;
}

function sameStealthProfile(left: TnStealthModifiers, right: TnStealthModifiers): boolean {
    const leftInfantry = left.conventionalInfantry ?? left;
    const rightInfantry = right.conventionalInfantry ?? right;
    return left.short === right.short
        && left.medium === right.medium
        && left.long === right.long
        && left.secondaryTargetRestricted === right.secondaryTargetRestricted
        && leftInfantry.short === rightInfantry.short
        && leftInfantry.medium === rightInfantry.medium
        && leftInfantry.long === rightInfantry.long;
}

export function stealthChoiceModifiers(
    choice: TnStealthChoice | undefined,
    targetMoveDistance: number,
): TnStealthModifiers | undefined {
    if (!choice) return undefined;
    return choice.movementProfile
        ? getVisualCamoTnModifiers(choice.movementProfile, targetMoveDistance)
        : choice.profile;
}

export function stealthChoiceId(
    state: TnStealthState | undefined,
    system?: TnStealthSystem,
): TnStealthChoiceId {
    if (system && TN_STEALTH_CHOICES.some(choice => choice.id === system)) return system;
    const profile = stealthChoiceProfile(state);
    if (!profile) return 'none';
    const fixedChoice = TN_STEALTH_CHOICES.find(choice => choice.profile && sameStealthProfile(choice.profile, profile));
    if (fixedChoice) return fixedChoice.id;
    return profile.short === profile.medium && profile.medium === profile.long
        ? 'mimetic'
        : 'custom';
}

export function stealthChoiceLabel(choice: TnStealthChoice, unitType: TnTargetUnitType | undefined): string {
    return unitType === 'infantry' ? choice.infantryLabel ?? choice.label : choice.label;
}
