// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { CBTRuleset } from './cbt-ruleset.model';

export interface Quirk {
  key: string;
  name: string;
  /** Shared text (e.g. weapon quirks) or a Total Warfare rule with an optional Core replacement. */
  description: string | { 'total-warfare': string; 'core-2026'?: string };
  type: 'positive' | 'negative';
  unresolved?: true;
}

/** Resolve at display time so a force can use a different ruleset from the catalog browser. */
export function quirkDescription(quirk: Quirk | undefined, ruleset: CBTRuleset): string {
  const description = quirk?.description ?? '';
  return typeof description === 'string' ? description : description[ruleset] ?? description['total-warfare'];
}

export interface Quirks {
  version: string;
  assetHash: string;
  quirks: Quirk[];
}
