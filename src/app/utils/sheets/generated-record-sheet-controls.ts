// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { mekConversionModes, type MekConversionMode } from '../../models/mek-conversion-mode';
import { measureSvgTextCanvas } from '../svg-text.util';
import { resolveCenterPanelTables } from '../record-sheet-center-panel.util';
import type { BaseEntity } from '../../models/entity/base-entity';
import {
  isAeroEntity,
  isMekEntity,
  isProtoMekEntity,
  isVehicleEntity,
} from '../../models/entity/utils/entity-type-guards';
import { isDroneOperatingSystemEquipment } from '../../models/drone-operating-system.model';
import { mekUnitConditionControls } from '../../models/mek-record-sheet-controls';
import type { CBTRuleset } from '../../models/cbt-ruleset.model';
import type { UnitConditionKey } from '../../models/unit-condition.model';
import { gameRulesFor } from '../../models/rules/game-rules';
import {
  NARC_CONDITION_COLOR,
  UNIT_CONDITION_DEFINITIONS,
  unitConditionControls,
  type UnitConditionControl,
} from '../../models/unit-status-presentation';
import {
  addText,
  condenseDataPanelCaption,
  CREW_STATE_MENU_SPACE,
  readViewBox,
  setAttributes,
  svgElement,
  transparentRect,
} from './record-sheet-svg-rendering';
import { applyRecordSheetPipMaterials } from './record-sheet-pip-materials';
import { appendRecordSheetBadge, recordSheetBadgeSize } from './inventory-text-layout';
import { appendFireControlTabs } from './record-sheet-embedded-art';
import { INVENTORY_BADGE, RECORD_SHEET_CAP_HEIGHT, RECORD_SHEET_FONT } from './record-sheet-typography';
import type { MotiveModes } from '../../models/motiveModes.model';
import { nonMekMotiveType } from '../../models/runtime/non-mek-airborne-state';

export interface GeneratedRecordSheetControlOptions {
  readonly ruleset: CBTRuleset;
  readonly fluffImageUrl?: string | null;
}

const CREW_STATE_MENU_SIZE = CREW_STATE_MENU_SPACE - 2;
const UNIT_CONDITION_BANNER_FADE_WIDTH = 48;
const UNIT_CONDITION_BANNER_FADE_STRIPE_GAP = 6;
let unitConditionBannerFadeMaskSequence = 0;

/**
 * Emits application interaction/presentation markup as part of SVG generation.
 * This is the sole record-sheet control contract; the generated sheet owns it natively.
 */
export function renderGeneratedRecordSheetControls(
  svg: SVGSVGElement,
  entity: BaseEntity,
  options: GeneratedRecordSheetControlOptions,
): void {
  appendUnitConditionPresentation(svg, generatedUnitConditionControls(entity, options.ruleset));
  appendTopBorderFireControls(svg);
  appendMovementPresentation(svg, entity);
  appendCrewStateMenuIndicators(svg, entity);
  appendCrewVacancyPresentation(svg);
  applyRecordSheetPipMaterials(svg, entity);
  appendPipHitAreas(svg);
  appendGeneratedFluffImage(svg, entity, options.fluffImageUrl);
}

export function generatedUnitConditionControls(
  entity: BaseEntity,
  ruleset: CBTRuleset,
): readonly UnitConditionControl[] {
  if (isMekEntity(entity)) return mekUnitConditionControls(ruleset);
  if (!isVehicleEntity(entity) && !isProtoMekEntity(entity) && !isAeroEntity(entity)) return [];

  const drone = entity.equipment().some((mount) => isDroneOperatingSystemEquipment(mount.equipment));
  const keys: UnitConditionKey[] = ['swarmed', 'tagged', 'ecm-shielded'];
  if (gameRulesFor(ruleset).supportsSkidding) keys.push('skidding');
  keys.push('jammed');
  if (drone) keys.push('disconnected');
  return unitConditionControls(keys);
}

function appendUnitConditionPresentation(svg: SVGSVGElement, controls: readonly UnitConditionControl[]): void {
  appendConditionButtons(svg, controls);
  appendConditionBanners(svg);
}

/**
 * A sheet with weapon rows but no fire controls beside its data panel's notch takes them on that panel's top border:
 * at its right end, or left of the condition buttons where those stand there.
 */
