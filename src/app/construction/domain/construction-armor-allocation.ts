// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { BaseEntity } from '../../models/entity/base-entity';
import { AeroEntity, BattleArmorEntity, JumpShipEntity, MekEntity, ProtoMekEntity, SmallCraftEntity, VehicleEntity } from '../../models/entity/entities';
import type { LocationArmor } from '../../models/entity/types';
import { getConstructionMass, getConstructionMassCapacity } from './construction-factory';

/**
 * Spends the free construction mass on armor and allocates the whole budget anew, as MegaMekLab's
 * Use Remaining Tonnage followed by Auto-Allocate does.
 */
export function fillConstructionArmor(entity: BaseEntity): void {
  const original = entity.armorValues();
  const carried = entity.totalArmorPoints();
  const mass = getConstructionMass(entity);
  const capacity = getConstructionMassCapacity(entity);
  if (mass === null || !Number.isFinite(mass)) throw new Error('Resolve construction mass before filling armor.');
  if (mass > capacity) throw new Error('Remove excess weight before filling armor.');
  try {
    const fits = (points: number) => {
      allocateConstructionArmor(entity, points);
      const value = getConstructionMass(entity);
      return value !== null && Number.isFinite(value) && value <= capacity + 1e-8;
    };
    // Mass is the only judge of the budget: armor weight rounds differently per family and per patchwork location.
    let low = 0, high = Math.max(0, Math.floor(entity.maximumArmorPoints()));
    while (low < high) {
      const points = Math.ceil((low + high) / 2);
      if (fits(points)) low = points; else high = points - 1;
    }
    allocateConstructionArmor(entity, low);
    // Patchwork can afford fewer points once they are spread evenly; never trade armor away.
    if (entity.totalArmorPoints() < carried) entity.armorValues.set(original);
  } catch (error) { entity.armorValues.set(original); throw error; }
}

export function maximizeConstructionArmor(entity: BaseEntity): void {
  allocateConstructionArmor(entity, entity.maximumArmorPoints());
}

/** Allocates an armor point budget as MegaMekLab's Auto-Allocate does for the unit's family. */
export function allocateConstructionArmor(entity: BaseEntity, budget: number): void {
  const total = Math.max(0, Math.min(Math.floor(budget), Math.floor(entity.maximumArmorPoints())));
  if (entity instanceof BattleArmorEntity) {
    entity.armorValues.set(new Map([['Squad', { front: Math.floor(total / Math.max(1, entity.trooperCount())), rear: 0 }]]));
    return;
  }
  const result = new Map<string, LocationArmor>(entity.armorLocations.map(location => [location, { front: 0, rear: 0 }]));
  const assign = (location: string, front: number, rear = 0) => {
    if (result.has(location)) result.set(location, { front, rear });
  };
  if (entity instanceof MekEntity) {
    for (const [location, armor] of mekArmor(entity, total)) assign(location, armor.front, armor.rear);
  } else if (entity instanceof ProtoMekEntity) {
    for (const [location, points] of protoMekArmor(entity, total)) {
      const rear = entity.hasRearArmor(location) ? Math.floor(points * .25) : 0;
      assign(location, points - rear, rear);
    }
  } else if (entity instanceof VehicleEntity) {
    const rotor = result.has('Rotor') ? Math.min(2, total) : 0;
    assign('Rotor', rotor);
    const locations = entity.armorLocations.filter(location => location !== 'Rotor');
    const points = total - rotor;
    const share = 1 / Math.max(1, locations.length);
    let remaining = points;
    for (const location of locations) {
      const amount = Math.floor(points * share * (location === 'Front' ? 1.2 : location === 'Rear' ? .8 : 1));
      assign(location, amount);
      remaining -= amount;
    }
    assign('Front', (result.get('Front')?.front ?? 0) + remaining);
  } else if (entity instanceof JumpShipEntity) {
    let bonus = Math.round(entity.structuralIntegrity() / 10) * 6;
    if (entity.driveCoreType() === 'Primitive') bonus = Math.floor(bonus * .66);
    const perFace = Math.floor(bonus / 6);
    const points = Math.max(0, total - perFace * 6);
    let nose = Math.floor(points * .22);
    let fore = Math.floor(points * .18);
    const aftSide = Math.floor(points * .16);
    const aft = Math.floor(points * .10);
    const remainder = points - nose - fore * 2 - aftSide * 2 - aft;
    if (remainder >= 2) fore++;
    nose += remainder === 1 ? 1 : remainder >= 3 ? remainder - 2 : 0;
    assign('Nose', nose + perFace); assign('FLS', fore + perFace); assign('FRS', fore + perFace);
    assign('ALS', aftSide + perFace); assign('ARS', aftSide + perFace); assign('Aft', aft + perFace);
  } else if (entity instanceof AeroEntity) {
    let bonus = entity instanceof SmallCraftEntity ? entity.structuralIntegrity() * 4 : 0;
    if (entity.uniformArmor()?.type === 'PRIMITIVE_AERO') bonus = Math.floor(bonus * .66);
    const perFace = Math.floor(bonus / 4);
    const points = Math.max(0, total - perFace * 4);
    let nose = Math.floor(points * .3);
    let wing = Math.floor(points * .25);
    const aft = Math.floor(points * .2);
    const remainder = points - nose - wing * 2 - aft;
    // A fixed-wing support vehicle is allocated as a support vehicle: all rounding goes to the nose.
    if (entity.entityType === 'FixedWingSupport') nose += remainder;
    else {
      if (remainder % 2) nose++;
      if (remainder >= 2) wing++;
    }
    const left = entity instanceof SmallCraftEntity ? 'Left Side' : 'Left Wing';
    const right = entity instanceof SmallCraftEntity ? 'Right Side' : 'Right Wing';
    assign('Nose', nose + perFace); assign(left, wing + perFace);
    assign(right, wing + perFace); assign('Aft', aft + perFace);
  } else {
    // No MegaMekLab allocator (handheld weapons, buildings): each location takes its share of its own limit.
    const limits = entity.maxArmorValues();
    const limit = (location: string) => limits.get(location) ?? 0;
    const maximum = Math.floor(entity.maximumArmorPoints());
    let left = total;
    for (const location of entity.armorLocations) {
      const points = maximum ? Math.floor(limit(location) * total / maximum) : 0;
      assign(location, points);
      left -= points;
    }
    for (const location of entity.armorLocations) {
      const points = result.get(location)?.front ?? 0;
      if (left < 1) break;
      if (points < limit(location)) { assign(location, points + 1); left--; }
    }
  }
  entity.armorValues.set(result);
}

