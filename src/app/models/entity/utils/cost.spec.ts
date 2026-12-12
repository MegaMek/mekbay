// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { ArmorEquipment, Equipment, MiscEquipment, WeaponEquipment } from '../../equipment.model';
import { MountedArmor, MountedEngine } from '../components';
import {
    TestBattleArmorEntity as BattleArmorEntity,
    TestAeroSpaceFighterEntity as AeroSpaceFighterEntity,
    TestBipedMekEntity as BipedMekEntity,
    TestConvFighterEntity as ConvFighterEntity,
    TestDropShipEntity as DropShipEntity,
    TestFixedWingSupportEntity as FixedWingSupportEntity,
    TestJumpShipEntity as JumpShipEntity,
    TestProtoMekEntity as ProtoMekEntity,
    TestQuadMekEntity as QuadMekEntity,
    TestSmallCraftEntity as SmallCraftEntity,
    TestSpaceStationEntity as SpaceStationEntity,
    TestSupportTankEntity as SupportTankEntity,
    TestTankEntity as TankEntity,
    TestWarShipEntity as WarShipEntity,
} from '../testing/test-entities';
import { EntityMountedEquipment } from '../types';
import { TestBipedMekEntity, TestHandheldWeaponEntity } from '../testing/test-entities';
import { calculateMountedEquipmentCostBreakdown } from './cost/equipment-total';
import { calculateEntityCostDetails } from './cost/entity-cost';
import { amount, buildCostReport, multiplier } from './cost/cost-report';
import { EquipmentFlag } from '../../equipment-flags.type';
import { createTestEquipmentRegistry } from '../testing/test-equipment-registry';
import { addTestEquipment } from '../testing/test-mounted-equipment';

