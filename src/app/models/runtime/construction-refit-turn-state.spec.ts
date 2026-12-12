// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { createConstructionEntity } from '../../construction/domain/construction-factory';
import { installConstructionEquipment, moveConstructionEquipment } from '../../construction/domain/construction-rules';
import { MiscEquipment } from '../equipment.model';
import type { MekEntity } from '../entity/entities';
import { createTestEquipmentRegistry } from '../entity/testing/test-equipment-registry';
import { buildMekRuntimeIndex } from './mek-runtime-index';
import { createPristineMekTurnStateV2 } from './mek-turn-state-v2';
import { rebaseConstructionMekTurn } from './construction-refit-turn-state';
import { refitComponentIds } from './unit-construction-refit';

const equipment = new MiscEquipment({ id: 'Refit System', name: 'Refit System', type: 'misc',
  flags: ['F_MEK_EQUIPMENT'], tech: { base: 'All', level: 'Standard', advancement: { is: { common: '2500' }, clan: { common: '2500' } } },
  stats: { tonnage: 1, criticalSlots: 1 } });
const registry = createTestEquipmentRegistry({ [equipment.id]: equipment });

function fixture() {
  const entity = createConstructionEntity('Biped', registry) as MekEntity;
  const mount = installConstructionEquipment(entity, equipment, 'RT');
  const oldIndex = buildMekRuntimeIndex(entity);
  const moved = moveConstructionEquipment(entity, mount, 'LA', 4);
  // Native codecs can give retained equipment a different ID; model that regeneration explicitly.
  entity.removeEquipment(moved);
  const replacement = entity.addEquipment({ equipmentId: equipment.id, equipment, allocation: moved.allocation,
    rearMounted: false, turretMounted: false, omniPodMounted: false, armored: false });
  const nextIndex = buildMekRuntimeIndex(entity);
  const components = refitComponentIds(oldIndex, nextIndex, new Map([[replacement.mountId, mount.mountId]]));
  const oldId = [...oldIndex.components.values()].find(component => component.mount?.mountId === mount.mountId)!.id;
  const nextId = components.get(oldId)!;
  return { oldIndex, nextIndex, components, oldId, nextId };
}

describe('construction refit Mek turn facts', () => {
  it('remaps settled component and charged-capacitor heat without changing totals or turn progress', () => {
    const { oldIndex, nextIndex, components, oldId, nextId } = fixture();
    const turn = { ...createPristineMekTurnStateV2(), weaponsHeat: 9, heatDissipationConsumed: 7,
      endTurnCheckpoint: 'phase-ended' as const, settledHeat: new Map([
        [`equipment:${oldId}`, 10], [`ppc-capacitor:${oldId}`, 5], [`radical-heat-sink:${oldId}:movement`, 1], ['movement', 3],
      ]) };
    const result = rebaseConstructionMekTurn(turn, oldIndex, nextIndex, components);
    expect([...result.settledHeat]).toEqual(jasmine.arrayWithExactContents([[`equipment:${nextId}`, 10],
      [`ppc-capacitor:${nextId}`, 5], [`radical-heat-sink:${nextId}:movement`, 1], ['movement', 3]]));
    expect(result.weaponsHeat).toBe(9);
    expect(result.heatDissipationConsumed).toBe(7);
    expect(result.endTurnCheckpoint).toBe('phase-ended');
  });

  it('rejects deleting a system with a settled heat acknowledgement', () => {
    const { oldIndex, nextIndex, oldId } = fixture();
    const turn = { ...createPristineMekTurnStateV2(), settledHeat: new Map([[`equipment:${oldId}`, 10]]) };
    expect(() => rebaseConstructionMekTurn(turn, oldIndex, nextIndex, new Map())).toThrowError(/End Turn/);
  });

  it('does not redirect an already-rolled critical hit onto newly installed equipment', () => {
    const { oldIndex, nextIndex, components, oldId } = fixture();
    const slot = [...oldIndex.slots.values()].find(row => row.componentIds.includes(oldId))!;
    const turn = { ...createPristineMekTurnStateV2(), pendingCriticalEvents: [{ eventId: 'critical:1', type: 'critical-hit' as const,
      locationId: slot.locationId, target: 'committed' as const, remainingHits: 1, caseIIDiscards: [false], roll: [1, 1], rolledSlotId: slot.id }] };
    expect(() => rebaseConstructionMekTurn(turn, oldIndex, nextIndex, components)).toThrowError(/pending combat/);
  });

  it('retains pending pilot injury rolls and refuses removing their crew position', () => {
    const { oldIndex, nextIndex, components } = fixture();
    const pilot = [...oldIndex.crewPositions.keys()][0];
    const fall = { eventId: 'fall:1', totalDamage: 10, hitArcLabel: 'Front', applyPilotHits: true,
      forceSeatbeltFailure: false, seatbeltPositionIds: [pilot], headHits: 1, stage: 'crew-hits' as const };
    const turn = { ...createPristineMekTurnStateV2(), pendingFallConsequences: fall };
    expect(rebaseConstructionMekTurn(turn, oldIndex, nextIndex, components).pendingFallConsequences).toEqual(fall);
    expect(() => rebaseConstructionMekTurn(turn, oldIndex, { ...nextIndex, crewPositions: new Map() }, components)).toThrowError(/pending combat/);
  });
});
