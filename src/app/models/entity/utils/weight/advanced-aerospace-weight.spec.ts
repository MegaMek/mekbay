// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { TestJumpShipEntity, TestSpaceStationEntity, TestWarShipEntity } from '../../testing/test-entities';
import { calculateAdvancedAerospaceWeightBreakdown } from './advanced-aerospace-weight';

describe('advanced aerospace construction mass', () => {
  it('calculates JumpShip structure, transit engine, KF core, controls, and sail', () => {
    const entity = new TestJumpShipEntity();
    entity.setTonnage(100000);
    entity.originalWalkMP.set(1);
    entity.structuralIntegrity.set(10);
    const result = calculateAdvancedAerospaceWeightBreakdown(entity);
    expect(result.structure).toBe(667);
    expect(result.engine).toBe(6000);
    expect(result.jumpDrive).toBe(95000);
    expect(result.controls).toBe(250);
    expect(result.sail).toBe(44);
  });

  it('uses WarShip SI structure and compact KF core', () => {
    const entity = new TestWarShipEntity();
    entity.setTonnage(100000);
    entity.structuralIntegrity.set(40);
    entity.driveCoreType.set('Compact');
    const result = calculateAdvancedAerospaceWeightBreakdown(entity);
    expect(result.structure).toBe(4000);
    expect(result.jumpDrive).toBe(45250);
    expect(result.sail).toBe(35);
  });

  it('uses the primitive sail table for both installed mass and integrity (IO:AE p. 124)', () => {
    const entity = new TestWarShipEntity();
    entity.driveCoreType.set('Primitive');
    entity.setTonnage(101_000);
    for (const [year, tons, integrity] of [[2199, 0, 0], [2200, 351, 19], [2230, 176, 10],
        [2260, 88, 6], [2300, 36, 3]]) {
      entity.year.set(year);
      expect(calculateAdvancedAerospaceWeightBreakdown(entity).sail).withContext(String(year)).toBe(tons);
      expect(entity.sailIntegrity()).withContext(String(year)).toBe(integrity);
    }
  });

  it('uses the primitive engine factor at station-keeping thrust (IO:AE p. 123)', () => {
    const entity = new TestWarShipEntity();
    entity.driveCoreType.set('Primitive');
    entity.year.set(2148);
    entity.setTonnage(100_000);
    entity.originalWalkMP.set(0);
    expect(calculateAdvancedAerospaceWeightBreakdown(entity).engine).toBe(2400);
  });

  it('uses station structure, controls, and station-keeping drive', () => {
    const entity = new TestSpaceStationEntity();
    entity.setTonnage(50000);
    entity.originalWalkMP.set(0);
    const result = calculateAdvancedAerospaceWeightBreakdown(entity);
    expect(result.structure).toBe(500);
    expect(result.engine).toBe(600);
    expect(result.jumpDrive).toBe(0);
    expect(result.controls).toBe(50);
  });

  it('uses capital fuel density boundaries and pump allowance', () => {
    const entity = new TestJumpShipEntity();
    entity.setTonnage(110000);
    entity.fuel.set(500);
    expect(calculateAdvancedAerospaceWeightBreakdown(entity).fuel).toBe(102);
  });

  it('rounds the combined fuel and pump mass per the SO:AA p. 135 formula', () => {
    const entity = new TestJumpShipEntity();
    entity.setTonnage(100_000);
    entity.fuel.set(1005);
    expect(calculateAdvancedAerospaceWeightBreakdown(entity).fuel).toBe(103);

    // The Dart's 22,437 stored points come from 8,975 tons at 2.5 points per ton.
    const dart = new TestWarShipEntity();
    dart.setTonnage(680_000);
    dart.fuel.set(22_437);
    expect(calculateAdvancedAerospaceWeightBreakdown(dart).fuel).toBe(9155);
  });

  it('uses gravity-deck diameter boundaries', () => {
    const entity = new TestJumpShipEntity();
    entity.gravDecks.set([99, 100, 250, 251]);
    expect(calculateAdvancedAerospaceWeightBreakdown(entity).gravDecks).toBe(750);
  });
});
