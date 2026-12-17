// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import type { WeaponAttackContext } from '../../models/runtime/equipment-panel';
import type { ComponentId } from '../../models/entity/entity-identifiers';
import { getMekLocationAbbreviation } from '../../models/entity/types/mek';
import type { CBTForceMember } from '../../models/force-member.model';
import { sameAttackerSelection } from '../../models/runtime/attacker-targeting-state';
import {
    equipmentPanelCanFire,
    equipmentPanelHasSelections,
    equipmentWeaponToHit,
    projectPhysicalTargetPresentation,
    projectTargetingTarget,
    projectWeaponTargetPresentation,
    selectedWeaponHeat,
    type EquipmentPanelComponent,
    type EquipmentPanelSnapshot,
    type MekPhysicalAttackRow,
    type ResolveDefenderPiloting,
} from '../../models/runtime/equipment-panel';
import type { UnitEditContext } from '../../models/runtime/unit-edit-context';
import type { HeatDissipationBoost } from '../../models/entity/base-entity';
import { formatInventoryTargetSignedModifier, formatPhysicalHitModifier } from '../../utils/inventory-target-number.util';
import { sheetHasMapsheetRange } from '../../utils/sheets/inventory-text-layout';
import {
    HEAT_PROFILE_BOOSTS_ATTRIBUTE,
    HEAT_PROFILE_MAXIMUM_ATTRIBUTE,
    recordSheetHeatProfileText,
    svgElement,
} from '../../utils/sheets/record-sheet-svg-rendering';
import { DESTROYED_WEAPON_STATE_ORDER, isRegroupingInventoryRow } from '../../utils/sheets/record-sheet-weapon-grouping';
import type { RecordSheetBind } from './record-sheet-dom';

const COMPONENT_IDS_ATTRIBUTE = 'data-mekbay-component-ids';

/** The selected ammunition can change a printed mapsheet range to hexes. */
export function refreshMapsheetRangeFootnote(svg: SVGSVGElement): void {
    const notes = svg.querySelectorAll<SVGElement>('.mapsheetRangeFootnote');
    if (notes.length) {
        const display = sheetHasMapsheetRange(svg) ? '' : 'none';
        notes.forEach(note => note.style.display = display);
    }
}

const INVENTORY_RANGE_BUTTONS = Object.freeze([
    Object.freeze({ selector: '.shrButton', range: 'short' as const }),
    Object.freeze({ selector: '.medButton', range: 'medium' as const }),
    Object.freeze({ selector: '.lngButton', range: 'long' as const }),
    Object.freeze({ selector: '.extButton', range: 'extreme' as const }),
]);

/**
 * What a live sheet shows beyond the unit's own snapshot: its inventory's weapon selections (the equipment panel and
 * the unit's attack context), and the other units it plays with.
 */
export interface RecordSheetInventorySource {
    readonly panel: EquipmentPanelSnapshot;
    readonly attack: WeaponAttackContext | null;
    readonly defenderPiloting?: ResolveDefenderPiloting;
    /** A printed sheet: its weapons show their own hit modifiers and states, never the turn's selections. */
    readonly printed?: true;
    /** The unit may declare aimed shots now (`AttackResolutionService.declaresAimedShots`). */
    readonly aiming?: boolean;
    /** Firing rolls and resolves the attacks here (`AttackResolutionService.resolvesAttacks`); else it books them fired. */
    readonly resolvesAttacks?: boolean;
    /** The name of the infantry swarming the unit, when its force is open here (`SwarmService.swarmerName`). */
    readonly swarmedBy?: string;
}

/** What the sheet asks of the unit's play with others; asked only of a unit with an equipment panel. */
export interface RecordSheetLivePlay {
    aiming(): boolean;
    resolvesAttacks(): boolean;
    readonly defenderPiloting: ResolveDefenderPiloting;
    swarmedBy(): string | null;
}

