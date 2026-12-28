// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import {
    mekHitLocationTable,
    mekPhysicalLocationRows,
    type MekHitArc,
} from '../../utils/record-sheet-reference-table';
import type { ArmorFaceId, LocationId } from '../entity/entity-identifiers';
import type { CBTRuleset } from '../cbt-ruleset.model';
import { attackDamageSource, reflectedHeat, resolveArmorDamage, rifleHitDamage, struckOutsideHeat, type DamageSource } from '../rules/armor-damage-rules';
import type { TnTargetUnitType } from '../target-number-calculator.model';
import type { CBTRuntimeArmorFace, CBTUnitRuntimeIndex } from './cbt-unit-runtime';
import type { AeroCriticalType } from '../rules/aero-critical-rules';
import { getMekLocationParent, getTopologyFor, isMekLegLocation, MEK_TORSO_LOCATIONS } from '../entity/types/mek';
import { structureConstructionKind } from '../construction-equipment.model';
import { isCapitalAeroVessel, isMekEntity, isProtoMekEntity } from '../entity/utils/entity-type-guards';
import type { CBTForceMember } from '../force-member.model';
import type { HitTable } from '../rules/physical-attack-rules';
import { damageGroups, PLATOON_DAMAGE_GROUP, type HitLocationDice, type TwoDice } from '../rules/weapon-attack-resolution';
import { getMekLocationLabel } from '../entity/types/mek';
import { compositeStructurePipCarries, resolveMekHitLocation, resolveMekStructureDamage } from './mek-fall-rules';
import { INFERNO_HEAT_PER_MISSILE, type InfernoMissile } from '../rules/inferno-rules';
import { aimedShotStrikes, type AimedShotRoll } from '../rules/aimed-shot-rules';
import { swarmHitLocation } from '../rules/anti-mek-attack-rules';
import { isVehicleEntity } from '../entity/utils/entity-type-guards';
import type { AttackHitGroup, AttackWeaponReport } from '../../services/game-events.service';
import type { MekEntity } from '../entity/entities/mek/mek-entity';
import { roll2D6, rollD6, twoD6Total } from './mek-automation-rules';
import { targetMekConfig } from './aimed-shot-choices';
import type { BaseEntity } from '../entity/base-entity';
import { hasMekRuntime, hasNonMekRuntime, type CBTUnitSnapshot } from '../cbt-unit-snapshot';
import { isModularArmorEquipment } from '../modular-armor.model';
import type { MekRuntimeIndex } from './mek-runtime-index';
import type { MekUnitQueryPort } from './unit-instance';
import {
    nonMekHitArcs,
    resolveNonMekHitLocation,
    type NonMekHitArc,
    type NonMekHitEffect,
} from './non-mek-hit-location';

export type AttackHitLocation =
    | Readonly<{ kind: 'miss'; label: string }>
    | Readonly<{ kind: 'mek'; label: string; location: string; rear: boolean; throughArmorCritical: boolean; floatingCritical?: true }>
    | Readonly<{
        kind: 'non-mek';
        label: string;
        locationId: LocationId;
        /** The arc on the unit's own table (six-sided vehicles have quarters). */
        arc: NonMekHitArc;
        effects: readonly NonMekHitEffect[];
        aeroCritical?: AeroCriticalType;
        /** The roll named a destroyed or absent location, and the hit transfers here. */
        transferred?: true;
    }>;

/** A unit whose armor can reduce outside heat: heat-dissipating, or laser-reflective under TW (`reflectedHeat`). */
function hasHeatReducingArmor(snapshot: CBTUnitSnapshot | null): snapshot is CBTUnitSnapshot {
    return snapshot !== null
        && [...snapshot.entity.armorByLocation().values()].some(armor => armor.type === 'HEAT_DISSIPATING' || armor.type === 'REFLECTIVE');
}

type WeaponLocationTable = Pick<AttackWeaponReport, 'arc' | 'aim' | 'mekPhysical'> & { readonly partialCover?: boolean; readonly table?: HitTable };
type LocationRoll = Omit<AttackHitGroup, 'damage'>;

