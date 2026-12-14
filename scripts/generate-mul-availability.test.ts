// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { ERA_DEFINITIONS, readEraKey } from '../src/app/data/era-definitions';
import { MULFACTION_EXTINCT, MULFACTION_NONE, MULFACTION_UNIQUE } from '../src/app/models/mulfactions.model';
import { asUnitUuid } from '../src/app/services/unit-catalog/unit-catalog.types';
import { expandMulFactions, MulAvailabilityIndex } from '../src/app/utils/mul-availability-index';
import { buildMulAvailability, readMulAvailability } from './generate-mul-availability';
import { parseCsvRows } from './lib/csv';

function fixture(): Parameters<typeof buildMulAvailability>[0] {
    const rows = parseCsvRows(fs.readFileSync(path.join(__dirname, 'config', 'faction-identities.csv'), 'utf8'));
    // Deliberately reuse legacy 13 for a different era and renumber every faction.
    const eras = ERA_DEFINITIONS.map(({ name, slug }, i) => ({ id: i + 2, name, slug }));
    const factions = rows.slice(1).filter(row => row[1]).map(([, slug], i) => ({ id: 200 + i, slug, name: slug }));
    const id = factions.find(f => f.slug === 'capellan-confederation')!.id;
    return {
        eras, factions,
        availability: { d: [[id]], u: { '0ABC': [[2, 0], [13, 0]] } },
    };
}

test('resolves current slugs separately from old numeric URL and save IDs', () => {
    const asset = buildMulAvailability(fixture(), 'release');
    assert.equal(readEraKey(13), 'CLAN');
    assert.equal(readEraKey('13'), 'CLAN');
    // The same source set qualifies for Inner Sphere General only in the later era.
    assert.deepEqual(asset.availability, { d: [[5], [5, 55]], u: { '0ABC': [['AOW', 0], ['IC', 1]] } });
    assert.equal(asset.factions.find(f => f.id === 5)?.name, 'capellan-confederation');
});

test('reads just the manifest and three verified data files', () => {
    const files: Record<string, string> = {};
    const data = new Map<string, string>();
    for (const [key, value] of Object.entries(fixture())) {
        const json = JSON.stringify(value);
        const hash = createHash('sha256').update(json).digest('hex').slice(0, 12);
        files[key] = `${key}.${hash}.json`;
        data.set(files[key], json);
    }
    data.set('manifest.json', JSON.stringify({ files }));
    const reads: string[] = [];
    const load = () => readMulAvailability(file => {
        reads.push(file);
        return data.get(file)!;
    }, {});
    assert.equal(load().version, files.availability);
    assert.deepEqual(reads, ['manifest.json', files.eras, files.factions, files.availability]);
    data.set(files.availability, '{}');
    assert.throws(load, /checksum mismatch/);
});

test('rejects missing mappings or broken availability instead of silently dropping units', () => {
    const feed = fixture();
    const build = () => buildMulAvailability(feed, 'release');
    feed.availability.u['0ABC'][0][1] = 12;
    assert.throws(build, /Invalid MUL availability/);
    feed.availability.d[0] = [9999];
    assert.throws(build, /Unknown MUL faction/);
    feed.eras[0].slug = 'unknown-era';
    assert.throws(build, /Unknown or duplicate MUL era/);
});

test('maps Unique tags to real faction/era memberships without adding availability', () => {
    const feed = fixture();
    const tagged = buildMulAvailability(feed, 'test', {
        'capellan-confederation': { 'age-of-war': ['0ABC'], 'jihad': ['0ABC'], 'ilclan': [] },
        'mercenary': { 'age-of-war': ['0ABC'] },
    });
    assert.deepEqual(tagged.availability, buildMulAvailability(feed, 'test').availability);
    assert.deepEqual(tagged.factions.filter(f => f.unique).map(f => [f.id, f.unique]), [[5, { AOW: ['0ABC'] }]]);
    assert(!tagged.factions.some(f => f.id === MULFACTION_UNIQUE));
    const uuid = asUnitUuid('019f583e-a0ac-7f3a-b609-a6a765425c61');
    const index = new MulAvailabilityIndex([{ uuid, mul2id: '0ABC', year: 2350 }],
        ERA_DEFINITIONS, expandMulFactions(tagged));
    assert.deepEqual(index.getUniqueMemberships(uuid), [{ eraId: 'AOW', factionId: 5 }]);
    assert.throws(() => buildMulAvailability(feed, 'test', { missing: {} }), /Unmapped Unique faction/);
    assert.throws(() => buildMulAvailability(feed, 'test', { mercenary: { missing: [] } }), /Invalid Unique roster/);
});