/** The live inventory source for a member's sheets. */
export function recordSheetInventorySource(
    member: CBTForceMember,
    live?: RecordSheetLivePlay,
): RecordSheetInventorySource | null {
    const panel = member.force.getEquipmentPanelSnapshot(member.id);
    if (!panel) return null;
    const swarmedBy = live?.swarmedBy() ?? null;
    return Object.freeze({
        panel,
        attack: member.force.getWeaponAttackContext(member.id, panel),
        defenderPiloting: live?.defenderPiloting,
        aiming: live?.aiming() ?? false,
        resolvesAttacks: live?.resolvesAttacks() ?? false,
        ...(swarmedBy === null ? {} : { swarmedBy }),
    });
}

export type RecordSheetPanelWeapon = EquipmentPanelComponent & {
    readonly weapon: NonNullable<EquipmentPanelComponent['weapon']>;
};

/** Components a sheet row or critical slot stands for, as written on the element. */
export function readRecordSheetComponentIds(element: Element): readonly ComponentId[] {
    return (element.getAttribute(COMPONENT_IDS_ATTRIBUTE) ?? '').trim().split(/\s+/u).filter(Boolean) as ComponentId[];
}

export function writeRecordSheetComponentIds(element: Element, componentIds: readonly ComponentId[]): void {
    if (componentIds.length > 0) element.setAttribute(COMPONENT_IDS_ATTRIBUTE, componentIds.join(' '));
    else element.removeAttribute(COMPONENT_IDS_ATTRIBUTE);
}

/**
 * Binds a row's (or one of its mode rows') main and range buttons to select its weapons, in that mode and range. A row
 * counting several weapons in a grouped inventory is divisible: its selection may take only some of them.
 */
export function bindRecordSheetInventoryButtons(
    row: SVGElement,
    componentIds: readonly ComponentId[],
    mode: string | undefined,
    bind: RecordSheetBind,
    context: () => UnitEditContext,
): void {
    const divisible = componentIds.length > 1 && isRegroupingInventoryRow(row);
    const select = (range?: 'short' | 'medium' | 'long' | 'extreme') => () => Object.freeze({
        kind: 'inventory-selection' as const,
        componentIds,
        ...(mode === undefined ? {} : { mode }),
        ...(range === undefined ? {} : { range }),
        ...(divisible ? { divisible } : {}),
        context: context(),
    });
    const main = row.querySelector<SVGElement>(mode === undefined
        ? ':scope > .inventoryEntryButton.mainButton'
        : ':scope > .inventoryEntryButton.alternativeModeButton') ?? row;
    bind(main, select(), 'control');
    for (const definition of INVENTORY_RANGE_BUTTONS) {
        row.querySelectorAll<SVGElement>(`:scope > .inventoryEntryButton${definition.selector}`)
            .forEach(button => bind(button, select(definition.range), 'control'));
    }
}

/** Binds a rendered row's aim stamp to the paperdoll of the target its one weapon may aim at. */
export function bindRecordSheetInventoryAim(
    row: SVGElement,
    componentIds: readonly ComponentId[],
    bind: RecordSheetBind,
    context: () => UnitEditContext,
): void {
    const stamp = row.querySelector<SVGElement>(':scope > .aimStamp');
    if (!stamp || componentIds.length !== 1) return;
    bind(stamp, () => row.classList.contains('aimable')
        ? Object.freeze({ kind: 'inventory-aim' as const, componentId: componentIds[0], context: context() })
        : null, 'control');
}

/** How an inventory row shows its selection. */
export interface RecordSheetInventorySelection {
    readonly selected: boolean;
    readonly range?: 'short' | 'medium' | 'long' | 'extreme';
    readonly outOfRange?: boolean;
    readonly targetColor?: string;
    readonly targetNumberText?: string;
    readonly hitModifierText?: string;
    /** Damage or another impairment worsened the hit modifier; its badge turns red as in the tactical weapons panel. */
    readonly hitModifierWeakened?: boolean;
    /** Every weapon of the row fired this turn (`EquipmentPanelWeapon.firedThisTurn`). */
    readonly fired?: true;
    /**
     * The row's one weapon aims at a location of its target (`text` names it), or may now declare an aimed shot
     * (`aimable`: its stamp opens the target's paperdoll).
     */
    readonly aim?: Readonly<{ text: string; aimed: boolean; aimable: boolean }>;
}