export function weaponHitLocation(
    member: CBTForceMember,
    arc: NonMekHitArc,
    weapon: WeaponLocationTable,
    group: LocationRoll,
): AttackHitLocation | null {
    if (group.buildingLocation && member.entity.entityType === 'BuildingEntity') {
        const struck = member.nonMekRecordSheetSnapshot()?.locations.find(row => row.code === group.buildingLocation);
        return struck ? { kind: 'non-mek', label: struck.sheetCode, locationId: struck.locationId, arc, effects: [] } : null;
    }
    if (group.trooperLocation !== undefined) {
        const trooper = member.nonMekRecordSheetSnapshot()?.locations.find(row => row.code === group.trooperLocation);
        return trooper ? { kind: 'non-mek', label: trooper.code, locationId: trooper.locationId,
            arc: weapon.arc ?? arc, effects: [] } : null;
    }
    if (weapon.mekPhysical && member.entity.unitType() === 'VTOL' && member.force.getUnitSnapshot(member.id)?.state.turn.airborne === true) {
        const rotor = member.nonMekRecordSheetSnapshot()?.locations.find(location => location.code === 'Rotor');
        if (rotor) return { kind: 'non-mek', label: 'Rotor destroyed', locationId: rotor.locationId,
            arc: weapon.arc ?? arc, effects: ['rotor-destroyed'] };
    }
    return readAttackHitLocation(member, weapon.arc ?? arc, group.location, group.aux,
        weapon.partialCover === true, weapon.table, weapon.aim, group.floating);
}

/** A building owner receives the credited CF at the floor identified by the attacker's cover selection. */
export function shelterHitReport(name: string, damage: number, location: string): AttackWeaponReport {
    return { name, types: [], targetNumber: 2, automaticBuildingHit: true, cfHit: true, toHit: [1, 1],
        groups: [{ damage, buildingLocation: location, location: [1, 1], aux: 1 }] };
}

/** The hex takes its absorbed CF and all remaining damage from a leg struck through building cover. */
export function shelterDamage(member: CBTForceMember | null, arc: NonMekHitArc, weapon: AttackWeaponReport,
    ruleset: CBTRuleset, unitType?: TnTargetUnitType): number {
    return weapon.groups.reduce((sum, group) => sum + shelterGroupDamage(member, arc, weapon, group, ruleset, unitType), weapon.strayBuildingDamage ?? 0);
}

export function shelterGroupDamage(member: CBTForceMember | null, arc: NonMekHitArc, weapon: AttackWeaponReport,
    group: AttackHitGroup, ruleset: CBTRuleset, unitType?: TnTargetUnitType): number {
    if (group.buildingDamage === undefined) return 0;
    const absorbed = group.buildingDamage;
    if (!weapon.partialCover || !group.damage) return absorbed;
    if (member) {
        const hit = weaponHitLocation(member, arc, weapon, group);
        return absorbed + (hit?.kind === 'miss' && hit.label === 'Cover' ? group.damage : 0);
    }
    if (unitType && !unitType.startsWith('mek-')) return absorbed;
    const chassis = { chassisConfig: targetMekConfig(unitType) };
    const direction = fourDirection(weapon.arc ?? arc);
    const total = group.location.reduce((a, b) => a + b, 0);
    let leg = false;
    if (weapon.table === 'kick') leg = true;
    else if (weapon.table === 'punch') {
        const row = mekPhysicalLocationRows(mekHitLocationTable(chassis), ruleset).find(r => r.roll === total);
        const column = direction === 'left' ? 'punchLeftSide' : direction === 'right' ? 'punchRightSide' : 'punchFrontRear';
        if (row) leg = isMekLegLocation(chassis.chassisConfig, row[column].split('/')[0]);
    } else if (weapon.table !== 'swarm') {
        const hit = standardMekTableHit(chassis, direction, total, group.aux, weapon.aim);
        const loc = hit?.throughArmorCritical && group.floating
            ? resolveMekHitLocation(mekHitLocationTable(chassis), direction, hit.hitLocationRoll, group.aux, twoD6Total(group.floating)).location : hit?.location;
        leg = !!loc && isMekLegLocation(chassis.chassisConfig, loc);
    }
    return absorbed + (leg ? group.damage : 0);
}

/** Reroll covered legs, accept a second 2 as a torso hit (Core p. 95, TO:AR p. 75). */
export function rollFloatingMekHitLocation(entity: Pick<MekEntity, 'chassisConfig'>, arc: MekHitArc, partialCover = false, aux?: number) {
    const table = mekHitLocationTable(entity);
    for (;;) {
        const dice = roll2D6();
        let result = resolveMekHitLocation(table, arc, 2, aux, twoD6Total(dice));
        if (partialCover && (result.location === null || isMekLegLocation(entity.chassisConfig, result.location))) continue;
        if (result.location === null) result = resolveMekHitLocation(table, arc, 2, rollD6(), twoD6Total(dice));
        return { dice, result };
    }
}