function appendTopBorderFireControls(svg: SVGSVGElement): void {
  if (svg.querySelector('.fireControls') || !svg.querySelector('.inventoryEntry')) return;
  const panel = svg.getElementById('type')?.closest<SVGGElement>('[data-mekbay-frame-width]') ?? null;
  if (!panel) return;
  const height = 12, width = 62;
  // A frame whose top-right corner is taken (a diagram's title) names where the controls end instead.
  let end = Number(panel.dataset['mekbayFireControlsEnd'] ?? Number(panel.dataset['mekbayFrameTopEnd']) - 7);
  const y = Number(panel.dataset['mekbayControlsY'] ?? panel.dataset['mekbayFrameTop']) - height / 2;
  const conditions = [...panel.querySelectorAll<SVGRectElement>(':scope > .unitConditionWrapper rect')]
    .map((rect) => ({ start: Number(rect.getAttribute('x')), end: Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) }));
  // The condition buttons at that end keep it: the fire controls stand to their left.
  if (conditions.some((button) => button.end > end - width)) end = Math.min(...conditions.map((button) => button.start)) - 4;
  appendFireControlTabs(panel, { x: end - width, y, width, height });
}

function appendConditionButtons(svg: SVGSVGElement, controls: readonly UnitConditionControl[]): void {
  const buttons = [
    ...controls
      .filter((control) => control.placement === 'button')
      .map((control) => ({
        key: control.key,
        label: control.label,
        color: control.color,
        width: Math.max(30, control.label.length * 5.5),
      })),
    ...(controls.some((control) => control.placement === 'menu')
      ? [{ key: 'menu', label: '...', color: '#666', width: 14 }]
      : []),
  ];
  if (buttons.length === 0) return;

  const type = svg.getElementById('type');
  const panel = type?.closest<SVGGElement>('[data-mekbay-frame-width]') ?? null;
  const parent: SVGElement = panel ?? svg;
  const viewBox = readViewBox(svg);
  const gap = 2;
  const height = 12;
  const totalWidth = buttons.reduce((sum, button) => sum + button.width, 0) + gap * Math.max(0, buttons.length - 1);
  // The buttons sit on the frame's top border, ending a little before that border
  // turns into the top-right corner, so a squared corner lets them sit further right.
  // A frame whose top border is covered by inner panels names its own spot instead.
  const end = panel
    ? Number(panel.dataset['mekbayControlsEnd'] ?? Number(panel.dataset['mekbayFrameTopEnd']) - 7)
    : viewBox.width - 16;
  let x = end - totalWidth;
  const y = (panel ? Number(panel.dataset['mekbayControlsY'] ?? panel.dataset['mekbayFrameTop']) : 60) - height / 2;

  const wrapper = svgElement('g');
  wrapper.id = 'unit_condition_wrapper';
  wrapper.setAttribute('class', 'screen-only unitConditionWrapper');
  for (const button of buttons) {
    const group = svgElement('g');
    group.id = `unit_condition_button_${button.key}`;
    group.setAttribute('class', 'unitConditionButton');
    group.setAttribute('condition', button.key);
    group.setAttribute('active-color', button.color);
    group.style.setProperty('--unit-condition-active-color', button.color);
    const rect = svgElement('rect');
    setAttributes(rect, {
      x,
      y,
      width: button.width,
      height,
      fill: '#fff',
      stroke: '#000',
      'stroke-width': 1.2,
    });
    const label = addText(group, button.label, x + button.width / 2, y + height / 2 + 0.5, {
      size: 6.5,
      weight: 700,
      anchor: 'middle',
      class: 'conditionText no-autocolor',
    });
    label.setAttribute('dominant-baseline', 'middle');
    group.insertBefore(rect, label);
    wrapper.appendChild(group);
    x += button.width + gap;
  }
  parent.appendChild(wrapper);
}

