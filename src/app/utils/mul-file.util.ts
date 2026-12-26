// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { Injector } from '@angular/core';
import { APP_VERSION_STRING } from '../build-meta';
import { CBTForce } from '../models/cbt-force.model';
import {
    hasMekRuntime,
    hasNonMekRuntime,
    type CBTMekUnitSnapshot,
    type CBTNonMekUnitSnapshot,
    type CBTUnitSnapshot,
} from '../models/cbt-unit-snapshot';
import {
    bombLoadoutIssue,
    bombType,
    carriedBombs,
    type BombLoad,
    type BombLoadChoice,
    type BombSection,
} from '../models/aerospace-bomb.model';
import { GameSystem } from '../models/common.model';
import { DEFAULT_GUNNERY_SKILL, DEFAULT_PILOTING_SKILL } from '../models/crew-member.model';
import { compressDesignText, inflateDesignText, type EmbeddedCustomDesign } from '../models/custom-design-policy';
import type { BaseEntity } from '../models/entity/base-entity';
import type { ArmorFaceId, LocationId } from '../models/entity/entity-identifiers';
import { extractNativeUnitArtwork, MAX_NATIVE_IMPORT_BYTES } from '../models/entity/native-unit-artwork';
import { weaponQuirkAddress } from '../models/entity/utils/weapon-quirks';
import { encodeNativeEntity } from '../models/entity/write-entity';
import { AmmoEquipment } from '../models/equipment.model';
import type { UnitGroup } from '../models/force.model';
import {
    isCBTMekForceMember,
    type CBTForceMember,
    type CBTMekForceMember,
} from '../models/force-member.model';
import type { CBTRuntimeComponent } from '../models/runtime/cbt-unit-runtime';
import { entityAmmoLoadout } from '../models/runtime/mek-ammo';
import type {
    MekRecordSheetCriticalSlot,
    MekRecordSheetLocation,
    MekRecordSheetSnapshot,
} from '../models/runtime/mek-record-sheet';
import type { CBTUnitCommand } from '../models/runtime/unit-command';
import type { UnitSummary } from '../models/unit-summary.model';
import { CustomUnitsService } from '../services/custom-units.service';
import type { DataService } from '../services/data.service';
import { ForceUnitAdmissionService } from '../services/force-unit-admission.service';
import { MAX_UNIT_SOURCE_BYTES } from '../services/unit-catalog/core-unit-manifest';
import { asUnitUuid, type UnitUuid } from '../services/unit-catalog/unit-catalog.types';

import { uuidv7 } from './uuid.util';
import { formatUnitName } from './unit-display-name.util';
import { crewSkillsForUnit } from '../models/unit-crew-policy';

const DEFAULT_ENTITY_ATTRIBUTES: Readonly<Record<string, string>> = Object.freeze({
    offboard: 'false',
    hidden: 'false',
    deployment: '0',
    deploymentZone: '-1',
    deploymentZoneWidth: '3',
    deploymentZoneOffset: '0',
    deploymentZoneAnyNWx: '-1',
    deploymentZoneAnyNWy: '-1',
    deploymentZoneAnySEx: '-1',
    deploymentZoneAnySEy: '-1',
    neverDeployed: 'true',
});

export interface MulParseIssue {
    readonly severity: 'warning' | 'error';
    readonly message: string;
}

export interface MulParseResult {
    readonly force: CBTForce;
    readonly issues: readonly MulParseIssue[];
}

interface ParsedMulCrewMember {
    readonly id: number;
    readonly name: string;
    readonly gunnerySkill: number;
    readonly pilotingSkill: number;
    readonly aeroGunnery?: number;
    readonly aeroPiloting?: number;
    readonly hits: number;
    readonly ejected: boolean;
}

interface ParsedMulSlot {
    readonly slot: number | null;
    readonly type: string;
    readonly shots?: number;
    readonly armorHit?: boolean;
    readonly hit: boolean;
    readonly destroyed: boolean;
}

interface ParsedMulBomb {
    readonly type: string;
    readonly load: number;
    readonly section: BombSection;
}

interface ParsedMulLocation {
    readonly index: number;
    readonly loc: string;
    readonly destroyed: boolean;
    armor?: number | 'Destroyed';
    rearArmor?: number | 'Destroyed';
    internal?: number | 'Destroyed';
    slots: ParsedMulSlot[];
}

type MulCrewType = 'single' | 'tripod' | 'superheavy_tripod' | 'quadvee' | 'dual' | 'command_console';
export function sanitizeMulFilename(name: string | null | undefined): string {
    return (name || 'mekbay-force')
        .trim()
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '')
        .replace(/\s+/g, '-')
        .replace(/\.+/g, '.')
        .replace(/-+/g, '-')
        .replace(/^[. -]+|[. -]+$/g, '')
        .slice(0, 80) || 'mekbay-force';
}

