// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { WeaponEquipment, type Equipment } from '../../models/equipment.model';
import { longestRangeAmmoProfile } from '../../models/ammo-weapon-profile.model';
import type { BaseEntity } from '../../models/entity/base-entity';
import type { EntityMountedEquipment, EntityMountedWeapon } from '../../models/entity/types/equipment';
import { isCargoEquipment, supportEquipmentKind, supportVariableSizeSuffix } from '../../models/support-equipment.model';
import { isApolloEquipment } from '../../models/apollo-mode.model';
import { isArtemisEquipment } from '../../models/artemis-equipment.model';
import { aerospaceSupportEquipmentKind, isExternalStoresHardpointEquipment } from '../../models/aerospace-support-equipment.model';
import { isCaseEquipment } from '../../models/case-equipment.model';
import { isChassisSystemEquipment, isMagneticClampEquipment } from '../../models/chassis-equipment.model';
import { isMascEquipment } from '../../models/escalating-equipment.model';
import { isLaserInsulatorEquipment } from '../../models/laser-insulator.model';
import { isPpcCapacitorEquipment } from '../../models/ppc-capacitor.model';
import { isRiscLaserPulseModule } from '../../models/risc-laser-mode.model';
import { isSponsonTurretEquipment } from '../../models/turret-equipment.model';
import { isHarJelEquipment, isMassEquipment, utilityEquipmentKind } from '../../models/utility-equipment.model';
import { isFireControlEquipment } from '../../models/entity/utils/fire-control';
import { isTalonEquipment } from '../../models/entity/utils/physical-weapon';
import { isBapEquipment } from '../../models/bap-equipment.model';
import { isBattleArmorManipulatorEquipment } from '../../models/battle-armor-equipment.model';
import { isNovaC3Equipment } from '../../models/c3-network.model';
import { isAngelEcmEquipment, isEcmEquipment, isSingleHexEcmEquipment } from '../../models/ecm-mode.model';
import { isEquipmentForPlatform } from '../../models/equipment-platform.model';
import { isHeatSinkEquipment } from '../../models/heat-equipment.model';
import { isJumpJetEquipment } from '../../models/jump-equipment.model';
import { isCoolantPodEquipment } from '../../models/runtime/component-coolant-pod';
import { sensorEquipmentKind } from '../../models/sensor-equipment.model';

/**
 * The inventory's default weapon order, for the sheet and the weapons panel alike, is MegaMek's: long, then medium,
 * then short range, then heat, all descending, an ATM or MML ranked by its longest-range ammo. Identical weapons put
 * the front one first, and a vehicle's body-mounted weapons follow its others, as MegaMek loads them.
 */
export function recordSheetInventoryWeaponMounts(entity: BaseEntity): readonly EntityMountedWeapon[] {
    return [...entity.rangedWeapons()].sort((left, right) => {
        if (left.equipment.id === right.equipment.id) {
            if (left.rearMounted !== right.rearMounted) return left.rearMounted ? 1 : -1;
        } else {
            const leftRanges = recordSheetSortRanges(left.equipment);
            const rightRanges = recordSheetSortRanges(right.equipment);
            for (const index of [2, 1, 0]) {
                const delta = (rightRanges[index] ?? 0) - (leftRanges[index] ?? 0);
                if (delta !== 0) return delta;
            }
            if (left.equipment.heat !== right.equipment.heat) return right.equipment.heat - left.equipment.heat;
        }
        return recordSheetBodyLast(left, right);
    });
}

/** MegaMek loads a vehicle's body-mounted equipment after its other locations, so its inventory lists it last. */
export function recordSheetBodyLast(left: EntityMountedEquipment, right: EntityMountedEquipment): number {
    return Number(left.location === 'Body') - Number(right.location === 'Body');
}

function recordSheetSortRanges(weapon: WeaponEquipment): readonly number[] {
    return longestRangeAmmoProfile(weapon)?.ranges ?? weapon.ranges;
}

/** Equipment represented elsewhere on a record sheet rather than as an inventory row. */
export function isRecordSheetInventorySupport(
    equipment: Equipment | null | undefined,
): boolean {
    return isCaseEquipment(equipment)
        || isArtemisEquipment(equipment)
        || isApolloEquipment(equipment)
        || isPpcCapacitorEquipment(equipment)
        || isHarJelEquipment(equipment)
        || isMassEquipment(equipment)
        || isChassisSystemEquipment(equipment)
        || isSponsonTurretEquipment(equipment)
        || isExternalStoresHardpointEquipment(equipment)
        || isFireControlEquipment(equipment)
        || isRiscLaserPulseModule(equipment)
        || isLaserInsulatorEquipment(equipment)
        || isTalonEquipment(equipment ?? undefined);
}

export function isMekRecordSheetInventorySupport(
    equipment: Equipment | null | undefined,
): boolean {
    return isRecordSheetInventorySupport(equipment) || isMascEquipment(equipment);
}

/**
 * The non-weapon equipment a Mek inventory lists, for the generated sheet and its binding alike. Coolant pods are
 * catalogued as ammunition but print as equipment, as MegaMekLab does.
 */
export function isPrintableMekInventoryEquipment(
    equipment: Equipment | null | undefined,
    locationCodes: readonly string[],
    quadVee: boolean,
): boolean {
    if (!equipment || !equipment.hittable) return false;
    if (locationCodes.length === 0 || locationCodes.some(code => code === 'Engine' || code === 'Unallocated')) return false;
    if (isCoolantPodEquipment(equipment)) return true;
    if (equipment.type !== 'misc' || isHeatSinkEquipment(equipment) || isJumpJetEquipment(equipment)) return false;
    if (quadVee && equipment.hasFlag('F_TRACKS')) return false;
    return !isMekRecordSheetInventorySupport(equipment);
}