function appendConditionBanners(svg: SVGSVGElement): void {
  const viewBox = readViewBox(svg);
  const bannerX = viewBox.x;
  const bannerY = viewBox.y + 7;
  const defs = directDefs(svg);
  const fadeMaskSequence = ++unitConditionBannerFadeMaskSequence;
  const fadeMasks = new Map<boolean, string>();
  const wrapper = svgElement('g');
  wrapper.id = 'condition_banner_wrapper';
  wrapper.setAttribute('class', 'screen-only unitConditionBannerWrapper');

  for (const condition of UNIT_CONDITION_DEFINITIONS) {
    const width = condition.important ? 270 : 200;
    const height = condition.important ? 32 : 24;
    const fontSize = (condition.important ? 32 : 24) * (condition.bannerFontScaling || 1);
    const important = condition.important === true;
    let maskId = fadeMasks.get(important);
    if (maskId === undefined) {
      maskId = `generated_condition_banner_fade_${fadeMaskSequence}_${important ? 'important' : 'normal'}`;
      appendConditionFadeMask(defs, maskId, bannerX, bannerY, width, height);
      fadeMasks.set(important, maskId);
    }
    const banner = svgElement('g');
    banner.id = `unit_condition_banner_${condition.key}`;
    banner.setAttribute('class', 'unitConditionBanner no-autocolor');
    banner.setAttribute('condition', condition.key);
    banner.setAttribute('condition-color', condition.color);
    banner.setAttribute('transform', 'translate(0 0)');
    banner.setAttribute('display', 'none');

    const background = svgElement('rect');
    setAttributes(background, {
      x: bannerX,
      y: bannerY,
      width,
      height,
      fill: condition.color,
      mask: `url(#${maskId})`,
      class: 'unitConditionBannerRect',
    });
    const label = addText(banner, condition.bannerLabel ?? condition.label, bannerX + 6, bannerY + height / 2 + 2, {
      size: fontSize,
      weight: 700,
      fill: condition.bannerTextColor ?? '#fff',
      class: 'unitConditionBannerText',
    });
    label.setAttribute('dominant-baseline', 'middle');
    label.setAttribute('font-family', 'Roboto, sans-serif');
    label.setAttribute('font-weight', 'bold');
    label.setAttribute('text-anchor', 'start');
    banner.insertBefore(background, label);
    wrapper.appendChild(banner);
  }
  svg.appendChild(wrapper);
}

function appendConditionFadeMask(
  defs: SVGDefsElement,
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  const mask = svgElement('mask');
  mask.id = id;
  setAttributes(mask, { maskUnits: 'userSpaceOnUse', x, y, width, height });

  const solidArea = svgElement('rect');
  setAttributes(solidArea, { x, y, width, height, fill: '#fff' });
  mask.appendChild(solidArea);

  const fadeWidth = Math.min(UNIT_CONDITION_BANNER_FADE_WIDTH, width);
  const fadeStart = x + width - fadeWidth;
  const stripeExtension = fadeWidth;
  const firstStripeX = fadeStart - height - UNIT_CONDITION_BANNER_FADE_STRIPE_GAP;
  const lastStripeX = x + width + height + UNIT_CONDITION_BANNER_FADE_STRIPE_GAP;
  for (let stripeX = firstStripeX; stripeX <= lastStripeX; stripeX += UNIT_CONDITION_BANNER_FADE_STRIPE_GAP) {
    const progress = Math.max(0, Math.min(1, (stripeX + height - fadeStart) / fadeWidth));
    if (progress <= 0) continue;

    const stripe = svgElement('path');
    setAttributes(stripe, {
      d: `M ${stripeX - stripeExtension} ${y + height + stripeExtension} L ${stripeX + height + stripeExtension} ${y - stripeExtension}`,
      stroke: '#000',
      'stroke-width': (0.4 + progress * 4.8).toFixed(2),
      'stroke-linecap': 'butt',
    });
    mask.appendChild(stripe);
  }

  defs.appendChild(mask);
}

function directDefs(svg: SVGSVGElement): SVGDefsElement {
  const existing = Array.from(svg.children).find((child) => child.tagName.toLowerCase() === 'defs') as
    SVGDefsElement | undefined;
  if (existing) return existing;
  const defs = svgElement('defs');
  svg.insertBefore(defs, svg.firstChild);
  return defs;
}

/** Marks a LAM's or QuadVee's mode heading with the conversion mode it selects. */
export const CONVERSION_MODE_ATTRIBUTE = 'data-mekbay-conversion-mode';