/** Record a qualifying shot's reroll once, for previews and delivery. A successful aimed shot bypasses the table. */
export function rollFloatingCriticals<T extends LocationRoll>(member: CBTForceMember | null, arc: NonMekHitArc,
    weapon: WeaponLocationTable, groups: readonly T[], unitType?: TnTargetUnitType): readonly T[] {
    const chassis = member ? (isMekEntity(member.entity) ? member.entity : null)
        : unitType && !unitType.startsWith('mek-') ? null : { chassisConfig: targetMekConfig(unitType) };
    if (!chassis || (weapon.table ?? 'standard') !== 'standard') return groups;
    const direction = fourDirection(weapon.arc ?? arc);
    const aimed = weapon.aim && aimedShotStrikes(weapon.aim.roll) && (!member || readAimedLocation(member, direction, weapon.aim.location));
    return groups.map(group => {
        const hit = !aimed && group.location.length === 2
            ? standardMekTableHit(chassis, direction, twoD6Total(group.location), group.aux, weapon.aim) : null;
        if (!hit?.throughArmorCritical) return group.floating ? { ...group, floating: undefined } : group;
        if (group.floating) return group;
        const cover = weapon.partialCover || weapon.aim?.rerolls !== undefined;
        const { dice } = rollFloatingMekHitLocation(chassis, direction, cover, group.aux);
        return { ...group, floating: dice };
    });
}

/** A missed aimed shot in partial cover rerolls legs (Core p. 70). */
function standardMekTableHit(chassis: Pick<MekEntity, 'chassisConfig'>, arc: MekHitArc,
    total: number, aux: number, aim?: AimedShotRoll) {
    const table = mekHitLocationTable(chassis);
    const initial = resolveMekHitLocation(table, arc, total, aux);
    if (!aim?.rerolls || (initial.location && !isMekLegLocation(chassis.chassisConfig, initial.location))) return initial;
    for (const dice of aim.rerolls) {
        const reroll = resolveMekHitLocation(table, arc, twoD6Total(dice), aux);
        if (reroll.location && !isMekLegLocation(chassis.chassisConfig, reroll.location)) return reroll;
    }
    return null;
}

/**
 * Where one weapon's outside heat strikes, as rolled: every inferno missile; a heat-causing weapon's first hit (a
 * first roll into partial cover delivers none, TW p. 102); or each 2-point group of a platoon, with its share of the
 * heat (TW p. 215; MegaMek InfantryHeatWeaponHandler). A null location is heat without a hit location.
 */
export function attackHeatHits(
    member: CBTForceMember,
    arc: NonMekHitArc,
    weapon: AttackWeaponReport,
): readonly Readonly<{ location: AttackHitLocation | null; heat: number }>[] {
    if (weapon.inferno) {
        return weapon.groups.map(group => ({ location: weaponHitLocation(member, arc, weapon, group), heat: INFERNO_HEAT_PER_MISSILE }));
    }
    if (!weapon.heat) return [];
    if (!weapon.groups.length) return [{ location: null, heat: weapon.heat }];
    const perSuitHeat = weapon.heatPerGroup;
    if (perSuitHeat !== undefined) {
        return weapon.groups.map(group => ({ location: weaponHitLocation(member, arc, weapon, group), heat: perSuitHeat }));
    }
    // A platoon's heat is allocated in the same 2-point groups as its shots.
    const shares = weapon.groups.length > 1 ? damageGroups(weapon.heat, PLATOON_DAMAGE_GROUP) : [weapon.heat];
    return weapon.groups.map((group, index) => ({ location: weaponHitLocation(member, arc, weapon, group), heat: shares[index] ?? 0 }));
}

/**
 * Previews an attack's heat and inferno missiles in weapon order. Each weapon's heat strikes before its damage, past
 * the destroyed locations the attack's earlier hits leave, and meets the armor there as the hit is applied
 * (`struckOutsideHeat`, Core p. 201).
 */
