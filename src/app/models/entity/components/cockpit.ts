// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { MEK_SLOTS_PER_LOCATION } from '../types';
import type { CockpitTypeDescriptor } from './cockpit-data';

/**
 * Build the head system slot layout from a CockpitTypeDescriptor.
 * Returns an array of length `MEK_SLOTS_PER_LOCATION` where each entry is
 * a system type string or null (empty).
 */
export function buildHeadSystemLayout(
  cockpit: CockpitTypeDescriptor,
): (string | null)[] {
  const layout: (string | null)[] = new Array(MEK_SLOTS_PER_LOCATION).fill(null);
  const headLayout = cockpit.headLayout;
  for (let i = 0; i < headLayout.length && i < MEK_SLOTS_PER_LOCATION; i++) {
    layout[i] = headLayout[i];
  }
  return layout;
}
