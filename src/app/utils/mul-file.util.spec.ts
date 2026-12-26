// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injector } from '@angular/core';
import { createConstructionEntity } from '../construction/domain/construction-factory';
import { GameSystem } from '../models/common.model';
import { CBTForce } from '../models/cbt-force.model';
import { compressDesignText, decompressEmbeddedCustomDesigns } from '../models/custom-design-policy';
import type { BaseEntity } from '../models/entity/base-entity';
import { STANDARD_STRUCTURE_EQUIPMENT } from '../models/entity/components';
import { parseEntity } from '../models/entity/parse-entity';
import { createTestEquipmentRegistry } from '../models/entity/testing/test-equipment-registry';
import { addTestEquipment } from '../models/entity/testing/test-mounted-equipment';
import { encodeNativeEntity, nativeEntityFormat } from '../models/entity/write-entity';
import { AmmoEquipment, MiscEquipment } from '../models/equipment.model';
import { CBTForceMember } from '../models/force-member.model';
import { asArmorFaceId, asComponentId, asCrewPositionId, asCriticalSlotId, asLocationId } from '../models/entity/entity-identifiers';
import type { MekRecordSheetSnapshot } from '../models/runtime/mek-record-sheet';
import { encodeForceForStorage } from '../models/runtime/force-storage-codec';
import { BOUND_OPTIONAL_RULE_DEFAULTS } from '../models/runtime/bound-optional-rules';
import type { UnitSummary } from '../models/unit-summary.model';
import { CBTUnitService } from '../services/cbt-unit.service';
import { CustomUnitsService } from '../services/custom-units.service';
import type { DataService } from '../services/data.service';
import { ForceCustomDesignsService } from '../services/force-custom-designs.service';
import { ForceUnitAdmissionService } from '../services/force-unit-admission.service';
import { NativeEntityService } from '../services/native-entity.service';
import { OptionsService } from '../services/options.service';
import { SpriteStorageService } from '../services/sprite-storage.service';
import { ToastService } from '../services/toast.service';
import { UnitNameService } from '../services/unit-name.service';
import { asSourceHash, makeUnitFileName, type NativeUnitFormat, type UnitUuid } from '../services/unit-catalog/unit-catalog.types';
import { createEmptyUnit, createTestMekEntity, createTestTankEntity } from '../testing/unit-test-helpers';
import { parseMulForce, sanitizeMulFilename, serializeForceToMul } from './mul-file.util';
import { uuidv7 } from './uuid.util';