export function readAttackThermalEffects(
    member: CBTForceMember,
    arc: NonMekHitArc,
    weapons: readonly AttackWeaponReport[],
    ledger = attackDamageLedger(),
): { heat: number; inferno: InfernoMissile[] } {
    let heat = 0;
    const inferno: InfernoMissile[] = [];
    if (!weapons.some(weapon => weapon.heat || weapon.inferno)) return { heat, inferno };
    const snapshot = member.force.getUnitSnapshot(member.id);
    const reducing = hasHeatReducingArmor(snapshot) ? snapshot : null;
    const protectedUnit = reducing && hasMekRuntime(reducing) ? reducing : null;
    const armorLeft = (faceId: ArmorFaceId) => ledger.armor.get(faceId) ?? snapshot!.query.remainingArmor(faceId, 'preview');
    const destroyed = (locationId: LocationId) => !!protectedUnit && (destroyedByLedger(protectedUnit.index, ledger, locationId)
        || protectedUnit.query.locationStatus(locationId, 'preview') === 'destroyed');
    // A heat-tracking non-Mek takes heat where it strikes, which laser-reflective armor there may halve.
    const nonMekHeat = (amount: number, locationId: LocationId, source: DamageSource) => {
        const face = snapshot && struckArmorFace(snapshot.index, locationId, false);
        const code = snapshot?.index.locations.get(locationId)?.code;
        return face && code && armorLeft(face.id) > 0
            ? reflectedHeat(snapshot!.ruleset, snapshot!.entity.armorAt(code).type, source, amount) : amount;
    };
    const deal = reducing ? attackDamagePreview(member, reducing.ruleset, undefined, ledger) : null;
    const distinctProtoAttacks = snapshot?.entity.entityType === 'ProtoMek' && weapons.filter(weapon => weapon.inferno).length > 1;
    const thermalHits = weapons.flatMap((weapon, index) => weapon.heatPerGroup === undefined ? [{ weapon, index }]
        : weapon.groups.map(group => ({ index, weapon: { ...weapon, heat: weapon.heatPerGroup, groups: [group] } })));
    for (const { index, weapon } of thermalHits) {
        const missile = (location: AttackHitLocation | null, sent: number, delivered: number): InfernoMissile =>
            ({ location, ...(delivered === sent ? {} : { heat: delivered }), ...(distinctProtoAttacks ? { attackIndex: index } : {}) });
        for (const hit of attackHeatHits(member, arc, weapon)) {
            if (hit.location?.kind === 'miss') {
                if (weapon.inferno) inferno.push(missile(hit.location, hit.heat, 0));
                continue;
            }
            if (hit.location?.kind === 'non-mek') {
                const delivered = nonMekHeat(hit.heat, hit.location.locationId, attackDamageSource(weapon));
                if (weapon.inferno) inferno.push(missile(hit.location, hit.heat, delivered));
                else heat += delivered;
                continue;
            }
            const delivered = protectedUnit
                ? struckOutsideHeat(protectedUnit, hit.heat, hit.location ? { code: hit.location.location, rear: hit.location.rear } : null,
                    face => armorLeft(face.id), destroyed, attackDamageSource(weapon))
                : hit.heat;
            if (weapon.inferno) inferno.push(missile(hit.location, hit.heat, delivered));
            else heat += delivered;
        }
        if (!deal || weapon.inferno) continue;
        for (const group of weapon.groups) {
            const location = weaponHitLocation(member, arc, weapon, group);
            if (group.damage && location && location.kind !== 'miss') deal(location, group.damage, attackDamageSource(weapon));
        }
    }
    return { heat, inferno };
}

/** Inferno missiles that already struck the unit this turn, for the every-three effects (TW pp. 141-142). */
export function infernoMissilesThisTurn(snapshot: CBTUnitSnapshot | null): number {
    return snapshot !== null && hasNonMekRuntime(snapshot)
        ? (snapshot.state.turn.infernoMissiles ?? 0) + (snapshot.state.pendingCombat.infernoMissiles ?? 0)
        : 0;
}

/** One location an aimed shot may name, with what is left of it on the side the attack strikes. */
export interface AimedShotLocation {
    readonly code: string;
    readonly label: string;
    /** Armor left on the struck face (a torso's rear armor from behind). */
    readonly armor: number;
    /** The struck face is the location's rear armor. */
    readonly rearFace: boolean;
    /** Armor left on the front face. */
    readonly frontArmor: number;
    readonly structure: number;
    readonly destroyed: boolean;
}

/**
 * The locations of a unit an aimed shot from this direction may name, as the unit stands now: every location of a
 * 'Mech, and on a vehicle those its hit-location table gives that direction, so never the far side or the body
 * (TW p. 110 names no vehicle locations; this is MegaMek's reading). Other units have none.
 */