function appendMovementPresentation(svg: SVGSVGElement, entity: BaseEntity): void {
  const lam = isMekEntity(entity) && entity.chassisConfig === 'LAM';
  const secondaryMode: MotiveModes =
    entity.umuMP() > 0 ? 'UMU' : nonMekMotiveType(entity) === 'VTOL' && entity.unitType() !== 'VTOL' ? 'VTOL' : 'jump';
  // A LAM's or QuadVee's own walk, run and jump belong to its BattleMech mode.
  const battleMek = isMekEntity(entity) && mekConversionModes(entity).length > 0 ? { conversion: 'mek' as const } : {};
  // A Glider ProtoMek prints its landed Ground MP beside the Cruise and Flank MP it flies on.
  const gliding = isProtoMekEntity(entity) && entity.isGlider() ? { airborne: true } : {};
  const movements: { id: string; mode: MotiveModes; airborne?: boolean; conversion?: MekConversionMode }[] = [
    { id: 'mpWalk', mode: 'walk', ...battleMek, ...gliding },
    { id: 'mpRun', mode: 'run', ...battleMek, ...gliding },
    { id: svg.getElementById('mpJump') ? 'mpJump' : 'mp_2', mode: secondaryMode, ...battleMek },
    { id: 'mpGround', mode: 'walk', airborne: false },
    { id: 'mpTracked', mode: 'tracked' },
    { id: 'mpAirMekWalk', mode: 'walk', airborne: false, conversion: 'airmek' },
    { id: 'mpAirMekRun', mode: 'run', airborne: false, conversion: 'airmek' },
    { id: 'mpAirMekCruise', mode: 'walk', airborne: true, conversion: 'airmek' },
    { id: 'mpAirMekFlank', mode: 'run', airborne: true, conversion: 'airmek' },
    { id: 'mpSafeThrust', mode: 'walk', conversion: 'fighter' },
    { id: 'mpMaxThrust', mode: 'run', conversion: 'fighter' },
    { id: 'mpCruise', mode: 'walk', conversion: 'vehicle' },
    { id: 'mpFlank', mode: 'run', conversion: 'vehicle' },
  ];
  // A mode heading selects its mode; the binder mutes the columns of the other modes.
  svg.querySelectorAll<SVGTextElement>(`[${CONVERSION_MODE_ATTRIBUTE}]`).forEach(heading => {
    const fontSize = Number(heading.getAttribute('font-size')) || RECORD_SHEET_FONT.body;
    const width = Number(heading.getAttribute('textLength')) || measureSvgTextCanvas(heading, heading.textContent ?? '');
    const x = Number(heading.getAttribute('x')) - (heading.getAttribute('text-anchor') === 'middle' ? width / 2 : 0);
    const control = svgElement('g');
    control.setAttribute('class', 'movementControl screen-only');
    control.setAttribute('data-mekbay-conversion-control', heading.getAttribute(CONVERSION_MODE_ATTRIBUTE)!);
    control.setAttribute('display', 'none');
    control.appendChild(transparentRect(x - fontSize * 0.2, Number(heading.getAttribute('y')) - fontSize,
      width + fontSize * 0.4, fontSize * 1.2, 'movementHitArea'));
    heading.after(control);
  });
  const caption = svg.getElementById('movementPointsLabel');
  if (caption) {
    const stationary = caption.cloneNode(true) as SVGTextElement;
    stationary.id = 'mpStationary';
    stationary.textContent = 'Stationary';
    stationary.removeAttribute('textLength');
    stationary.removeAttribute('lengthAdjust');
    // It takes the place of the heading, so it condenses as the heading does.
    const headingLength = Number(caption.getAttribute('textLength'));
    if (headingLength) condenseDataPanelCaption(stationary, headingLength / measureSvgTextCanvas(caption as SVGTextElement, caption.textContent ?? ''));
    // Over a column of modes it lines up with them, not with the heading; a heading on a mode's own row keeps its spot.
    const walkLabel = svg.getElementById('mpWalk')?.previousElementSibling;
    const firstModeY = Math.min(...movements.flatMap(movement => {
      const node = svg.getElementById(movement.id);
      return node?.parentNode === caption.parentNode ? [Number(node.getAttribute('y'))] : [];
    }));
    if (walkLabel?.tagName === 'text' && walkLabel.parentNode === caption.parentNode
      && firstModeY > Number(caption.getAttribute('y'))) {
      stationary.setAttribute('x', walkLabel.getAttribute('x') ?? '0');
    }
    stationary.setAttribute('class', 'movementStationary screen-only');
    stationary.setAttribute('display', 'none');
    caption.after(stationary);
    movements.push({ id: stationary.id, mode: 'stationary' });
  }
  // The closest two movement rows of a panel set one badge size for all of its modes.
  const rowPitch = (parent: Element): number => {
    const rows = [...new Set(movements.flatMap(movement => {
      const node = svg.getElementById(movement.id);
      return node?.parentNode === parent ? [Number(node.getAttribute('y')) || 0] : [];
    }))].sort((left, right) => left - right);
    return Math.min(...rows.slice(1).map((row, index) => row - rows[index]).filter(gap => gap > 0.01), Infinity);
  };
  for (const movement of movements) {
    const value = svg.getElementById(movement.id) as SVGTextElement | null;
    if (!value || value.getAttribute('aria-hidden') === 'true') continue;
    const preceding = value.previousElementSibling;
    // Some layouts put movement values next to each other, without separate labels.
    // Preserve their IDs: those IDs also join the runtime values and controls.
    const label =
      movement.mode === 'stationary'
        ? value
        : ((svg.getElementById(`${movement.id}-label`) as SVGTextElement | null) ??
          (preceding?.tagName === 'text' && !preceding.id && !preceding.hasAttribute('data-mekbay-move-mode')
            ? (preceding as SVGTextElement)
            : value));
    if (!label || label.tagName !== 'text') continue;
    if (label !== value) label.id = `${movement.id}-label`;
    value.classList.add('movementType');
    label.classList.add('movementType');
    value.setAttribute('data-mekbay-move-mode', movement.mode);
    if (movement.airborne !== undefined) value.setAttribute('data-mekbay-move-airborne', String(movement.airborne));
    if (movement.conversion !== undefined) value.setAttribute('data-mekbay-move-conversion', movement.conversion);
    const parent = value.parentElement as SVGElement | null;
    if (!parent) continue;
    const valueX = Number(value.getAttribute('x')) || 0;
    const valueY = Number(value.getAttribute('y')) || 0;
    const fontSize = Number(value.getAttribute('font-size')) || 7.5;
    if ((lam || (isVehicleEntity(entity) && entity.jumpMP() > 0)) && movement.mode !== 'stationary') {
      value.setAttribute('data-mekbay-move-value-width', String(fontSize * 1.45));
    }
    const labelX = Number(label.getAttribute('x')) || 0;
    // The inventory's badge, at the layout's scale (the body text's unless the layout states it) and
    // shrunk only for movement rows closer together than its height.
    const layoutScale = Number(parent.getAttribute('data-mekbay-movement-badge-scale')) || fontSize / RECORD_SHEET_FONT.body;
    const badgeSize = recordSheetBadgeSize(layoutScale, rowPitch(parent));
    const badgeWidth = badgeSize.width;
    // First-column modifiers straddle the frame in the inventory badges' column; secondary
    // movement columns (LAM modes, jumping vehicles) keep their badges beside their labels.
    const frameX = Number(parent.getAttribute('data-mekbay-movement-frame-x'));
    const badgeX = labelX < fontSize * 2
      ? frameX + INVENTORY_BADGE.offsetX * layoutScale - badgeWidth / 2
      : labelX - badgeWidth - fontSize * 0.15;
    const control = svgElement('g');
    control.setAttribute('class', 'movementControl screen-only');
    control.setAttribute('data-mekbay-movement-control', movement.id);
    control.setAttribute('display', 'none');
    const end =
      label === value
        ? labelX + fontSize * 5
        : valueX + fontSize * (value.getAttribute('text-anchor') === 'middle' ? 0.6 : 1.2);
    control.appendChild(transparentRect(badgeX, valueY - fontSize, end - badgeX, fontSize * 1.2, 'movementHitArea'));
    const badgeGroup = svgElement('g');
    badgeGroup.setAttribute('class', 'movementModifier no-autocolor');
    badgeGroup.setAttribute('display', 'none');
    // Centred on the row's digits. The binder supplies rule-derived modifiers from the unit runtime.
    const [badge] = appendRecordSheetBadge(badgeGroup, badgeX + badgeWidth / 2,
      valueY - fontSize * RECORD_SHEET_CAP_HEIGHT / 2, badgeSize);
    badge.id = `${movement.id}-turnState-move-rect`;
    control.appendChild(badgeGroup);
    parent.appendChild(control);

    if (!isMekEntity(entity) || !['mpRun', 'mpJump', 'mp_2'].includes(movement.id)) continue;
    const warning = addText(parent, lam ? '!!!' : 'PSR!', lam ? badgeX - fontSize * 1.15 : valueX + 14, valueY, {
      size: 7,
      weight: 700,
      class: 'movePsrWarning movementType screen-only',
    });
    warning.id = `${movement.id}-psr-warning`;
    warning.setAttribute('display', 'none');
  }
}

