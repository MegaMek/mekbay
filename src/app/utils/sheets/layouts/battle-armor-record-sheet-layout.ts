// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
import { isMapsheetRange, mapsheetRangeFootnote } from '../../../models/rules/artillery-range';
import { addInventoryText, appendInventoryBadges, appendInventoryRowButtons, INVENTORY_RANGE_VALUE_WIDTH, inventoryCellLines, inventoryRangeButtons, INVENTORY_RANGE_CLASSES, inventoryRangeColumns, inventoryRangeHeadings, inventoryExtremeColumnShift, fitInventoryText, inventoryRowLineCount, inventoryRowSpan } from '../inventory-text-layout';
import {
    groupRecordSheetEquipmentRows,
    isRecordSheetInventorySupport,
    recordSheetEquipmentRanges,
    recordSheetEquipmentDamage,
    recordSheetInventoryMountName,
} from '../record-sheet-inventory-equipment';
import { recordSheetQuirksText } from '../record-sheet-quirks';
import { STANDARD_MOVEMENT_CALCULATION } from '../../../models/entity/types/move';
import { drawRecordSheetInventory, groupRecordSheetWeaponRows, type InventoryWeaponStateKey } from '../record-sheet-weapon-grouping';
import { RECORD_SHEET_FONT } from '../record-sheet-typography';

import type { BaseEntity } from '../../../models/entity/base-entity';
import type { BattleArmorEntity } from '../../../models/entity/entities/infantry/battle-armor-entity';
import { isBattleArmorEntity } from '../../../models/entity/utils/entity-type-guards';
import { BattleArmorBVCalculator } from '../../../models/entity/utils/battle-value/family-calculators';
import { adjustEntityBattleValueForSkills } from '../../../models/entity/utils/battle-value/skill-facts';
import {
    isAntiPersonnelMountEquipment,
    isBattleArmorStructuralEquipment,
    isExtendedLifeSupportEquipment,
} from '../../../models/battle-armor-equipment.model';
import { hasStealthFlag } from '../../../models/stealth-equipment.model';
import { isJumpBoosterEquipment, isJumpJetEquipment, isUmuEquipment } from '../../../models/jump-equipment.model';
import { appendRecordSheetAmmoProfile, measureRecordSheetAmmoProfile } from '../record-sheet-ammo-rendering';
import { COMPACT_FOOTER_SPACE, RECORD_SHEET_MARGIN, type RecordSheetPageProfile } from '../record-sheet-layout';
import {
    type Box,
    addFrame,
    addInfantrySkills,
    addIssuesNote,
    addReferenceShade,
    addText,
    appendBattleValue,
    compactArmorDisplayName,
    drawCheckbox,
    drawCompactPageClusterTable,
    drawElevationTracker,
    drawGeneratedFooter,
    formatMovementWithMaximum,
    formatNumber,
    formatWholeNumber,
    recordSheetAmmoProfile,
    recordSheetInventoryWeapons,
    scalePageBox,
    setAttributes,
    setCompactClusterRacks,
    setInventoryComponentIds,
    svgElement,
} from '../record-sheet-svg-rendering';
import {
    BATTLE_ARMOR_DEFAULT_ART,
    appendEmbeddedSvgDefinition,
    appendFireControlsUnderNotch,
    appendMastheadArt,
    appendEmbeddedRasterUse,
    appendRecordSheetEraIcon,
} from '../record-sheet-embedded-art';
import { SvgFrameUtil } from '../svg-frame.util';
import { CompactRecordSheetLayout, type RecordSheetLayoutRequest } from './record-sheet-layout';
import {
    canonicalReferenceContent,
} from './record-sheet-reference-table-components';

const MASTHEAD_ART_ID = 'mekbay-battle-armor-masthead-art';
/** Inventory names start where the Mek and vehicle names do (only bays print a quantity) and keep their right edge. */
const BA_NAME_RIGHT = 91.1;
const REFERENCE_X = 405;
const TRANSPORT_TABLE = { x: REFERENCE_X, y: 597.726, width: 184, height: 157.274 };
const FRAME_GAP = 10;
const UNIT_WIDTH = REFERENCE_X - RECORD_SHEET_MARGIN - FRAME_GAP;

export class BattleArmorRecordSheetLayout extends CompactRecordSheetLayout {
    public constructor() {
        super(
            'battle-armor',
            'battle-armor',
            'BATTLE ARMOR RECORD SHEET',
            page => {
                // Five units span exactly the height of the reference column on either paper size.
                const lastTable = scalePageBox(page, TRANSPORT_TABLE);
                const gap = FRAME_GAP * page.horizontalScale;
                const height = (lastTable.y + lastTable.height - page.compactContentY - 4 * gap) / 5;
                return { height, stride: height + gap };
            },
        );
    }

    public matches(entity: BaseEntity): boolean {
        return isBattleArmorEntity(entity);
    }