export function aimedShotLocations(member: CBTForceMember, arc: NonMekHitArc): readonly AimedShotLocation[] {
    const entity = member.entity;
    if (isMekEntity(entity)) {
        return Object.freeze((member.mekRecordSheetSnapshot()?.locations ?? []).map(location => {
            const rear = arc === 'rear' && MEK_TORSO_LOCATIONS.has(location.code);
            const armor = (face: 'front' | 'rear') =>
                location.armor.find(candidate => candidate.face === face)?.previewRemaining ?? 0;
            return Object.freeze({
                code: location.code,
                label: getMekLocationLabel(location.code) ?? location.code,
                armor: armor(rear ? 'rear' : 'front'),
                rearFace: rear,
                frontArmor: armor('front'),
                structure: location.previewRemainingInternal,
                destroyed: location.previewStructurallyDestroyed || location.previewDetached,
            });
        }));
    }
    const snapshot = member.nonMekRecordSheetSnapshot();
    if (!snapshot || !isVehicleEntity(entity)) return Object.freeze([]);
    const hitArc = nonMekHitArc(entity, arc);
    const struck = new Set<string>();
    for (let roll = 2; roll <= 12; roll++) {
        for (let aux = 1; aux <= 6; aux++) {
            const code = resolveNonMekHitLocation(entity, snapshot, hitArc, roll, () => aux)?.locationCode;
            if (code !== undefined) struck.add(code);
        }
    }
    return Object.freeze(snapshot.locations.filter(location => struck.has(location.sheetCode)).map(location => {
        const armor = location.armor.find(face => face.face === 'front')?.previewRemaining ?? 0;
        return Object.freeze({
            code: location.sheetCode,
            label: location.sheetCode,
            armor,
            rearFace: false,
            frontArmor: armor,
            structure: location.previewRemainingInternal,
            destroyed: location.previewRemainingInternal === 0,
        });
    }));
}

export function fourDirection(arc: NonMekHitArc): MekHitArc {
    if (arc === 'front-left' || arc === 'rear-left') return 'left';
    if (arc === 'front-right' || arc === 'rear-right') return 'right';
    if (arc === 'above' || arc === 'below') return 'front';
    return arc;
}

/** Older four-direction attack records used the front quarter for a side hit. */
function nonMekHitArc(entity: BaseEntity, arc: NonMekHitArc): NonMekHitArc {
    if (nonMekHitArcs(entity).includes(arc)) return arc;
    const sixArcs = nonMekHitArcs(entity).includes('front-left');
    if (!sixArcs) return fourDirection(arc);
    return sixArcs && arc === 'left' ? 'front-left' : sixArcs && arc === 'right' ? 'front-right' : arc;
}

/** The named location of an aimed shot that strikes it; null when the unit has no such location to aim at. */
function readAimedLocation(member: CBTForceMember, arc: NonMekHitArc, code: string): AttackHitLocation | null {
    const entity = member.entity;
    if (isMekEntity(entity)) {
        return entity.locationOrder.some(location => location === code) ? mekLocationHit(code, arc === 'rear') : null;
    }
    const location = aimedShotLocations(member, arc).find(candidate => candidate.code === code);
    if (!location) return null;
    const locationId = member.nonMekRecordSheetSnapshot()?.locations.find(candidate => candidate.sheetCode === code)
        ?.locationId;
    // The named location is struck without its table roll, so without that roll's critical or motive effect.
    return locationId === undefined ? null : Object.freeze({
        kind: 'non-mek', label: location.label, locationId, arc: nonMekHitArc(entity, arc), effects: Object.freeze([]),
    });
}

/** A hit on a 'Mech location; a torso struck from behind takes it on its rear armor. */
function mekLocationHit(location: string, rear: boolean, throughArmorCritical = false, label = getMekLocationLabel(location) ?? location) {
    return Object.freeze({
        kind: 'mek' as const,
        label: `${label}${rear && MEK_TORSO_LOCATIONS.has(location) ? ' (rear)' : ''}`,
        location,
        rear,
        throughArmorCritical,
    });
}

