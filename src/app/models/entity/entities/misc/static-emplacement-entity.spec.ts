// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { createConstructionEntity } from '../../../../construction/domain/construction-factory';
import { setConstructionBuildingTopology } from '../../../../construction/domain/construction-building-topology';
import { validateConstruction } from '../../../../construction/domain/construction-rules';
import type { EquipmentFlag } from '../../../equipment-flags.type';
import { AmmoEquipment, MiscEquipment } from '../../../equipment.model';
import { parseEntity } from '../../parse-entity';
import { createTestEquipmentRegistry } from '../../testing/test-equipment-registry';
import { addTestEquipment } from '../../testing/test-mounted-equipment';
import { BUILDING_ORIGIN, buildingLocationName } from '../../types/building';
import { encodeNativeEntity } from '../../write-entity';
import { StaticEmplacementEntity } from './static-emplacement-entity';

describe('structure equipment placement', () => {
  const misc = (id: string, ...flags: EquipmentFlag[]) => new MiscEquipment({ id, name: id, type: 'misc',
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

  it('round-trips six fixed lights, a roof light, and a legacy unspecified light', () => {
    const entity = create();
    setConstructionBuildingTopology(entity, [BUILDING_ORIGIN], 1);
    for (let facing = 0; facing < 6; facing++) addTestEquipment(entity, light, { location, facing });
    addTestEquipment(entity, light, { location, turretType: 'sponson' });
    addTestEquipment(entity, light, { location });
    const loaded = parseEntity(encodeNativeEntity(entity), 'lights.blk', registry).entity as StaticEmplacementEntity;
    expect(loaded.equipment().map(mount => mount.facing)).toEqual([0, 1, 2, 3, 4, 5, undefined, undefined]);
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
});
