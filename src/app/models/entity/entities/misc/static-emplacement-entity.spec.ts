// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { createConstructionEntity } from '../../../../construction/domain/construction-factory';
import { setConstructionBuildingTopology } from '../../../../construction/domain/construction-building-topology';
import {
  installConstructionEquipment,
  moveConstructionEquipment,
  validateConstruction,
} from '../../../../construction/domain/construction-rules';
import type { EquipmentFlag } from '../../../equipment-flags.type';
import { AmmoEquipment, MiscEquipment, WeaponEquipment } from '../../../equipment.model';
import { parseEntity } from '../../parse-entity';
import { createTestEquipmentRegistry } from '../../testing/test-equipment-registry';
import { addTestEquipment } from '../../testing/test-mounted-equipment';
import { BUILDING_ORIGIN, buildingLocationName } from '../../types/building';
import { encodeNativeEntity } from '../../write-entity';
import { StaticEmplacementEntity } from './static-emplacement-entity';

describe('structure equipment placement', () => {
  const tech = { base: 'All', level: 'Standard', advancement: { is: { common: '2500' }, clan: { common: '2500' } } } as const;
  const misc = (id: string, ...flags: EquipmentFlag[]) => new MiscEquipment({ id, name: id, type: 'misc', tech,
    flags: [...flags, 'F_SUPPORT_TANK_EQUIPMENT'], stats: { tonnage: 0.5 } });
  const light = misc('Searchlight', 'F_SEARCHLIGHT');
  const ammo = new AmmoEquipment({ id: 'TestAmmo', name: 'Ammo', type: 'ammo', ammo: { shots: 10 } });
  const registry = createTestEquipmentRegistry({ Searchlight: light, TestAmmo: ammo });
  const create = () => createConstructionEntity('BuildingEntity', registry) as StaticEmplacementEntity;
  const location = buildingLocationName(BUILDING_ORIGIN, 0);
  const codes = (entity: StaticEmplacementEntity) => validateConstruction(entity).messages.map(issue => issue.code);

  it('distinguishes directional equipment, attached equipment, and internal payload', () => {
    const entity = create();
    expect(entity.mountOptions(light)).toEqual({ facing: true, roof: true });
    expect(entity.mountOptions(ammo)).toEqual({});
    expect(entity.mountOptions(misc('camera', 'F_RECON_CAMERA'))).toEqual({ facing: true, roof: true });
    expect(entity.mountOptions(misc('capacitor', 'F_PPC_CAPACITOR', 'F_WEAPON_ENHANCEMENT'))).toEqual({ roof: true, linked: true });
    expect(entity.mountOptions(misc('artemis', 'F_ARTEMIS', 'F_WEAPON_ENHANCEMENT'))).toEqual({ roof: true, linked: true });
    expect(entity.mountOptions(misc('radar', 'F_LOOKDOWN_RADAR')).unavailable).toBeTrue();
  });

  it('round-trips six fixed lights and a roof light, and faces a light the file leaves unfaced', () => {
    const entity = create();
    setConstructionBuildingTopology(entity, [BUILDING_ORIGIN], 1);
    for (let facing = 0; facing < 6; facing++) addTestEquipment(entity, light, { location, facing });
    addTestEquipment(entity, light, { location, turretType: 'sponson' });
    addTestEquipment(entity, light, { location });
    const loaded = parseEntity(encodeNativeEntity(entity), 'lights.blk', registry).entity as StaticEmplacementEntity;
    expect(loaded.equipment().map(mount => mount.facing)).toEqual([0, 1, 2, 3, 4, 5, undefined, 0]);
    expect(loaded.equipment()[6].turretType).toBe('sponson');
    expect(codes(loaded)).not.toContain('BUILDING_FACING');
    expect(codes(loaded)).not.toContain('BUILDING_TURRET_PAYLOAD');
    expect(codes(loaded)).not.toContain('BUILDING_ROOF_TURRET');
  });

  it('rejects a blocked hexside, low turret, light on a pintle, and faced ammunition', () => {
    const entity = create();
    setConstructionBuildingTopology(entity, [BUILDING_ORIGIN, { q: 1, r: 0 }], 2);
    addTestEquipment(entity, light, { location, facing: 2, turretType: 'pintle' });
    addTestEquipment(entity, light, { location, turretType: 'sponson' });
    addTestEquipment(entity, ammo, { location, facing: 0 });
    const issues = codes(entity);
    expect(issues.filter(code => code === 'BUILDING_FACING').length).toBe(2);
    expect(issues).toContain('BUILDING_PINTLE');
    expect(issues).toContain('BUILDING_ROOF_TURRET');
  });

  it('installs a roof turret where the roof takes one, else fixed toward an exterior side, and re-places on moves', () => {
    const laser = new WeaponEquipment({ id: 'TestLaser', name: 'Laser', type: 'weapon', tech,
      flags: ['F_TANK_WEAPON', 'F_ENERGY'], stats: { tonnage: 1, cost: 1 }, weapon: { heat: 3, ranges: [3, 6, 9, 12] } });
    const entity = create();
    // The east hex blocks the origin's side 2; side 0 is its first exterior side.
    const east = { q: 1, r: 0 };
    setConstructionBuildingTopology(entity, [BUILDING_ORIGIN, east], 2);
    const roof = buildingLocationName(BUILDING_ORIGIN, 1), ground = buildingLocationName(BUILDING_ORIGIN, 0);
    const placed = (mount: { turretType?: string; facing?: number }) => [mount.turretType, mount.facing];

    const turret = installConstructionEquipment(entity, laser, roof);
    expect(placed(turret)).toEqual(['sponson', undefined]);
    expect(turret.displayName()).toBe('Laser (T)'); // TO:AR p. 132, not a vehicle sponson's (S)
    const fixed = installConstructionEquipment(entity, laser, ground);
    expect(placed(fixed)).toEqual([undefined, 0]);
    expect(placed(installConstructionEquipment(entity, light, ground))).toEqual([undefined, 0]);
    // Off the roof a turret turns fixed and faces out; a fixed mount moved up keeps the mount chosen for it.
    expect(placed(moveConstructionEquipment(entity, turret, ground))).toEqual([undefined, 0]);
    expect(placed(moveConstructionEquipment(entity, fixed, roof))).toEqual([undefined, 0]);
    // A side that stops being exterior turns to the first that is.
    const outward = installConstructionEquipment(entity, laser, buildingLocationName(east, 0));
    entity.updateEquipment(mounts => mounts.map(item => item.mountId === outward.mountId ? item.clone({ facing: 2 }) : item));
    expect(placed(moveConstructionEquipment(entity, entity.equipment().find(item => item.mountId === outward.mountId)!, ground)))
      .toEqual([undefined, 0]);
    expect(codes(entity)).not.toContain('BUILDING_FACING');
    expect(codes(entity)).not.toContain('BUILDING_ROOF_TURRET');
  });

  it('round-trips a stated crew split, marines and battle armor, and flags officers and gunners past the crew', () => {
    const entity = create();
    setConstructionBuildingTopology(entity, [BUILDING_ORIGIN], 1);
    entity.crewCount.set(10);
    entity.officerCount.set(2);
    entity.gunnerCount.set(5);
    entity.marines.set(36);
    entity.battleArmor.set(12);
    const loaded = parseEntity(encodeNativeEntity(entity), 'crew.blk', registry).entity as StaticEmplacementEntity;
    expect([loaded.crewCount(), loaded.officerCount(), loaded.gunnerCount(), loaded.marines(), loaded.battleArmor()])
      .toEqual([10, 2, 5, 36, 12]);
    expect(loaded.crewBreakdown()).toEqual({ crew: 3, gunners: 5, officers: 2, total: 10 });
    expect(codes(loaded)).not.toContain('BUILDING_CREW_SPLIT');
    loaded.gunnerCount.set(9);
    expect(codes(loaded)).toContain('BUILDING_CREW_SPLIT');
    // Unstated, the Minimum Crew Table's share stands and none of the four blocks is written (MegaMek BLKFile).
    const plain = create();
    setConstructionBuildingTopology(plain, [BUILDING_ORIGIN], 1);
    expect(encodeNativeEntity(plain)).not.toMatch(/<(officers|gunners|marines|battlearmor)>/);
  });
});