/** Reads one roll on a 'Mech's hit-location tables, by how the 'Mech is built. */
function readMekHitLocation(
    chassis: Pick<MekEntity, 'chassisConfig'>,
    ruleset: CBTRuleset | undefined,
    arc: NonMekHitArc,
    total: number,
    aux: number,
    partialCover: boolean,
    table: HitTable,
    aim?: AimedShotRoll,
    floating?: TwoDice,
): AttackHitLocation | null {
    const leg = (location: string) => isMekLegLocation(chassis.chassisConfig, location);
    if (table === 'swarm') {
        // Swarming infantry strikes where it clings, whatever side the attack is recorded from (TW p. 222).
        const hit = swarmHitLocation(mekHitLocationTable(chassis) === 'quad', total);
        return mekLocationHit(hit.location, hit.rear);
    }
    if (table === 'punch' || table === 'kick') {
        if (!ruleset) return null;
        // Quad and tripod cells may name the front or rear leg pair.
        const row = mekPhysicalLocationRows(mekHitLocationTable(chassis), ruleset).find(candidate => candidate.roll === total);
        if (!row) return null;
        const cell = row[`${table}${arc === 'left' ? 'LeftSide' : arc === 'right' ? 'RightSide' : 'FrontRear'}`];
        const [front, rear = front] = cell.split('/');
        const location = arc === 'rear' ? rear! : front!;
        // A Core kick-table attack intercepted by Level 1 building cover hits the building (p. 136).
        if (partialCover && (table === 'kick' || leg(location))) return Object.freeze({ kind: 'miss', label: 'Cover' });
        return mekLocationHit(location, arc === 'rear');
    }
    // An aimed shot at a 'Mech in partial cover rerolls a leg result until another location comes up
    // (Core p. 70); should every roll made ahead be a leg, the shot strikes the location it named.
    const initial = standardMekTableHit(chassis, fourDirection(arc), total, aux, aim);
    if (!initial) return mekLocationHit(aim!.location, arc === 'rear');
    const floated = initial.throughArmorCritical && floating !== undefined;
    const result = floated
        ? resolveMekHitLocation(mekHitLocationTable(chassis), fourDirection(arc), initial.hitLocationRoll, aux, twoD6Total(floating))
        : initial;
    if (!result.location) return null;
    // TW and Core p.66: a leg hit on a 'Mech in partial cover strikes the cover instead.
    if (partialCover && leg(result.location)) return Object.freeze({ kind: 'miss', label: 'Cover' });
    return Object.freeze({
        ...mekLocationHit(result.location, result.rear, result.throughArmorCritical,
            (result.locationLabel ?? result.location) + (initial.hitLocationRoll === total ? '' : ' (leg rerolled)')),
        ...(floated ? { floatingCritical: true as const } : {}),
    });
}

/**
 * The same roll for a target that is not open here, read on the 'Mech tables of its declared type; a target of no
 * declared type is a 'Mech. Null for any other type, whose table is on its own sheet.
 */
export function declaredHitLocation(
    unitType: TnTargetUnitType | undefined,
    ruleset: CBTRuleset,
    arc: NonMekHitArc,
    weapon: WeaponLocationTable,
    group: LocationRoll,
): AttackHitLocation | null {
    if (unitType && !unitType.startsWith('mek-')) return null;
    const struck = weapon.arc ?? arc;
    if (weapon.aim && aimedShotStrikes(weapon.aim.roll)) return mekLocationHit(weapon.aim.location, struck === 'rear');
    return readMekHitLocation({ chassisConfig: targetMekConfig(unitType) }, ruleset, struck,
        group.location.reduce((sum: number, die) => sum + die, 0), group.aux, weapon.partialCover === true,
        weapon.table ?? 'standard', weapon.aim, group.floating);
}

/**
 * Reads one hit-location roll on the struck unit's own table, as the unit stands now. Null when this unit has
 * no hit-location table here (infantry and battle armor allocate damage by trooper). An aimed shot strikes the
 * location it names when its own roll says so, and is read on the table otherwise.
 */
export function readAttackHitLocation(
    member: CBTForceMember,
    arc: NonMekHitArc,
    roll: HitLocationDice,
    aux: number,
    partialCover = false,
    table: HitTable = 'standard',
    aim?: AimedShotRoll,
    floating?: TwoDice,
): AttackHitLocation | null {
    const total = roll.reduce((sum: number, die) => sum + die, 0);
    const entity = member.entity;
    const aimed = aim !== undefined && aimedShotStrikes(aim.roll) ? readAimedLocation(member, arc, aim.location) : null;
    if (aimed) return aimed;
    if (isMekEntity(entity)) {
        // Only the physical attack tables differ by ruleset.
        const ruleset = table === 'punch' || table === 'kick' ? member.force.getUnitSnapshot(member.id)?.ruleset : undefined;
        return readMekHitLocation(entity, ruleset, arc, total, aux, partialCover, table, aim, floating);
    }
    const snapshot = member.nonMekRecordSheetSnapshot();
    if (!snapshot) return null;
    const nonMekArc = nonMekHitArc(entity, arc);
    const result = resolveNonMekHitLocation(entity, snapshot, nonMekArc, total, () => aux);
    if (!result) return null;
    if (result.locationCode === 'MISS') return Object.freeze({ kind: 'miss', label: 'Miss' });
    const location = snapshot.locations.find(candidate => candidate.sheetCode === result.locationCode);
    if (!location) return null;
    const effects = result.effects ?? [];
    const marker = effects.includes('critical') ? ' · critical' : effects.includes('motive') ? ' · motive' : '';
    return Object.freeze({
        kind: 'non-mek',
        label: (result.transferredFrom ? `${location.sheetCode} (from ${result.transferredFrom})` : location.sheetCode)
            + marker,
        locationId: location.locationId,
        arc: nonMekArc,
        effects,
        ...(result.aeroCritical === undefined ? {} : { aeroCritical: result.aeroCritical }),
        ...(result.transferredFrom ? { transferred: true as const } : {}),
    });
}

