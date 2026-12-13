// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

/** Nonpositive legacy numeric IDs mean the reference is absent. */
export function normalizeMulId(value: number | string | null | undefined): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** Treat MUL2 IDs as opaque text, including any leading zeros. */
export function normalizeMul2Id(value: string): string | null {
  const id = value.trim();
  return /^[A-Za-z0-9]+$/.test(id) ? id : null;
}