/** BMStructureTab.autoAllocateArmor: the head first, the rest in proportion, then the leftover points one by one. */
function mekArmor(entity: MekEntity, points: number): Map<string, LocationArmor> {
  const limits = entity.maxArmorValues();
  const limit = (location: string) => limits.get(location) ?? 0;
  const armor = new Map<string, LocationArmor>(entity.armorLocations.map(location => [location, { front: 0, rear: 0 }]));
  const front = (location: string) => armor.get(location)?.front ?? 0;
  const room = (location: string) => front(location) + (armor.get(location)?.rear ?? 0) < limit(location);
  const add = (location: string, amount = 1) => armor.set(location, { front: front(location) + amount, rear: armor.get(location)!.rear });
  const maximum = entity.maximumArmorPoints();
  // The head takes five times its share of the budget.
  const head = Math.min(Math.floor(points / maximum * limit('HD') * 5), limit('HD'));
  add('HD', head);
  let left = points - head;
  const percent = left / (maximum - limit('HD'));
  for (const location of entity.armorLocations) {
    if (location === 'HD') continue;
    const share = Math.min(limit(location) * percent, left);
    let frontPoints = Math.floor(share), rear = 0;
    if (entity.hasRearArmor(location)) {
      rear = Math.floor(share * .25);
      frontPoints = Math.ceil(share * .75);
      // Rounding must not add a point to this location.
      if (rear + frontPoints > share) {
        if (frontPoints > rear * 3) frontPoints--; else rear--;
      }
    }
    armor.set(location, { front: frontPoints, rear });
    left -= frontPoints + rear;
  }
  // Symmetric pairs in MegaMekLab's order: side torsos, legs (a quad's rear legs), arms (a quad's front legs).
  const quad = armor.has('FLL');
  const torsos = ['LT', 'RT'], legs = quad ? ['RLL', 'RRL'] : ['LL', 'RL'], arms = quad ? ['FLL', 'FRL'] : ['LA', 'RA'];
  const openPair = () => [torsos, legs, arms].find(([one, other]) => room(one) && room(other));
  while (left >= 1) {
    const pair = left >= 2 ? openPair() : undefined;
    if (pair) {
      add(pair[0]); add(pair[1]);
      left -= 2;
    } else {
      // A single point goes to the head, then evens out a lopsided pair, then to the center torso.
      const lopsided = [torsos, arms, legs].flatMap(([one, other]) => [[one, other], [other, one]])
        .find(([low, high]) => front(low) < front(high));
      const single = room('HD') ? 'HD' : lopsided ? lopsided[0] : room('CT') ? 'CT' : undefined;
      if (!single) break;
      add(single);
      left--;
    }
    // One point left with the head and center torso full: take one back so a symmetric pair gets both.
    if (left === 1 && !room('HD') && !room('CT') && openPair()) {
      add('CT', -1);
      left++;
    }
  }
  return armor;
}

/** PMStructureTab.autoAllocateArmor: every location in proportion, then the leftover points by priority. */
function protoMekArmor(entity: ProtoMekEntity, points: number): Map<string, number> {
  const limits = entity.maxArmorValues();
  const limit = (location: string) => limits.get(location) ?? 0;
  const percent = points / Math.max(1, entity.maximumArmorPoints());
  const armor = new Map<string, number>();
  let left = points;
  for (const location of entity.armorLocations) {
    const share = Math.floor(Math.min(limit(location) * percent, left));
    armor.set(location, share);
    left -= share;
  }
  const room = (location: string) => armor.has(location) && armor.get(location)! < limit(location);
  const add = (location: string) => {
    if (!room(location)) return;
    armor.set(location, armor.get(location)! + 1);
    left--;
  };
  // Leftover priority: torso, legs, head, arms as a pair, main gun. A quad has no arms and puts its legs first.
  const quad = entity.isQuad();
  for (let before = left + 1; left >= 1 && left < before;) {
    before = left;
    add(quad ? 'Legs' : 'Torso');
    if (left > 0) add(quad ? 'Torso' : 'Legs');
    // Exactly two points skip the head so the arms get them as a pair.
    if (left > 0 && (quad || left !== 2)) add('Head');
    if (!quad && left >= 2 && room('Left Arm') && room('Right Arm')) { add('Left Arm'); add('Right Arm'); }
    if (left > 0) add('Main Gun');
  }
  return armor;
}
