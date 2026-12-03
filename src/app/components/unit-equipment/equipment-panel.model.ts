// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import type { CBTEquipmentChoiceCommand } from '../../models/cbt-force.types';
import type { EquipmentInteractionKind } from '../../models/runtime/equipment-interaction';
import type {
    PickerChoiceColors,
    PickerChoiceSelectionTone,
    PickerDisplayType,
    PickerValue,
} from '../picker/picker.interface';
import type { TooltipType } from '../tooltip/tooltip.component';

export interface EquipmentPanelDropdownChoice {
    readonly label: string;
    readonly value: PickerValue;
    readonly command?: CBTEquipmentChoiceCommand;
    readonly disabled?: boolean;
}

/** Detached presentation choice projected from one runtime interaction. */
export interface EquipmentPanelChoice {
    readonly command?: CBTEquipmentChoiceCommand;
    readonly interactionKind?: EquipmentInteractionKind;
    readonly label: string;
    readonly shortLabel?: string;
    readonly value: PickerValue;
    readonly disabled?: boolean;
    readonly active?: boolean;
    readonly selectionTone?: PickerChoiceSelectionTone;
    readonly colors?: Readonly<PickerChoiceColors>;
    readonly keepOpen?: boolean;
    readonly displayType?: PickerDisplayType;
    readonly choices?: readonly EquipmentPanelDropdownChoice[];
    readonly tooltipType?: TooltipType;
    readonly failureTarget?: number;
}