describe('MUL file utilities', () => {
    it('sanitizes force names for MUL filenames', () => {
        expect(sanitizeMulFilename('  A: Bad/Force*Name  ')).toBe('A-BadForceName');
        expect(sanitizeMulFilename('')).toBe('mekbay-force');
    });

    it('serializes only canonical roster members from Entity + runtime record-sheet snapshots', async () => {
        const instanceId = 'unit:mul-v2';
        const locationId = asLocationId('location:ct');
        const snapshot = {
            stateRevision: 4,
            identity: {
                baseChassis: 'Atlas', model: 'AS7-D', techBase: 'Inner Sphere',
                displayName: 'Atlas AS7-D', motiveType: 'Biped', cockpit: 'Standard',
                form: 'biped', massTons: 100,
            },
            movement: { motiveType: 'Biped' },
            crew: [{
                positionId: asCrewPositionId('crew:pilot'), positionKey: 'pilot', occurrence: 0,
                name: 'Morgan', gunnery: 3, piloting: 4, aeroGunnery: 6, aeroPiloting: 7,
                state: { wounds: 2, unconscious: false, ejected: false },
            }],
            locations: [{
                locationId, code: 'CT', maximumInternal: 31, committedRemainingInternal: 20,
                previewRemainingInternal: 20, conditions: [],
                armor: [{
                    faceId: asArmorFaceId('armor:ct-front'), locationId, locationCode: 'CT',
                    face: 'front', maximum: 47, committedRemaining: 40, previewRemaining: 40,
                }],
            }],
            criticalSlots: [{
                slotId: asCriticalSlotId('slot:ct:0'), locationId, locationCode: 'CT', slotIndex: 0,
                armored: false, committedHits: 1, previewHits: 1,
                components: [{
                    componentId: asComponentId('component:engine'), label: 'Engine',
                    system: 'Engine', status: 'destroyed',
                }],
            }],
        } as unknown as MekRecordSheetSnapshot;
        let member!: CBTForceMember;
        const force = {
            gameSystem: GameSystem.CBT,
            queryCanonicalRoster: () => ({
                kind: 'available',
                snapshot: { groups: [{ groupOrder: 0, name: 'Command' }], members: [{ instanceId, groupOrder: 0, commander: true }] },
            }),
            getCBTMember: (id: unknown) => id === instanceId ? member : null,
            getMekRecordSheetSnapshot: (id: unknown) => id === instanceId ? snapshot : null,
            getUnitCustomSource: () => undefined,
            getUnitSnapshot: (id: unknown) => id === instanceId ? {
                entity: member.entity,
                uuid: member.entity.uuid(),
                index: { components: new Map() },
            } : null,
        } as unknown as CBTForce;
        member = new CBTForceMember(instanceId, force, createTestMekEntity({
            name: 'Atlas AS7-D',
            chassis: 'Atlas',
            model: 'AS7-D',
        }));

        const xml = await serializeForceToMul(force);

        expect(xml).toContain('chassis=\"Atlas\"');
        expect(xml).toContain(`unitFileUUID="${member.entity.uuid()}"`);
        expect(xml).toContain(`externalId="${instanceId}"`);
        expect(xml).toContain('<Force force="Command|0||"/>');
        expect(xml).toContain('model=\"AS7-D\"');
        expect(xml).toContain('commander=\"true\"');
        expect(xml).toContain('name=\"Morgan\"');
        expect(xml).toContain('gunnery=\"3\"');
        expect(xml).toContain('piloting=\"4\"');
        expect(xml).toContain('gunneryAero=\"6\"');
        expect(xml).toContain('pilotingAero=\"7\"');
        expect(xml).toContain('hits=\"2\"');
        expect(xml).toContain('points=\"40\"');
        expect(xml).toContain('points=\"20\"');
        expect(xml).toContain('type="System"');
        expect(xml).toContain('isDestroyed=\"true\"');
    });

    it('serializes a non-Mek from its Entity and sparse runtime instead of skipping it', async () => {
        const instanceId = 'unit:mul-tank';
        const locationId = asLocationId('location:FRONT');
        const faceId = asArmorFaceId('armor:location:FRONT:front');
        const positionId = asCrewPositionId('crew:0');
        const entitySnapshot = {
            get entity() { return member.entity; },
            get uuid() { return member.entity.uuid(); },
            index: {
                locations: new Map([[locationId, {
                    id: locationId,
                    code: 'Front',
                    internalPoints: 10,
                    armorFaceIds: [faceId],
                }]]),
                armorFaces: new Map([[faceId, {
                    id: faceId,
                    locationId,
                    face: 'front',
                    maximumPoints: 20,
                }]]),
                components: new Map(),
                crewPositions: new Map([[positionId, { id: positionId, occurrence: 0 }]]),
            },
            state: {
                explicitlyDestroyed: false,
                locations: new Map([[locationId, {
                    internalDamage: 3,
                    armorDamage: [{ faceId, damage: 5 }],
                }]]),
                components: new Map(),
                ammo: new Map(),
                crew: new Map([[positionId, { wounds: 1, unconscious: false, ejected: false }]]),
                bombs: [
                    { section: 'external', bombId: 'HEBomb', count: 3, spent: 1 },
                    { section: 'internal', bombId: 'LAAMissile Ammo', count: 1, spent: 1 },
                ],
            },
            query: { destroyed: () => false },
        };
        let member!: CBTForceMember;
        const force = {
            gameSystem: GameSystem.CBT,
            queryCanonicalRoster: () => ({
                kind: 'available',
                snapshot: { groups: [{ groupOrder: 0 }], members: [{ instanceId, groupOrder: 0, commander: false }] },
            }),
            getCBTMember: (id: unknown) => id === instanceId ? member : null,
            getMekRecordSheetSnapshot: () => null,
            getUnitCustomSource: () => undefined,
            getUnitSnapshot: (id: unknown) => id === instanceId ? entitySnapshot : null,
            getUnitCrewAssignment: () => ({
                positions: [{
                    positionId,
                    name: 'Alex',
                    role: 'Driver',
                    gunnery: 4,
                    piloting: 5,
                }],
            }),
        } as unknown as CBTForce;
        member = new CBTForceMember(instanceId, force, createTestTankEntity({
            name: 'Vedette Medium Tank',
            chassis: 'Vedette',
            model: 'Medium Tank',
        }));

        const xml = await serializeForceToMul(force);

        expect(xml).toContain('chassis=\"Vedette\"');
        expect(xml).toContain(`unitFileUUID="${member.entity.uuid()}"`);
        expect(xml).toContain('<location index="1"> Front');
        expect(xml).toContain('type=\"Tracked\"');
        expect(xml).toContain('name=\"Alex\"');
        expect(xml).toContain('hits=\"1\"');
        expect(xml).toContain('points=\"15\"');
        expect(xml).toContain('points=\"7\"');
        // MegaMek MUL bomb choices carry only bombs still loaded.
        expect(xml).toContain('<bomb type=\"HEBomb\" load=\"2\" Internal=\"false\"/>');
        expect(xml).not.toContain('LAAMissile');
    });

    it('fails closed when canonical roster authority is unavailable', async () => {
        const force = {
            gameSystem: GameSystem.CBT,
            queryCanonicalRoster: () => ({ kind: 'unavailable', message: 'No canonical roster' }),
        } as unknown as CBTForce;
        await expectAsync(serializeForceToMul(force)).toBeRejectedWithError(/No canonical roster/u);
    });
});

