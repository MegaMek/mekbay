// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ERA_DEFINITIONS } from '../src/app/data/era-definitions';
import { normalizeMul2Id } from '../src/app/models/entity/utils/mul-id';
import {
    GENERAL_FACTIONS,
    MUL_AVAILABILITY_PATH,
    MULFACTION_EXTINCT,
    type FactionAffinity,
    type FactionDefinition,
    type MulAvailability,
    type MulAvailabilityAsset,
} from '../src/app/models/mulfactions.model';
import { parseCsvRows, requireCsvHeader } from './lib/csv';
import { writeJsonFile } from './lib/deterministic-output';

const BASE = 'https://masterunitlist.battletech.com';
const IDENTITIES = path.join(__dirname, 'config', 'faction-identities.csv');

interface VocabularyEntry {
    id: number;
    slug: string;
    name: string;
}

type UniqueSnapshot = Record<string, Record<string, string[]>>;

interface MulFeed {
    eras: VocabularyEntry[];
    factions: VocabularyEntry[];
    availability: { d: number[][]; u: Record<string, [number, number][]> };
}

// Use the same public data requests as NEWMUL. The site rejects bare Node fetch requests.
function download(file: string): string {
    return execFileSync(process.platform === 'win32' ? 'curl.exe' : 'curl', [
        '--fail', '--silent', '--show-error', '--compressed',
        '--connect-timeout', '15', '--max-time', '60', '--retry', '2',
        '-A', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0',
        '-H', 'Accept: application/json', '-e', `${BASE}/`,
        '-H', 'Sec-Fetch-Site: same-origin', '-H', 'Sec-Fetch-Mode: cors', '-H', 'Sec-Fetch-Dest: empty',
        `${BASE}/data/${file}`,
    ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true });
}

function sha256(text: string): string {
    return createHash('sha256').update(text).digest('hex');
}

/** Match slugs once at build time. MUL numbers can identify completely different saved factions and eras. */
export function buildMulAvailability(feed: MulFeed, version: string, unique: UniqueSnapshot = {}): MulAvailabilityAsset {
    const [header, ...rows] = parseCsvRows(fs.readFileSync(IDENTITIES, 'utf8'));
    requireCsvHeader(header, ['id', 'mul_slug', 'group', 'img', 'rat_name'], IDENTITIES);
    const factions: FactionDefinition[] = [];
    const factionIds = new Map<number, number>();
    const assignedIds = new Set<number>([MULFACTION_EXTINCT]);
    const factionBySlug = new Map<string, FactionDefinition>();
    const bySlug = new Map(feed.factions.map(f => [f.slug, f]));
    for (const [key, slug, group, img, ratName] of rows) {
        const id = Number(key);
        const published = bySlug.get(slug);
        // MekBay supplies the names for General groups and RAT-only factions.
        const name = published?.name ?? ratName;
        if (!name || !Number.isSafeInteger(id) || id <= 0 || assignedIds.has(id)) {
            throw new Error(`Invalid faction identity or missing MUL faction: ${slug || key}`);
        }
        assignedIds.add(id);
        if (published) factionIds.set(published.id, id);
        const faction = { id, name, group: group as FactionAffinity, img };
        factions.push(faction);
        if (published) factionBySlug.set(slug, faction);
    }
    if (factionIds.size !== feed.factions.length) {
        const missing = feed.factions.filter(f => !factionIds.has(f.id)).map(f => f.slug);
        throw new Error(`Unmapped or duplicate MUL factions in ${IDENTITIES}: ${missing.join(', ')}`);
    }

    const eraIds = new Map<number, string>();
    for (const era of feed.eras) {
        const definition = ERA_DEFINITIONS.find(candidate => candidate.slug === era.slug);
        if (!definition || eraIds.has(era.id)) throw new Error(`Unknown or duplicate MUL era: ${era.slug}`);
        eraIds.set(era.id, definition.id);
    }
    if (new Set(eraIds.values()).size !== ERA_DEFINITIONS.length) {
        throw new Error('Incomplete MUL era catalog');
    }

    const d = feed.availability.d.map((ids, index) => {
        if (!ids.length) throw new Error(`Empty MUL faction set ${index}`);
        return ids.map(id => {
            const mapped = factionIds.get(id);
            if (mapped === undefined) throw new Error(`Unknown MUL faction ${id} in set ${index}`);
            return mapped;
        });
    });
    const u: MulAvailability['u'] = {};
    for (const [uid, pairs] of Object.entries(feed.availability.u)) {
        if (normalizeMul2Id(uid) !== uid || !pairs.length) throw new Error(`Invalid MUL unit: ${uid}`);
        const seen = new Set<string>();
        u[uid] = pairs.map(([id, index]) => {
            const era = eraIds.get(id);
            if (era === undefined || seen.has(era) || !Number.isInteger(index) || !d[index]) {
                throw new Error(`Invalid MUL availability for ${uid} (era ${id}, faction set ${index})`);
            }
            seen.add(era);
            return [era, index];
        });
    }
    if (!Object.keys(u).length) throw new Error('Empty MUL availability');
    const availability = { d, u };
    // The manual snapshot can outlive a roster change. A tag must never grant availability.
    let stale = 0;
    for (const [slug, entries] of Object.entries(unique)) {
        const faction = factionBySlug.get(slug);
        if (!faction) throw new Error(`Unmapped Unique faction: ${slug}`);
        for (const [eraSlug, ids] of Object.entries(entries)) {
            const era = ERA_DEFINITIONS.find(e => e.slug === eraSlug)?.id;
            if (!era || !Array.isArray(ids)) throw new Error(`Invalid Unique roster: ${slug}/${eraSlug}`);
            const members = ids.filter(uid => {
                if (normalizeMul2Id(uid) !== uid) throw new Error(`Invalid Unique unit: ${uid}`);
                return u[uid]?.some(([key, set]) => key === era && d[set].includes(faction.id));
            });
            stale += ids.length - members.length;
            if (members.length) (faction.unique ??= {})[era] = members;
        }
    }
    if (stale) console.warn(`[MUL] Skipped ${stale} stale Unique tags. Refresh scripts/config/unique-mul2.json.`);
    addGeneralFactions(factions, availability);
    return { version, factions, availability };
}