/** The armor face a hit on this location strikes: a torso's rear from behind, otherwise the front or only face. */
export function struckArmorFace(
    index: CBTUnitRuntimeIndex,
    locationId: LocationId,
    rear: boolean,
): CBTRuntimeArmorFace | undefined {
    const faces = (index.locations.get(locationId)?.armorFaceIds ?? []).map(faceId => index.armorFaces.get(faceId));
    return faces.find(face => face?.face === (rear ? 'rear' : 'front')) ?? (rear ? undefined : faces[0]);
}

/** The armor, modular armor and structure an attack's earlier hits leave, read in the order the struck unit takes them. */
export interface AttackDamageLedger {
    readonly armor: Map<ArmorFaceId, number>;
    readonly internal: Map<LocationId, number>;
    readonly modular: Map<LocationId, number>;
    readonly standardDamage: Map<LocationId, number>;
}

export function attackDamageLedger(from?: AttackDamageLedger): AttackDamageLedger {
    return { armor: new Map(from?.armor), internal: new Map(from?.internal), modular: new Map(from?.modular),
        standardDamage: new Map(from?.standardDamage) };
}

/**
 * TW p.238: one attacker rounds its standard damage once per capital facing. Apply the increase in the
 * rounded total so each group keeps its own hit location, critical result and order. Other hits need no conversion.
 */
export function standardHitOnCapitalArmor(
    entity: BaseEntity, source: DamageSource, totals: Map<LocationId, number>, location: LocationId, damage: number,
): number | undefined {
    if (source.kind !== 'weapon' || source.capitalScale || !isCapitalAeroVessel(entity)) return undefined;
    const previous = totals.get(location) ?? 0;
    const total = previous + damage;
    totals.set(location, total);
    return Math.round(total / 10) - Math.round(previous / 10);
}

/** Modular armor points left on a Mek location's panels, which take a hit before the location's armor. */
export function modularArmorAt(
    snapshot: Readonly<{ index: MekRuntimeIndex; query: Pick<MekUnitQueryPort, 'modularArmorRemaining'> }>,
    locationId: LocationId,
    perspective: 'committed' | 'preview',
): number {
    return [...snapshot.index.components].filter(([componentId, component]) => component.kind === 'equipment'
        && isModularArmorEquipment(component.mount.equipment)
        && [...snapshot.index.slots.values()].some(slot => slot.locationId === locationId && slot.componentIds.includes(componentId)))
        .reduce((sum, [componentId]) => sum + snapshot.query.modularArmorRemaining(componentId, perspective), 0);
}

/** A location the attack's earlier hits destroyed, or a limb lost with the side torso it hangs from. */
function destroyedByLedger(index: CBTUnitRuntimeIndex, ledger: AttackDamageLedger, locationId: LocationId): boolean {
    const sections = [...index.locations.values()];
    const parent = getMekLocationParent(sections.map(section => section.code), index.locations.get(locationId)?.code ?? '');
    const parentId = parent ? sections.find(section => section.code === parent)?.id : undefined;
    return ledger.internal.get(locationId) === 0 || (parentId !== undefined && ledger.internal.get(parentId) === 0);
}

/**
 * Previews what an attack's hits deal to the struck unit, read in the order they are applied: a rifle hit loses 3
 * points where it strikes (`rifleHitDamage`), against the armor the attack's earlier hits leave on that face. A Mek
 * hit takes modular armor panels first and goes on through structure and inward past destroyed locations (Core,
 * Transferring Damage). Hits that strike swarming infantry instead are not followed; the hits as applied always are.
 */
