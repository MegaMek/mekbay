// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

export interface Era {
    id: string; // Stable MekBay key, e.g. AOW or SW-LL.
    name: string;
    shortName?: string; // Short name for compact displays
    years: {
        from?: number; // Start year of the era
        to?: number; // End year of the era
    };
    description?: string; // Description of the era
    img?: string; // Logo URL for the era
    icon?: string; // Icon URL for the era (same as logo but aligned)
}
