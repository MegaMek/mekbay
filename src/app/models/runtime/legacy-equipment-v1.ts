// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { isRecord } from '../../utils/json-value.util';
import type { CBTRuleset } from '../cbt-ruleset.model';
import type { BaseEntity } from '../entity/base-entity';
import type { EntityMountedEquipment } from '../entity/types';
import type { Equipment } from '../equipment.model';
import type { JsonObject, JsonValue } from '../persisted-unit-state';
import type { CBTRuntimeComponent, CBTRuntimeEquipment } from './cbt-unit-runtime';
import { componentEscalatingFailureProfile, type ComponentEscalatingFailureProfile } from './component-escalating-failure';
import { rapidFireAutocannonSupportsJamming } from './component-rapid-fire-autocannon';
import { entityAmmoLoadout, entityAmmoLoadouts } from './mek-ammo';
import type { EscalatingFailureRuntimeState } from './runtime-state';

/** V1 sheet rows end in #slot. Direct inventory bins instead end in #catalogRow.bin. */
export function parseLegacyInventoryId(id: string) {
    const match = /^(.*?)@([^#]+)#([0-9]+)(?:\.([0-9]+))?$/u.exec(id);
    if (!match) return { equipment: id || undefined };
    return {
        equipment: match[1],
        location: match[2],
        slotIndex: match[4] === undefined ? Number(match[3]) : undefined,
        binIndex: match[4] === undefined ? undefined : Number(match[4]),
    };
}

export function equipmentNamesMatch(left: string, right: string): boolean {
    return normalizeEquipmentName(left) === normalizeEquipmentName(right);
}

export function normalizeEquipmentName(value: string): string {
    return value.trim().toLowerCase().replace(/^(?:is|clan)/u, '').replace(/[^a-z0-9]+/gu, '');
}

/** Prefer the catalog key so a mixed-tech unit's similarly named mounts do not change bin ordinals. */
export function legacyEquipmentCandidates(
    components: Iterable<CBTRuntimeComponent>, name: string,
): CBTRuntimeEquipment[] {
    const equipment = [...components].filter((c): c is CBTRuntimeEquipment => c.kind === 'equipment');
    const exact = equipment.filter(({ mount }) => mount.equipmentId === name || mount.equipment?.id === name);
    if (exact.length > 0) return exact;
    return equipment.filter(({ mount }) => [mount.equipmentId, mount.equipment?.id, mount.equipment?.name]
        .some(label => label && equipmentNamesMatch(name, label)));
}

export function legacyStateMarker(value: JsonValue | undefined): boolean {
    return value === true || (typeof value === 'number' && Number.isFinite(value));
}

/** An obsolete custom munition must not take the bin's spent shots with it. */
export function legacyAmmoLoadout(
    entity: BaseEntity, mount: EntityMountedEquipment, ruleset: CBTRuleset,
    requested: JsonValue | undefined, issues: string[],
): { capacity: number; munitionOverride?: string } | null {
    const original = entityAmmoLoadout(entity, mount, ruleset);
    if (!original || requested === undefined || requested === original.munitionKey) return original;
    // Some V1 internal names differed in capitalization, e.g. Semi-guided and Semi-Guided.
    const selected = typeof requested === 'string' && entityAmmoLoadouts(entity, mount, ruleset)
        .find(option => option.munitionKey.toLowerCase() === requested.toLowerCase());
    if (selected) return selected.munitionKey === original.munitionKey ? original
        : { capacity: selected.capacity, munitionOverride: selected.munitionKey };
    issues.push(`Unsupported V1 ammunition choice for ${mount.equipmentId} was skipped.`);
    return original;
}

function isInventorySort(item: JsonValue): boolean {
    return isRecord(item) && typeof item['name'] === 'string' && item['name'].startsWith('inventory_control_sort:');
}

/** Early saves listed pristine entries, even intrinsic attacks such as Punch and Charge. */
export function isPristineLegacyInventory(row: JsonObject): boolean {
    return Object.entries(row).every(([key, value]) => key === 'id' || (key === 'destroyed' && value === false)
        || (key === 'states' && Array.isArray(value) && value.every(isInventorySort)));
}

/** Some early sheets saved every slot, including empty counters for equipment that has since moved. */
export function isPristineLegacyCritical(row: JsonObject): boolean {
    return Object.entries(row).every(([key, value]) =>
        ['id', 'name', 'loc', 'slot'].includes(key)
        || (['destroyed', 'destroying'].includes(key) && value === false)
        || (['hits', 'pendingHits', 'consumed', 'ammoUsed'].includes(key) && value === 0));
}

export function readLegacyEquipmentState(row: JsonObject, equipment: Equipment | undefined, ruleset: CBTRuleset) {
    const destroyed = legacyStateMarker(row['destroyed']);
    const pendingStatus = !destroyed && legacyStateMarker(row['destroying']) ? 'destroyed' as const
        : destroyed && row['destroying'] === false ? 'available' as const : undefined;
    const states = Array.isArray(row['states']) ? row['states'] : [];
    let disabled = false;
    let jammed = false;
    const remaining = states.filter(item => {
        if (!isRecord(item)) return true;
        const name = item['name'];
        const value = item['value'];
        if (isInventorySort(item)) return false;
        if ((name === 'disabled' && value === 'true') || (name === 'state' && value === 'disabled')) {
            disabled = true;
            return false;
        }
        if (name === 'state' && value === 'jammed' && rapidFireAutocannonSupportsJamming(equipment, ruleset)) {
            jammed = true;
            return false;
        }
        return !(name === 'state' && (value === 'working' || value === 'enabled' || value === ''));
    });
    const profile = equipment && componentEscalatingFailureProfile(equipment.flags, ruleset);
    const { state, unknownStates } = restoreLegacyEscalatingFailureState(remaining, profile);
    return {
        status: destroyed ? 'destroyed' as const : disabled ? 'disabled' as const : undefined,
        pendingStatus, jammed, escalatingFailure: state, unknownStates,
    };
}

function restoreLegacyEscalatingFailureState(
    states: readonly JsonValue[],
    profile: ComponentEscalatingFailureProfile | null | undefined,
): { readonly state?: EscalatingFailureRuntimeState; readonly unknownStates: readonly JsonValue[] } {
    if (!profile) return { unknownStates: states };
    const keys = legacyEscalatingFailureStateKeys(profile.kind);
    const sequences = states.filter(item => isRecord(item) && item['name'] === keys.sequence);
    const activations = states.filter(item => isRecord(item) && item['name'] === keys.active);
    const sequence = sequences.length === 1 && isRecord(sequences[0])
        ? legacyEscalatingFailureSequence(sequences[0]['value'], profile.targets.length) : null;
    if (sequence === null) return { unknownStates: states };
    const active = activations.length === 1 && isRecord(activations[0]) && activations[0]['value'] === 'true';
    return {
        state: Object.freeze({ sequence, ...(active ? { active: true as const } : {}) }),
        unknownStates: states.filter(item => item !== sequences[0] && !(active && item === activations[0])),
    };
}

function legacyEscalatingFailureStateKeys(
    kind: ComponentEscalatingFailureProfile['kind'],
): { readonly sequence: string; readonly active: string } {
    switch (kind) {
        case 'masc':
            return { sequence: 'masc', active: 'mascActive' };
        case 'radical-heat-sink':
            return { sequence: 'radicalHeatSink', active: 'radicalHeatSinkActive' };
        case 'blue-shield':
            return { sequence: 'blueShieldUses', active: 'blueShieldUsedThisTurn' };
        case 'risc-emergency-coolant-system':
            return {
                sequence: 'riscEmergencyCoolantSystem',
                active: 'riscEmergencyCoolantSystemActive',
            };
        case 'risc-viral-jammer':
            return { sequence: 'riscViralJammer', active: 'riscViralJammerActive' };
    }
}

function legacyEscalatingFailureSequence(
    value: JsonValue | undefined,
    maximum: number,
): EscalatingFailureRuntimeState['sequence'] | null {
    if (typeof value !== 'string' || !/^\d+$/u.test(value)) return null;
    const sequence = Number(value);
    return Number.isSafeInteger(sequence) && sequence >= 1 && sequence <= maximum
        ? sequence
        : null;
}
