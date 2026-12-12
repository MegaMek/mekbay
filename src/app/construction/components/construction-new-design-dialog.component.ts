// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DialogRef } from '@angular/cdk/dialog';
import { firstValueFrom } from 'rxjs';
import { UnitIconComponent } from '../../components/unit-icon/unit-icon.component';
import { EquipmentCatalogService } from '../../services/catalogs/equipment-catalog.service';
import type { DialogsService } from '../../services/dialogs.service';
import { CONSTRUCTION_UNIT_TYPES, createConstructionEntity, type ConstructionUnitKind } from '../domain';

/** Picks the unit type of a new design; closes with that type, or nothing when dismissed. */
@Component({
  selector: 'construction-new-design-dialog',
  imports: [UnitIconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'fullscreen-dialog-host' },
  template: `
    <section class="design-picker glass framed-borders has-shadow">
      <header>
        <div>
          <span class="eyebrow">UNIT CONSTRUCTION</span>
          <h2>Start a new design</h2>
        </div>
        <button type="button" class="close-button" (click)="dialogRef.close()" aria-label="Close unit picker"></button>
      </header>
      <div class="new-type-grid">
        @for (type of unitTypes; track type.id) {
          <button
            type="button"
            class="bt-button"
            [class.active]="selected() === type.id"
            [attr.aria-pressed]="selected() === type.id"
            (click)="selected.set(type.id)"
          >
            <unit-icon [unit]="type.design" aria-hidden="true" [width]="42" [height]="36" />
            {{ type.label }}
          </button>
        }
      </div>
      <footer>
        <button type="button" class="bt-button active create-button" (click)="dialogRef.close(selected())">
          Create design →
        </button>
      </footer>
    </section>
  `,
  styles: `
    .design-picker {
      box-sizing: border-box;
      width: min(760px, calc(100dvw - 40px));
      max-height: 84dvh;
      display: flex;
      flex-direction: column;
      /* The frame has no padding; its parts carry it, so the list's scrollbar sits on the frame's edge. */
      --picker-padding: 24px;
    }
    header {
      display: flex;
      align-items: start;
      justify-content: space-between;
      padding: var(--picker-padding) var(--picker-padding) 0;
      margin-bottom: 18px;
    }
    .eyebrow {
      display: block;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 1.8px;
      color: var(--bt-yellow);
      margin-bottom: 4px;
    }
    h2 {
      margin: 0;
      font-size: 25px;
      font-weight: 450;
    }
    footer {
      margin-top: auto;
      padding: 16px var(--picker-padding) var(--picker-padding);
    }
    .new-type-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
      overflow-y: auto;
      padding: 0 var(--picker-padding);
    }
    .new-type-grid button {
      justify-content: flex-start;
      gap: 10px;
      /* Columns share the width evenly; a long label wraps instead of widening its column. */
      min-width: 0;
      padding: 8px 12px;
      text-align: left;
      white-space: normal;
      overflow-wrap: anywhere;
      font-size: 12px;
    }
    unit-icon {
      flex-shrink: 0;
    }
    .create-button {
      font-weight: 700;
      padding: 8px 22px;
      text-transform: uppercase;
    }
    @media (max-width: 580px) {
      .design-picker {
        width: calc(100dvw - 28px);
        max-height: calc(100dvh - 28px);
        --picker-padding: 18px;
      }
      .new-type-grid {
        grid-template-columns: 1fr 1fr;
      }
      .new-type-grid button {
        font-size: 10px;
        gap: 6px;
        padding: 10px 6px;
      }
    }
  `,
})
export class ConstructionNewDesignDialogComponent {
  readonly dialogRef = inject(DialogRef<ConstructionUnitKind>);
  private readonly registry = inject(EquipmentCatalogService).getEquipmentRegistry();
  /** Each family with a fresh design of it, so the picker shows the icon that design starts with. */
  readonly unitTypes = CONSTRUCTION_UNIT_TYPES.map((type) => ({
    ...type,
    design: createConstructionEntity(type.id, this.registry),
  }));
  readonly selected = signal<ConstructionUnitKind>('Biped');
}

/** Asks for the unit type of a new design: the type picked, or undefined when dismissed. */
export function chooseConstructionUnitKind(dialogs: DialogsService): Promise<ConstructionUnitKind | undefined> {
  return firstValueFrom(
    dialogs.createDialog<ConstructionUnitKind>(ConstructionNewDesignDialogComponent, {
      ariaLabel: 'New design',
      autoFocus: 'first-tabbable',
    }).closed,
  );
}