function appendCrewVacancyPresentation(svg: SVGSVGElement): void {
  const frames = new Map<SVGGElement, Set<string>>();
  // Only dedicated crew panels can be replaced wholesale. Names and skills can also sit in unit data panels.
  svg.querySelectorAll<SVGElement>('.crewHit[crewId], .crewStateButton[crewId]').forEach(control => {
    const frame = control.closest<SVGGElement>('[data-mekbay-frame-width]');
    if (!frame) return;
    const occurrences = frames.get(frame) ?? new Set<string>();
    occurrences.add(control.getAttribute('crewId')!);
    frames.set(frame, occurrences);
  });
  for (const [frame, occurrences] of frames) {
    frame.setAttribute('data-mekbay-crew-stations', [...occurrences].join(' '));
    appendCrewVacancyLabel(frame, [...occurrences][0], Number(frame.dataset['mekbayFrameWidth']),
      Number(frame.dataset['mekbayFrameHeight']), 18);
  }
  svg.querySelectorAll<SVGGElement>('[data-mekbay-crew-position]').forEach(position => {
    appendCrewVacancyLabel(position, position.dataset['mekbayCrewPosition']!,
      Number(position.dataset['mekbayCrewWidth']), Number(position.dataset['mekbayCrewHeight']), 0);
  });
}