describe('MegaMek MUL import', () => {
    const ammo = new AmmoEquipment({
        id: 'IS Ammo AC/20', name: 'AC/20 Ammo', type: 'ammo', stats: { criticalSlots: 1, bv: 2 },
        ammo: { type: 'AC', rackSize: 20, shots: 5, damagePerShot: 1 },
    });
    const sink = new MiscEquipment({
        id: 'Heat Sink', name: 'Heat Sink', type: 'misc', flags: ['F_HEAT_SINK'], stats: { criticalSlots: 1, tonnage: 1 },
    });
    const registry = createTestEquipmentRegistry({
        [ammo.id]: ammo, [sink.id]: sink, [STANDARD_STRUCTURE_EQUIPMENT.id]: STANDARD_STRUCTURE_EQUIPMENT,
    });
    let catalog: UnitSummary[];
    let designs: Map<UnitUuid, BaseEntity>;
    let injector: ReturnType<typeof Injector.create>;
    let data: DataService;

    function install(chassis: string, model: string, isCustom = false, kind: 'Biped' | 'QuadVee' | 'ProtoMek' | 'Tank' | 'Aero' = 'Biped') {
        const entity = createConstructionEntity(kind, registry);
        entity.chassis.set(chassis);
        entity.model.set(model);
        designs.set(entity.uuid(), entity);
        catalog.push(createEmptyUnit({ uuid: entity.uuid(), chassis, model, isCustom }));
        return entity;
    }

    function sourceFor(entity: BaseEntity, isCustom: boolean, source = encodeNativeEntity(entity)) {
        const uuid = entity.uuid();
        const format = nativeEntityFormat(entity);
        return { entity, source: {
            uuid, format, file: makeUnitFileName(uuid, format), isCustom,
            sourceHash: asSourceHash('AAAAAAAAAAAAAAAAAAAAAAAAAAA'),
            bytes: new TextEncoder().encode(source).buffer,
        } };
    }

    beforeEach(() => {
        catalog = [];
        designs = new Map();
        data = {
            getUnits: () => catalog,
            getUnitByUuid: (id: UnitUuid) => catalog.find(unit => unit.uuid === id),
        } as DataService;
        const parse = (source: string, format: NativeUnitFormat) => parseEntity(source, `unit.${format}`, registry).entity;
        injector = Injector.create({ providers: [
            CBTUnitService, ForceUnitAdmissionService, ForceCustomDesignsService, UnitNameService,
            { provide: OptionsService, useValue: {
                options: () => ({ CBTRules: 'core-2026', CBTOptionalRules: BOUND_OPTIONAL_RULE_DEFAULTS }),
                cbtAutomationMode: () => 'no',
            } },
            { provide: ToastService, useValue: { showToast: jasmine.createSpy() } },
            { provide: SpriteStorageService, useValue: { resolveIconPath: () => '' } },
            { provide: CustomUnitsService, useValue: { parseDraft: parse } },
            { provide: NativeEntityService, useValue: {
                load: (id: UnitUuid) => sourceFor(designs.get(id)!, !!data.getUnitByUuid(id)?.isCustom),
                loadPinnedCustom: (id: UnitUuid, pin: { format: NativeUnitFormat; source: string }) => {
                    const entity = parse(pin.source, pin.format);
                    expect(entity.uuid()).toBe(id);
                    return sourceFor(entity, true, pin.source);
                },
            } },
        ] });
    });
    afterEach(() => injector.destroy());

    function load(rows: string) {
        return parseMulForce(`<unit version="0.51.00">${rows}</unit>`, 'Company', data, injector);
    }

    for (const kind of ['Biped', 'Tank'] as const) {
        it(`loads an embedded ${kind} without the custom library and keeps one design across copies and re-exports`, async () => {
            const draft = createConstructionEntity(kind, registry);
            const format = nativeEntityFormat(draft);
            const raw = encodeNativeEntity(draft).replace(/^uuid:.*\r?\n/im, '').replace(/<uuid>[^<]*<\/uuid>/i, '');
            const compressed = compressDesignText(raw, 'gzip');
            const row = `<entity chassis="${draft.fullChassis()}" model="${draft.model()}">
                <construction_data filename="Design.${format.toUpperCase()}">
                    ${compressed}
                </construction_data>
            </entity>`;
            const { force, issues } = await load(row + row);
            expect(issues).toEqual([]);
            const [a, b] = force.getCBTMembers();
            expect(a.id).not.toBe(b.id);
            expect(a.entity.uuid()).toBe(b.entity.uuid());
            expect(force.getUnitCustomSource(a.id)?.format).toBe(format);
            const stored = encodeForceForStorage(await force.serializeForPersistence());
            expect(decompressEmbeddedCustomDesigns(stored['customDesigns'])).toHaveSize(1);
            const xml = await serializeForceToMul(force);
            const doc = new DOMParser().parseFromString(xml, 'application/xml');
            const payload = doc.querySelector('construction_data')!.textContent!.trim();
            expect(atob(payload).slice(0, 3)).toBe('\x1f\x8b\x08');
            const reopened = await parseMulForce(xml, 'Reopened', data, injector);
            expect(reopened.issues).toEqual([]);
            expect(reopened.force.getCBTMembers().map(m => m.entity.uuid())).toEqual([a.entity.uuid(), a.entity.uuid()]);
            expect(catalog).toEqual([]);
        });
    }

    it('prefers embedded data over the parent UUID and reports bad data before using a catalog fallback', async () => {
        const stock = install('Crusader', 'CRD-3D');
        const refit = createConstructionEntity('Biped', registry);
        refit.chassis.set('Crusader');
        refit.model.set('Virtue');
        const row = (content: string) => `<entity chassis="Crusader" model="Virtue" unitFileUUID="${stock.uuid()}">
            <construction_data filename="Virtue.mtf">${content}</construction_data>
        </entity>`;
        const source = encodeNativeEntity(refit).replace(/^generator:.*$/m, 'generator:MegaMek');
        const inherited = source.replace(refit.uuid(), stock.uuid());
        const { force, issues } = await load(row(compressDesignText(source, 'gzip'))
            + row(compressDesignText(inherited, 'gzip')) + row('!bad'));
        const [custom, reassigned, recovered] = force.getCBTMembers();
        expect(custom.entity.model()).toBe('Virtue');
        expect(custom.entity.uuid()).toBe(refit.uuid());
        expect(force.getUnitCustomSource(custom.id)?.source).toBe(source);
        expect(reassigned.entity.model()).toBe('Virtue');
        expect(reassigned.entity.uuid()).not.toBe(stock.uuid());
        expect(recovered.entity.uuid()).toBe(stock.uuid());
        expect(issues.map(issue => issue.severity)).toEqual(['warning']);
        expect(issues[0].message).toContain('Virtue');
        await expectAsync(load('<entity chassis="Missing"><construction_data filename="bad.blk">!</construction_data></entity>'))
            .toBeRejectedWithError(/Missing/);
    });

    it('matches exact core names first, preserves refit suffixes and distinguishes file IDs from instance IDs', async () => {
        const custom = install('Crusader', 'CRD-3D', true);
        const stock = install('Crusader', 'CRD-3D');
        const refit = install('Crusader', 'CRD-3D (Virtue)', true);
        const { force, issues } = await load(`
            <entity chassis="  CRUSADER " model="crd-3d" externalId="${custom.uuid()}"/>
            <entity chassis="Crusader" model="CRD-3D" unitFileUUID="${custom.uuid().toUpperCase()}"/>
            <entity chassis="Crusader" model="CRD-3D   (Virtue)" unitFileUUID="${stock.uuid()}"/>
            <entity chassis="Crusader" model="CRD-3D (Virtue)" unitFileUUID="${uuidv7()}"/>
            <entity chassis="An old name" unitFileUUID="${stock.uuid()}"/>`);
        expect(issues).toEqual([]);
        expect(force.getCBTMembers().map(m => m.entity.uuid())).toEqual([
            stock.uuid(), custom.uuid(), refit.uuid(), refit.uuid(), stock.uuid(),
        ]);
        expect(force.getCBTMembers()[0].id).toBe(custom.uuid());
    });

    it('keeps uniquely matched custom units and their groups and reports ambiguous or missing designs by name', async () => {
        install('Crusader', 'CRD-3D');
        const refit = install('Crusader', 'CRD-3D (Virtue)', true);
        const twin = install('Locust', 'Custom', true);
        install('Locust', 'Custom', true);
        const { force, issues } = await load(`
            <entity chassis="Crusader" model="CRD-3D (Virtue)">
                <pilot name="Tester" gunnery="3" piloting="6" hits="2"/>
                <Force force="Company|0||1st Lance|1||"/>
            </entity>
            <entity chassis="Locust" model="Custom"><Force force="Unused|4||"/></entity>
            <entity chassis="Crusader" model="CRD-3D (Other)"/>
            <entity chassis="Locust" model="Custom" unitFileUUID="${twin.uuid()}"><Force force="Company|0||Support|2|camo|a.jpg||"/></entity>
            <entity chassis="Crusader" model="CRD-3D"><Force force="Company|0||1st Lance|1||"/></entity>`);
        expect(issues.map(issue => issue.severity)).toEqual(['error', 'error']);
        expect(issues[0].message).toContain('Locust Custom');
        expect(issues[1].message).toContain('CRD-3D (Other)');
        expect(force.groups().map(group => [group.name(), force.getFormationUnitsForGroup(group).length]))
            .toEqual([['1st Lance', 2], ['Support', 1]]);
        const member = force.getCBTMembers()[0];
        expect(member.entity.uuid()).toBe(refit.uuid());
        expect(force.getUnitCustomSource(member.id)?.format).toBe('mtf');
        expect(force.getMekRecordSheetSnapshot(member.id)?.crew[0])
            .toEqual(jasmine.objectContaining({ name: 'Tester', gunnery: 3, piloting: 6 }));
        expect(force.getMekRecordSheetSnapshot(member.id)?.crew[0].state.wounds).toBe(2);
        await expectAsync(load('<entity chassis="Unknown" model="Refit"/>')).toBeRejectedWithError(/Unknown Refit/);
    });

    it('accepts native ammunition IDs and absent actuators but warns on a real slot mismatch', async () => {
        const mek = install('Test', 'Mek');
        addTestEquipment(mek, ammo, {
            allocation: { kind: 'location', location: 'LT', placements: [{ location: 'LT', slotIndex: 1 }] },
        });
        const { force, issues } = await load(`<entity chassis="Test" model="Mek">
            <location index="3"><slot index="2" type="${ammo.id}" shots="1"/></location>
            <location index="4"><slot index="12" type="Empty"/></location>
            <location index="2"><slot index="12" type="Unknown"/></location>
        </entity>`);
        expect(issues.length).toBe(1);
        expect(issues[0].message).toContain('Unknown');
        const sheet = force.getMekRecordSheetSnapshot(force.getCBTMembers()[0].id)!;
        expect(sheet.criticalSlots.find(slot => slot.locationCode === 'LT' && slot.slotIndex === 1)?.components[0].ammo?.remaining).toBe(1);
    });

    it('uses the MUL leg indexes for QuadVees and restores a system critical without equipment warnings', async () => {
        const quad = install('Test', 'Quad', false, 'QuadVee');
        quad.armorValues.update(values => new Map(values).set('FRL', { front: 12, rear: 0 }));
        const imported = await load(`<entity chassis="Test" model="Quad">
            <location index="4"><armor points="7"/><slot index="1" type="System" isHit="true"/></location>
        </entity>`);
        const xml = await serializeForceToMul(imported.force);
        expect(xml).toContain('<location index="4"');
        expect(xml).toContain('type="System"');
        const reopened = await parseMulForce(xml, 'Reopened', data, injector);
        for (const { force, issues } of [imported, reopened]) {
            expect(issues).toEqual([]);
            const sheet = force.getMekRecordSheetSnapshot(force.getCBTMembers()[0].id)!;
            expect(sheet.locations.find(loc => loc.code === 'FRL')?.armor[0].committedRemaining).toBe(7);
            expect(sheet.criticalSlots.find(slot => slot.locationCode === 'FRL' && slot.slotIndex === 0)?.committedHits).toBe(1);
        }
    });

    it('keeps the order of ProtoMek N/A ammo slots even when only the last bin is depleted', async () => {
        const proto = install('Test', 'Proto', false, 'ProtoMek');
        addTestEquipment(proto, ammo, { location: 'Torso' });
        addTestEquipment(proto, ammo, { location: 'Torso' });
        const imported = await load(`<entity chassis="Test" model="Proto">
            <location index="2">
                <slot index="N/A" type="${ammo.id}" shots="5"/>
                <slot index="N/A" type="${ammo.id}" shots="0"/>
            </location>
        </entity>`);
        const xml = await serializeForceToMul(imported.force);
        expect(xml.match(/index="N\/A"/g)).toHaveSize(2);
        const reopened = await parseMulForce(xml, 'Reopened', data, injector);
        for (const { force, issues } of [imported, reopened]) {
            expect(issues).toEqual([]);
            const snapshot = force.getUnitSnapshot(force.getCBTMembers()[0].id)!;
            const bins = [...snapshot.index.components.values()].filter(c => c.mount?.equipment instanceof AmmoEquipment);
            expect(bins.map(c => snapshot.query.remainingAmmo(c.id))).toEqual([5, 0]);
        }
    });

    it('restores Body and Fuselage bins by slot and keeps vehicle front armor at index 1 through export', async () => {
        const tank = install('Test', 'Tank', false, 'Tank');
        tank.armorValues.update(values => new Map(values).set('Front', { front: 20, rear: 0 }));
        addTestEquipment(tank, ammo);
        const fighter = install('Test', 'Fighter', false, 'Aero');
        addTestEquipment(fighter, ammo, { location: 'Fuselage' });
        addTestEquipment(fighter, ammo, { location: 'Fuselage' });
        const imported = await load(`
            <entity chassis="Test" model="Tank">
                <location index="0"> Body <slot index="1" type="${ammo.id}" shots="1"/></location>
                <location index="1"><armor points="13"/></location>
            </entity>
            <entity chassis="Test" model="Fighter">
                <location index="5"> Fuselage
                    <slot index="2" type="${ammo.id}" shots="0"/>
                    <slot index="1" type="${ammo.id}" shots="4"/>
                </location>
            </entity>`);
        const exported = await serializeForceToMul(imported.force);
        const reopened = await parseMulForce(exported, 'Reopened', data, injector);
        for (const { force, issues } of [imported, reopened]) {
            expect(issues).toEqual([]);
            const [vehicle, aero] = force.getCBTMembers().map(m => force.getUnitSnapshot(m.id)!);
            const front = [...vehicle.index.locations.values()].find(location => location.code === 'Front')!;
            expect(vehicle.query.remainingArmor(front.armorFaceIds[0])).toBe(13);
            const bins = [vehicle, aero].flatMap(s => [...s.index.components.values()]
                .filter(c => c.mount?.equipment instanceof AmmoEquipment).map(c => s.query.remainingAmmo(c.id)));
            expect(bins).toEqual([1, 4, 0]);
        }
    });
});