export const NO_INVENTORY_SELECTION: RecordSheetInventorySelection = Object.freeze({ selected: false });

/** Whether a sheet shows the turn's selections: a live one does, a printed one never. */
function inPlay(source: RecordSheetInventorySource | null): source is RecordSheetInventorySource {
    return source !== null && source.printed !== true;
}

export function projectRecordSheetPhysicalSelection(
    row: MekPhysicalAttackRow,
    source: RecordSheetInventorySource | null,
): RecordSheetInventorySelection {
    const selection = inPlay(source) ? row.selection : undefined;
    const target = selection?.kind === 'target'
        ? source?.panel.targets.find(candidate => candidate.targetId === selection.targetId)
        : undefined;
    const presentation = target && source?.attack
        ? projectPhysicalTargetPresentation(
            row, projectTargetingTarget(target, source.panel.ruleset), source.attack, source.panel, source.defenderPiloting,
        )
        : null;
    const hitModifierText = row.hitModifiers.map(formatPhysicalHitModifier).join('/');
    return Object.freeze({
        selected: selection !== undefined,
        ...(target === undefined ? {} : { targetColor: target.color }),
        ...(presentation?.targetNumberText ? { targetNumberText: presentation.targetNumberText } : {}),
        ...(presentation?.issue ? { outOfRange: true } : {}),
        ...(hitModifierText === '' ? {} : { hitModifierText }),
        ...(row.hitModifierBreakdown.some(item => item.weakened === true) ? { hitModifierWeakened: true } : {}),
    });
}

/**
 * A row's weapon selection the way the tactical weapons panel computes it: target color, range band, out-of-range, the target
 * number, and the hit modifier at that target and range. A printed sheet selects nothing and shows the bare hit modifier.
 */
export function projectRecordSheetWeaponSelection(
    weapons: readonly RecordSheetPanelWeapon[],
    source: RecordSheetInventorySource | null,
): RecordSheetInventorySelection {
    if (weapons.length === 0) return NO_INVENTORY_SELECTION;
    const unavailable = weapons.every(weapon => weapon.status !== 'available');
    const selections = weapons.map(weapon => weapon.weapon.selection);
    const selection = selections[0];
    const uniform = selections.every(candidate => sameAttackerSelection(candidate, selection));
    const selected = inPlay(source) && !unavailable && selections.some(candidate => candidate !== undefined);
    const target = selected && uniform && selection?.kind === 'target'
        ? source.panel.targets.find(candidate => candidate.targetId === selection.targetId)
        : undefined;
    const runtimeTarget = target === undefined ? null : projectTargetingTarget(target, source!.panel.ruleset);
    const attack = source?.attack ?? null;
    const presentation = selected && uniform && attack !== null
        ? projectWeaponTargetPresentation(weapons[0], runtimeTarget, attack, source!.panel.ruleset)
        : null;
    const range = presentation?.rangeSelection?.range;
    const hit = equipmentWeaponToHit(weapons[0], runtimeTarget, range ?? null);
    return Object.freeze({
        selected,
        ...(range === undefined ? {} : { range }),
        ...(presentation?.outOfRange ? { outOfRange: true } : {}),
        ...(target === undefined ? {} : { targetColor: target.color }),
        ...(presentation?.targetNumberText ? { targetNumberText: presentation.targetNumberText } : {}),
        ...(unavailable || hit.modifier === 0 ? {} : {
            hitModifierText: typeof hit.modifier === 'number'
                ? formatInventoryTargetSignedModifier(hit.modifier)
                : hit.modifier,
            ...(hit.weakened ? { hitModifierWeakened: true } : {}),
        }),
        ...(inPlay(source) && weapons.every(weapon => weapon.weapon.firedThisTurn) ? { fired: true as const } : {}),
        ...inventoryAim(weapons, presentation, source),
    });
}