function appendCrewVacancyLabel(parent: SVGGElement, occurrence: string, width: number, height: number, top: number): void {
  const label = svgElement('g');
  setAttributes(label, { class: 'crew-vacancy crewNameButton', crewId: occurrence, 'aria-label': 'Vacant crew station' });
  label.appendChild(transparentRect(3, top, width - 6, height - top - 3, ''));
  const text = addText(label, 'VACANT', width / 2, (top + height - 3) / 2, {
    size: Math.min(12, (height - top) / 2), weight: 700, anchor: 'middle', maxWidth: width - 12,
  });
  text.setAttribute('dominant-baseline', 'central');
  parent.appendChild(label);
}

function appendCrewStateMenuIndicators(svg: SVGSVGElement, entity: BaseEntity): void {
  const drone = entity.equipment().some((mount) => isDroneOperatingSystemEquipment(mount.equipment));
  const hasCrewStateControls = isMekEntity(entity) || isProtoMekEntity(entity) || (isVehicleEntity(entity) && !drone);
  if (!hasCrewStateControls) return;

  const occurrences = new Set<string>();
  svg.querySelectorAll<SVGElement>('[id^="pilotName"], [id^="crewName"]').forEach((name) => {
    const match = /^(?:pilotName|crewName)(\d+)$/u.exec(name.id);
    if (match) occurrences.add(match[1]);
  });
  svg.querySelectorAll<SVGElement>('.crewStateButton[crewId]').forEach((control) => {
    const occurrence = control.getAttribute('crewId');
    if (occurrence !== null) occurrences.add(occurrence);
  });
  for (const occurrence of occurrences) {
    if (svg.getElementById(`generated_crew_state_menu_${occurrence}`)) continue;
    const name = svg.getElementById(`pilotName${occurrence}`) ?? svg.getElementById(`crewName${occurrence}`);
    if (!name) continue;
    const parent = name.parentElement as SVGElement | null;
    if (!parent) continue;
    // Each layout ends its name field CREW_STATE_MENU_SPACE before its content edge;
    // the menu fills that space in the same coordinate system as the name.
    const nameField = parent.querySelector<SVGRectElement>(`:scope > rect.crewNameButton[crewId="${occurrence}"]`);
    if (!nameField) continue;
    const nameY = Number(name.getAttribute('y')) || 12;
    const control = svgElement('g');
    control.id = `generated_crew_state_menu_${occurrence}`;
    control.setAttribute('class', 'crewStateButton unitConditionButton screen-only edit-only');
    control.setAttribute('crewId', occurrence);
    control.setAttribute('data-mekbay-control-id', 'menu');
    const x = Number(nameField.getAttribute('x')) + Number(nameField.getAttribute('width'))
      + CREW_STATE_MENU_SPACE - CREW_STATE_MENU_SIZE;
    const rect = transparentRect(x, nameY - 8, CREW_STATE_MENU_SIZE, CREW_STATE_MENU_SIZE, 'crew-state-menu-hit-area');
    rect.setAttribute('fill', '#fff');
    rect.setAttribute('stroke', '#000');
    rect.setAttribute('stroke-width', '0.72');
    const text = addText(control, '...', x + CREW_STATE_MENU_SIZE / 2, nameY - 2.5, {
      size: 6.5,
      weight: 700,
      anchor: 'middle',
      class: 'conditionText no-autocolor',
    });
    control.insertBefore(rect, text);
    parent.appendChild(control);
    ensureGeneratedCrewStateBanners(svg, parent, occurrence, x - 64, nameY - 8);
  }
}

