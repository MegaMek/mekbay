// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { TestAeroSpaceFighterEntity, TestBattleArmorEntity, TestBipedMekEntity, TestDropShipEntity, TestProtoMekEntity, TestSmallCraftEntity, TestTankEntity, TestWarShipEntity } from '../../models/entity/testing/test-entities';
import { addTestEquipment } from '../../models/entity/testing/test-mounted-equipment';
import { WeaponEquipment } from '../../models/equipment.model';
import { weaponQuirkAddress } from '../../models/entity/utils/weapon-quirks';
import { RecordSheetSvgGenerator } from './record-sheet-svg-generator';

describe('record sheet quirk visibility', () => {
    it('places one mapsheet legend below the last quirk and keeps it when quirks are hidden', async () => {
        const arrow = new WeaponEquipment({ id: 'Arrow IV', name: 'Arrow IV', type: 'weapon',
            flags: ['F_ARTILLERY'], weapon: { ammoType: 'ARROW_IV', ranges: [1, 2, 8] } });
        for (const entity of [new TestBipedMekEntity(), new TestTankEntity()]) {
            entity.setTonnage(70);
            entity.quirks.set([
                { quirk: { key: 'easy_maintain', name: 'Easy to Maintain', type: 'positive', description: '' } },
                { quirk: { key: 'ubiquitous_is', name: 'Ubiquitous (Inner Sphere)', type: 'positive', description: '' } },
                { quirk: { key: 'obsolete', name: 'Obsolete', type: 'negative', description: '' } },
            ]);
            const location = entity.entityType === 'Mek' ? 'LT' : 'FR';
            addTestEquipment(entity, arrow, { location });
            addTestEquipment(entity, arrow, { location });
            for (const [ruleset, showQuirks, note] of [
                ['total-warfare', true, '‡ distance in mapsheets. See Artillery (TO:AR, pp. 147–154).'],
                ['core-2026', false, '‡ distance in mapsheets. See Core p. 182 (artillery) and p. 63 (to-hit).'],
            ] as const) {
                const sheet = await RecordSheetSvgGenerator.generate(entity, { ruleset, showQuirks });
                const notes = sheet.querySelectorAll('.mapsheetRangeFootnote');
                expect(notes.length).withContext(entity.entityType).toBe(1);
                expect(notes[0].textContent).toBe(note);
                expect([...sheet.querySelectorAll('.range_long')].some(cell => cell.textContent === '8‡')).toBeTrue();
                const quirks = sheet.querySelectorAll('text.unitQuirks, .unitQuirks text');
                expect(quirks.length > 0).toBe(showQuirks);
                if (showQuirks) {
                    document.body.appendChild(sheet);
                    try {
                        expect(notes[0].getBoundingClientRect().top)
                            .toBeGreaterThan(quirks[quirks.length - 1].getBoundingClientRect().top);
                    } finally { sheet.remove(); }
                }
            }
        }
    });

    it('fits the Core reference after the quirks on compact battle armor and ProtoMek sheets', async () => {
        for (const entity of [new TestBattleArmorEntity(), new TestProtoMekEntity()]) {
            const tube = new WeaponEquipment({ id: 'Tube artillery', name: 'Tube artillery', type: 'weapon',
                weapon: { ammoType: 'BA_TUBE', ranges: [1, 2, 2] } });
            addTestEquipment(entity, tube, { location: entity.locationOrder[0] });
            entity.quirks.set([{ quirk: { key: 'easy_maintain', name: 'Easy to Maintain', type: 'positive', description: '' } }]);
            const sheet = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'core-2026', format: 'compact' });
            document.body.appendChild(sheet);
            try {
                const notes = [...sheet.querySelectorAll('.mapsheetRangeFootnote')];
                expect(notes.map(note => note.textContent).join(' ')).toBe('‡ distance in mapsheets. See Core p. 182 (artillery) and p. 63 (to-hit).');
                const note = notes[0].getBoundingClientRect();
                const quirk = [...sheet.querySelectorAll('text')].find(text => text.textContent.includes('Easy to Maintain'))!.getBoundingClientRect();
                expect(entity instanceof TestProtoMekEntity ? note.left > quirk.right : note.top > quirk.top).toBeTrue();
            } finally { sheet.remove(); }
        }
    });

    it('prints only the eligible fist and restores the other after its hand returns', async () => {
        const entity = new TestBipedMekEntity();
        entity.setTonnage(70);
        entity.quirks.set(['la', 'ra'].map(side => ({ quirk: {
            key: `battle_fists_${side}`, name: `Battle Fists (${side.toUpperCase()})`, type: 'positive', description: '',
        } })));
        for (const format of ['letter', 'a4'] as const) {
            for (const left of [false, true]) {
                entity.hasHandActuator.update(hands => ({ ...hands, left }));
                const sheet = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', format });
                const text = sheet.querySelector('.unitQuirks')?.textContent ?? '';
                expect(text).toContain('Battle Fists (RA)');
                expect(text.includes('Battle Fists (LA)')).toBe(left);
                expect(entity.quirks()).toHaveSize(2);
            }
        }
    });

    it('retains authored aerospace quirks in the footer and respects the display option in both rulesets', async () => {
        for (const ruleset of ['total-warfare', 'core-2026'] as const) {
            for (const entity of [new TestAeroSpaceFighterEntity(), new TestSmallCraftEntity(), new TestDropShipEntity(), new TestWarShipEntity()]) {
                entity.quirks.set([
                    { quirk: { key: 'obsolete', name: 'Obsolete', type: 'negative', description: '' } },
                    { quirk: { key: 'atmo_instability', name: 'Atmospheric Flight Instability', type: 'negative', description: '' } },
                ]);
                const enabled = await RecordSheetSvgGenerator.generate(entity, { ruleset });
                expect(enabled.querySelector('.unitQuirks')?.textContent)
                    .withContext(entity.entityType).toContain('Obsolete, Atmospheric Flight Instability');
                const disabled = await RecordSheetSvgGenerator.generate(entity, { ruleset, showQuirks: false });
                expect(disabled.querySelector('.unitQuirks')).withContext(entity.entityType).toBeNull();
                expect(entity.quirks()).toHaveSize(2);
            }
        }
    });

    it('prints quirks in MegaMekLab catalogue order on every family that shows them', async () => {
        const quirk = (key: string, name: string, type: 'positive' | 'negative') => ({ quirk: { key, name, type, description: '' } });
        // Authored order matches none of source, alphabetical, or positive-first-source ordering.
        const authored = [
            quirk('obsolete', 'Obsolete', 'negative'),
            quirk('ubiquitous_clan', 'Ubiquitous (Clans)', 'positive'),
            quirk('bad_rep_clan', 'Bad Reputation (Clan)', 'negative'),
            quirk('ubiquitous_is', 'Ubiquitous (Inner Sphere)', 'positive'),
            quirk('bad_rep_is', 'Bad Reputation (Inner Sphere)', 'negative'),
            quirk('easy_maintain', 'Easy to Maintain', 'positive'),
        ] as const;
        const expected = 'Quirks: Easy to Maintain, Ubiquitous (Inner Sphere), Ubiquitous (Clans), '
            + 'Bad Reputation (Inner Sphere), Bad Reputation (Clan), Obsolete';
        for (const entity of [new TestBipedMekEntity(), new TestTankEntity(), new TestProtoMekEntity(),
            new TestAeroSpaceFighterEntity(), new TestSmallCraftEntity(), new TestWarShipEntity()]) {
            entity.quirks.set([...authored]);
            const sheet = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare' });
            const printed = Array.from(sheet.querySelectorAll('text.unitQuirks, .unitQuirks text'), text => text.textContent).join(' ');
            expect(printed.replace(/\s+/gu, ' ')).withContext(entity.entityType).toBe(expected);
        }
    });

    it('prints ProtoMek quirks in both rulesets without inventing an absent main-gun damage track', async () => {
        for (const ruleset of ['total-warfare', 'core-2026'] as const) {
            const entity = new TestProtoMekEntity();
            entity.setTonnage(6);
            entity.quirks.set([{ quirk: { key: 'easy_pilot', name: 'Easy to Pilot', type: 'positive', description: '' } }]);
            const enabled = await RecordSheetSvgGenerator.generate(entity, { ruleset });
            expect(enabled.querySelector('.unitQuirks')?.textContent).toBe('Quirks: Easy to Pilot');
            expect(enabled.textContent).not.toContain('Main Gun Destroyed');
            const disabled = await RecordSheetSvgGenerator.generate(entity, { ruleset, showQuirks: false });
            expect(disabled.querySelector('.unitQuirks')).toBeNull();
        }
    });

    it('omits design and weapon quirks on full and compact sheets without altering the design', async () => {
        for (const entity of [new TestBipedMekEntity(), new TestTankEntity()]) {
            entity.setTonnage(50);
            entity.quirks.set([{ quirk: { key: 'easy_maintain', name: 'Easy to Maintain', type: 'positive', description: '' } }]);
            const location = entity.entityType === 'Mek' ? 'LT' : 'FR';
            const laser = new WeaponEquipment({ id: 'Sheet Laser', name: 'Sheet Laser', type: 'weapon', weapon: { heat: 3, damage: 5 } });
            const mount = addTestEquipment(entity, laser, { allocation: { kind: 'location', location,
                ...(entity.entityType === 'Mek' ? { placements: [{ location, slotIndex: 0 }] } : {}) } });
            entity.weaponQuirks.set(['accurate', 'imp_cooling'].map(name => ({ name, ...weaponQuirkAddress(entity, mount) })));
            const formats = entity.entityType === 'Mek' ? ['letter', 'a4'] as const : ['compact', 'letter', 'a4'] as const;
            for (const format of formats) {
                const enabled = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', format });
                expect(enabled.querySelector('.mapsheetRangeFootnote')).toBeNull();
                const visible = [...enabled.querySelectorAll('.unitQuirks')].map(node => node.textContent).join(' ');
                expect(visible).withContext(`${entity.entityType} ${format}`).toContain('Easy to Maintain');
                expect(visible).toContain('Accurate Weapon');
                expect(visible.includes('Improved Cooling Jacket')).toBe(entity.entityType === 'Mek');
                const disabled = await RecordSheetSvgGenerator.generate(entity, { ruleset: 'total-warfare', format, showQuirks: false });
                expect(disabled.querySelector('.unitQuirks')).withContext(`${entity.entityType} ${format}`).toBeNull();
                expect(disabled.textContent).not.toContain('Accurate Weapon');
                expect(entity.quirks().length).toBe(1);
                expect(entity.weaponQuirks().length).toBe(2);
            }
        }
    });
});