export async function serializeForceToMul(force: CBTForce): Promise<string> {
    if (force.gameSystem !== GameSystem.CBT) {
        throw new Error('MUL export is only available for Classic BattleTech forces.');
    }
    const roster = force.queryCanonicalRoster();
    if (roster.kind !== 'available') throw new Error(roster.message);

    const doc = document.implementation.createDocument('', 'unit');
    const root = doc.documentElement;
    setAttributes(root, { version: `mekbay-${APP_VERSION_STRING}` });
    for (const [index, rosterMember] of roster.snapshot.members.entries()) {
        const member = force.getCBTMember(rosterMember.instanceId);
        const snapshot = force.getUnitSnapshot(rosterMember.instanceId);
        if (!member || !snapshot) throw new Error(`MUL export requires ready runtime ${rosterMember.instanceId}`);
        const element = doc.createElement('entity');
        const quirks = snapshot.entity.quirks();
        setAttributes(element, {
            chassis: member.entity.fullChassis(),
            model: member.entity.model(),
            unitFileUUID: snapshot.uuid,
            type: member.entity.motiveType(),
            commander: rosterMember.commander === true,
            ...DEFAULT_ENTITY_ATTRIBUTES,
            externalId: member.id,
            quirks: quirks.length === 0
                ? undefined
                : quirks.map(({ quirk, value }) => value ? `${quirk.key}=${value}` : quirk.key).join('::'),
        });
        if (hasMekRuntime(snapshot)) {
            const sheet = force.getMekRecordSheetSnapshot(member.id);
            if (!sheet) throw new Error(`MUL export cannot project runtime ${member.id}`);
            appendIndented(element, doc, createCrewElement(doc, sheet), '\t\t');
            for (const location of createLocationElements(doc, sheet, snapshot)) {
                appendIndented(element, doc, location, '\t\t');
            }
        } else if (hasNonMekRuntime(snapshot)) {
            appendIndented(element, doc, createEntityRuntimeCrewElement(doc, member, snapshot), '\t\t');
            for (const location of createNonMekRuntimeLocationElements(doc, snapshot)) {
                appendIndented(element, doc, location, '\t\t');
            }
            const bombs = createBombsElement(doc, snapshot.state.bombs ?? []);
            if (bombs) appendIndented(element, doc, bombs, '\t\t');
        }
        const game = doc.createElement('Game');
        setAttributes(game, { id: index + 1 });
        appendIndented(element, doc, game, '\t\t');
        const group = roster.snapshot.groups[rosterMember.groupOrder];
        if (group.name || roster.snapshot.groups.length > 1) {
            const name = group.name?.replaceAll('|', ' ').trim() || `Group ${group.groupOrder + 1}`;
            const row = doc.createElement('Force');
            row.setAttribute('force', `${name}|${group.groupOrder}||`);
            appendIndented(element, doc, row, '\t\t');
        }
        const custom = force.getUnitCustomSource(member.id);
        if (custom) {
            const data = doc.createElement('construction_data');
            data.setAttribute('filename', `${sanitizeMulFilename(member.entity.displayName())}.${custom.format}`);
            data.textContent = compressDesignText(custom.source, 'gzip');
            appendIndented(element, doc, data, '\t\t');
        }
        appendClosingIndent(element, doc, '\t');
        appendIndented(root, doc, element, '\t');
        root.appendChild(doc.createTextNode('\n'));
    }
    appendClosingIndent(root, doc, '');
    return `<?xml version="1.0" encoding="UTF-8"?>\n\n${new XMLSerializer().serializeToString(doc)}`;
}