describe('entity cost', () => {
    for (const [scope, expected] of [['Unknown', 140000], ['Clan', 130000]] as const) {
        it(`prices vehicle ferro-fibrous armor using its ${scope} armor technology`, () => {
            const innerSphereArmor = new ArmorEquipment({
                id: 'IS Ferro-Fibrous', name: 'Ferro-Fibrous', type: 'armor',
                stats: { cost: 20000 }, tech: { base: 'IS' },
                armor: { type: 'FERRO_FIBROUS', pptMultiplier: 1.12 },
            });
            const clanArmor = new ArmorEquipment({
                id: 'Clan Ferro-Fibrous', name: 'Ferro-Fibrous', type: 'armor',
                stats: { cost: 20000 }, tech: { base: 'Clan' },
                armor: { type: 'FERRO_FIBROUS', pptMultiplier: 1.24 },
            });
            const entity = new TankEntity(createTestEquipmentRegistry({
                [innerSphereArmor.id]: innerSphereArmor, [clanArmor.id]: clanArmor,
            }));
            entity.techBase.set('Clan');
            entity.setUniformArmor(new MountedArmor({
                armor: clanArmor, techBase: 'Clan', technology: { level: 'Standard', scope },
            }));
            // Chalchiuhtotolin: the authored Unknown level yields 7 tons, explicit Clan 6.5.
            entity.setArmorValue('Front', 'front', 124);

            expect(entity.costDetails().steps.find(step => step.type === 'Armor'))
                .toEqual(jasmine.objectContaining({ amount: expected }));
        });
    }

    it('applies additive and multiplier steps with running subtotals', () => {
        expect(buildCostReport([
            { type: 'Structure', amount: 100 },
            { type: 'Equipment', amount: 50 },
            { type: 'Weight Multiplier', factor: 1.5 },
        ])).toEqual({
            steps: [
                { type: 'Structure', amount: 100, subtotal: 100 },
                { type: 'Equipment', amount: 50, subtotal: 150 },
                { type: 'Weight Multiplier', factor: 1.5, subtotal: 225 },
            ],
            total: 225,
        });
    });

    it('preserves negative additive adjustments in report subtotals', () => {
        expect(buildCostReport([
            amount('Base', 10000),
            amount('Adjustment', -2000),
            multiplier('Multiplier', 1.5),
        ])).toEqual({
            steps: [
                { type: 'Base', amount: 10000, subtotal: 10000 },
                { type: 'Adjustment', amount: -2000, subtotal: 8000 },
                { type: 'Multiplier', factor: 1.5, subtotal: 12000 },
            ],
            total: 12000,
        });
    });

    it('keeps entity cost and report total identical for every modeled family', () => {
        const entities = [
            new SupportTankEntity(), new SmallCraftEntity(),
            new DropShipEntity(), new JumpShipEntity(), new WarShipEntity(),
            new SpaceStationEntity(), new ProtoMekEntity(), new BattleArmorEntity(),
            new TestHandheldWeaponEntity(),
        ];

        for (const entity of entities) {
            expect(entity.cost()).withContext(entity.entityType).toBe(entity.costDetails().total);
        }
    });

    it('keeps Mek cost and report total on the entity authority', () => {
        const entity = new BipedMekEntity();
        expect(entity.cost()).toBe(entity.costDetails().total);
    });


    it('applies conventional-fighter VSTOL mass cost before the weight multiplier', () => {
        const entity = new ConvFighterEntity();
        entity.setTonnage(25);
        const withoutVstol = calculateEntityCostDetails(entity).total;

        entity.vstol.set(true);
        const withVstol = calculateEntityCostDetails(entity);

        expect(withVstol.steps).toContain(jasmine.objectContaining({
            type: 'VSTOL Equipment', amount: 7_500,
        }));
        expect(withVstol.steps).toContain(jasmine.objectContaining({
            type: 'Weight Multiplier', factor: 1.125,
        }));
        expect(withVstol.total - withoutVstol).toBe(8_438);
    });

    it('reports seating and bays separately', () => {
        const entity = new SupportTankEntity();
        entity.transporters.set([
            { id: 'seats', kind: 'bay', configuration: { type: 'standard-seats' },
                capacity: 5, doors: 0, bayNumber: -1, omni: false },
            { id: 'cargo', kind: 'bay', configuration: { type: 'cargo' },
                capacity: 2, doors: 1, bayNumber: 1, omni: false },
        ]);

        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'Seating', amount: 500 }));
        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'Bays', amount: 1000 }));
    });

    it('charges DropShip seats as bay equipment but excludes structural troop accommodations', () => {
        const entity = new DropShipEntity();
        entity.transporters.set([
            { id: 'seats', kind: 'bay', configuration: { type: 'standard-seats' },
                capacity: 5, doors: 1, bayNumber: 1, omni: false },
            { id: 'infantry', kind: 'bay', configuration: { type: 'infantry', infantryType: 'Motorized' },
                capacity: 2, doors: 1, bayNumber: 2, omni: false },
            { id: 'quarters', kind: 'bay', configuration: { type: 'crew-quarters' },
                capacity: 3, doors: 0, bayNumber: -1, omni: false },
        ]);

        expect(entity.costDetails().steps.find(step => step.type === 'Bays'))
            .toEqual(jasmine.objectContaining({ amount: 2500 }));
    });

    it('uses original build year for pre-2500 Inner Sphere DropShip engines', () => {
        const entity = new DropShipEntity();
        entity.setTonnage(1000);
        entity.originalWalkMP.set(2);
        entity.originalBuildYear.set(2400);
        entity.techBase.set('IS');

        expect(entity.costDetails().steps.find(step => step.type === 'Engine'))
            .toEqual(jasmine.objectContaining({ amount: 143000 }));
    });

    it('uses original build year for pre-2500 Inner Sphere Small Craft engines', () => {
        const entity = new SmallCraftEntity();
        entity.setTonnage(150);
        entity.originalWalkMP.set(5);
        entity.originalBuildYear.set(2478);
        entity.techBase.set('IS');

        expect(entity.costDetails().steps.find(step => step.type === 'Engine'))
            .toEqual(jasmine.objectContaining({ amount: 58500 }));
    });

    it('subtracts four locations of free SI armor from DropShip armor cost', () => {
        const entity = new DropShipEntity();
        const armor = new ArmorEquipment({
            id: 'Standard Aerospace', name: 'Standard Aerospace', type: 'armor',
            stats: { cost: 10000 },
            armor: { type: 'AEROSPACE', pptMultiplier: 1, pptDropship: [20, 17, 14, 12, 10, 7] },
        });
        entity.setTonnage(1000);
        entity.structuralIntegrity.set(10);
        entity.setUniformArmor(new MountedArmor({ armor, techBase: 'IS' }));
        entity.setArmorValue('Nose', 'front', 100);

        expect(entity.costDetails().steps.find(step => step.type === 'Armor'))
            .toEqual(jasmine.objectContaining({ amount: 30000 }));
    });

    it('follows the design’s collar default when the DropShip file omits the collar type', () => {
        const entity = new DropShipEntity();

        expect(entity.collarType()).toBe('Unspecified');
        entity.year.set(2423);
        expect(entity.costDetails().steps.find(step => step.type === 'Docking Collar'))
            .toEqual(jasmine.objectContaining({ amount: 0 }));

        entity.year.set(2470);
        expect(entity.costDetails().steps.find(step => step.type === 'Docking Collar'))
            .toEqual(jasmine.objectContaining({ amount: 10000 }));
    });

    it('charges a pre-boom DropShip only for an explicitly fitted collar (IO:AE pp. 113, 116)', () => {
        const entity = new DropShipEntity();
        const primitiveArmor = new ArmorEquipment({
            id: 'IS Primitive Aerospace', name: 'Primitive Aerospace', type: 'armor',
            stats: { cost: 10000 },
            armor: { type: 'PRIMITIVE_AERO', pptMultiplier: 1, pptDropship: [20, 17, 14, 12, 10, 7] },
        });
        entity.setUniformArmor(new MountedArmor({ armor: primitiveArmor, techBase: 'IS' }));
        entity.year.set(2312);
        entity.motiveType.set('Spheroid');
        const withoutCollar = entity.cost();

        entity.collarType.set('Standard');
        expect(entity.cost() - withoutCollar).toBe(10_000 * 28);

        entity.year.set(2458);
        entity.collarType.set('Prototype');
        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'Docking Collar', amount: 1_010_000 }));
        entity.collarType.set('No Boom');
        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'Docking Collar', amount: 0 }));
    });

    it('prices the McKenna’s rounded 127-ton sail before K-F and ship multipliers (SO:AA pp. 137, 146)', () => {
        const entity = new WarShipEntity();
        entity.setTonnage(1_930_000);
        entity.driveCoreType.set('Compact');
        entity.lithiumFusion.set(true);
        const withSail = entity.cost();
        entity.sail.set(false);
        expect(withSail - entity.cost()).toBe(127 * 50_000 * 15 * 2);
    });

    it('uses the JumpShip sail divisor and rounds up to whole tons (SO:AA pp. 137, 146)', () => {
        const entity = new JumpShipEntity();
        entity.setTonnage(152_000);
        const withSail = entity.cost();
        entity.sail.set(false);
        expect(withSail - entity.cost()).toBe(51 * 50_000 * 1.25);
    });

    it('prices the Bug-Eye subcompact drive at 16 times its components (TO:AUE pp. 156, 223)', () => {
        const entity = new WarShipEntity();
        entity.setTonnage(6100);
        entity.driveCoreType.set('Subcompact');
        // SO:AA pp. 137, 146. No collars, 3 integrity and a 31-ton sail.
        const steps = entity.costDetails().steps;
        expect(steps).toContain(jasmine.objectContaining({ type: 'K-F Drive', amount: 137_200_000 * 16 }));
        expect(steps).toContain(jasmine.objectContaining({ type: 'K-F Drive Support Systems', amount: 1_012_200_000 }));
    });

    it('prices pre-boom hardpoints separately from the drive’s collar count (IO:AE pp. 114, 116, 181)', () => {
        const entity = new WarShipEntity();
        entity.setTonnage(750_000);
        entity.driveCoreType.set('Compact');
        entity.transporters.set([
            { id: 'collar', kind: 'docking-collar', collarNumber: 1, omni: false },
            { id: 'shuttles', kind: 'bay', configuration: { type: 'drop-shuttle', facing: 0 },
                capacity: 2, doors: 1, bayNumber: 2, omni: false },
        ]);
        entity.year.set(2457);
        const early = entity.costDetails().steps;
        expect(early).toContain(jasmine.objectContaining({ type: 'Docking Collars', amount: 500_000 }));
        // Three collar equivalents, K-F integrity 16, sail 68 tons.
        expect(early).toContain(jasmine.objectContaining({ type: 'K-F Drive', amount: 380_300_000 * 5 }));
        entity.year.set(2458);
        const modern = entity.costDetails().steps;
        expect(modern).toContain(jasmine.objectContaining({ type: 'Docking Collars', amount: 100_000 }));
        expect(modern).toContain(jasmine.objectContaining({ type: 'K-F Drive', amount: 380_300_000 * 5 }));
    });

    it('charges for whole tons of fuel and pumps on capital craft (SO:AA pp. 135, 146)', () => {
        const entity = new JumpShipEntity();
        entity.setTonnage(100_000);
        entity.fuel.set(1005);
        // 100.5 tons of fuel × 1.02 = 102.51 tons, rounded up before pricing.
        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'Fuel Tanks', amount: 103 * 200 }));
    });

    it('prices the 2148 Aquilla’s primitive engine, fuel tanks and sail-less drive (IO:AE pp. 123–124)', () => {
        const entity = new WarShipEntity();
        entity.driveCoreType.set('Primitive');
        entity.year.set(2148);
        entity.setTonnage(100_000);
        entity.originalWalkMP.set(1);
        entity.jumpRange.set(15);
        entity.fuel.set(12_500);
        const steps = entity.costDetails().steps;
        expect(steps).toContain(jasmine.objectContaining({ type: 'Engine', amount: 12_000 * 1000 }));
        expect(steps).toContain(jasmine.objectContaining({ type: 'Drive Unit', amount: 500_000 }));
        expect(steps).toContain(jasmine.objectContaining({ type: 'Fuel Tanks', amount: (2500 + 50) * 200 }));
        // The Aquilla's DropShuttle bay counts as two collars for the drive only (IO:AE p. 181).
        entity.transporters.set([{ id: 'shuttles', kind: 'bay', configuration: { type: 'drop-shuttle', facing: 0 },
            capacity: 2, doors: 1, bayNumber: 1, omni: false }]);
        expect(entity.costDetails().steps).toContain(jasmine.objectContaining({ type: 'K-F Drive', amount: 296_100_000 * 5 }));
    });

    it('rounds DropShip fuel tonnage before adding fuel-system pumps', () => {
        const entity = new DropShipEntity();
        const primitiveArmor = new ArmorEquipment({
            id: 'IS Primitive Aerospace', name: 'Primitive Aerospace', type: 'armor',
            stats: { cost: 10000 },
            armor: { type: 'PRIMITIVE_AERO', pptMultiplier: 1, pptDropship: [20, 17, 14, 12, 10, 7] },
        });
        entity.setUniformArmor(new MountedArmor({ armor: primitiveArmor, techBase: 'IS' }));
        entity.setTonnage(3500);
        entity.originalBuildYear.set(2312);
        entity.fuel.set(6923);

        expect(entity.costDetails().steps.find(step => step.type === 'Fuel Tanks'))
            .toEqual(jasmine.objectContaining({ amount: 65900 }));
    });

    it('uses tonnage-dependent aerospace armor coverage for Small Craft', () => {
        const entity = new SmallCraftEntity();
        const armor = new ArmorEquipment({
            id: 'Clan Standard Aerospace', name: 'Standard Aerospace', type: 'armor',
            stats: { cost: 10000 },
            armor: { type: 'AEROSPACE', pptMultiplier: 1, pptDropship: [20, 17, 14, 12, 10, 7] },
        });
        entity.setTonnage(1000);
        entity.structuralIntegrity.set(6);
        entity.setUniformArmor(new MountedArmor({ armor, techBase: 'Clan' }));
        entity.setArmorValue('Nose', 'front', 404);

        expect(entity.costDetails().steps.find(step => step.type === 'Armor'))
            .toEqual(jasmine.objectContaining({ amount: 190000 }));

        entity.setTonnage(6000);
        expect(entity.costDetails().steps.find(step => step.type === 'Armor'))
            .toEqual(jasmine.objectContaining({ amount: 225000 }));
    });

    it('combines aerospace Omni and tonnage price adjustments before applying them', () => {
        const entity = new AeroSpaceFighterEntity();
        entity.setTonnage(75);
        entity.omni.set(true);

        const factors = entity.costDetails().steps.filter(step => 'factor' in step);
        expect(factors).toEqual([
            jasmine.objectContaining({ type: 'Weight Multiplier', factor: 1.71875 }),
        ]);
    });

    it('throws instead of silently reporting an unresolved variable equipment cost', () => {
        const entity = new TankEntity();
        entity.setEquipment([mount(variableEquipment('unknown', []))]);

        expect(() => calculateEntityCostDetails(entity)).toThrowError(/Unable to calculate variable cost/);
    });

    it('classifies all large aerospace families through their common entity hierarchy', () => {
        const entities = [
            new SmallCraftEntity(),
            new DropShipEntity(),
            new JumpShipEntity(),
            new WarShipEntity(),
            new SpaceStationEntity(),
        ];

        expect(entities.every(entity => entity.isLargeCraft())).toBeTrue();
    });

    it('derives Space Station KF-adapter and modular classifications from tonnage', () => {
        const entity = new SpaceStationEntity();
        entity.modularOrKFAdapter.set(true);

        entity.setTonnage(100000);
        expect(entity.hasKFAdapter()).toBeTrue();
        expect(entity.isModular()).toBeFalse();

        entity.setTonnage(100001);
        expect(entity.hasKFAdapter()).toBeFalse();
        expect(entity.isModular()).toBeTrue();
    });

    it('applies Space Station ordinary, KF-adapter, and modular cost multipliers', () => {
        const entity = new SpaceStationEntity();
        entity.setTonnage(100000);
        const ordinaryAdapterWeightCost = entity.cost();
        entity.modularOrKFAdapter.set(true);
        expect(entity.cost()).toBe(ordinaryAdapterWeightCost * 4);

        entity.modularOrKFAdapter.set(false);
        entity.setTonnage(100001);
        const ordinaryModularWeightCost = entity.cost();
        entity.modularOrKFAdapter.set(true);
        expect(entity.cost()).toBe(ordinaryModularWeightCost * 10);
    });

  it('uses fixed prices from the equipment database', () => {
    const entity = new TestBipedMekEntity();
        entity.setEquipment([mount(new MiscEquipment({
      id: 'ISMediumShield',
      name: 'Shield (Medium)',
      type: 'misc',
      stats: { cost: 100000 },
    }))]);

    expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(100000);
  });

    it('uses pristine mounted-state explosiveness for implicit Clan CASE cost', () => {
        const entity = new TestBipedMekEntity();
        entity.techBase.set('Clan');
        entity.setEquipment([
            mount(new MiscEquipment({
                id: 'capacitor', name: 'PPC Capacitor', type: 'misc',
                flags: ['F_PPC_CAPACITOR'], stats: { explosive: true },
            })),
            mount(new WeaponEquipment({
                id: 'rac', name: 'Rotary AC', type: 'weapon', weapon: { ammoType: 'AC_ROTARY' },
                stats: { explosive: true },
            })),
            mount(new MiscEquipment({
                id: 'ammo', name: 'Explosive Ammo', type: 'misc', stats: { explosive: true },
            })),
        ]);

        expect(entity.implicitClanCaseLocations()).toEqual(new Set(['RA']));
        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(50000);
    });

    it('does not charge a second CASE system in a CASE II protected Mek location', () => {
        const entity = new TestBipedMekEntity();
        entity.techBase.set('Clan');
        entity.setEquipment([
            mount(new MiscEquipment({
                id: 'explosive', name: 'Explosive Equipment', type: 'misc', stats: { explosive: true },
            })),
            mount(new MiscEquipment({
                id: 'CLCASEII', name: 'CASE II', type: 'misc', flags: ['F_CASE_II'], stats: { cost: 175000 },
            })),
        ]);

        expect(entity.automaticClanCaseLocations().size).toBe(0);
        // The Clan structure's built-in CASE still covers the arm; only no CASE mount is generated there.
        expect(entity.implicitClanCaseLocations()).toEqual(new Set(['RA']));
        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(175000);

        entity.setEquipment([...entity.equipment(), mount(new MiscEquipment({
            id: 'other-explosive', name: 'Other Explosive Equipment', type: 'misc', stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'LA' } })]);
        expect(entity.automaticClanCaseLocations()).toEqual(new Set(['LA']));
        expect(entity.implicitClanCaseLocations()).toEqual(new Set(['RA', 'LA']));
        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(225000);
    });

    it('does not charge implicit CASE for B-Pods and M-Pods under Core Rules', () => {
        const entity = new TestBipedMekEntity();
        entity.techBase.set('Clan');
        const bPod = mount(new WeaponEquipment({
            id: 'ISBPod', name: 'B-Pod', type: 'weapon', flags: ['F_B_POD', 'F_ONE_SHOT'],
            weapon: { ammoType: 'BPOD' }, stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'LL' } });
        const mPod = mount(new WeaponEquipment({
            id: 'ISMPod', name: 'M-Pod', type: 'weapon', flags: ['F_M_POD', 'F_ONE_SHOT'],
            weapon: { ammoType: 'MPOD' }, stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'RL' } });
        entity.setEquipment([bPod, mPod]);

        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(0);
    });

    it('subtracts explicit CASE globally from vehicle explosive-location count', () => {
        const entity = new TankEntity();
        entity.techBase.set('Clan');
        const leftExplosive = mount(new MiscEquipment({
            id: 'left-explosive', name: 'Explosive Equipment', type: 'misc', stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'LS' } });
        const rightExplosive = mount(new MiscEquipment({
            id: 'right-explosive', name: 'Explosive Equipment', type: 'misc', stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'RS' } });
        const explicitCase = mount(new MiscEquipment({
            id: 'CLCASE', name: 'Clan CASE', type: 'misc', flags: ['F_CASE'], stats: { cost: 50000 },
        })).clone({ allocation: { kind: 'location', location: 'Body' } });
        entity.setEquipment([leftExplosive, rightExplosive, explicitCase]);

        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(100000);
    });

    it('charges generated Clan CASE only for locations without explicit protection', () => {
        const entity = new TestBipedMekEntity();
        entity.techBase.set('Clan');
        const explosive = mount(new MiscEquipment({
            id: 'explosive', name: 'Explosive Equipment', type: 'misc', stats: { explosive: true },
        }));
        const protectedExplosive = mount(new MiscEquipment({
            id: 'protected-explosive', name: 'Protected Explosive', type: 'misc', stats: { explosive: true },
        })).clone({ allocation: { kind: 'location', location: 'LA' } });
        const explicitCase = mount(new MiscEquipment({
            id: 'CLCASE', name: 'Clan CASE', type: 'misc', flags: ['F_CASE'], stats: { cost: 50000 },
        })).clone({ allocation: { kind: 'location', location: 'LA' } });
        entity.setEquipment([explosive, protectedExplosive, explicitCase]);

        expect(entity.automaticClanCaseLocations()).toEqual(new Set(['RA']));
        expect(calculateMountedEquipmentCostBreakdown(entity).total).toBe(100000);
    });


  it('prices handheld equipment as structure and payload', () => {
    const entity = new TestHandheldWeaponEntity();
        entity.setEquipment([mount(new MiscEquipment({
      id: 'test-equipment',
      name: 'Test Equipment',
      type: 'misc',
      stats: { cost: 1250 },
    }))]);

    expect(entity.cost()).toBe(2500);
  });

    it('prices support-vehicle chassis and motive systems', () => {
        const entity = new SupportTankEntity();
        entity.setTonnage(10);
        entity.motiveType.set('Tracked');
        entity.structuralTechRating.set(3);

        expect(entity.cost()).toBe(5156);
    });

    it('does not grant support vehicles weight-free engine heat sinks', () => {
        const mediumLaser = new WeaponEquipment({
            id: 'medium-laser', name: 'Medium Laser', type: 'weapon',
            flags: ['F_LASER'], stats: { cost: 40000 },
            weapon: { heat: 3, ammoType: 'NA' },
        });
        const supportVehicle = new SupportTankEntity();
        supportVehicle.mountedEngine.set(new MountedEngine({
            type: 'Fusion', rating: 100, techBase: 'IS',
        }));
        supportVehicle.setEquipment([
            mount(mediumLaser, false, undefined, 'laser-1'),
            mount(mediumLaser, false, undefined, 'laser-2'),
        ]);

        expect(supportVehicle.costDetails().steps.find(step => step.type === 'Heatsinks'))
            .toEqual(jasmine.objectContaining({ amount: 12000 }));

        const combatVehicle = new TankEntity();
        combatVehicle.mountedEngine.set(new MountedEngine({
            type: 'Fusion', rating: 100, techBase: 'IS',
        }));
        combatVehicle.setEquipment([
            mount(mediumLaser, false, undefined, 'laser-1'),
            mount(mediumLaser, false, undefined, 'laser-2'),
        ]);

        expect(combatVehicle.costDetails().steps.find(step => step.type === 'Heatsinks'))
            .toEqual(jasmine.objectContaining({ amount: 0 }));
    });

    it('includes operating misc heat after applying engine heat-sink allowances', () => {
        const entity = new TankEntity();
        entity.mountedEngine.set(new MountedEngine({
            type: 'Fusion', rating: 100, techBase: 'IS',
        }));
        entity.setEquipment([mount(new MiscEquipment({
            id: 'mobile-hpg', name: 'Ground-Mobile HPG', type: 'misc',
            flags: ['F_MOBILE_HPG', 'F_MEK_EQUIPMENT'], stats: { cost: 0 },
        }))]);

        expect(entity.costDetails().steps.find(step => step.type === 'Heatsinks'))
            .toEqual(jasmine.objectContaining({ amount: 20000 }));
    });

    it('does not add spot-welder heat with fusion or fission engines', () => {
        const spotWelder = new MiscEquipment({
            id: 'spot-welder', name: 'Spot Welder', type: 'misc',
            flags: ['F_CLUB', 'S_SPOT_WELDER'], stats: { cost: 0 },
        });
        const entity = new TankEntity();
        entity.mountedEngine.set(new MountedEngine({
            type: 'Fusion', rating: 100, techBase: 'IS',
        }));
        entity.setEquipment([mount(spotWelder)]);

        expect(entity.costDetails().steps.find(step => step.type === 'Heatsinks'))
            .toEqual(jasmine.objectContaining({ amount: 0 }));

        entity.mountedEngine.set(new MountedEngine({
            type: 'ICE', rating: 100, techBase: 'IS',
        }));
        expect(entity.costDetails().steps.find(step => step.type === 'Heatsinks'))
            .toEqual(jasmine.objectContaining({ amount: 4000 }));
    });

    it('prices fixed-wing support and ProtoMek heat sinks for a pulse module\'s extra laser heat (IO:AE p. 87)', () => {
        const laser = new WeaponEquipment({
            id: 'medium-laser', name: 'Medium Laser', type: 'weapon',
            flags: ['F_LASER', 'F_ENERGY', 'F_RISC_LASER_PULSE_COMPATIBLE'], stats: { cost: 0 },
            weapon: { heat: 3, ammoType: 'NA' },
        });
        const pulse = new MiscEquipment({
            id: 'pulse-module', name: 'RISC Laser Pulse Module', type: 'misc',
            flags: ['F_WEAPON_ENHANCEMENT', 'F_RISC_LASER_PULSE_MODULE'], stats: { cost: 0 },
        });
        for (const [entity, location] of [[new FixedWingSupportEntity(), 'Nose'], [new ProtoMekEntity(), 'Torso']] as const) {
            const weapon = addTestEquipment(entity, laser, { location });
            entity.linkEquipment(addTestEquipment(entity, pulse, { location }), weapon);
            // A medium laser's 3 heat and the 2 of its pulse mode.
            expect(entity.costDetails().steps.find(step => step.type === 'Heatsinks'))
                .withContext(entity.entityType).toEqual(jasmine.objectContaining({ amount: 2000 * 5 }));
        }
    });

    it('prices the turret tonnage the vehicle weight counts (TM pp. 98, 279)', () => {
        const entity = new TankEntity();
        entity.setTonnage(50);
        entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 200, techBase: 'IS' }));
        const inTurret = (item: EntityMountedEquipment, location: string) => item.clone({ allocation: { kind: 'location', location } });
        const weapon = (id: string, location: string, tons: number) => inTurret(weaponMount(id, tons, []), location);
        const equipment = inTurret(mount(new MiscEquipment({
            id: 'turret-misc', name: 'Turret Equipment', type: 'misc', stats: { tonnage: 2, cost: 0 },
        })), 'Turret');
        const turrets = () => entity.costDetails().steps.find(step => step.type === 'Turrets')?.amount;
        entity.hasTurret.set(true);
        // All weapons and equipment in the turret count: (4 + 2) / 10 rounds up to 1 ton.
        entity.setEquipment([weapon('turret-gun', 'Turret', 4), equipment]);
        expect(turrets()).toBe(5000);
        // Each turret of a dual-turret vehicle rounds its own tonnage: 0.5 + 0.5 tons, not 0.5 for the pair.
        entity.hasDualTurret.set(true);
        entity.setEquipment([weapon('rear-gun', 'Rear Turret', 2), weapon('front-gun', 'Front Turret', 2)]);
        expect(turrets()).toBe(5000);
        // An OmniVehicle's base chassis fixes the turret tonnage.
        entity.hasDualTurret.set(false);
        entity.omni.set(true);
        entity.baseChassisTurretWeight.set(2);
        entity.setEquipment([weapon('turret-gun', 'Turret', 4)]);
        expect(turrets()).toBe(10000);
    });

    it('includes seating and transport bay door costs', () => {
        const entity = new SupportTankEntity();
        entity.setTonnage(10);
        entity.motiveType.set('Tracked');
        entity.structuralTechRating.set(3);
        entity.transporters.set([
            {
                id: 'seats', kind: 'bay', configuration: { type: 'standard-seats' },
                capacity: 5, doors: 0, bayNumber: -1, omni: false,
            },
            {
                id: 'cargo', kind: 'bay', configuration: { type: 'cargo' },
                capacity: 2, doors: 1, bayNumber: 1, omni: false,
            },
        ]);

        expect(entity.cost()).toBe(6806);
    });

    it('does not charge legacy troop-space transporters', () => {
        const entity = new SupportTankEntity();
        entity.setTonnage(10);
        entity.motiveType.set('Tracked');
        entity.structuralTechRating.set(3);
        entity.transporters.set([
            { id: 'troops', kind: 'troop-space', totalSpace: 5, omni: false },
        ]);

        expect(entity.cost()).toBe(5156);
    });





});

