// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

// ============================================================================
// Motive Type
//
// Canonical entity movement mode, mirroring MegaMek's EntityMovementMode enum.
// Every entity subclass has a `motiveType` signal using this type.
//
// Notes on aliases:
// - "Foot" is stored as "Leg" (infantry foot movement)
// - "Microcopter", "Micro-Copter", "Microlite" → all map to "VTOL"
// - "Glider" → maps to "WiGE"
// - "SCUBA", "Motorized SCUBA" → all map to "UMU"
// - "Satellite", "Station", "Station_Keeping" → all map to "Station Keeping"
// ============================================================================

/**
 * Canonical motive type identifiers.
 *
 * Based on MegaMek's `EntityMovementMode` enum.
 * These are the primary movement modes / chassis configurations:
 *
 * | Value            | Used By                                     |
 * |------------------|---------------------------------------------|
 * | None             | Handheld weapons, buildings, immobile units |
 * | Biped            | Biped Meks                                  |
 * | Tripod           | Tripod Meks                                 |
 * | Quad             | Quad Meks                                   |
 * | Tracked          | Tracked vehicles                            |
 * | Wheeled          | Wheeled vehicles                            |
 * | Hover            | Hovercraft                                  |
 * | VTOL             | VTOL vehicles (+ Microcopter alias)         |
 * | Naval            | Naval vessels                               |
 * | Hydrofoil        | Hydrofoil vessels                           |
 * | Submarine        | Submarine vessels                           |
 * | WiGE             | Wing-in-Ground-Effect vehicles (+ Glider)   |
 * | Leg              | Foot infantry                               |
 * | Motorized        | Motorized infantry                          |
 * | Jump             | Jump infantry                               |
 * | UMU              | BA/infantry UMU, SCUBA, Motorized SCUBA     |
 * | Aerodyne         | Aerodyne ASF, SmallCraft, DropShips         |
 * | Spheroid         | Spheroid SmallCraft, DropShips              |
 * | Aerospace        | Alternate aerospace designation             |
 * | Airship          | Airship support vehicles                    |
 * | Station Keeping  | Satellites, space stations                  |
 * | Rail             | Rail vehicles                               |
 * | MagLev           | MagLev rail vehicles                        |
 * | Track            | QuadVee vehicle-mode track motive           |
 * | Wheel            | QuadVee vehicle-mode wheel motive           |
 * | Beast            | Beast-mounted infantry (TO:AU&E p.106)      |
 */
export const ALL_MOTIVE_TYPES = [
  'None', 'Biped', 'Tripod', 'Quad',
  'Tracked', 'Wheeled', 'Hover', 'VTOL',
  'Naval', 'Hydrofoil', 'Submarine', 'WiGE',
  'Leg', 'Motorized', 'Jump', 'UMU',
  'Aerodyne', 'Spheroid', 'Aerospace',
  'Airship', 'Station Keeping', 'Rail', 'MagLev',
  'Track', 'Wheel', 'Beast',
] as const;
export type MotiveType = typeof ALL_MOTIVE_TYPES[number];

/** Valid motive types for combat and support vehicles */
const vehicleMotiveTypes = [
  'Tracked', 'Wheeled', 'Hover', 'WiGE',
  'Naval', 'Submarine', 'Hydrofoil',
  'VTOL', 'Rail', 'MagLev',
] as const satisfies readonly MotiveType[];
export type VehicleMotiveType = typeof vehicleMotiveTypes[number];
export const VALID_VEHICLE_MOTIVE_TYPES: ReadonlySet<MotiveType> = new Set(vehicleMotiveTypes);