export async function exportForceToMul(force: CBTForce): Promise<void> {
    const content = await serializeForceToMul(force);
    const blob = new Blob([content], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${sanitizeMulFilename(force.name)}.mul`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
}

export async function parseMulForce(
    xmlText: string,
    forceName: string,
    dataService: DataService,
    injector: Injector,
): Promise<MulParseResult> {
    const doc = parseMulDocument(xmlText);
    const issues: MulParseIssue[] = [];
    const unitsByName = createUnitLookup(dataService.getUnits());
    const force = new CBTForce(forceName || 'Imported MUL Force', dataService, injector);
    const admission = injector.get(ForceUnitAdmissionService);
    const groups = new Map<string, UnitGroup<never>>();
    const embedded = new Map<string, EmbeddedCustomDesign>();

    for (const entity of getMulEntityElements(doc)) {
        const chassis = entity.getAttribute('chassis') ?? '';
        const model = entity.getAttribute('model') ?? '';
        const fileId = entity.getAttribute('unitFileUUID')?.trim().toLowerCase();
        const name = [chassis, model].filter(Boolean).join(' ') || fileId || '(unnamed)';
        let uuid: UnitUuid | undefined;
        if (fileId) {
            try { uuid = asUnitUuid(fileId); } catch { /* Older saves can have unusable file IDs. */ }
        }
        const byId = uuid ? dataService.getUnitByUuid(uuid) : undefined;
        const named = unitsByName.get(unitLookupKey(chassis, model)) ?? [];
        const summary = matchMulUnit(byId, named);
        let design: EmbeddedCustomDesign | undefined;
        const construction = entity.querySelectorAll(':scope > construction_data');
        if (construction.length) {
            try {
                if (construction.length !== 1) throw new Error('Multiple embedded designs.');
                design = readMulConstruction(construction[0], uuid, embedded, dataService, injector);
            } catch (error) {
                const reason = `Could not read the embedded design for "${name}". ${errorMessage(error)}`;
                if (!summary) {
                    issues.push({ severity: 'error', message: `${reason} No unique installed match was found.` });
                    continue;
                }
                issues.push({ severity: 'warning', message: `${reason} Using installed "${formatUnitName(summary)}".` });
            }
        }
        const designId = design?.uuid ?? summary?.uuid;
        if (!designId) {
            issues.push({ severity: 'error', message: named.length
                ? `Multiple designs match "${name}". Provide a unique model name or unitFileUUID.`
                : `Unit "${name}" was not found. For a custom design, import its MTF or BLK first.` });
            continue;
        }

        // MegaMek writes a path of Name|id[|camo category|file]|| segments. MekBay has one group level.
        const path = entity.querySelector(':scope > Force')?.getAttribute('force') ?? '';
        let group = groups.get(path);
        let admitted: CBTForceMember | undefined;
        try {
            group ??= await force.addGroup(path.split('||').filter(Boolean).at(-1)?.split('|')[0]?.trim());
            const crew = parseEntityCrew(entity);
            const member = await admission.admitCBT({
                force,
                uuid: designId,
                customSource: design?.source,
                rosterGroupId: group.id,
                gunnerySkill: crew[0]?.gunnerySkill ?? DEFAULT_GUNNERY_SKILL,
                pilotingSkill: crew[0]?.pilotingSkill ?? DEFAULT_PILOTING_SKILL,
                commander: parseBoolean(entity.getAttribute('commander')),
                instanceId: entity.getAttribute('externalId') || undefined,
            });
            admitted = member;
            await applyMulCrew(force, member, crew);
            await applyMulLocations(force, member, parseEntityLocations(entity, member.entity), issues);
            await applyMulBombs(force, member, parseEntityBombs(entity), issues);
            groups.set(path, group);
        } catch (error) {
            if (admitted) await force.removeCBTMember(admitted.id);
            if (group && !groups.has(path)) await force.removeGroup(group);
            issues.push({ severity: 'error', message: `Could not import "${name}". ${errorMessage(error)}` });
        }
    }
    if (force.getRuntimeInstanceIds().length === 0) {
        throw new Error(issues.filter(issue => issue.severity === 'error').map(issue => issue.message).join('\n')
            || 'The MUL file did not contain any loadable units.');
    }
    return Object.freeze({ force, issues: Object.freeze(issues.map(issue => Object.freeze(issue))) });
}

/** MegaMek EntityListFile bomb choices: type is the bomb internal name, load the bombs still carried. */
function createBombsElement(doc: XMLDocument, loads: readonly BombLoad[]): Element | null {
    const carried = loads.filter(load => carriedBombs(load) > 0);
    if (carried.length === 0) return null;
    const element = doc.createElement('bombs');
    for (const load of carried) {
        const bomb = doc.createElement('bomb');
        setAttributes(bomb, { type: load.bombId, load: carriedBombs(load), Internal: load.section === 'internal' });
        appendIndented(element, doc, bomb, '\t\t\t');
    }
    appendClosingIndent(element, doc, '\t\t');
    return element;
}

async function applyMulBombs(
    force: CBTForce,
    member: CBTForceMember,
    bombs: readonly ParsedMulBomb[],
    issues: MulParseIssue[],
): Promise<void> {
    if (bombs.length === 0) return;
    const registry = member.entity.getEquipmentRegistry();
    const loads = new Map<string, BombLoadChoice>();
    for (const bomb of bombs) {
        const id = (bombType(bomb.type) ?? bombType(registry.findEquipment(bomb.type)?.internalName ?? ''))?.id;
        if (!id) {
            issues.push({ severity: 'warning', message: `Skipped unknown bomb "${bomb.type}" on ${formatUnitName(member.entity)}.` });
            continue;
        }
        if (bomb.load <= 0) continue;
        const key = `${bomb.section}:${id}`;
        loads.set(key, { section: bomb.section, bombId: id, count: (loads.get(key)?.count ?? 0) + bomb.load });
    }
    const choices = [...loads.values()];
    if (choices.length === 0) return;
    const issue = bombLoadoutIssue(choices, member.entity.bombCapacity());
    if (issue !== null) {
        issues.push({ severity: 'warning', message: `Skipped bombs on ${formatUnitName(member.entity)}: ${issue}` });
        return;
    }
    await dispatchMulCommand(force, member, { type: 'configure-bombs', loads: choices });
}

function parseEntityBombs(entity: Element): ParsedMulBomb[] {
    return Array.from(entity.querySelectorAll(':scope > bombs > bomb')).map(bomb => ({
        type: bomb.getAttribute('type') ?? '',
        load: Math.max(0, parseNumber(bomb.getAttribute('load'), 0)),
        section: parseBoolean(bomb.getAttribute('Internal')) ? 'internal' : 'external',
    }));
}

function createEntityRuntimeCrewElement(
    doc: XMLDocument,
    member: CBTForceMember,
    snapshot: CBTNonMekUnitSnapshot,
): Element {
    const assignment = member.force.getUnitCrewAssignment(member.id);
    if (!assignment) throw new Error(`Missing crew assignment for ${member.id}`);
    const positions = assignment.positions.map(position => {
        const state = snapshot.state.crew.get(position.positionId);
        return Object.freeze({
            ...position,
            wounds: state?.wounds ?? 0,
            ejected: state?.ejected ?? false,
        });
    });
    const position = positions[0];
    const skills = crewSkillsForUnit(position, snapshot.entity.unitType(), snapshot.entity.unitSubtype());
    const pilot = doc.createElement('pilot');
    setAttributes(pilot, {
        size: Math.max(1, positions.length),
        name: position?.name ?? '',
        nick: '',
        gender: 'RANDOMIZE',
        clanperson: snapshot.entity.techBase() === 'Clan',
        gunnery: skills.gunnery,
        piloting: skills.piloting,
        hits: position?.wounds || undefined,
        ejected: position?.ejected ?? false,
        externalId: uuidv7(),
        edge: '',
        autoeject: true,
    });
    return pilot;
}

function createNonMekRuntimeLocationElements(
    doc: XMLDocument,
    snapshot: CBTNonMekUnitSnapshot,
): Element[] {
    const destroyed = snapshot.query.destroyed();
    const order = mulLocationOrder(snapshot.entity);
    const locations = new Map<string, Element>();
    const locationElement = (code: string) => {
        const existing = locations.get(code);
        if (existing) return existing;
        const index = order.indexOf(code);
        if (index < 0) throw new Error(`Cannot map MUL location ${code} on ${snapshot.entity.displayName()}.`);
        const element = doc.createElement('location');
        setAttributes(element, { index });
        element.appendChild(doc.createTextNode(` ${code}`));
        locations.set(code, element);
        return element;
    };

    for (const location of snapshot.index.locations.values()) {
        const current = snapshot.state.locations.get(location.id);
        if (!destroyed && !current) continue;
        const internalRemaining = destroyed ? 0 : Math.max(0, location.internalPoints - (current?.internalDamage ?? 0));
        if (location.code === 'SI') {
            const structural = doc.createElement('structural');
            setAttributes(structural, { integrity: internalRemaining });
            locations.set(location.code, structural);
            continue;
        }
        for (const faceId of location.armorFaceIds) {
            const face = snapshot.index.armorFaces.get(faceId);
            if (!face) continue;
            const damage = destroyed ? face.maximumPoints : current?.armorDamage.find(value => value.faceId === faceId)?.damage ?? 0;
            if (!damage) continue;
            const row = doc.createElement('armor');
            setAttributes(row, {
                points: damage >= face.maximumPoints ? 'Destroyed' : face.maximumPoints - damage,
                type: face.face === 'rear' ? 'Rear' : undefined,
            });
            appendIndented(locationElement(location.code), doc, row, '\t\t\t');
        }
        if (internalRemaining < location.internalPoints) {
            const element = locationElement(location.code);
            if (internalRemaining === 0) element.setAttribute('isDestroyed', 'true');
            const row = doc.createElement('armor');
            setAttributes(row, { points: internalRemaining || 'Destroyed', type: 'Internal' });
            appendIndented(element, doc, row, '\t\t\t');
        }
    }

    // ProtoMek bins are identified by their sequence, so preceding full bins must be included too.
    const proto = snapshot.entity.entityType === 'ProtoMek';
    for (const { id, mount } of snapshot.index.components.values()) {
        const ammo = snapshot.state.ammo.get(id);
        const state = snapshot.state.components.get(id);
        const bin = mount.equipment instanceof AmmoEquipment;
        if (!ammo && !state && !(proto && bin && (snapshot.state.ammo.size || snapshot.state.components.size))) continue;
        const slot = weaponQuirkAddress(snapshot.entity, mount).slot;
        if (slot < 0 || (proto && !bin) || (ammo && (!bin || ammo.hotLoaded))
            || (state && (state.statusOverride !== 'destroyed' || Object.keys(state).length !== 1))) {
            throw new Error(`MUL export cannot safely map ${mount.equipmentId} state on ${snapshot.entity.displayName()}.`);
        }
        const row = doc.createElement('slot');
        setAttributes(row, {
            index: proto ? 'N/A' : slot + 1,
            type: ammo?.munitionOverride ?? mount.equipmentId,
            shots: bin ? snapshot.query.remainingAmmo(id) : undefined,
            isDestroyed: state?.statusOverride === 'destroyed' || undefined,
        });
        appendIndented(locationElement(mount.location), doc, row, '\t\t\t');
    }
    for (const element of locations.values()) {
        if (element.tagName === 'location') appendClosingIndent(element, doc, '\t\t');
    }
    return [...locations.values()];
}

function createCrewElement(doc: XMLDocument, sheet: MekRecordSheetSnapshot): Element {
    const crewType = getCrewType(sheet);
    const clanPerson = sheet.identity.techBase === 'Clan';
    if (crewType !== 'single') {
        const element = doc.createElement('crew');
        setAttributes(element, { crewType, ejected: false, edge: '', autoeject: true });
        for (const member of sheet.crew) {
            const row = doc.createElement('crewMember');
            setAttributes(row, {
                slot: member.occurrence,
                name: member.name,
                nick: '',
                gender: 'RANDOMIZE',
                clanperson: clanPerson,
                gunnery: member.gunnery,
                piloting: member.piloting,
                hits: member.state.wounds || undefined,
                ejected: member.state.ejected || undefined,
                externalId: uuidv7(),
            });
            appendIndented(element, doc, row, '\t\t\t');
        }
        appendClosingIndent(element, doc, '\t\t');
        return element;
    }
    const member = sheet.crew[0];
    const element = doc.createElement('pilot');
    setAttributes(element, {
        size: 1,
        name: member?.name ?? '',
        nick: '',
        gender: 'RANDOMIZE',
        clanperson: clanPerson,
        gunnery: member?.gunnery ?? DEFAULT_GUNNERY_SKILL,
        piloting: member?.piloting ?? DEFAULT_PILOTING_SKILL,
        gunneryAero: member?.aeroGunnery,
        pilotingAero: member?.aeroPiloting,
        hits: member?.state.wounds || undefined,
        ejected: member?.state.ejected ?? false,
        externalId: uuidv7(),
        edge: '',
        autoeject: true,
    });
    return element;
}

function createLocationElements(doc: XMLDocument, sheet: MekRecordSheetSnapshot, snapshot: CBTMekUnitSnapshot): Element[] {
    const order = snapshot.entity.componentLocationOrder();
    return [...sheet.locations]
        .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code))
        .flatMap(location => {
            const slots = sheet.criticalSlots.filter(slot => slot.locationId === location.locationId && slotHasPersistentState(slot));
            const armor = location.armor.filter(face => face.committedRemaining < face.maximum);
            const internalChanged = location.committedRemainingInternal < location.maximumInternal;
            if (!internalChanged && armor.length === 0 && slots.length === 0) return [];
            const element = doc.createElement('location');
            setAttributes(element, {
                index: order.indexOf(location.code),
                isDestroyed: location.committedRemainingInternal <= 0 || undefined,
            });
            element.appendChild(doc.createTextNode(` ${locationName(location.code)}`));
            for (const face of armor) {
                const row = doc.createElement('armor');
                setAttributes(row, {
                    points: face.committedRemaining <= 0 ? 'Destroyed' : face.committedRemaining,
                    type: face.face === 'rear' ? 'Rear' : undefined,
                });
                appendIndented(element, doc, row, '\t\t\t');
            }
            if (internalChanged) {
                const row = doc.createElement('armor');
                setAttributes(row, {
                    points: location.committedRemainingInternal <= 0 ? 'Destroyed' : location.committedRemainingInternal,
                    type: 'Internal',
                });
                appendIndented(element, doc, row, '\t\t\t');
            }
            for (const slot of slots.sort((a, b) => a.slotIndex - b.slotIndex)) {
                const component = slot.components[0];
                const mount = component && snapshot.index.components.get(component.componentId)?.mount;
                const row = doc.createElement('slot');
                setAttributes(row, {
                    index: slot.slotIndex + 1,
                    type: mount?.equipment instanceof AmmoEquipment ? component.ammo?.munitionKey ?? mount.equipmentId
                        : mount?.equipmentId ?? 'System',
                    shots: component?.ammo?.remaining,
                    armorHit: slot.armored && slot.committedHits > 0 ? true : undefined,
                    isHit: slot.committedHits >= (slot.armored ? 2 : 1) ? true : undefined,
                    isDestroyed: slot.components.some(value => value.status === 'destroyed') || undefined,
                });
                appendIndented(element, doc, row, '\t\t\t');
            }
            appendClosingIndent(element, doc, '\t\t');
            return [element];
        });
}

async function applyMulCrew(
    force: CBTForce,
    member: CBTForceMember,
    imported: readonly ParsedMulCrewMember[],
): Promise<void> {
    const current = force.getUnitCrewProfile(member.id);
    if (!current) return;
    const byOccurrence = new Map(imported.map(value => [value.id, value] as const));
    const positions = current.positions.map((position, index) => {
        const value = byOccurrence.get(index);
        return value ? {
            ...position,
            name: value.name,
            ...(member.entity.unitType() === 'Aero'
                ? { aeroGunnery: value.gunnerySkill, aeroPiloting: value.pilotingSkill }
                : { gunnery: value.gunnerySkill, piloting: value.pilotingSkill }),
            ...(member.entity.unitSubtype() === 'Land-Air BattleMek' ? {
                aeroGunnery: value.aeroGunnery ?? value.gunnerySkill,
                aeroPiloting: value.aeroPiloting ?? value.pilotingSkill,
            } : {}),
        } : position;
    });
    const replaced = await force.replaceUnitCrewProfile(member.id, positions);
    if (!replaced) throw new Error('The MUL crew could not be applied');
    if (!imported.some(value => value.hits || value.ejected)) return;
    const snapshot = force.getUnitSnapshot(member.id);
    if (!snapshot) throw new Error(`Missing canonical runtime ${member.id}`);
    for (const position of snapshot.index.crewPositions.values()) {
        const value = byOccurrence.get(position.occurrence);
        if (!value || (value.hits === 0 && !value.ejected)) continue;
        await dispatchMulCommand(force, member, {
            type: 'set-crew-state',
            positionId: position.id,
            wounds: Math.max(0, Math.min(6, value.hits)),
            unconscious: false,
            ejected: value.ejected,
        });
    }
}

async function applyMulLocations(
    force: CBTForce,
    member: CBTForceMember,
    locations: readonly ParsedMulLocation[],
    issues: MulParseIssue[],
): Promise<void> {
    if (!locations.length) return;
    const snapshot = force.getUnitSnapshot(member.id);
    if (!snapshot) throw new Error(`Missing canonical runtime ${member.id}`);
    for (const imported of locations) {
        if (!imported.loc) {
            issues.push({ severity: 'warning', message: `MUL location index ${imported.index} does not exist on ${member.entity.displayName()}.` });
            continue;
        }
        if (hasNonMekRuntime(snapshot)) {
            await applyMulEntityLocation(force, member, snapshot, imported, issues);
            continue;
        }
        if (!isCBTMekForceMember(member)) throw new Error(`Missing Mek runtime ${member.id}`);
        const sheet = requiredSheet(force, member);
        const location = sheet.locations.find(value => value.code === imported.loc);
        if (!location) {
            issues.push({ severity: 'warning', message: `MUL location ${imported.loc} does not exist on ${sheet.identity.displayName}.` });
            continue;
        }
        await applyRemainingArmor(force, member, location, 'front', imported.destroyed ? 'Destroyed' : imported.armor);
        await applyRemainingArmor(force, member, location, 'rear', imported.destroyed ? 'Destroyed' : imported.rearArmor);
        await applyRemainingInternal(force, member, location, imported.destroyed ? 'Destroyed' : imported.internal);
        for (const saved of imported.slots) {
            const current = requiredSheet(force, member);
            const slot = current.criticalSlots.find(value => value.locationCode === imported.loc && value.slotIndex === saved.slot);
            // EntityListFile explicitly records absent arm actuators on biped Meks.
            if (!slot && saved.type === 'Empty' && saved.shots === undefined && !saved.hit && !saved.destroyed && !saved.armorHit) continue;
            const address = mulSlotDescription(member, imported, saved);
            if (!slot) {
                issues.push({ severity: 'warning', message: `${address} did not match a critical slot.` });
                continue;
            }
            const matched = slot.components.find(value => {
                const component = snapshot.index.components.get(value.componentId);
                return value.label === saved.type || value.system === saved.type || value.ammo?.munitionKey === saved.type
                    || (value.system && saved.type === 'System') || (component && matchesMount(component, saved.type));
            });
            if (saved.shots !== undefined) {
                const bin = matched ?? slot.components.find(value => value.ammo);
                const component = bin && snapshot.index.components.get(bin.componentId);
                if (!component || !await applyMulAmmo(force, member, snapshot, component, saved, !!matched, issues)) {
                    issues.push({ severity: 'warning', message: `${address} did not match a compatible ammunition bin.` });
                    continue;
                }
            } else if (!matched) {
                issues.push({ severity: 'warning', message: `${address} did not match "${slot.components[0]?.label ?? 'Empty'}".` });
                continue;
            }
            const desiredHits = Number(!!saved.armorHit) + Number(saved.hit);
            if (desiredHits > slot.committedHits) {
                await dispatchMulCommand(force, member, {
                    type: 'hit-critical', slotId: slot.slotId, hits: desiredHits - slot.committedHits, target: 'committed',
                });
            }
            if (saved.destroyed) {
                for (const component of slot.components.filter(value => value.status !== 'destroyed')) {
                    await dispatchMulCommand(force, member, {
                        type: 'set-component-status', componentId: component.componentId, status: 'destroyed', target: 'committed',
                    });
                }
            }
        }
    }
}

function mulSlotDescription(member: CBTForceMember, location: ParsedMulLocation, slot: ParsedMulSlot): string {
    return `${member.entity.displayName()} ${location.loc} #${slot.slot === null ? 'N/A' : slot.slot + 1} (${slot.type})`;
}

function matchesMount(component: CBTRuntimeComponent, type: string): boolean {
    const mount = component.mount;
    return mount?.equipmentId === type || mount?.equipment?.name === type || mount?.equipment?.aliases.includes(type) === true;
}

async function applyMulAmmo(
    force: CBTForce,
    member: CBTForceMember,
    snapshot: CBTUnitSnapshot,
    component: CBTRuntimeComponent,
    saved: ParsedMulSlot,
    matchesDefault: boolean,
    issues: MulParseIssue[],
): Promise<boolean> {
    if (!component.mount || saved.shots === undefined || !Number.isSafeInteger(saved.shots)) return false;
    const override = matchesDefault ? undefined : member.entity.getEquipmentRegistry().findEquipment(saved.type)?.internalName ?? saved.type;
    const loadout = entityAmmoLoadout(member.entity, component.mount, snapshot.ruleset, override);
    if (!loadout) return false;
    const remaining = Math.max(0, Math.min(loadout.capacity, saved.shots));
    if (remaining !== saved.shots) {
        issues.push({ severity: 'warning', message: `${member.entity.displayName()} ${saved.type} had ${saved.shots} shots. Adjusted to ${remaining}.` });
    }
    await dispatchMulCommand(force, member, {
        type: 'configure-ammo-source', componentId: component.id, munitionKey: loadout.munitionKey, remaining,
    });
    return true;
}

async function applyMulEntityLocation(
    force: CBTForce,
    member: CBTForceMember,
    snapshot: CBTNonMekUnitSnapshot,
    imported: ParsedMulLocation,
    issues: MulParseIssue[],
): Promise<void> {
    const location = [...snapshot.index.locations.values()].find(value => value.code === imported.loc);
    if (location) {
        const destroyed = imported.destroyed ? 'Destroyed' as const : undefined;
        for (const faceId of location.armorFaceIds) {
            const face = snapshot.index.armorFaces.get(faceId);
            if (!face) continue;
            const remaining = face.face === 'rear' ? imported.rearArmor : imported.armor;
            await applyEntityRemainingArmor(force, member, face.id, face.maximumPoints, destroyed ?? remaining);
        }
        await applyEntityRemainingInternal(force, member, location.id, location.internalPoints, destroyed ?? imported.internal);
    } else if (imported.destroyed || imported.armor !== undefined || imported.rearArmor !== undefined || imported.internal !== undefined) {
        issues.push({ severity: 'warning', message: `${member.entity.displayName()} has no damage track for ${imported.loc}.` });
    }
    if (!imported.slots.length) return;
    const components = [...snapshot.index.components.values()].filter(value => value.mount.location === imported.loc);
    const bins = components.filter(value => value.mount.equipment instanceof AmmoEquipment);
    let nextBin = 0;
    for (const saved of imported.slots) {
        // BLK equipment slots follow the same location order as MegaMek weapon quirks.
        // ProtoMeks and gun emplacements instead write their ammunition in sequence with index="N/A".
        const index = saved.slot;
        const component = index === null
            ? bins[nextBin++]
            : components.find(value => index >= 0 && weaponQuirkAddress(member.entity, value.mount).slot === index);
        const compatible = component && (saved.shots === undefined
            ? matchesMount(component, saved.type)
            : await applyMulAmmo(force, member, snapshot, component, saved, matchesMount(component, saved.type), issues));
        if (!compatible) {
            issues.push({ severity: 'warning', message: `${mulSlotDescription(member, imported, saved)} did not match a compatible component.` });
            continue;
        }
        if (saved.destroyed) {
            await dispatchMulCommand(force, member, {
                type: 'set-component-status', componentId: component.id, status: 'destroyed', target: 'committed', applyExplosion: false,
            });
        } else if (saved.hit) {
            await dispatchMulCommand(force, member, {
                type: 'hit-components', componentIds: [component.id], target: 'committed', applyExplosion: false,
            });
        }
        if (saved.armorHit) {
            issues.push({ severity: 'warning', message: `Could not apply critical slot armor damage to ${mulSlotDescription(member, imported, saved)}.` });
        }
    }
}

async function applyEntityRemainingArmor(
    force: CBTForce,
    member: CBTForceMember,
    faceId: ArmorFaceId,
    maximum: number,
    remaining: number | 'Destroyed' | undefined,
): Promise<void> {
    if (remaining === undefined) return;
    const desired = remaining === 'Destroyed' ? 0 : Math.max(0, Math.min(maximum, remaining));
    await dispatchMulCommand(force, member, {
        type: 'set-armor-damage',
        faceId,
        damage: maximum - desired,
    });
}

async function applyEntityRemainingInternal(
    force: CBTForce,
    member: CBTForceMember,
    locationId: LocationId,
    maximum: number,
    remaining: number | 'Destroyed' | undefined,
): Promise<void> {
    if (remaining === undefined) return;
    const desired = remaining === 'Destroyed' ? 0 : Math.max(0, Math.min(maximum, remaining));
    await dispatchMulCommand(force, member, {
        type: 'set-internal-damage',
        locationId,
        damage: maximum - desired,
    });
}

async function applyRemainingArmor(
    force: CBTForce,
    member: CBTMekForceMember,
    location: MekRecordSheetLocation,
    face: 'front' | 'rear',
    remaining: number | 'Destroyed' | undefined,
): Promise<void> {
    if (remaining === undefined) return;
    const target = location.armor.find(value => value.face === face);
    if (!target) return;
    const desired = remaining === 'Destroyed' ? 0 : Math.max(0, Math.min(target.maximum, remaining));
    const amount = target.committedRemaining - desired;
    if (amount > 0) await dispatchMulCommand(force, member, { type: 'damage-armor', faceId: target.faceId, amount, target: 'committed' });
}

async function applyRemainingInternal(
    force: CBTForce,
    member: CBTMekForceMember,
    location: MekRecordSheetLocation,
    remaining: number | 'Destroyed' | undefined,
): Promise<void> {
    if (remaining === undefined) return;
    const desired = remaining === 'Destroyed' ? 0 : Math.max(0, Math.min(location.maximumInternal, remaining));
    const amount = location.committedRemainingInternal - desired;
    if (amount > 0) await dispatchMulCommand(force, member, { type: 'damage-internal', locationId: location.locationId, amount, target: 'committed' });
}

async function dispatchMulCommand(
    force: CBTForce,
    member: CBTForceMember,
    command: CBTUnitCommand,
): Promise<void> {
    const result = await force.dispatchUnitCommand(member.id, command);
    if (!result.accepted) throw new Error('Cannot apply the saved MUL state to this unit.');
}

function requiredSheet(force: CBTForce, member: CBTMekForceMember): MekRecordSheetSnapshot {
    const sheet = force.getMekRecordSheetSnapshot(member.id);
    if (!sheet) throw new Error(`Missing canonical record-sheet projection ${member.id}`);
    return sheet;
}

function slotHasPersistentState(slot: MekRecordSheetCriticalSlot): boolean {
    return slot.committedHits > 0 || slot.components.some(component =>
        component.status !== 'available' || (component.ammo && (component.ammo.custom || component.ammo.remaining < component.ammo.capacity)));
}

function getCrewType(sheet: MekRecordSheetSnapshot): MulCrewType {
    const cockpit = sheet.identity.cockpit.toLowerCase();
    if (cockpit.includes('command console')) return 'command_console';
    if (cockpit.includes('dual')) return 'dual';
    if (sheet.identity.form === 'quadvee') return 'quadvee';
    if (sheet.identity.form === 'tripod') return sheet.identity.massTons >= 100 ? 'superheavy_tripod' : 'tripod';
    return 'single';
}

function parseMulDocument(xmlText: string): XMLDocument {
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const parserError = doc.querySelector('parsererror');
    if (parserError) throw new Error(parserError.textContent?.trim() || 'Invalid MUL XML file.');
    if (!doc.documentElement || (doc.documentElement.tagName !== 'unit' && doc.documentElement.tagName !== 'record')) {
        throw new Error('Invalid MUL file: missing <unit> or <record> root.');
    }
    return doc;
}

function getMulEntityElements(doc: XMLDocument): Element[] {
    const root = doc.documentElement;
    const rows = root.tagName === 'record'
        ? ['survivors', 'salvage'].flatMap(section => Array.from(root.querySelectorAll(`:scope > ${section} > entity`)))
        : Array.from(root.querySelectorAll(':scope > entity'));
    return rows.filter(entity => entity.getAttribute('chassis') !== 'Pilot');
}

function parseEntityCrew(entity: Element): ParsedMulCrewMember[] {
    const crew = entity.querySelector(':scope > crew');
    const rows = crew
        ? Array.from(crew.querySelectorAll(':scope > crewMember'))
        : [entity.querySelector(':scope > pilot')].filter((value): value is Element => value !== null);
    if (rows.length === 0) return [{ id: 0, name: '', gunnerySkill: 4, pilotingSkill: 5, hits: 0, ejected: false }];
    return rows.map((row, index) => ({
        id: parseNumber(row.getAttribute('slot'), index),
        name: row.getAttribute('name') ?? '',
        gunnerySkill: parseNumber(row.getAttribute('gunnery'), DEFAULT_GUNNERY_SKILL),
        pilotingSkill: parseNumber(row.getAttribute('piloting'), DEFAULT_PILOTING_SKILL),
        ...(row.hasAttribute('gunneryAero') ? { aeroGunnery: parseNumber(row.getAttribute('gunneryAero'), DEFAULT_GUNNERY_SKILL) } : {}),
        ...(row.hasAttribute('pilotingAero') ? { aeroPiloting: parseNumber(row.getAttribute('pilotingAero'), DEFAULT_PILOTING_SKILL) } : {}),
        hits: parseNumber(row.getAttribute('hits'), 0),
        ejected: parseBoolean(row.getAttribute('ejected')),
    }));
}

function mulLocationOrder(unit: BaseEntity): readonly string[] {
    // MegaMek numbers equipment-only locations too. Battle armor also has an index for each trooper.
    return unit.entityType === 'BattleArmor' ? unit.locationOrder : unit.componentLocationOrder();
}

function parseEntityLocations(entity: Element, unit: BaseEntity): ParsedMulLocation[] {
    const order = mulLocationOrder(unit);
    const locations = Array.from(entity.querySelectorAll(':scope > location')).map(location => {
        const index = parseNumber(location.getAttribute('index'), -1);
        const parsed: ParsedMulLocation = {
            index,
            loc: order[index] ?? '',
            destroyed: parseBoolean(location.getAttribute('isDestroyed')),
            slots: [],
        };
        for (const armor of Array.from(location.querySelectorAll(':scope > armor'))) {
            const points = parseArmorPoints(armor.getAttribute('points'));
            if (armor.getAttribute('type') === 'Rear') parsed.rearArmor = points;
            else if (armor.getAttribute('type') === 'Internal') parsed.internal = points;
            else parsed.armor = points;
        }
        parsed.slots = Array.from(location.querySelectorAll(':scope > slot')).map(slot => ({
            slot: slot.getAttribute('index') === 'N/A' ? null : parseNumber(slot.getAttribute('index'), 0) - 1,
            type: slot.getAttribute('type') ?? 'System',
            shots: slot.hasAttribute('shots') ? parseNumber(slot.getAttribute('shots'), Number.NaN) : undefined,
            armorHit: slot.hasAttribute('armorHit') ? parseBoolean(slot.getAttribute('armorHit')) : undefined,
            hit: parseBoolean(slot.getAttribute('isHit')),
            destroyed: parseBoolean(slot.getAttribute('isDestroyed')),
        }));
        return parsed;
    });
    const structural = entity.querySelector(':scope > structural');
    if (structural) {
        locations.push({ index: -1, loc: 'SI', destroyed: false, slots: [],
            internal: parseArmorPoints(structural.getAttribute('integrity')) });
    }
    return locations;
}

function readMulConstruction(
    element: Element,
    fileId: UnitUuid | undefined,
    embedded: Map<string, EmbeddedCustomDesign>,
    dataService: DataService,
    injector: Injector,
): EmbeddedCustomDesign {
    const filename = element.getAttribute('filename')?.toLowerCase();
    const format = filename?.endsWith('.mtf') ? 'mtf' : filename?.endsWith('.blk') ? 'blk' : null;
    if (!format) throw new Error('Expected an embedded MTF or BLK file.');
    const data = element.textContent?.replace(/\s/g, '') ?? '';
    if (!data || data.length > MAX_NATIVE_IMPORT_BYTES * 2) throw new Error('Invalid embedded file size.');
    // MegaMek repeats the same source per instance. UUID-less copies must share a single pinned design.
    const key = `${format}:${fileId ?? ''}:${data}`;
    const existing = embedded.get(key);
    if (existing) return existing;
    let decoded: string;
    try {
        decoded = inflateDesignText(data, MAX_NATIVE_IMPORT_BYTES);
    } catch {
        throw new Error(`The embedded ${format.toUpperCase()} is unreadable or exceeds the file size limit.`);
    }
    const { source } = extractNativeUnitArtwork(decoded, format);
    if (new TextEncoder().encode(source).byteLength > MAX_UNIT_SOURCE_BYTES) throw new Error('Embedded design is too large.');
    const draft = injector.get(CustomUnitsService).parseDraft(source, format);
    if (!draft.chassis().trim()) throw new Error('The embedded design has no chassis.');
    const error = draft.loadIssues().find(issue => issue.severity === 'error');
    if (error) throw new Error(error.message);
    // The native parser generates a fresh UUID when the file has none. Keep an authored source
    // verbatim unless it reuses a core ID, as refits sometimes do.
    const authored = source.includes(draft.uuid());
    const uuid = authored ? draft.uuid() : fileId ?? draft.uuid();
    const installed = dataService.getUnitByUuid(uuid);
    draft.uuid.set(installed && !installed.isCustom ? asUnitUuid(uuidv7()) : uuid);
    const design: EmbeddedCustomDesign = {
        uuid: draft.uuid(),
        source: { format, source: authored && draft.uuid() === uuid ? source : encodeNativeEntity(draft) },
    };
    embedded.set(key, design);
    return design;
}

function matchMulUnit(byId: UnitSummary | undefined, named: readonly UnitSummary[]): UnitSummary | undefined {
    // Older refits can retain their parent's UUID. A different, known saved name identifies the refit.
    if (byId && (!named.length || named.some(unit => unit.uuid === byId.uuid))) return byId;
    const core = named.filter(unit => !unit.isCustom);
    const candidates = core.length ? core : named;
    return candidates.length === 1 ? candidates[0] : undefined;
}

function createUnitLookup(units: readonly UnitSummary[]): Map<string, UnitSummary[]> {
    const result = new Map<string, UnitSummary[]>();
    for (const unit of units) {
        const key = unitLookupKey(unit.chassis, unit.model);
        const matches = result.get(key);
        if (matches) matches.push(unit);
        else result.set(key, [unit]);
    }
    return result;
}

function unitLookupKey(chassis: string, model: string): string {
    return `${normalizeUnitLookup(chassis)}\0${normalizeUnitLookup(model)}`;
}

function normalizeUnitLookup(value: string): string {
    return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseArmorPoints(value: string | null): number | 'Destroyed' | undefined {
    if (!value) return undefined;
    if (value.toLowerCase() === 'destroyed') return 'Destroyed';
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function parseNumber(value: string | null, fallback: number): number {
    const parsed = value === null || value === '' ? Number.NaN : Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function parseBoolean(value: string | null): boolean {
    return value === 'true' || value === '1';
}

function locationName(code: string): string {
    return ({ HD: 'Head', CT: 'Center Torso', RT: 'Right Torso', LT: 'Left Torso', RA: 'Right Arm', LA: 'Left Arm', RL: 'Right Leg', LL: 'Left Leg', CL: 'Center Leg', FRL: 'Front Right Leg', FLL: 'Front Left Leg', RRL: 'Rear Right Leg', RLL: 'Rear Left Leg' } as Record<string, string>)[code] ?? code;
}

function setAttributes(element: Element, attributes: Readonly<Record<string, string | number | boolean | null | undefined>>): void {
    for (const [name, value] of Object.entries(attributes)) if (value !== undefined && value !== null) element.setAttribute(name, String(value));
}

function appendIndented(parent: Node, doc: XMLDocument, child: Node, indent: string): void {
    parent.appendChild(doc.createTextNode(`\n${indent}`));
    parent.appendChild(child);
}

function appendClosingIndent(parent: Node, doc: XMLDocument, indent: string): void {
    parent.appendChild(doc.createTextNode(`\n${indent}`));
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}