/** Derive General membership from the full MUL2 feed before joining to local designs. */
function addGeneralFactions(factions: readonly FactionDefinition[], { d, u }: MulAvailability): void {
    const eras = new Map(ERA_DEFINITIONS.map(({ id }) => [id, {
        active: new Set<number>(),
        groups: new Map<number, number[]>(),
    }]));
    for (const pairs of Object.values(u)) {
        for (const [era, index] of pairs) {
            const { active } = eras.get(era)!;
            for (const id of d[index]) active.add(id);
        }
    }

    for (const general of factions) {
        const definition = GENERAL_FACTIONS[general.name];
        if (!definition) continue;
        const first = ERA_DEFINITIONS.findIndex(era => era.id === definition.firstEra);
        if (first < 0) throw new Error(`Unknown first era for ${general.name}`);
        const members = factions.filter(f => f.group === definition.group && f !== general).map(f => f.id);
        for (const { id } of ERA_DEFINITIONS.slice(first)) {
            const { active, groups } = eras.get(id)!;
            const required = members.filter(member => active.has(member));
            if (required.length) groups.set(general.id, required);
        }
    }

    // A shared faction set can qualify for different groups in different eras.
    // Keep the original index for its first variant and append only distinct alternatives.
    const original = d.slice();
    const variants = original.map(() => new Map<string, number>());
    for (const pairs of Object.values(u)) {
        for (const pair of pairs) {
            const [era, index] = pair;
            const ids = original[index];
            const extra: number[] = [];
            for (const [general, required] of eras.get(era)!.groups) {
                if (required.every(member => ids.includes(member))) extra.push(general);
            }
            const key = extra.join(',');
            const choices = variants[index];
            let target = choices.get(key);
            if (target === undefined) {
                target = choices.size ? d.length : index;
                choices.set(key, target);
                d[target] = ids.concat(extra);
            }
            pair[1] = target;
        }
    }
}

export function readMulAvailability(
    read: (file: string) => string,
    unique: UniqueSnapshot = JSON.parse(fs.readFileSync(path.join(__dirname, 'config', 'unique-mul2.json'), 'utf8')),
): MulAvailabilityAsset {
    const manifest = JSON.parse(read('manifest.json'));
    function load<K extends keyof MulFeed>(key: K): MulFeed[K] {
        const file: string = manifest.files[key];
        const [name, digest, extension, ...extra] = file.split('.');
        if (name !== key || !/^[a-f0-9]{12}$/.test(digest) || extension !== 'json' || extra.length) {
            throw new Error(`Invalid MUL manifest entry for ${key}`);
        }
        const text = read(file);
        if (!sha256(text).startsWith(digest)) throw new Error(`MUL checksum mismatch: ${file}`);
        return JSON.parse(text);
    }
    return buildMulAvailability({
        eras: load('eras'),
        factions: load('factions'),
        availability: load('availability'),
    }, manifest.files.availability, unique);
}

if (require.main === module) {
    const data = readMulAvailability(download);
    writeJsonFile(path.join(__dirname, '..', 'public', MUL_AVAILABILITY_PATH), data);
    console.log(`[MUL] Generated ${MUL_AVAILABILITY_PATH} for ${Object.keys(data.availability.u).length} units`);
}