export function attackDamagePreview(
    member: CBTForceMember | null,
    ruleset: CBTRuleset,
    unitType?: TnTargetUnitType,
    ledger = attackDamageLedger(),
): (location: AttackHitLocation | null, damage: number, source: DamageSource) => number {
    const snapshot = member?.force.getUnitSnapshot(member.id) ?? null;
    return (location, damage, source) => {
        const rifle = source.kind === 'weapon' && source.rifle === true;
        if (!snapshot) return rifle ? rifleHitDamage(ruleset, damage, { unitType }) : damage;
        const sections = [...snapshot.index.locations.values()];
        const struck = location?.kind === 'mek'
            ? sections.find(candidate => candidate.code === location.location)
            : location?.kind === 'non-mek' ? snapshot.index.locations.get(location.locationId) : undefined;
        if (!struck) return damage;
        const rear = (section: typeof struck) => location?.kind === 'mek' && location.rear && MEK_TORSO_LOCATIONS.has(section.code);
        const face = struckArmorFace(snapshot.index, struck.id, rear(struck));
        if (!face) return damage;
        const armorOf = (faceId: ArmorFaceId) => ledger.armor.get(faceId) ?? snapshot.query.remainingArmor(faceId, 'preview');
        const raw = rifle
            ? rifleHitDamage(snapshot.ruleset, damage, { entity: snapshot.entity, location: struck.code, armor: armorOf(face.id) })
            : damage;
        const dealt = standardHitOnCapitalArmor(snapshot.entity, source, ledger.standardDamage, struck.id, raw) ?? raw;
        const topology = location?.kind === 'mek' ? getTopologyFor(sections.map(section => section.code)) : undefined;
        // When a hit destroys a ProtoMek limb, later damage to it reaches the torso.
        const protoTorso = isProtoMekEntity(snapshot.entity) ? sections.find(section => section.code === 'Torso') : undefined;
        const internalOf = (locationId: LocationId) => ledger.internal.get(locationId) ?? snapshot.query.remainingInternal(locationId, 'preview');
        const kindOf = (code: string) => {
            const kind = structureConstructionKind(snapshot.entity.structureAt(code).structure);
            return kind === 'composite' || kind === 'reinforced' ? kind : 'standard';
        };
        const mek = hasMekRuntime(snapshot) ? snapshot : null;
        const modularOf = (locationId: LocationId) => ledger.modular.get(locationId) ?? (mek ? modularArmorAt(mek, locationId, 'preview') : 0);
        const destroyed = (id: LocationId) => destroyedByLedger(snapshot.index, ledger, id)
            || mek?.query.locationStatus(id, 'preview') === 'destroyed';
        // The next location can take a shared composite pip while its structure stands bare.
        const bareComposite = (candidate: typeof struck | undefined) => {
            const candidateFace = candidate && struckArmorFace(snapshot.index, candidate.id, rear(candidate));
            return !!candidate && !!candidateFace && kindOf(candidate.code) === 'composite' && armorOf(candidateFace.id) === 0
                && modularOf(candidate.id) === 0 && internalOf(candidate.id) > 0 && !destroyed(candidate.id);
        };
        let section: typeof struck | undefined = struck;
        let remaining = dealt;
        let sharedPip = false;
        while (section && (remaining > 0 || sharedPip)) {
            const sectionFace = struckArmorFace(snapshot.index, section.id, rear(section));
            if (!sectionFace) break;
            const next: string | null | undefined = topology?.[section.code as keyof typeof topology]?.transfersTo;
            const nextSection: typeof struck | undefined = next ? sections.find(candidate => candidate.code === next)
                : section !== protoTorso ? protoTorso : undefined;
            // A limb that went with its side torso earlier in the attack passes the whole hit on.
            if (!(topology && destroyed(section.id)) && !(protoTorso && internalOf(section.id) === 0)) {
                // Modular armor panels take the hit before the location's armor, as applying the damage does.
                if (topology && remaining > 0) {
                    const modular = modularOf(section.id);
                    const absorbed = Math.min(remaining, modular);
                    ledger.modular.set(section.id, modular - absorbed);
                    remaining -= absorbed;
                }
                const armor = armorOf(sectionFace.id);
                const resolved = resolveArmorDamage(snapshot.ruleset, remaining, armor, snapshot.entity.armorByLocation().get(section.code)?.type ?? null,
                    source, snapshot.entity);
                ledger.armor.set(sectionFace.id, armor - resolved.armorDamage);
                if (!topology && !protoTorso) break;
                const internal = internalOf(section.id);
                const received: boolean = sharedPip;
                const shared: number = received && internal > 0 ? 1 : 0;
                const kind = topology ? kindOf(section.code) : 'standard';
                const structure = resolveMekStructureDamage(resolved.remainingDamage, internal - shared, kind);
                const internalDamage: number = shared + structure.internalDamage;
                ledger.internal.set(section.id, internal - internalDamage);
                remaining = structure.overflowDamage;
                sharedPip = !received && compositeStructurePipCarries(snapshot.ruleset, kind, resolved.remainingDamage, internal, internalDamage)
                    && bareComposite(nextSection);
            }
            section = nextSection;
        }
        return dealt;
    };
}