function mount(equipment: Equipment, armored = false, size?: number, mountId = equipment.id): EntityMountedEquipment {
    return new EntityMountedEquipment({
        mountId,
        equipmentId: equipment.id,
        equipment,
        allocation: { kind: 'location', location: 'RA' },
        rearMounted: false,
        turretMounted: false,
        omniPodMounted: false,
        armored,
        size,
    });
}

describe('EntityMountedEquipment.getCost', () => {
    const entity = new BipedMekEntity();
    entity.setTonnage(75);
    entity.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 300, techBase: 'IS' }));

    const cases: Array<[string, EquipmentFlag[], number]> = [
        ['hatchet', ['F_CLUB', 'S_HATCHET'], 25000],
        ['sword', ['F_CLUB', 'S_SWORD'], 40000],
        ['lance', ['F_CLUB', 'S_LANCE'], 11250],
        ['retractable blade', ['F_CLUB', 'S_RETRACTABLE_BLADE'], 50000],
        ['claw', ['F_HAND_WEAPON', 'S_CLAW'], 15000],
        ['talons', ['F_TALON'], 1500],
        ['ram plate', ['F_RAM_PLATE'], 80000],
    ];

    for (const [name, flags, expectedCost] of cases) {
        it(`resolves ${name}`, () => {
            expect(mount(variableEquipment(name, flags)).getCost(entity)).toBe(expectedCost);
        });
    }

    it('passes through fixed cost', () => {
        const mace = new MiscEquipment({
            id: 'mace',
            name: 'mace',
            type: 'misc',
            flags: ['F_CLUB', 'S_MACE'],
            stats: { cost: 130000 },
        });

        expect(mount(mace, true).getCost(entity)).toBe(130000);
    });

    it('adds the armored surcharge to variable-cost equipment', () => {
        const hatchet = variableEquipment('hatchet', ['F_CLUB', 'S_HATCHET']);

        expect(mount(hatchet, true).getCost(entity)).toBe(775000);
    });

    const chassisCases: Array<[string, EquipmentFlag[], number]> = [
        ['partial wing', ['F_PARTIAL_WING', 'F_MEK_EQUIPMENT'], 275000],
        ['limited amphibious', ['F_LIMITED_AMPHIBIOUS'], 30000],
        ['fully amphibious', ['F_FULLY_AMPHIBIOUS'], 75000],
        ['dune buggy', ['F_DUNE_BUGGY'], 562.5],
        ['environmental sealing', ['F_ENVIRONMENTAL_SEALING'], 16875],
        ['tracks', ['F_TRACKS'], 150000],
        ['QuadVee wheels', ['F_TRACKS', 'S_QUADVEE_WHEELS'], 225000],
        ['spikes', ['F_SPIKES'], 3750],
        ['mechanical jump booster', ['F_MECHANICAL_JUMP_BOOSTER'], 150000],
        ['drone operating system', ['F_DRONE_OPERATING_SYSTEM'], 85000],
        ['IS armored motive system', ['F_ARMORED_MOTIVE_SYSTEM'], 1150000],
        ['actuator enhancement system', ['F_ACTUATOR_ENHANCEMENT_SYSTEM'], 37500],
        ['light sail', ['F_LIGHT_SAIL'], 75000],
        ['naval C3', ['F_NAVAL_C3'], 75000],
    ];

    for (const [name, flags, expectedCost] of chassisCases) {
        it(`resolves ${name} cost`, () => {
            expect(mount(variableEquipment(name, flags)).getCost(entity)).toBe(expectedCost);
        });
    }

    it('returns zero for support-vehicle environmental sealing', () => {
        const supportTank = new SupportTankEntity();
        supportTank.setTonnage(75);

        expect(mount(variableEquipment('sealing', ['F_ENVIRONMENTAL_SEALING'])).getCost(supportTank)).toBe(0);
    });

    it('uses equipment tech base for armored motive-system cost', () => {
        const clanSystem = variableEquipment('renamed Clan armored motive system',
            ['F_ARMORED_MOTIVE_SYSTEM'], 'Clan');

        expect(mount(clanSystem).getCost(entity)).toBe(750000);
    });

    it('uses the AES leg-location cost multiplier', () => {
        const aes = mount(variableEquipment('AES', ['F_ACTUATOR_ENHANCEMENT_SYSTEM']));
        const quad = new QuadMekEntity();
        quad.setTonnage(75);

        expect(aes.clone({ allocation: { kind: 'location', location: 'RL' } }).getCost(entity)).toBe(52500);
        expect(aes.clone({ allocation: { kind: 'location', location: 'FLL' } }).getCost(quad)).toBe(52500);
    });

    it('resolves basic and advanced fire-control cost from all weapons', () => {
        const basic = mount(variableEquipment('basic fire control', ['F_BASIC_FIRE_CONTROL']));
        const advanced = mount(variableEquipment('advanced fire control', ['F_ADVANCED_FIRE_CONTROL']));
        entity.setEquipment([
            weaponMount('weapon', 10, [], 100000),
            weaponMount('AMS', 5, ['F_AMS'], 50000),
            weaponMount('light infantry', 1, ['F_INFANTRY'], 10000),
            weaponMount('infantry support', 2, ['F_INFANTRY', 'F_INF_SUPPORT'], 20000),
            basic,
            advanced,
        ]);

        expect(basic.getCost(entity)).toBe(9000);
        expect(advanced.getCost(entity)).toBe(18000);
    });

    it('truncates support infantry weapon and ammunition cost only after summing them', () => {
        const supportTank = new SupportTankEntity();
        const infantryWeapon = new WeaponEquipment({
            id: 'fractional-infantry-weapon', name: 'Fractional Infantry Weapon', type: 'weapon',
            flags: ['F_INFANTRY'], stats: { cost: 80.75 },
            infantry: { ammoCost: 0.75 },
        });
        supportTank.setEquipment([mount(infantryWeapon, false, 3)]);

        expect(calculateMountedEquipmentCostBreakdown(supportTank).total).toBe(82);
    });

    it('resolves IS and Clan MASC cost', () => {
        expect(mount(variableEquipment('renamed IS MASC', ['F_MASC'], 'IS')).getCost(entity)).toBe(1200000);
        expect(mount(variableEquipment('renamed Clan MASC', ['F_MASC'], 'Clan')).getCost(entity)).toBe(900000);
    });

    it('resolves ProtoMek myomer-booster cost', () => {
        const protoMek = new ProtoMekEntity();
        protoMek.setTonnage(6);
        protoMek.mountedEngine.set(new MountedEngine({ type: 'Fusion', rating: 100, techBase: 'Clan' }));

        expect(mount(variableEquipment('CLMyomerBooster', ['F_MASC', 'F_PROTOMEK_EQUIPMENT'])).getCost(protoMek))
            .toBe(15000);
    });

    it('charges each Battle Armor myomer-booster mount a third of 75,000 C-bills per MP the system provides', () => {
        const battleArmor = new BattleArmorEntity();
        const booster = mount(variableEquipment('CLBAMyomerBooster', ['F_MASC', 'F_BA_EQUIPMENT']));
        battleArmor.setEquipment([booster]);

        // TO:AUE p. 192: +2 MP on PA(L) (Ultra Light), Light and Medium suits, +1 MP on Heavy and Assault suits.
        for (const [weightClass, cost] of [['Ultra Light', 50000], ['Light', 50000], ['Medium', 50000],
            ['Heavy', 25000], ['Assault', 25000]] as const) {
            battleArmor.declaredWeightClass.set(weightClass);
            expect(booster.getCost(battleArmor)).withContext(weightClass).toBe(cost);
        }
    });

    it('resolves standard supercharger cost from engine rating', () => {
        expect(mount(variableEquipment('supercharger', ['F_MASC', 'S_SUPERCHARGER'])).getCost(entity))
            .toBe(3000000);
    });

    it('resolves support and VTOL jet-booster engine-weight costs', () => {
        const supportTank = new SupportTankEntity();
        expect(mount(variableEquipment('supercharger', ['F_MASC', 'S_SUPERCHARGER'])).getCost(supportTank))
            .toBe(0);
        expect(mount(variableEquipment('jet booster', ['F_MASC', 'F_JET_BOOSTER'])).getCost(entity))
            .toBe(3000000);
    });

    it('resolves zero-cost chassis markers and anti-Mek gear', () => {
        expect(mount(variableEquipment('flotation hull', ['F_FLOTATION_HULL'])).getCost(entity)).toBe(0);
        expect(mount(variableEquipment('off-road chassis', ['F_OFF_ROAD'])).getCost(entity)).toBe(0);
        expect(mount(variableEquipment('anti-Mek gear', ['F_ANTI_MEK_GEAR'])).getCost(entity)).toBe(0);
    });

    it('resolves large-craft control-system costs', () => {
        const cases: Array<[string, EquipmentFlag[], number]> = [
            ['SRCS', ['F_SRCS'], 25000],
            ['shielded SRCS', ['F_SASRCS'], 31250],
            ['CASPAR', ['F_CASPAR'], 600000],
            ['CASPAR II', ['F_CASPAR_II'], 90000],
        ];
        for (const [name, flags, expected] of cases) {
            expect(mount(variableCostEquipment(name, flags, 2)).getCost(entity)).toBe(expected);
        }
    });

    it('resolves turret and power-generator costs', () => {
        expect(mount(variableCostEquipment('head turret', ['F_HEAD_TURRET'], 2)).getCost(entity)).toBe(20000);
        const armoredHeadTurret = new MiscEquipment({
            id: 'armored head turret', name: 'armored head turret', type: 'misc',
            flags: ['F_HEAD_TURRET'], stats: { cost: 'variable', tonnage: 2, criticalSlots: 1 },
        });
        expect(mount(armoredHeadTurret, true).getCost(entity)).toBe(170000);
        expect(mount(variableCostEquipment('sponson turret', ['F_SPONSON_TURRET'], 2)).getCost(entity)).toBe(8000);
        expect(mount(variableCostEquipment('pintle turret', ['F_PINTLE_TURRET'], 2)).getCost(entity)).toBe(2000);
        expect(mount(variableEquipment('FUSION PowerGenerator', ['F_POWER_GENERATOR']), false, 3).getCost(entity))
            .toBe(30000);
    });

    const variableSizeCases: Array<[string, EquipmentFlag[], number, number]> = [
        ['drone carrier control', ['F_DRONE_CARRIER_CONTROL'], 4, 40000],
        ['MASH', ['F_MASH'], 4, 65000],
        ['communications', ['F_COMMUNICATIONS'], 2.2, 22000],
        ['ladder', ['F_LADDER'], 20, 100],
        ['ATAC', ['F_ATAC'], 4, 60150000],
        ['DTAC', ['F_DTAC'], 4, 30125000],
    ];

    for (const [name, flags, size, expectedCost] of variableSizeCases) {
        it(`resolves variable-size ${name} cost`, () => {
            expect(mount(variableEquipment(name, flags), false, size).getCost(entity)).toBe(expectedCost);
        });
    }

    it('resolves variable-size BA cargo-lifter cost', () => {
        const cargoLifter = variableEquipment('renamed BA cargo lifter', ['F_BA_MANIPULATOR', 'F_CARGO_LIFTER']);

        expect(mount(cargoLifter, false, 1.5).getCost(entity)).toBe(750);
    });

    it('resolves targeting-computer cost from its tech base and relevant weapon weight', () => {
        const isTargetingComputer = mount(variableEquipment(
            'renamed IS targeting computer', ['F_TARGETING_COMPUTER'], 'IS'));
        const clanTargetingComputer = mount(variableEquipment(
            'renamed Clan targeting computer', ['F_TARGETING_COMPUTER'], 'Clan'));
        entity.setEquipment([
            weaponMount('direct fire', 10, ['F_DIRECT_FIRE']),
            weaponMount('taser', 6, ['F_DIRECT_FIRE', 'F_TASER']),
            isTargetingComputer,
            clanTargetingComputer,
        ]);

        expect(isTargetingComputer.getCost(entity)).toBe(30000);
        expect(clanTargetingComputer.getCost(entity)).toBe(20000);
    });
});

function variableEquipment(name: string, flags: EquipmentFlag[], techBase: 'IS' | 'Clan' | 'All' = 'IS'): MiscEquipment {
    return new MiscEquipment({
        id: name,
        name,
        type: 'misc',
        flags,
        stats: { cost: 'variable', tonnage: 'variable', criticalSlots: 'variable' },
        tech: { base: techBase },
    });
}

function weaponMount(
    name: string,
    tonnage: number,
    flags: EquipmentFlag[],
    cost = 0,
): EntityMountedEquipment {
    return new EntityMountedEquipment({
        mountId: name,
        equipmentId: name,
        equipment: new WeaponEquipment({
            id: name,
            name,
            type: 'weapon',
            flags,
            stats: { tonnage, cost },
        }),
        allocation: { kind: 'location', location: 'RA' },
        rearMounted: false,
        turretMounted: false,
        omniPodMounted: false,
        armored: false,
    });
}

function variableCostEquipment(name: string, flags: EquipmentFlag[], tonnage: number): MiscEquipment {
    return new MiscEquipment({
        id: name,
        name,
        type: 'misc',
        flags,
        stats: { cost: 'variable', tonnage },
    });
}