function ensureGeneratedCrewStateBanners(
  svg: SVGSVGElement,
  parent: SVGElement,
  occurrence: string,
  x: number,
  y: number,
): void {
  const existing = [...svg.querySelectorAll<SVGGElement>(`.crewStateBanner[crewId="${occurrence}"]`)];
  const banners = existing.length > 0 ? existing : [svgElement('g')];
  for (const banner of banners) {
    banner.setAttribute('crewId', occurrence);
    banner.classList.add('crewStateBanner', 'unitConditionBanner', 'screen-only', 'no-autocolor');
    banner.setAttribute('display', 'none');
    if (!banner.parentNode) parent.appendChild(banner);
    if (!banner.querySelector(':scope > .unitConditionBannerRect')) {
      const background = svgElement('rect');
      setAttributes(background, {
        x,
        y,
        width: 64,
        height: 10,
        fill: '#666',
        class: 'unitConditionBannerRect',
      });
      banner.appendChild(background);
    }
    if (!banner.querySelector(':scope > .unitConditionBannerText')) {
      const label = addText(banner, '', x + 61, y + 6, {
        size: 8,
        weight: 700,
        fill: '#fff',
        anchor: 'end',
        class: 'unitConditionBannerText',
      });
      label.setAttribute('dominant-baseline', 'middle');
    }
  }
}

function appendPipHitAreas(svg: SVGSVGElement): void {
  const key = (element: SVGElement): string =>
    `${element.classList.contains('armor') ? 'armor' : 'structure'}:${element.getAttribute('data-loc')}:${element.hasAttribute('data-rear')}`;
  const contours = new Set(
    [...svg.querySelectorAll<SVGElement>('.unitLocation.armor, .unitLocation.structure')].map(key),
  );
  const groups = new Map<Element, Map<string, { pips: SVGElement[]; outlines: string[] }>>();
  svg.querySelectorAll<SVGElement>('.pip.armor, .pip.structure').forEach((pip) => {
    if (pip.closest('[data-mekbay-paperdoll]')) {
      pip.setAttribute('pointer-events', 'none');
      return;
    }
    if (contours.has(key(pip))) return;
    const outline =
      pip instanceof SVGCircleElement
        ? `M ${pip.cx.baseVal.value - pip.r.baseVal.value} ${pip.cy.baseVal.value}` +
          `a ${pip.r.baseVal.value} ${pip.r.baseVal.value} 0 1 1 ${pip.r.baseVal.value * 2} 0` +
          `a ${pip.r.baseVal.value} ${pip.r.baseVal.value} 0 1 1 ${-pip.r.baseVal.value * 2} 0z`
        : pip instanceof SVGPolygonElement || pip instanceof SVGPolylineElement
          ? `M ${pip.getAttribute('points')} Z`
          : null;
    if (outline === null) {
      // Preserve the existing target geometry for an uncommon custom pip shape.
      appendHitArea(pip.cloneNode(false) as SVGElement, pip);
      return;
    }
    const parent = pip.parentElement!;
    const byLocation = groups.get(parent) ?? new Map();
    groups.set(parent, byLocation);
    const location = `${key(pip)}:${pip.getAttribute('transform') ?? ''}`;
    const group = byLocation.get(location) ?? { pips: [], outlines: [] };
    byLocation.set(location, group);
    group.pips.push(pip);
    group.outlines.push(outline);
  });
  groups.forEach((byLocation) =>
    byLocation.forEach(({ pips, outlines }) => {
      const first = pips[0];
      const hitArea = svgElement('path');
      hitArea.setAttribute('class', first.getAttribute('class') ?? '');
      hitArea.setAttribute('data-loc', first.getAttribute('data-loc')!);
      if (first.hasAttribute('data-rear')) hitArea.setAttribute('data-rear', first.getAttribute('data-rear')!);
      if (first.hasAttribute('transform')) hitArea.setAttribute('transform', first.getAttribute('transform')!);
      hitArea.setAttribute('d', outlines.join(' '));
      appendHitArea(hitArea, pips[pips.length - 1]);
    }),
  );

  function appendHitArea(hitArea: SVGElement, after: SVGElement): void {
    hitArea.removeAttribute('id');
    hitArea.removeAttribute('style');
    hitArea.classList.remove('pip', 'damaged', 'pending', 'fresh', 'hidden');
    hitArea.classList.add('pip-hit-area', 'screen-only');
    hitArea.setAttribute('fill', 'transparent');
    hitArea.setAttribute('stroke', 'transparent');
    hitArea.setAttribute('stroke-width', '15');
    hitArea.setAttribute('pointer-events', 'all');
    after.after(hitArea);
  }
}