test('indexes MUL2 IDs only and distinguishes extinct gaps from unlisted designs', () => {
    const factions = expandMulFactions(buildMulAvailability(fixture(), 'release'));
    const listed = asUnitUuid('019f583e-a0ac-7f3a-b609-a6a765425c61');
    const other = asUnitUuid('019f583e-a0c5-736f-813c-d9223a37826f');
    const units = [
        { uuid: listed, mul1id: 42, mul2id: '0ABC', year: 2500 },
        { uuid: other, mul1id: 42, mul2id: null, year: 3050 },
    ];
    const index = new MulAvailabilityIndex(units, ERA_DEFINITIONS, factions);
    assert.deepEqual(index.getFactionEraUnitUuids(5, 'AOW'), new Set([listed]));
    assert.deepEqual(index.getFactionEraUnitUuids(MULFACTION_EXTINCT, 'CLAN'), new Set([listed]));
    assert.deepEqual(index.getEraUnitUuids('CLAN'), new Set([other]));
    assert.deepEqual(index.getFactionEraUnitUuids(5, 'IC'), new Set([listed]));
    assert.equal(index.getFactionEraUnitUuids(MULFACTION_NONE, 'SL').size, 0);
    assert.deepEqual(index.getFactionEraUnitUuids(MULFACTION_NONE, 'CLAN'), new Set([other]));
});

test('stores General memberships in the generated dictionary and splits shared sets only when needed', () => {
    const feed = fixture();
    const id = (slug: string) => feed.factions.find(f => f.slug === slug)!.id;
    const cc = id('capellan-confederation');
    const dc = id('draconis-combine');
    const cobra = id('clan-cloud-cobra');
    const wolf = id('clan-wolf');
    feed.availability = {
        d: [[cc, dc, cobra], [cc], [dc], [cobra, wolf], [wolf]],
        u: {
            ALL: [[2, 0], [3, 0], [4, 1]],
            FIRST: [[3, 1], [4, 1]],
            SECOND: [[3, 2]],
            CLANS: [[4, 3], [7, 3]],
            WOLF: [[7, 4]],
        },
    };
    const original = structuredClone(feed);
    const asset = buildMulAvailability(feed, 'release');
    const { d, u } = asset.availability;
    const memberships = (uid: string) => u[uid].map(([era, index]) => [era, d[index]]);
    assert.deepEqual(memberships('ALL'), [
        ['AOW', [5, 27, 6]], ['SL', [5, 27, 6, 55]], ['SW-E', [5, 55]],
    ]);
    assert.deepEqual(memberships('FIRST'), [['SL', [5]], ['SW-E', [5, 55]]]);
    assert.equal(u.ALL[2][1], u.FIRST[1][1]);
    assert.deepEqual(memberships('CLANS'), [['SW-E', [6, 24, 85]], ['CLAN', [6, 24, 56, 85]]]);
    assert.equal(d.length, 8);
    assert.ok(d.every(ids => !ids.includes(57)));
    assert.deepEqual(feed, original);
    assert.deepEqual(buildMulAvailability(feed, 'release'), asset);
});

test('the runtime only loads General memberships explicitly present in the catalog', () => {
    const asset = buildMulAvailability(fixture(), 'release');
    asset.availability = { d: [[5]], u: { '0ABC': [['IC', 0]] } };
    const factions = expandMulFactions(asset);
    assert.deepEqual(factions.find(f => f.id === 55)!.eras, {});
    assert.deepEqual(factions.find(f => f.id === 5)!.eras.IC, new Set(['0ABC']));
});

test('keeps the legacy catalog independent, including explicit Unique, General and Extinct lists', () => {
    const legacy = JSON.parse(fs.readFileSync(path.join(__dirname, '../public/online-assets/static/legacy-mul.json'), 'utf8'));
    const factions = expandMulFactions(legacy, 'mul1');
    const rosters = (id: number) => factions.find(faction => faction.id === id)!.eras;
    const memberships = factions.flatMap(faction => Object.values(faction.eras));
    assert.equal(memberships.reduce((count, ids) => count + ids.size, 0), 325584);
    assert.equal(new Set(Object.values(rosters(MULFACTION_UNIQUE)).flatMap(ids => [...ids])).size, 542);
    assert.equal(rosters(MULFACTION_UNIQUE).CLAN.has('7796'), true);
    assert.equal(rosters(55).CLAN.has('174'), true);
    assert.equal(factions.filter(faction => faction.id === MULFACTION_EXTINCT).length, 1);
    assert.equal(rosters(MULFACTION_EXTINCT).CLAN.has('23'), true);
});
