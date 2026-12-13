// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { signal } from '@angular/core';

import type { CBTForce } from '../../models/cbt-force.model';
import type { CBTForceMember, ForceMember } from '../../models/force-member.model';
import { ForceBuilderViewerComponent } from './force-builder-viewer.component';

describe('ForceBuilderViewerComponent', () => {
  it('totals Classic group tonnage from the current roster, including units of equal weight', () => {
    const viewer = Object.create(ForceBuilderViewerComponent.prototype) as ForceBuilderViewerComponent;
    const members = [85, 80, 50, 35, 35].map(tons => ({
      kind: 'cbt', entity: { tonnage: () => tons },
    } as unknown as CBTForceMember));

    expect(viewer.totalTons(members)).toBe(285);
    expect(viewer.totalTons(members.slice(1))).toBe(200);
    expect(viewer.totalTons([])).toBe(0);
  });

  it('keeps fractional tons when summing Alpha Strike group summaries', () => {
    const viewer = Object.create(ForceBuilderViewerComponent.prototype) as ForceBuilderViewerComponent;
    const members = [20, 2.5].map(tons => ({ getSummary: () => ({ tons }) } as unknown as ForceMember));

    expect(viewer.totalTons(members)).toBe(22.5);
  });

  it('opens CBT unit details with navigation across the loaded force', () => {
    const forceMembers = signal<ForceMember[]>([]);
    const force = { members: forceMembers } as unknown as CBTForce;
    const first = { kind: 'cbt', id: 'first', force } as CBTForceMember;
    const selected = { kind: 'cbt', id: 'selected', force } as CBTForceMember;
    const last = { kind: 'cbt', id: 'last', force } as CBTForceMember;
    forceMembers.set([first, selected, last]);

    const createDialog = jasmine.createSpy('createDialog');
    const component = Object.create(ForceBuilderViewerComponent.prototype) as ForceBuilderViewerComponent;
    (component as unknown as { dialogsService: { createDialog: typeof createDialog } }).dialogsService = {
      createDialog,
    };
    const event = { stopPropagation: jasmine.createSpy('stopPropagation') } as unknown as MouseEvent;

    component.showUnitInfo(event, selected);

    expect(event.stopPropagation).toHaveBeenCalled();
    expect(createDialog).toHaveBeenCalled();
    const config = createDialog.calls.mostRecent().args[1];
    expect(config.data.unitList).toBe(forceMembers);
    expect(config.data.unitIndex).toBe(1);
    expect(config.data.hideAddButton).toBeTrue();
  });

  it('skips the removal confirmation for Ctrl or Cmd clicks', async () => {
    const removeUnit = jasmine.createSpy('removeUnit').and.resolveTo();
    const closeMenu = jasmine.createSpy('closeMenu');
    const component = Object.create(ForceBuilderViewerComponent.prototype) as ForceBuilderViewerComponent;
    const privateState = component as unknown as {
      forceCommands: { removeUnit: typeof removeUnit };
      forceWorkspace: { hasForces: () => boolean };
      layoutService: { closeMenu: typeof closeMenu };
    };
    privateState.forceCommands = { removeUnit };
    privateState.forceWorkspace = { hasForces: () => true };
    privateState.layoutService = { closeMenu };
    const unit = { kind: 'cbt', id: 'unit', force: { members: signal([]) } } as unknown as ForceMember;

    for (const [event, skipConfirmation] of [
      [new MouseEvent('click', { ctrlKey: true }), true],
      [new MouseEvent('click', { metaKey: true }), true],
      [new MouseEvent('click'), false],
    ] as const) {
      removeUnit.calls.reset();
      await component.removeUnit(event, unit);
      expect(removeUnit)
        .withContext(`ctrl=${event.ctrlKey} meta=${event.metaKey}`)
        .toHaveBeenCalledWith(unit, skipConfirmation);
    }
    expect(closeMenu).not.toHaveBeenCalled();
  });
});