function appendGeneratedFluffImage(
  svg: SVGSVGElement,
  entity: BaseEntity,
  resolvedUrl: string | null | undefined,
): void {
  if (svg.getElementById('fluff-image-injected') || svg.querySelector('.fixed-fluff-image')) return;
  const encoded = entity.fluffImageEncoded().trim();
  const source =
    resolvedUrl ?? (encoded ? (encoded.startsWith('data:') ? encoded : `data:image/png;base64,${encoded}`) : null);
  if (!source) return;

  const artwork = svg.querySelector<SVGGElement>('[data-mekbay-fluff-art]');
  if (artwork) {
    const fallbackIds = [...artwork.querySelectorAll('use')]
      .map((use) => use.getAttribute('href')?.slice(1))
      .filter((id): id is string => !!id);
    const image = svgElement('image');
    setAttributes(image, {
      class: artwork.hasAttribute('data-mekbay-masthead-art')
        ? 'fixed-fluff-image masthead-fluff-image'
        : 'fixed-fluff-image',
      x: artwork.getAttribute('data-image-x')!,
      y: artwork.getAttribute('data-image-y')!,
      width: artwork.getAttribute('data-image-width')!,
      height: artwork.getAttribute('data-image-height')!,
      preserveAspectRatio: 'xMidYMid meet',
      href: source,
    });
    artwork.replaceChildren(image);
    const remainingReferences = new Set([...svg.querySelectorAll('use')].map((use) => use.getAttribute('href')));
    for (const id of fallbackIds) {
      if (!remainingReferences.has(`#${id}`)) svg.getElementById(id)?.remove();
    }
    return;
  }

  const frames = resolveCenterPanelTables(svg);
  const boxes = frames
    .map(frameBox)
    .filter((box): box is { x: number; y: number; width: number; height: number } => box !== null);
  if (boxes.length === 0) return;
  const left = Math.min(...boxes.map((box) => box.x));
  const top = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.width));
  const bottom = Math.max(...boxes.map((box) => box.y + box.height));
  const image = svgElement('image');
  image.id = 'fluff-image-injected';
  setAttributes(image, {
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    preserveAspectRatio: 'xMidYMid meet',
  });
  image.setAttribute('href', source);
  image.style.display = 'none';
  // The frames' boxes are in their parent's coordinates: a compact block is moved into place on its page.
  frames[0].parentNode!.appendChild(image);
}

function frameBox(frame: SVGGraphicsElement): { x: number; y: number; width: number; height: number } | null {
  const width = Number(frame.dataset['mekbayFrameWidth']);
  const height = Number(frame.dataset['mekbayFrameHeight']);
  const transform = frame.getAttribute('transform') ?? '';
  const translate = /translate\(\s*([-+\d.eE]+)[,\s]+([-+\d.eE]+)\s*\)/u.exec(transform);
  if (!Number.isFinite(width) || !Number.isFinite(height) || !translate) return null;
  return {
    x: Number(translate[1]),
    y: Number(translate[2]),
    width,
    height,
  };
}

function isGeneratedMek(svg: SVGSVGElement): boolean {
  return svg.dataset['mekbaySheetKind'] === 'mek' || svg.dataset['mekbayLayout'] === 'mek';
}

/** Native Mek critical-heading controls are authored by the Mek layout itself. */
export function appendGeneratedMekCriticalHeadingControls(
  criticalGroup: SVGGElement,
  heading: SVGTextElement,
  location: string,
  box: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): SVGGElement {
  heading.classList.add('locationConditionText');
  heading.setAttribute('data-loc', location);
  const control = svgElement('g');
  control.setAttribute('class', 'locationConditionControl');
  control.setAttribute('data-loc', location);
  control.setAttribute('pointer-events', 'all');
  const hitArea = transparentRect(box.x, box.y, box.width, box.height, 'locationConditionHitArea');
  criticalGroup.insertBefore(control, heading);
  control.appendChild(hitArea);

  const narc = svgElement('g');
  narc.setAttribute('class', 'locationNarcBanner screen-only');
  narc.setAttribute('data-loc', location);
  narc.setAttribute('display', 'none');
  const background = svgElement('rect');
  setAttributes(background, {
    x: box.x + 2,
    y: box.y - 9,
    width: 40,
    height: 8,
    fill: '#fff',
    stroke: NARC_CONDITION_COLOR,
    'stroke-width': 0.9,
    class: 'no-autocolor',
  });
  const label = addText(narc, 'NARC: 0', box.x + 23, box.y - 3, {
    size: 6.5,
    weight: 700,
    fill: NARC_CONDITION_COLOR,
    anchor: 'middle',
    class: 'no-autocolor',
  });
  narc.insertBefore(background, label);
  control.appendChild(narc);
  control.appendChild(heading);
  return control;
}
