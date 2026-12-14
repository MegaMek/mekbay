// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import {
    asSourceHashCanary,
    nativeSourceHashCanary,
    legacyNativeSourceHashCanary,
    sourceHashCanary,
    sourceHashCanaryChanged,
} from './source-hash-canary';

describe('source hash canary', () => {
    it('uses four leading base64url characters', () => {
        expect(sourceHashCanary('k8zQ01234567890123456789012')).toBe(asSourceHashCanary('k8zQ'));
    });

    it('reconstructs the prior fingerprint without MUL2 while retaining the numeric ID and original year', async () => {
        for (const [format, before, added] of [
            ['mtf', 'chassis:Awesome\nmodel:AWS-8Q\nera:2850\nmul id:174\n', 'mul2_id:RH6GF7K36W\n'],
            ['blk', '<Name>\nSherpa\n</Name>\n<year>\n2850\n</year>\n<mul id:>\n5050\n</mul id:>\n',
                '<mul2_id>\nAM3RBV7PXH\n</mul2_id>\n'],
        ] as const) {
            const saved = await legacyNativeSourceHashCanary(before, format);
            const current = await nativeSourceHashCanary(before + added, format);
            expect(sourceHashCanaryChanged(saved, current, await legacyNativeSourceHashCanary(before + added, format))).toBeFalse();
            for (const changed of [before.replace('2850', '2848'), before.replace(/174|5050/, '999')]) {
                const reconstructed = await legacyNativeSourceHashCanary(changed + added, format);
                expect(sourceHashCanaryChanged(saved, current, reconstructed)).toBeTrue();
                expect(await nativeSourceHashCanary(changed + added, format)).toBe(current);
            }
        }
    });

    it('reports only an actual canary mismatch', () => {
        expect(sourceHashCanaryChanged(
            asSourceHashCanary('k8zQ'),
            asSourceHashCanary('k8zQ'),
        )).toBeFalse();
        expect(sourceHashCanaryChanged(
            asSourceHashCanary('k8zQ'),
            asSourceHashCanary('AbCd'),
        )).toBeTrue();
        expect(sourceHashCanaryChanged(undefined, asSourceHashCanary('AbCd'))).toBeFalse();
    });

    it('ignores MTF comments, generator metadata, BOM and line endings but detects unit changes', async () => {
        const source = 'chassis:Atlas\nmodel:AS7-D\nMass:100\n';
        const baseline = await nativeSourceHashCanary(source, 'mtf');
        expect(await nativeSourceHashCanary('\uFEFF# comment\r\nGenerator:MekBay 1.0\r\n' + source.replaceAll('\n', '\r\n'), 'mtf')).toBe(baseline);
        expect(await nativeSourceHashCanary(source.replace('100', '95'), 'mtf')).not.toBe(baseline);
    });

    it('keeps standard MTF fingerprints but detects reordered sections that renumber mounts', async () => {
        const left = 'Left Torso:\nHeat Sink\nMedium Laser\n\n';
        const right = 'Right Torso:\nHeat Sink\n\n';
        const scalar = 'Config:Biped\nMass:50\n\n';
        const standard = await nativeSourceHashCanary(scalar + left + right, 'mtf');
        expect(await nativeSourceHashCanary('Mass:50\nConfig:Biped\n\n' + left + right, 'mtf')).toBe(standard);
        expect(await nativeSourceHashCanary(scalar + right + left, 'mtf')).not.toBe(standard);
        const quad = 'Config:Quad\n\n';
        const front = 'Front Left Leg:\nHeat Sink\n\n';
        expect(await nativeSourceHashCanary(quad + left + front, 'mtf'))
            .not.toBe(await nativeSourceHashCanary(quad + front + left, 'mtf'));
    });

    it('detects a BLK change to automatic Clan CASE', async () => {
        const tank = '<UnitType>\nTank\n</UnitType>\n<type>\nClan Level 2\n</type>\n';
        const optOut = '<clancaseoptedoutlocs>\nBody\n</clancaseoptedoutlocs>\n';
        expect(await nativeSourceHashCanary(tank + optOut, 'blk')).not.toBe(await nativeSourceHashCanary(tank, 'blk'));
    });

    it('preserves the old critical-row packing safeguard when recognizing legacy saves', async () => {
        // State saved while MekBay read rows where the file puts them names other slots once the parser packs them, so
        // that file must lose the canary it had then (287k); one whose empty rows only precede placed systems keeps it.
        const holed = 'Chassis:Test\nModel:T-1\nMass:50\n\nLeft Torso:\n-Empty-\nMedium Laser\n';
        const head = 'Chassis:Test\nModel:T-1\nMass:50\n\nHead:\nLife Support\nSensors\nCockpit\n-Empty-\nSensors\nLife Support\n';
        expect(await legacyNativeSourceHashCanary(holed, 'mtf')).not.toBe(asSourceHashCanary('287k'));
        expect(await legacyNativeSourceHashCanary(head, 'mtf')).toBe(asSourceHashCanary('RVBD'));
    });

    it('ignores BLK labels and comments, preserving order and the last effective block', async () => {
        const source = '<name>\nTank\n</name>\n<armor>\n10\n20\n</armor>\n';
        const baseline = await nativeSourceHashCanary(source, 'blk');
        expect(await nativeSourceHashCanary('\uFEFF# comment\r\n<Generator>\r\nMekBay 1.0\r\n</Generator>\r\n' + source.replaceAll('\n', '\r\n'), 'blk')).toBe(baseline);
        expect(await nativeSourceHashCanary(source.replace('10\n20', '20\n10'), 'blk')).not.toBe(baseline);
        expect(await nativeSourceHashCanary(source + '<name>\nOther Tank\n</name>', 'blk')).toBe(baseline);
        expect(await nativeSourceHashCanary(source + '<armor>\n30\n</armor>', 'blk')).not.toBe(baseline);
        expect(await nativeSourceHashCanary(source.replace('20', '# a value, not a comment'), 'blk')).not.toBe(baseline);
    });

    it('ignores adding, correcting and removing either MUL ID in MTF and BLK', async () => {
        for (const [format, header, legacy, current] of [
            ['mtf', 'chassis:Awesome\nmodel:AWS-8Q\n', 'mul id:174\n', 'mul2_id:RH6GF7K36W\n'],
            ['blk', '<Name>\nSherpa\n</Name>\n', '<mul id:>\n5050\n</mul id:>\n', '<mul2_id>\nAM3RBV7PXH\n</mul2_id>\n'],
        ] as const) {
            const baseline = await nativeSourceHashCanary(header, format);
            const corrected = legacy.replace(/\d+/, '1234') + current.replace(/[A-Z0-9]{10}/, '002JQKJ7MB');
            for (const fields of [legacy, current, legacy + current, corrected]) {
                expect(await nativeSourceHashCanary(header + fields, format)).withContext(fields).toBe(baseline);
            }
        }
    });

    it('keeps MTF saves through date, identity, publication, role and formatting corrections', async () => {
        const slots = 'Left Arm:\nPPC Capacitor\nCLERPPC\n';
        const source = 'era:2850\noriginal era:2800\nchassis:Atlas\nmodel:A\nMass:100\n' + slots;
        const baseline = await nativeSourceHashCanary(source, 'mtf');
        expect(await nativeSourceHashCanary(source.replace('2850', '2848'), 'mtf')).toBe(baseline);
        expect(await nativeSourceHashCanary('mass: 100\n\nuuid:id\nrefitFromUUID:parent\nera:3150\n'
            + 'chassis:Renamed\nclanname:Other\nmodel:B\nrules level:3\nrole:Scout\nmissionroles:other\n'
            + 'availability:A\nfaction:B\nsource:Book\npublished:RS\nWeapons:1\nLabel\n\n' + slots, 'mtf')).toBe(baseline);
        expect(await nativeSourceHashCanary(source.replace(slots, 'Left Arm:\nCLERPPC\nPPC Capacitor\n'), 'mtf')).not.toBe(baseline);
        expect(await nativeSourceHashCanary(source.replace('Left Arm:', 'Right Arm:'), 'mtf')).not.toBe(baseline);
        expect(await nativeSourceHashCanary('nocrit:Equipment:RT\n' + source, 'mtf')).not.toBe(baseline);
        expect(await nativeSourceHashCanary('quirk:command_unit\n' + source, 'mtf')).not.toBe(baseline);
    });

    it('keeps BLK saves through date and metadata edits, retaining gameplay-specific blocks', async () => {
        const block = (key: string, value: string) => '<' + key + '>\n' + value + '\n</' + key + '>\n';
        const tank = block('UnitType', 'Tank') + block('type', 'IS Level 2') + block('Body Equipment', 'A\nB');
        const source = block('year', '2850') + block('originalBuildYear', '2800') + tank;
        const baseline = await nativeSourceHashCanary(source, 'blk');
        expect(await nativeSourceHashCanary(source.replace('2850', '2848'), 'blk')).toBe(baseline);
        const labels = ['Name', 'Model', 'UUID', 'refitFromUUID', 'source', 'published', 'role', 'missionroles',
            'faction', 'availability', 'height'].map(key => block(key, 'changed')).join('');
        expect(await nativeSourceHashCanary(tank.replace('Level 2', 'Level 3') + labels, 'blk')).toBe(baseline);
        expect(await nativeSourceHashCanary(tank.replace('IS', 'Clan'), 'blk')).not.toBe(baseline);
        expect(await nativeSourceHashCanary(tank.replace('A\nB', 'B\nA'), 'blk')).not.toBe(baseline);
        expect(await nativeSourceHashCanary(tank.replaceAll('Body', 'Front'), 'blk')).not.toBe(baseline);
        const building = block('UnitType', 'BuildingEntity');
        expect(await nativeSourceHashCanary(building + block('height', '2'), 'blk'))
            .not.toBe(await nativeSourceHashCanary(building + block('height', '3'), 'blk'));
        const armor = block('UnitType', 'BattleArmor');
        expect(await nativeSourceHashCanary(armor + block('chassis', 'biped'), 'blk'))
            .not.toBe(await nativeSourceHashCanary(armor + block('chassis', 'quad'), 'blk'));
    });

    it('ignores native fluff and artwork while retaining gameplay fields', async () => {
        const mtf = 'Chassis:Atlas\nMass:100\n';
        const mtfFluff = 'overview:New history\nmanufacturer:New manufacturer\nnotes:New notes\nsystemmode:ENGINE:New name\nfluffimage:image\niconpath:new/path\n';
        expect(await nativeSourceHashCanary(mtf + mtfFluff, 'mtf')).toBe(await nativeSourceHashCanary(mtf, 'mtf'));
        const slots = mtf + 'Left Arm:\nManufacturer:Equipment name\n';
        expect(await nativeSourceHashCanary(slots, 'mtf')).not.toBe(await nativeSourceHashCanary(slots.replace('Equipment name', 'Other equipment'), 'mtf'));
        const blk = '<Name>\nTank\n</Name>\n<armor>\n20\n</armor>\n';
        const blkFluff = '<overview>\nNew description\n# literal prose\n</overview>\n<systemModels>\nENGINE:New name\n</systemModels>\n<length>\n12 meters\n</length>\n<fluffimage>\nimage\n</fluffimage>\n';
        expect(await nativeSourceHashCanary(blk + blkFluff, 'blk')).toBe(await nativeSourceHashCanary(blk, 'blk'));
        expect(await nativeSourceHashCanary(blk.replace('20', '21') + blkFluff, 'blk')).not.toBe(await nativeSourceHashCanary(blk, 'blk'));
    });
});