    protected override compactMastheadTitleLines(): readonly string[] {
        return ['BATTLE ARMOR', 'RECORD SHEET'];
    }

    protected override drawCompactMastheadIcon(
        parent: SVGGElement,
        box: Box,
    ): void {
        appendMastheadArt(parent, box, MASTHEAD_ART_ID, 'battle-armor-masthead-icon');
    }

    public override drawCompactPageSupplement(
        page: SVGSVGElement,
        profile: RecordSheetPageProfile,
        blocks: readonly SVGSVGElement[],
        nextY: number,
    ): void {
        page.setAttribute('data-mekbay-reference-family', 'battle-armor');
        const clusterTop = nextY - profile.compactGap + FRAME_GAP * profile.horizontalScale;
        drawCompactPageClusterTable(page, blocks, scalePageBox(profile, {
            x: RECORD_SHEET_MARGIN, y: RECORD_SHEET_MARGIN, width: UNIT_WIDTH, height: 180,
        }), clusterTop, profile.height - profile.margin - COMPACT_FOOTER_SPACE);
        drawBattleArmorReferenceTables(page, profile);
        const catalyst = scalePageBox(profile, { x: 541.535, y: 698.166, width: 0, height: 0 });
        drawGeneratedFooter(page, profile, {
            catalystX: catalyst.x,
            catalystY: catalyst.y,
            catalystScale: 0.898 * profile.horizontalScale,
        });
    }

