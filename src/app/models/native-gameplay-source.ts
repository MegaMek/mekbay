// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { NativeUnitFormat } from '../services/unit-catalog/unit-catalog.types';
import { BuildingBlock } from './entity/parsers/building-block';
import { isMtfLocationHeader } from './entity/parsers/entity-fluff-parser';
import { mtfSectionsInStandardOrder } from './entity/parsers/mtf-parser';
import { parseBlkTechLevel } from './entity/parsers/blk-codec';

// The save names the unit by UUID. Only changes to the playable design need to invalidate equipment state.
// Scalar fields may move. Keep the order of critical slots, repeated fields and equipment rows within a block.
// Dates and catalog metadata are deliberately excluded. The save tracks installed systems, not build legality.
type Fields = Map<string, string[]>;

const MTF_FIELDS = new Set([
    'config', 'techbase', 'mass', 'engine', 'structure', 'gyro', 'cockpit', 'ejection', 'heat sink kit',
    'heat sinks', 'base chassis heat sinks', 'walk mp', 'armor', 'nocrit', 'quirk', 'weaponquirk',
    'lam', 'motive', 'clancaseoptedoutlocs',
]);

function mtfFields(source: string): Fields {
    const fields: Fields = new Map();
    let slots: string[] | undefined;
    let weaponsList = false;
    for (const raw of source.split(/\r\n|\n|\r/u)) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) {
            slots = undefined;
            weaponsList = false;
        } else if (isMtfLocationHeader(line)) {
            slots = [];
            fields.set(line, slots);
        } else if (slots) {
            slots.push(line);
        } else if (!weaponsList) {
            const separator = line.indexOf(':');
            if (separator <= 0) continue;
            const key = line.slice(0, separator).trim().toLowerCase();
            const value = line.slice(separator + 1).trim();
            // The Weapons list is descriptive. Critical rows and NoCrit define the actual mounts.
            if (key === 'weapons') weaponsList = true;
            else if (MTF_FIELDS.has(key) || key.endsWith(' armor') || key.endsWith(' structure')) {
                if (key === 'nocrit' || key === 'quirk' || key === 'weaponquirk') {
                    const values = fields.get(key) ?? [];
                    values.push(value);
                    fields.set(key, values);
                } else {
                    fields.set(key, [value]);
                }
            }
        }
    }
    // Preserve existing fingerprints for standard files. A different section order can reassign mount IDs.
    const sections = [...fields.keys()].filter(isMtfLocationHeader);
    if (!mtfSectionsInStandardOrder(sections, fields.get('config')?.[0] ?? '')) {
        fields.set('section order', sections);
    }
    return fields;
}

const BLK_FIELDS = new Set([
    'unittype', 'tonnage', 'chassis', 'weightclass', 'motion_type', 'omni', 'quirks', 'weaponquirks',
    'armor', 'armor_type', 'armor_tech', 'armor_tech_level', 'armor_tech_rating', 'barrating', 'internal_type',
    'engine_type', 'clan_engine', 'engine_tech_rating', 'structural_tech_rating', 'heatsinks', 'sink_type',
    'omnipodheatsinks', 'cruisemp', 'jumpingmp', 'fuel', 'fueltype', 'trailer', 'hasnocontrolsystems',
    'clancaseoptedoutlocs',
    'turret', 'turret2', 'extra_seats', 'extraseats', 'transporters', 'slotless_equipment',
    'cockpit_type', 'interface_cockpit', 'isglider', 'isquad', 'vstol', 'safethrust', 'structural_integrity',
    'designtype', 'docking_collar', 'collartype', 'kf_boom', 'kf_core', 'sail', 'lithium-fusion', 'hpg',
    'jump_range', 'modular', 'grav_decks', 'crew', 'officers', 'gunners', 'passengers', 'otherpassenger',
    'marines', 'battlearmor', 'escape_pod', 'life_boat', 'exoskeleton', 'clan_exo_without_harjel',
    'trooper count', 'troopercount', 'squad_size', 'squadn', 'primary', 'secondary', 'secondn', 'antimek',
    'armordivisor', 'armorkit', 'srmmunition', 'augmentation', 'dest', 'disposableweapon', 'encumberingarmor',
    'spacesuit', 'sneakcamo', 'sneakecm', 'sneakir', 'specialization', 'extraneouspair1', 'extraneouspair2',
    'cf', 'coords', 'hex_heights', 'fuel_locations', 'operating_range', 'power_system',
]);

function blkFields(source: string): Fields {
    const bb = new BuildingBlock(source);
    const fields: Fields = new Map();
    const kind = bb.getFirstString('unittype').toLowerCase();
    const building = kind === 'buildingentity' || kind === 'mobilestructure';
    const equipmentOrder: string[] = [];
    for (const { normalizedTag: key, values } of bb.sourceDocument.blocks) {
        if (key.endsWith(' equipment')) {
            fields.set(key, values.filter(Boolean));
            if (building) equipmentOrder.push(key);
        } else if (BLK_FIELDS.has(key) || key.startsWith('prostheticenhancement') || key.startsWith('building_')
            || /_(?:armor_type|armor_tech|armor_tech_rating|barrating)$/u.test(key) || (building && key === 'height')) {
            fields.set(key, [...values]);
        } else if (key === 'type') {
            const { techBase, mixedTech } = parseBlkTechLevel(bb.getFirstString(key));
            fields.set(key, [techBase, String(mixedTech)]);
        }
    }
    // Building equipment is parsed in document order. Other units have a fixed location order.
    if (equipmentOrder.length) fields.set('equipment order', equipmentOrder);
    return fields;
}

export type GameplayFingerprintVersion = 'current' | 'v46';

export function nativeGameplaySource(source: string, format: NativeUnitFormat, version: GameplayFingerprintVersion = 'current'): string {
    const fields = format === 'mtf' ? mtfFields(source) : blkFields(source);
    // The first gameplay fingerprint (summary v46) omitted these two inputs.
    if (version === 'v46') fields.delete(format === 'mtf' ? 'section order' : 'clancaseoptedoutlocs');
    return JSON.stringify([format, Array.from(fields.keys()).sort().map(key => [key, fields.get(key)])]);
}