function inventoryAim(
    weapons: readonly RecordSheetPanelWeapon[],
    presentation: ReturnType<typeof projectWeaponTargetPresentation> | null,
    source: RecordSheetInventorySource | null,
): Pick<RecordSheetInventorySelection, 'aim'> {
    if (presentation === null || weapons.length !== 1 || presentation.outOfRange) return {};
    const aimable = presentation.aimedShotKind !== null && source?.aiming === true
        && weapons[0].weapon.selectable;
    if (presentation.aim === null && !aimable) return {};
    return { aim: Object.freeze({
        text: presentation.aim === null ? 'AIM' : getMekLocationAbbreviation(presentation.aim.location),
        aimed: presentation.aim !== null,
        aimable,
    }) };
}

/**
 * A weapon's live state as a grouped inventory's key: its status, its selection and whatever else its row `shows` in
 * play. Rows of one design then list their untouched weapons first, the selected ones by target, the disabled and the
 * destroyed.
 */
export function recordSheetInventoryStateKey(
    status: string,
    selection: RecordSheetInventorySelection,
    weapon: RecordSheetPanelWeapon | undefined,
    source: RecordSheetInventorySource | null,
    shows: unknown,
): string {
    const targeted = weapon?.weapon.selection;
    const target = targeted?.kind === 'target' && inPlay(source)
        ? source.panel.targets.findIndex(candidate => candidate.targetId === targeted.targetId)
        : -1;
    const order = status === 'destroyed' || status === 'missing' ? DESTROYED_WEAPON_STATE_ORDER
        : status !== 'available' ? 2
            : selection.selected ? 1 : 0;
    return `${order}${String(target + 1).padStart(3, '0')}${JSON.stringify([status, selection, shows])}`;
}

/** Shows a row's selection; its mode rows must already mark the selected mode, which then carries the highlight. */
export function renderRecordSheetInventorySelection(row: SVGElement, selection: RecordSheetInventorySelection): void {
    row.classList.toggle('selected', selection.selected);
    for (const band of ['short', 'medium', 'long', 'extreme'] as const) {
        row.classList.toggle(`selected-range-${band}`, selection.range === band);
    }
    row.classList.toggle('selected-target-out-of-range', selection.outOfRange === true);
    row.classList.toggle('selected-alternative-mode',
        selection.selected && row.querySelector(':scope > .alternativeMode.selected') !== null);
    if (selection.targetColor) row.style.setProperty('--inventory-control-selection-color', selection.targetColor);
    else row.style.removeProperty('--inventory-control-selection-color');
    // The target number takes the hit modifier's slot while a target is selected.
    renderInventoryBadge(row, 'targetTn', selection.targetNumberText);
    renderInventoryBadge(row, 'hitMod', selection.targetNumberText ? undefined : selection.hitModifierText);
    row.classList.toggle('weakenedHitMod', selection.hitModifierWeakened === true);
    row.classList.toggle('fired', selection.fired === true);
    renderStamp(row, 'firedStamp', selection.fired ? 'FIRED' : null, 0);
    row.classList.toggle('aiming', selection.aim !== undefined);
    row.classList.toggle('aimed', selection.aim?.aimed === true);
    row.classList.toggle('aimable', selection.aim?.aimable === true);
    renderStamp(row, 'aimStamp', selection.aim?.text ?? null, 1);
}

/**
 * A stamp laid over the right end of a row's name: an overlay, so nothing on the sheet moves, and screen only (the
 * styles show it while the row carries the stamp's class; print never does). FIRED marks a row whose weapons fired
 * this turn; the aim stamp, one place before it, names the location an aimed shot is declared at.
 */