/**
 * The damage column of a non-weapon inventory row: its special codes, physical damage, or [E] for equipment. E marks
 * electronics (TW p. 114), so a manipulator prints no type. Mine dispensers and the minesweeper print their own, PE
 * (TO:AUE p. 220), as does the ProtoMek magnetic clamp system (the IO:AE equipment table's "Magnetic Clamp System PE");
 * battle armor magnetic clamps print no type, as no book gives them one.
 */
export function recordSheetEquipmentDamage(mount: EntityMountedEquipment): string {
    const equipment = mount.equipment;
    if (!equipment) return '—';
    const magneticClamp = isMagneticClampEquipment(equipment);
    const support = aerospaceSupportEquipmentKind(equipment);
    if (support === 'vehicle-mine-dispenser' || support === 'space-mine-dispenser'
        || utilityEquipmentKind(equipment) === 'minesweeper'
        || (magneticClamp && isEquipmentForPlatform(equipment, 'protomek'))) return '[PE]';
    if (isBattleArmorManipulatorEquipment(equipment) || magneticClamp) return '';
    if (equipment.hasFlag('F_AP_POD')) return '[PB,OS,AI]';
    if (isCoolantPodEquipment(equipment)) return '[PE,OS,X]';
    const physicalDamage = mount.getPhysicalWeaponDamage();
    return physicalDamage === undefined ? '[E]' : String(physicalDamage.value);
}

/** The Sht, Med, Lng and Ext columns of a row without range brackets: a dash in each. */
export const RECORD_SHEET_NO_RANGES: readonly string[] = Object.freeze(['—', '—', '—', '—']);

/** An equipment row's Sht, Med, Lng and Ext columns: dashes, with an electronic warfare radius under Lng. */
export function recordSheetEquipmentRanges(equipment: Equipment | undefined): readonly string[] {
    const range = equipment === undefined ? undefined : recordSheetElectronicWarfareRange(equipment);
    return range === undefined ? RECORD_SHEET_NO_RANGES : Object.freeze(['—', '—', String(range), '—']);
}

/** The long-range column MegaMekLab prints for electronic warfare equipment: its effect radius in hexes. */
function recordSheetElectronicWarfareRange(equipment: Equipment): number | undefined {
    const sensorKind = sensorEquipmentKind(equipment);
    if (!isEcmEquipment(equipment) && !isBapEquipment(equipment)) return undefined;
    if (isAngelEcmEquipment(equipment) && isEquipmentForPlatform(equipment, 'battle-armor')) return 2;
    if (sensorKind === 'electronic-warfare'
        || sensorKind === 'watchdog'
        || isNovaC3Equipment(equipment)) return 3;
    if (isSingleHexEcmEquipment(equipment)) return 0;
    if (isEcmEquipment(equipment)) return 6;
    if (sensorKind === 'bloodhound') return 8;
    if (/light active probe/iu.test(equipment.id)) return 3;
    if (/improved active probe/iu.test(equipment.id)) return 2;
    return equipment.techBase === 'Clan' ? 5 : 4;
}

/**
 * Inventory names share construction sizes and MML's mixed-tech disambiguation. Only a battle armor weapon says it is
 * body-mounted, as MegaMekLab prints it.
 */
export function recordSheetInventoryMountName(entity: BaseEntity, mount: EntityMountedEquipment): string {
    const equipment = mount.equipment;
    let name = mount.displayName(false, equipment instanceof WeaponEquipment);
    const supportKind = supportEquipmentKind(equipment);
    if ((isCargoEquipment(equipment) || supportKind === 'communications' || supportKind === 'power-generator')
        && mount.size !== undefined) {
        const size = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(mount.size);
        name = insertInventoryNameSuffix(name, `(${size} ${mount.size === 1 ? 'ton' : 'tons'})`);
    } else if (mount.size !== undefined) {
        // MASH theaters, drones and the like print as large-craft features do
        const supportSize = supportVariableSizeSuffix(equipment, mount.size);
        if (supportSize !== null) name = insertInventoryNameSuffix(name, supportSize);
    }
    if (!equipment || !entity.mixedTech() || equipment.techBase === 'All') return name;
    const ambiguous = Object.values(entity.getEquipmentRegistry().equipment).some(candidate =>
        candidate !== equipment && candidate.name === equipment.name && candidate.techBase !== equipment.techBase);
    if (!ambiguous) return name;
    return insertInventoryNameSuffix(name, equipment.techBase === 'Clan' ? '(C)' : '(IS)');
}

function insertInventoryNameSuffix(name: string, suffix: string): string {
    const modifierIndex = name.indexOf(' (');
    return modifierIndex < 0 ? `${name} ${suffix}`
        : `${name.slice(0, modifierIndex)} ${suffix}${name.slice(modifierIndex)}`;
}

/**
 * Identical non-weapon equipment shares one counted row; weapons are counted by `groupRecordSheetWeaponRows`. A layout
 * prints its "#" column only when some row counts more than one.
 */
export function groupRecordSheetEquipmentRows<T extends { readonly componentIds: readonly string[] }>(
    rows: readonly T[],
    key: (row: T) => string,
): (T & { readonly quantity: number })[] {
    const groups = new Map<string, T & { quantity: number; componentIds: string[] }>();
    for (const row of rows) {
        const existing = groups.get(key(row));
        if (existing) {
            existing.quantity += row.componentIds.length;
            existing.componentIds.push(...row.componentIds);
        } else {
            groups.set(key(row), { ...row, quantity: row.componentIds.length, componentIds: [...row.componentIds] });
        }
    }
    return [...groups.values()];
}