    protected async drawCompact(svg: SVGSVGElement, entity: BaseEntity, request: RecordSheetLayoutRequest): Promise<void> {
        if (!isBattleArmorEntity(entity)) throw new Error('Battle Armor layout requires a Battle Armor entity');
        await appendEmbeddedSvgDefinition(svg, '/images/record-sheet-art/battle-armor.svg', MASTHEAD_ART_ID);
        setCompactClusterRacks(svg, battleArmorClusterRacks(entity));
        const frameBox = { x: 0, y: 0, width: UNIT_WIDTH * request.page.horizontalScale, height: request.profile.height };
        const sx = frameBox.width / 384;
        const sy = frameBox.height / 136.2;
        const fontScale = sx;
        const x = (value: number): number => value * sx;
        const y = (value: number): number => value * sy;
        const font = (value: number): number => value * fontScale;
        const formation = ({ 1: 'SUIT', 3: 'UN', 5: 'POINT', 6: 'LEVEL I' } as Record<number, string>)[entity.trooperCount()] ?? 'SQUAD';
        svg.setAttribute('data-mekbay-numbered-title-prefix', `BATTLE ARMOR: ${formation} `);
        const frameOptions = { bottomLeftNotchWidth: x(145), cornerAngleDegrees: { topRight: 45, bottomLeft: 45 } };
        const group = addFrame(svg, `BATTLE ARMOR: ${formation} 1`, frameBox, frameOptions);
        group.classList.add('compact-battle-armor-frame');

    addText(group, 'Type:', x(3.97), y(27.8), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    const type = addText(group, entity.displayName(), x(22.3), y(27.8), {
        size: font(RECORD_SHEET_FONT.inventory), weight: 700, maxWidth: x(162),
    });
    type.id = 'type';
    type.setAttribute('data-mekbay-field', 'display-name');
    const gunneryLabel = addText(group, 'Gunnery Skill:', x(6.966), y(37.966), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    const antiMekLabel = addText(group, "Anti-'Mech Skill:", x(99.466), y(37.966), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    addInfantrySkills(group, entity, gunneryLabel, antiMekLabel, fontScale);
    addText(group, 'Ground MP:', x(6.966), y(45.966), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    // A DWP slows the suit until it is dropped: the full Ground MP follows in brackets (TO:AUE p. 99)
    const unburdenedWalk = entity.computeWalkMP({ ...STANDARD_MOVEMENT_CALCULATION, ignoreDWP: true, ignoreBurden: true });
    const walk = addText(group, formatMovementWithMaximum(entity.walkMP(), unburdenedWalk), x(45.03), y(45.966),
        { size: font(RECORD_SHEET_FONT.inventory) });
    walk.id = 'mpWalk';
    walk.setAttribute('data-mekbay-walk-maximum', String(unburdenedWalk));
    group.setAttribute('data-mekbay-movement-badge-scale', formatNumber(fontScale));
    const secondaryMovement = compactBattleArmorSecondaryMovement(entity);
    // The runtime "Stationary" mode follows the movement columns, clear of their modifier badges.
    addText(group, '', x(150), y(45.966), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 }).id = 'movementPointsLabel';
    if (secondaryMovement !== undefined) {
        addText(group, secondaryMovement.label, x(99.466), y(45.966), {
            size: font(RECORD_SHEET_FONT.inventory), weight: 700,
        });
        const jump = addText(group, String(secondaryMovement.value), x(132.313), y(45.966), {
            size: font(RECORD_SHEET_FONT.inventory),
        });
        jump.id = 'mpJump';
    }
    // VTOL battle armor moves as a VTOL (TechManual, Install Motive Systems). Its Elevation box sits on the
    // movement row between the skill columns, clear of the secondary movement's modifier badge.
    drawElevationTracker(group, entity, x(75.5), y(30), { width: x(24), height: y(18) });

    // The small battle armor inventory always counts identical rows, as MegaMekLab prints it
    drawRecordSheetInventory(group, true, (parent, stateKey) =>
        drawCompactBattleArmorInventory(parent, entity, { x, y, font }, stateKey, request));
    drawCompactBattleArmorTroopers(svg, group, entity, { x, y, font }, frameBox);

    const flags: readonly [string, boolean, number, number][] = [
        ['Mechanized:', entity.mechanizedCapable(), 6.966, 46.563],
        ['Swarm:', entity.swarmAttackCapable(), 71.716, 97.239],
        ['Leg:', entity.legAttackCapable(), 123.516, 138.694],
        ['AP:', entity.equipment().some(mount => isAntiPersonnelMountEquipment(mount.equipment)), 162.366, 175.586],
    ];
    flags.forEach(([label, checked, labelX, checkboxX]) => {
        addText(group, label, x(labelX), y(115.952), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
        const capability = svgElement('g');
        capability.setAttribute('class', 'battle-armor-capability');
        capability.setAttribute('data-capability', label.slice(0, -1).toLowerCase());
        drawCheckbox(capability, x(checkboxX), y(109.552), x(8), checked);
        group.appendChild(capability);
    });
    addText(group, 'Armor:', x(158.966), y(129.166), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    addText(group, compactArmorDisplayName(entity.uniformArmor()?.armor.name, 'Standard'), x(182.752), y(129.166), {
        size: font(RECORD_SHEET_FONT.inventory), maxWidth: x(68),
    });
    addText(group, 'Role:', x(255), y(129.166), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    addText(group, entity.role() || '—', x(272.5), y(129.166), { size: font(RECORD_SHEET_FONT.inventory), maxWidth: x(55) });
    appendBattleValue(group, adjustEntityBattleValueForSkills(entity, entity.battleValue(request.ruleset), 4, 5), {
        x: x(332.966), valueX: x(346.209), y: y(129.166), size: font(RECORD_SHEET_FONT.inventory), maxWidth: x(31),
    }, `/${formatWholeNumber(new BattleArmorBVCalculator(entity).singleTrooperBattleValue())}`);
    // The block's footer row is full, so the note takes the notch under the frame's lower left.
    addIssuesNote(group, entity, x(140), y(133.5), font(5.7));
    // So do the fire controls, which cover the note while they show.
    appendFireControlsUnderNotch(group, SvgFrameUtil.bottomTab(frameBox.width, frameBox.height, frameOptions), fontScale);
        await appendRecordSheetEraIcon(svg, group, entity.year(), {
            x: x(165.966), y: y(11.752), width: x(20), height: y(20),
        });
    }
}

function compactBattleArmorSecondaryMovement(
    entity: BattleArmorEntity,
): Readonly<{ label: string; value: number }> | undefined {
    switch (entity.motiveType()) {
        case 'Jump': return { label: 'Jump MP:', value: entity.jumpMP() };
        case 'VTOL': return { label: 'VTOL MP:', value: entity.jumpMP() };
        case 'UMU': return { label: 'UW MP:', value: entity.umuMP() };
        default: return undefined;
    }
}

function battleArmorClusterRacks(entity: BattleArmorEntity): readonly number[] {
    const troopers = Math.max(1, entity.trooperCount());
    const racks = new Set<number>();
    for (let count = 2; count <= troopers; count++) racks.add(count);
    for (const mount of entity.rangedWeapons()) {
        const rackSize = Math.max(0, mount.equipment.rackSize);
        if (rackSize < 2) continue;
        for (let count = 1; count <= troopers; count++) {
            racks.add(Math.min(40, rackSize * count));
        }
    }
    return [...racks].sort((left, right) => left - right);
}

function drawBattleArmorReferenceTables(page: SVGSVGElement, profile: RecordSheetPageProfile): void {
    const legs = scalePageBox(profile, { x: REFERENCE_X, y: 74.357, width: 184, height: 81.524 });
    // A4's masthead has its own height. Align both columns to its lower edge.
    drawBattleArmorLegAttacks(page, {
        ...legs, y: profile.compactContentY, height: legs.y + legs.height - profile.compactContentY,
    });
    drawBattleArmorSwarmAttacks(page, scalePageBox(profile, {
        x: REFERENCE_X, y: 163.881, width: 184, height: 67.751,
    }));
    drawBattleArmorSwarmModifiers(page, scalePageBox(profile, {
        x: REFERENCE_X, y: 239.631, width: 184, height: 198.593,
    }));
    drawBattleArmorHitLocations(page, scalePageBox(profile, {
        x: REFERENCE_X, y: 446.224, width: 184, height: 143.501,
    }));
    drawBattleArmorTransportPositions(page, scalePageBox(profile, TRANSPORT_TABLE));
}

function drawBattleArmorLegAttacks(svg: SVGSVGElement, box: Box): void {
    const content = battleArmorReferenceContent(svg, 'LEG ATTACKS TABLE', box, 81.524);
    addReferenceShade(content, 4, 38.5, 175, 9);
    addReferenceShade(content, 4, 56.5, 175, 9);
    addBaText(content, 'BATTLE ARMOR', 54.3, 27.075, true);
    addBaText(content, 'BASE TO-HIT', 135.75, 27.075, true);
    addBaText(content, 'TROOPERS ACTIVE', 54.3, 36.15, true);
    addBaText(content, 'MODIFIER', 135.75, 36.15, true);
    const rows: readonly [string, string][] = [['4-6', '0'], ['3', '+2'], ['2', '+5'], ['1', '+7']];
    rows.forEach(([troopers, modifier], index) => {
        const y = 45.225 + index * 9.075;
        addBaText(content, troopers, 54.3, y, true);
        addBaText(content, modifier, 135.75, y);
    });
}

function drawBattleArmorSwarmAttacks(svg: SVGSVGElement, box: Box): void {
    const content = battleArmorReferenceContent(svg, 'SWARM ATTACKS TABLE', box, 67.751);
    addBaText(content, 'BATTLE ARMOR', 54.3, 27.95, true);
    addBaText(content, 'BASE TO-HIT', 135.75, 27.95, true);
    addBaText(content, 'TROOPERS ACTIVE', 54.3, 37.9, true);
    addBaText(content, 'MODIFIER', 135.75, 37.9, true);
    [['4-6', '+2'], ['1-3', '+5']].forEach(([troopers, modifier], index) => {
        const y = 47.85 + index * 9.95;
        addBaText(content, troopers, 54.3, y, true);
        addBaText(content, modifier, 135.75, y);
    });
}

function drawBattleArmorSwarmModifiers(svg: SVGSVGElement, box: Box): void {
    const content = battleArmorReferenceContent(svg, 'SWARM ATTACK MODIFIERS TABLE', box, 198.593);
    for (const y of [58.5, 77.5, 96.5]) addReferenceShade(content, 4, y, 175, 9.5);
    addBaText(content, 'ATTACKING ENEMY', 36.2, 27.505, true);
    addBaText(content, 'FRIENDLY MECHANIZED BATTLE', 124.89, 27.505, true);
    addBaText(content, 'BATTLE ARMOR', 36.2, 37.01, true);
    addBaText(content, 'ARMOR TROOPERS ACTIVE', 124.89, 37.01, true);
    addBaText(content, 'TROOPERS ACTIVE', 36.2, 46.515, true);
    const columnXs = [79.64, 97.74, 115.84, 133.94, 152.04, 170.14];
    columnXs.forEach((x, index) => addBaText(content, String(index + 1), x, 46.515, true));
    const values: readonly (readonly string[])[] = [
        ['+0', '+0', '+0', '+0', '+1', '+2'],
        ['+0', '+0', '+0', '+1', '+2', '+3'],
        ['+0', '+0', '+1', '+2', '+3', '+4'],
        ['+0', '+1', '+2', '+3', '+4', '+5'],
        ['+1', '+2', '+3', '+4', '+5', '+6'],
        ['+2', '+3', '+4', '+5', '+6', '+7'],
    ];
    values.forEach((row, rowIndex) => {
        const y = 56.02 + rowIndex * 9.505;
        addBaText(content, String(6 - rowIndex), 36.2, y, true);
        row.forEach((value, columnIndex) => addBaText(content, value, columnXs[columnIndex], y));
    });
    addBaText(content, 'BATTLE ARMOR EQUIPMENT', 7.24, 122.554, true, 'start');
    addBaText(content, 'Claws with magnets', 7.24, 132.059, false, 'start');
    addBaText(content, '-1', 133.94, 132.059);
    addBaText(content, 'SITUATION*', 7.24, 151.068, true, 'start');
    const situations: readonly [string, string][] = [
        ["'Mech prone", '-2'],
        ["'Mech or vehicle immobile", '-4'],
        ['Vehicle', '-2'],
    ];
    situations.forEach(([label, modifier], index) => {
        const y = 160.573 + index * 9.505;
        addBaText(content, label, 7.24, y, true, 'start');
        addBaText(content, modifier, 133.94, y);
    });
    addBaText(content, '*Modifiers are cumulative', 7.24, 189.088, false, 'start');
}

function drawBattleArmorHitLocations(svg: SVGSVGElement, box: Box): void {
    const content = battleArmorReferenceContent(svg, 'SWARM ATTACKS HIT LOCATION TABLE', box, 143.501);
    for (const y of [47, 65, 83, 101, 119]) addReferenceShade(content, 4, y, 175, 9);
    addBaText(content, '2D6', 14.48, 26.964, true);
    addBaText(content, 'BIPEDAL/TRIPOD', 72.4, 26.964, true);
    addBaText(content, 'QUAD', 144.8, 26.964, true);
    addBaText(content, 'ROLL', 14.48, 35.929, true);
    addBaText(content, 'LOCATION', 72.4, 35.929, true);
    addBaText(content, 'LOCATION', 144.8, 35.929, true);
    const rows: readonly [string, string, string][] = [
        ['2', 'Head', 'Head'],
        ['3', 'Rear Center Torso', 'Front Right Torso'],
        ['4', 'Rear Right Torso', 'Rear Center Torso'],
        ['5', 'Front Right Torso', 'Rear Right Torso'],
        ['6', 'Right Arm', 'Front Right Torso'],
        ['7', 'Front Center Torso', 'Front Center Torso'],
        ['8', 'Left Arm', 'Front Left Torso'],
        ['9', 'Front Left Torso', 'Rear Left Torso'],
        ['10', 'Rear Left Torso', 'Rear Center Torso'],
        ['11', 'Rear Center Torso', 'Front Left Torso'],
        ['12', 'Head', 'Head'],
    ];
    rows.forEach(([roll, biped, quad], index) => {
        const y = 44.893 + index * 8.964;
        addBaText(content, roll, 14.48, y, true);
        addBaText(content, biped, 72.4, y);
        addBaText(content, quad, 144.8, y);
    });
}

function drawBattleArmorTransportPositions(svg: SVGSVGElement, box: Box): void {
    const content = battleArmorReferenceContent(svg, 'TRANSPORT POSITIONS TABLE', box, 157.274);
    for (const y of [40.274, 54.274, 68.274]) addReferenceShade(content, 4, y, 175, 7);
    for (const y of [102.774, 116.774, 130.774]) addReferenceShade(content, 4, y, 120, 7);
    addBaText(content, 'TROOPER', 21.72, 24.964, true);
    addBaText(content, "'MECH", 81.45, 24.964, true);
    addBaText(content, 'VEHICLE', 155.66, 24.964, true);
    addBaText(content, 'NUMBER', 21.72, 31.927, true);
    addBaText(content, 'LOCATION', 81.45, 31.927, true);
    addBaText(content, 'LOCATION', 155.66, 31.927, true);
    const mekLocations: readonly [string, string][] = [
        ['Right Torso', 'Right Side'], ['Left Torso', 'Right Side'],
        ['Right Torso (rear)', 'Left Side'], ['Left Torso (rear)', 'Left Side'],
        ['Center Torso (rear)', 'Rear'], ['Center Torso', 'Rear'],
    ];
    mekLocations.forEach(([mek, vehicle], index) => {
        const y = 38.891 + index * 6.964;
        addBaText(content, String(index + 1), 21.72, y, true);
        addBaText(content, mek, 81.45, y);
        addBaText(content, vehicle, 155.66, y);
    });
    addBaText(content, 'TROOPER', 21.72, 87.637, true);
    addBaText(content, 'LARGE SUPPORT', 81.45, 87.637, true);
    addBaText(content, 'NUMBER', 21.72, 94.601, true);
    addBaText(content, 'VEHICLE LOCATION*', 81.45, 94.601, true);
    const supportLocations = [
        'Right Side (Unit 1/Unit 2)', 'Right Side (Unit 1/Unit 2)',
        'Left Side (Unit 1/Unit 2)', 'Left Side (Unit 1/Unit 2)',
        'Rear (Unit 1/Unit 2)', 'Rear (Unit 1/Unit 2)',
    ];
    supportLocations.forEach((location, index) => {
        const y = 101.565 + index * 6.964;
        addBaText(content, String(index + 1), 21.72, y, true);
        addBaText(content, location, 81.45, y);
    });
    addBaText(content, '*Unit 1 and Unit 2 represent two battle armor units.', 7.24, 150.311, false, 'start');
}

function battleArmorReferenceContent(
    svg: SVGSVGElement,
    title: string,
    box: Box,
    canonicalHeight: number,
): SVGGElement {
    const group = addFrame(svg, title, box, { fullWidthHeader: true });
    return canonicalReferenceContent(group, box, 184, canonicalHeight);
}

function addBaText(
    parent: SVGGElement,
    value: string,
    x: number,
    y: number,
    weight = false,
    anchor: 'start' | 'middle' = 'middle',
): void {
    addText(parent, value, x, y, { size: 6.2, weight: weight ? 700 : undefined, anchor });
}

function drawCompactBattleArmorInventory(
    group: SVGGElement,
    entity: BattleArmorEntity,
    scale: {
        readonly x: (value: number) => number;
        readonly y: (value: number) => number;
        readonly font: (value: number) => number;
    },
    stateKey: InventoryWeaponStateKey | null,
    request: RecordSheetLayoutRequest,
): void {
    const { x, y, font } = scale;
    const rawWeapons = recordSheetInventoryWeapons(entity);
    const weaponComponentIds = new Set(rawWeapons.flatMap(row => row.componentIds));
    const antiPersonnelWeaponIds = new Set<string>(entity.equipment()
        .filter(mount => mount.isAPM)
        .map(mount => mount.mountId));
    const weapons = rawWeapons.filter(row => row.componentIds.every(id => !antiPersonnelWeaponIds.has(id)));
    const armorName = (entity.uniformArmor()?.armor.name ?? '').toLowerCase();
    const miscRows: { name: string; damage: string; ranges: readonly string[]; componentIds: readonly string[] }[] = [];
    entity.equipment().forEach(mount => {
        const equipment = mount.equipment;
        if (weaponComponentIds.has(mount.mountId) || mount.getAmmoShots() !== undefined) return;
        if ((armorName && mount.displayName().toLowerCase().includes(armorName))
            || equipment?.type === 'armor'
            || hasStealthFlag(equipment)
            // Movement systems print as MP
            || isJumpJetEquipment(equipment)
            || isJumpBoosterEquipment(equipment)
            || isUmuEquipment(equipment)
            || mount.isAPM
            || isRecordSheetInventorySupport(equipment)
            || isBattleArmorStructuralEquipment(equipment)) return;
        miscRows.push({
            name: recordSheetInventoryMountName(entity, mount),
            damage: recordSheetEquipmentDamage(mount),
            ranges: recordSheetEquipmentRanges(equipment),
            componentIds: [mount.mountId],
        });
    });

    const weaponRows = weapons.map(row => ({ ...row, quantity: 1 }));
    const rows = [
        ...(stateKey === null ? weaponRows : groupRecordSheetWeaponRows(weaponRows, stateKey)),
        ...groupRecordSheetEquipmentRows(miscRows, row => row.name).map(row => ({
            ...row,
            // Beside counted weapons, equipment prints its count only when it stands for several.
            quantity: stateKey !== null && row.quantity === 1 ? undefined : row.quantity,
            location: '',
            heat: '',
            minimumRange: '—',
            alternativeModes: Object.freeze([]),
        })),
    ];
    // The quantity column appears only when weapons or equipment are grouped; names otherwise start where the Mek and vehicle names do.
    const showQuantity = stateKey !== null || rows.some(row => (row.quantity ?? 1) > 1);
    const nameX = showQuantity ? 12.1 : 8.41;
    const columns = inventoryRangeColumns(3.966, 186.54, request.extremeRange === true);
    // An Ext column takes its room from the names: damage moves left by it and keeps its width.
    const shift = inventoryExtremeColumnShift(columns);
    const damageX = 94 - shift;
    const nameWidth = BA_NAME_RIGHT - shift - nameX;
    const ammo = recordSheetAmmoProfile(entity);
    // MegaMekLab's notes, then quirks, follow the ammo line
    const footer = [
        { text: battleArmorNotes(entity), italic: false },
        { text: recordSheetQuirksText(entity, request.showQuirks), italic: true },
        { text: rows.some(row => isMapsheetRange(row.ranges[2])) ? mapsheetRangeFootnote(request.ruleset) : '',
            italic: false, class: 'mapsheetRangeFootnote' },
    ].filter(line => line.text.length > 0);
    const footerLines = (size: number) => footer.map(line => inventoryCellLines(line.text, x(178), font(size)));
    const damageWidth = 31;
    const rowLines = (row: { name: string; damage: string; minimumRange: string; ranges: readonly string[] }, size: number) =>
        inventoryRowLineCount([[row.name, x(nameWidth)], [row.damage, x(damageWidth)], [row.minimumRange, x(INVENTORY_RANGE_VALUE_WIDTH)],
            ...row.ranges.map(value => [value, x(INVENTORY_RANGE_VALUE_WIDTH)] as const)], font(size));
    const firstBaseline = 66.666;
    const ammoProfile = { width: x(178), fontSize: font(RECORD_SHEET_FONT.inventory) };
    // The fit always leaves the ammo profile one row; a longer one grows upward, so the rows give up one for each more line
    const ammoLines = measureRecordSheetAmmoProfile(ammo, ammoProfile).lines.length;
    const metrics = fitInventoryText(105.2 - firstBaseline, fontSize => ({
        lineCount: rows.reduce((sum, row) => sum + rowLines(row, fontSize)
            + row.alternativeModes.reduce((count, mode) => count + rowLines(mode, fontSize), 0), 0)
            + footerLines(fontSize).flat().length + Math.max(0, ammoLines - 1),
        badgeRows: rows.map(row => rowLines(row, fontSize)), content: undefined }));
    const lineStep = metrics.lineStep;
    const rowFont = metrics.fontSize;
    const addCell = (parent: SVGElement, value: string, x: number, yPos: number, options: Parameters<typeof addText>[4] = {}) =>
        addInventoryText(parent, value, x, yPos, { ...options, lineHeight: y(lineStep) });

    if (showQuantity) {
        addText(group, '#', x(7.55), y(56.766), { size: font(RECORD_SHEET_FONT.inventory), weight: 700, anchor: 'middle' });
    }
    addText(group, 'Type', x(nameX), y(56.766), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    addText(group, 'Dmg', x(damageX), y(56.766), { size: font(RECORD_SHEET_FONT.inventory), weight: 700 });
    inventoryRangeHeadings(columns).forEach(([label, position]) => addText(group, label, x(position), y(56.766), {
        size: font(RECORD_SHEET_FONT.inventory), weight: 700, anchor: 'middle',
    }));

    const inventory = svgElement('g');
    group.appendChild(inventory);
    let displayLine = 0;
    rows.forEach((row, index) => {
        const baselineValue = firstBaseline + displayLine * lineStep;
        const damageLines = [row.damage];
        const lineCount = rowLines(row, rowFont);
        const entry = svgElement('g');
        entry.setAttribute('class', 'inventoryEntry');
        entry.setAttribute('id', `generated-ba-inventory-row@${index}`);
        setInventoryComponentIds(entry, row.componentIds);
        const baseline = y(baselineValue);
        // Compact blocks compress vertically; badges take the smaller scale so they fit their rows.
        const badgeScale = Math.min(font(1), y(1));
        const buttons = inventoryRangeButtons(columns, x);
        appendInventoryRowButtons(entry, baseline, badgeScale, y(lineStep), lineCount, buttons.band, buttons.ranges);
        appendInventoryBadges(entry, baseline, badgeScale, y(lineStep));
        if (showQuantity && row.quantity !== undefined) {
            addCell(entry, String(row.quantity), x(7.55), baseline, {
                class: 'quantity', size: font(rowFont), anchor: 'middle',
            });
        }
        addCell(entry, row.name, x(nameX), baseline, {
            class: 'name', size: font(rowFont), maxWidth: x(nameWidth),
        });
        const damage = svgElement('g');
        damage.setAttribute('class', 'damage');
        damageLines.forEach((value, damageIndex) => addCell(damage, value, x(damageX),
            y(baselineValue + damageIndex * lineStep), {
            size: font(rowFont), maxWidth: x(damageWidth),
        }));
        entry.appendChild(damage);
        const rangeValues = [row.minimumRange, ...row.ranges];
        columns.ranges.forEach((position, rangeIndex) => addCell(entry, rangeValues[rangeIndex] ?? '', x(position), baseline, {
            class: INVENTORY_RANGE_CLASSES[rangeIndex], size: font(rowFont), anchor: 'middle', maxWidth: x(INVENTORY_RANGE_VALUE_WIDTH),
        }));

        let modeLine = displayLine + inventoryRowSpan(lineCount, lineStep, metrics.badgeHeight);
        row.alternativeModes.forEach(mode => {
            const modeDamageLines = [mode.damage];
            const modeLineCount = rowLines(mode, rowFont);
            const modeBaselineValue = firstBaseline + modeLine * lineStep;
            const alternative = svgElement('g');
            alternative.setAttribute('class', 'alternativeMode');
            alternative.setAttribute('data-mekbay-mode', mode.name);
            appendInventoryRowButtons(alternative, y(modeBaselineValue), badgeScale, y(lineStep), modeLineCount,
                buttons.band, buttons.ranges, 'alternativeModeButton');
            addCell(alternative, mode.name, x(12.1), y(modeBaselineValue), {
                class: 'name', size: font(rowFont), maxWidth: x(79 - shift),
            });
            modeDamageLines.forEach((value, damageIndex) => addCell(alternative, value, x(damageX),
                y(modeBaselineValue + damageIndex * lineStep), { size: font(rowFont), maxWidth: x(damageWidth) }));
            const modeValues = [mode.minimumRange, ...mode.ranges];
            columns.ranges.forEach((position, rangeIndex) => addCell(alternative, modeValues[rangeIndex] ?? '',
                x(position), y(modeBaselineValue), {
                    class: INVENTORY_RANGE_CLASSES[rangeIndex], size: font(rowFont), anchor: 'middle',
                    maxWidth: x(INVENTORY_RANGE_VALUE_WIDTH),
                }));
            entry.appendChild(alternative);
            modeLine += modeLineCount;
        });
        inventory.appendChild(entry);
        displayLine = modeLine;
    });
    const footerTexts = footerLines(rowFont);
    const footerCount = footerTexts.flat().length;
    appendRecordSheetAmmoProfile(group, ammo, {
        ...ammoProfile, x: x(7.55), y: y(104.783 - footerCount * lineStep), lineHeight: y(lineStep),
    });
    footerTexts.flatMap((lines, index) => lines.map(line => ({ line, ...footer[index] })))
        .forEach(({ line, italic, class: className }, index) => {
            const text = addText(group, line, x(7.55), y(104.783 - (footerCount - 1 - index) * lineStep), {
                size: font(rowFont), class: className,
            });
            if (italic) text.setAttribute('font-style', 'italic');
        });
}

/**
 * MegaMekLab's battle armor notes: what the suit must drop before it can jump, move at full speed or attack 'Mechs,
 * and whether it is sealed.
 */
function battleArmorNotes(entity: BattleArmorEntity): string {
    const unburdenedJump = entity.computeJumpMP({ ...STANDARD_MOVEMENT_CALCULATION, ignoreDWP: true, ignoreBurden: true }) > 0;
    const notes: string[] = [];
    // Inner Sphere suits can't jump or make anti-'Mech attacks until they drop body-mounted missiles (TW pp. 214, 220)
    if (entity.isBurdened() && (unburdenedJump || entity.legAttackCapable() || entity.swarmAttackCapable())) {
        notes.push('Must detach missiles before jumping or swarm/leg attacks.');
    }
    // A DWP blocks jumping and slows the suit until it is dropped (TO:AUE p. 99)
    if (entity.equipment().some(mount => mount.isDWP)) {
        notes.push(unburdenedJump
            ? 'Must detach DWP before jumping or moving full ground speed.'
            : 'Must detach DWP before moving full ground speed.');
    }
    // An exoskeleton is sealed only by extended life support (TM p. 255)
    if (entity.isExoskeleton() && !entity.equipment().some(mount => isExtendedLifeSupportEquipment(mount.equipment))) {
        notes.push('Unsealed Exoskeleton.');
    }
    return notes.join(' ');
}

function drawCompactBattleArmorTroopers(
    svg: SVGSVGElement,
    group: SVGGElement,
    entity: BattleArmorEntity,
    scale: {
        readonly x: (value: number) => number;
        readonly y: (value: number) => number;
        readonly font: (value: number) => number;
    },
    _box: Box,
): void {
    const { x, y } = scale;
    const sx = x(1);
    const sy = y(1);
    entity.damageLocations().forEach((location, index) => {
        const rowY = 13.752 + index * 18.367;
        const row = svgElement('g');
        row.setAttribute('class', 'battle-armor-trooper');
        row.setAttribute(
            'transform',
            `translate(${formatNumber(x(188.966))} ${formatNumber(y(rowY))}) scale(${formatNumber(Math.min(sx, sy))})`,
        );
        const locationCode = location.sheetCode ?? location.code;
        // This trooper-specific outline has a taller badge around the number and
        // suit artwork, with shoulders above and below the narrower armor track.
        const outline = svgElement('path');
        setAttributes(outline, {
            d: 'M 0 2.4 l 2.25 -2.4 h 20 l 2.25 2.4 h 161.25 l 2.25 2.4 v 6.767 l -2.25 2.4 h -161.25 l -2.25 2.4 h -20 l -2.25 -2.4 Z',
            fill: '#fff', stroke: '#000', 'stroke-width': 0.966,
            class: 'unitLocation armor',
        });
        outline.setAttribute('data-loc', locationCode);
        row.appendChild(outline);
        addText(row, String(index + 1), 9, 11.457, {
            size: 10.6, weight: 700, anchor: 'end',
        });
        appendEmbeddedRasterUse(
            svg,
            row,
            BATTLE_ARMOR_DEFAULT_ART,
            { x: 10, y: 1, width: 12, height: 14.367 },
            'battle-armor-suit-glyph',
        );

        // PrintBattleArmor reserves nineteen cells: one grey trooper-status pip
        // followed by up to eighteen armor pips.
        const pipCount = Math.max(0, Math.floor(location.armor.front)) + 1;
        const cellSize = 161 / 19;
        const radius = cellSize * 0.36;
        for (let pipIndex = 0; pipIndex < pipCount; pipIndex++) {
            const pip = svgElement('circle');
            setAttributes(pip, {
                cx: 24 + cellSize * pipIndex + radius,
                cy: 8,
                r: radius,
                fill: pipIndex === 0 ? '#3f3f3f' : '#fff',
                stroke: '#000',
                'stroke-width': 0.9,
                class: pipIndex === 0 ? 'pip armor trooperStatusPip' : 'pip armor',
            });
            pip.setAttribute('data-loc', locationCode);
            row.appendChild(pip);
        }
        group.appendChild(row);
    });
}