function renderStamp(row: SVGElement, className: 'firedStamp' | 'aimStamp', label: string | null, place: number): void {
    if (label === null) return;
    let stamp = row.querySelector(`:scope > .${className}`);
    if (!stamp) {
        const button = row.querySelector(':scope > .mainButton');
        if (!button) return;
        const [x, y, width, rowHeight] = ['x', 'y', 'width', 'height'].map(name => Number(button.getAttribute(name)));
        const height = Math.min(rowHeight, 9);
        const fontSize = height * 0.62;
        const stampWidth = fontSize * 3.9;
        const left = x + width - (place + 1) * stampWidth - place * fontSize * 0.3;
        stamp = svgElement('g');
        stamp.setAttribute('class', className);
        const rect = svgElement('rect');
        for (const [name, value] of Object.entries({ x: left, y, width: stampWidth, height, rx: height / 5 })) {
            rect.setAttribute(name, String(value));
        }
        const text = svgElement('text');
        for (const [name, value] of Object.entries({
            x: left + stampWidth / 2, y: y + height / 2 + fontSize * 0.36, 'font-size': fontSize, 'font-weight': 700,
            'text-anchor': 'middle',
        })) text.setAttribute(name, String(value));
        stamp.append(rect, text);
        row.appendChild(stamp);
    }
    stamp.querySelector('text')!.textContent = label;
}

/**
 * The sheet's two fire controls, shown while anything is selected: unselect everything, and fire the selection where
 * it can be fired. The second reads FIRE where firing rolls and resolves the attacks, FIRED where it only books
 * their heat and ammunition.
 */
export function renderRecordSheetFireControls(
    svg: SVGSVGElement,
    inventory: RecordSheetInventorySource | null,
    bind: RecordSheetBind,
    context: () => UnitEditContext,
): void {
    const controls = svg.querySelector<SVGElement>('.fireControls');
    if (!controls) return;
    const panel = inPlay(inventory) ? inventory.panel : null;
    const resolves = inventory?.resolvesAttacks === true;
    const show = (element: SVGElement, shown: boolean): void => {
        if (shown) element.removeAttribute('display');
        else element.setAttribute('display', 'none');
    };
    show(controls, panel !== null && equipmentPanelHasSelections(panel));
    const clear = controls.querySelector<SVGElement>('[data-mekbay-fire-control="clear"]');
    const fire = controls.querySelector<SVGElement>('[data-mekbay-fire-control="fire"]');
    if (clear) {
        bind(clear, () => Object.freeze({ kind: 'clear-weapon-selections', context: context() }), 'control');
    }
    if (fire) {
        show(fire, panel !== null && equipmentPanelCanFire(panel, resolves));
        const label = resolves ? 'FIRE' : 'FIRED';
        fire.querySelector('text')!.textContent = label;
        fire.setAttribute('aria-label', resolves ? 'Fire the selected weapons' : 'Mark the selected weapons fired');
        bind(fire, () => Object.freeze({ kind: 'fire-selected-weapons', context: context() }), 'control');
    }
}

/**
 * The inventory heat line against the unit's live dissipation: the design's maximum heat, or the heat of the
 * selected weapons while any are selected.
 */
export function renderRecordSheetHeatProfile(
    svg: SVGSVGElement,
    dissipation: number,
    inventory: RecordSheetInventorySource | null,
): void {
    const profile = svg.querySelector<SVGElement>('#heatProfile');
    const maximum = profile?.getAttribute(HEAT_PROFILE_MAXIMUM_ATTRIBUTE) ?? null;
    if (!profile || maximum === null) return;
    const boosts = JSON.parse(profile.getAttribute(HEAT_PROFILE_BOOSTS_ATTRIBUTE) ?? '[]') as HeatDissipationBoost[];
    const selected = inPlay(inventory) ? selectedWeaponHeat(inventory.panel) : null;
    if (selected?.hasSelection) {
        const value = svgElement('tspan');
        value.setAttribute('font-weight', '700');
        value.textContent = String(selected.value);
        profile.replaceChildren('Selected Heat (Dissipation): ', value, ` (${dissipation})`);
    } else {
        profile.textContent = recordSheetHeatProfileText(maximum, dissipation, boosts);
    }
}

function renderInventoryBadge(row: SVGElement, kind: 'hitMod' | 'targetTn', value: string | undefined): void {
    const rect = row.querySelector<SVGElement>(`:scope > .${kind}-rect`);
    const text = row.querySelector<SVGElement>(`:scope > .${kind}-text`);
    rect?.setAttribute('display', value ? 'block' : 'none');
    text?.setAttribute('display', value ? 'block' : 'none');
    if (text) text.textContent = value ?? '';
}
