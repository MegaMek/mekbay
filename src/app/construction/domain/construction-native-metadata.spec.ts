// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { createConstructionEntity } from './construction-factory';
import { getConstructionFields } from './construction-fields';
import { createTestEquipmentRegistry } from '../../models/entity/testing/test-equipment-registry';
import { parseEntity } from '../../models/entity/parse-entity';
import { encodeNativeEntity } from '../../models/entity/write-entity';
import { DropShipEntity } from '../../models/entity/entities/aero/dropship-entity';

describe('construction native metadata', () => {
  const registry = createTestEquipmentRegistry();
  for (const kind of ['Biped', 'Tank', 'Aero', 'BattleArmor', 'Infantry', 'DropShip', 'JumpShip', 'BuildingEntity'] as const) {
    it(`keeps the legacy reference when the MUL2 ID changes or is cleared for ${kind}`, () => {
      const entity = createConstructionEntity(kind, registry);
      const filename = kind === 'Biped' ? 'id.mtf' : 'id.blk';
      entity.mulId.set(174);
      const legacy = parseEntity(encodeNativeEntity(entity), filename, registry).entity;
      expect(legacy.mul2Id()).toBeNull();
      const fields = getConstructionFields(legacy);
      expect(fields.some(field => field.id === 'mulId')).toBeFalse();
      const id = fields.find(field => field.id === 'mul2Id')!;
      id.set(' 002JQKJ7MB ');
      const native = encodeNativeEntity(legacy);
      expect(native).toContain(kind === 'Biped' ? 'mul2_id:002JQKJ7MB' : '<mul2_id>\n002JQKJ7MB\n</mul2_id>');
      const parsed = parseEntity(native, filename, registry).entity;
      expect(parsed.mulId()).toBe(174);
      expect(parsed.mul2Id()).toBe('002JQKJ7MB');
      expect(() => id.set('bad/value')).toThrowError();
      expect(id.get()).toBe('002JQKJ7MB');
      id.set('');
      const cleared = encodeNativeEntity(legacy);
      expect(cleared).not.toContain('mul2_id');
      expect(parseEntity(cleared, filename, registry).entity.mulId()).toBe(174);
    });

    it(`normalizes absent MUL IDs and preserves positive IDs for ${kind}`, () => {
      const entity = createConstructionEntity(kind, registry);
      for (const value of [null, 0, -1, -20, 321]) {
        entity.mulId.set(value);
        const native = encodeNativeEntity(entity);
        expect(native.includes('mul id:')).toBe(value === 321);
        expect(parseEntity(native, kind === 'Biped' ? 'id.mtf' : 'id.blk', registry).entity.mulId()).toBe(value === 321 ? 321 : null);
      }
      entity.mulId.set(321);
      const native = encodeNativeEntity(entity);
      for (const invalid of ['-1', '-42', '0', '', '1.5']) {
        const input = kind === 'Biped' ? native.replace('mul id:321', 'mul id:' + invalid) : native.replace('<mul id:>\n321', '<mul id:>\n' + invalid);
        expect(parseEntity(input, kind === 'Biped' ? 'id.mtf' : 'id.blk', registry).entity.mulId()).withContext(invalid).toBeNull();
      }
    });
  }

  it('writes the native collar and reads legacy K-F boom-only input', () => {
    const entity = createConstructionEntity('DropShip', registry) as DropShipEntity;
    for (const collar of ['Standard', 'Prototype', 'No Boom'] as const) {
      entity.collarType.set(collar);
      const native = encodeNativeEntity(entity);
      expect(native).toContain('<collartype>');
      expect(native).not.toContain('<kf_boom>');
      const loaded = parseEntity(native, 'boom.blk', registry).entity as DropShipEntity;
      expect(loaded.collarType()).toBe(collar);
      expect(loaded.kfBoomAttached()).toBe(collar !== 'No Boom');
    }
    const withoutCollar = encodeNativeEntity(entity).replace(/<collartype>[\s\S]*?<\/collartype>\n/, '');
    for (const [marker, collar] of [[0, 'No Boom'], [1, 'Standard']] as const) {
      const markerOnly = `${withoutCollar}\n<kf_boom>\n${marker}\n</kf_boom>\n`;
      expect((parseEntity(markerOnly, 'boom.blk', registry).entity as DropShipEntity).collarType()).toBe(collar);
    }
  });
});
