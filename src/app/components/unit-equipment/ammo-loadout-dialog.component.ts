// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { UnitNameService } from '../../services/unit-name.service';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    type ElementRef,
    inject,
    signal,
    viewChild,
} from '@angular/core';
import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';

import {
    SwipeDirective,
    type SwipeEndEvent,
    type SwipeMoveEvent,
} from '../../directives/swipe.directive';
import { isCBTForceMember, type CBTForceMember } from '../../models/force-member.model';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { OptionsService } from '../../services/options.service';
import { ToastService } from '../../services/toast.service';
import { DialogsService } from '../../services/dialogs.service';
import { AmmoLoadoutPanelComponent } from './ammo-loadout-panel.component';
import { EquipmentPanelRuntimeController } from './equipment-panel-runtime.controller';

export interface AmmoLoadoutDialogData {
    readonly member: CBTForceMember;
    readonly onMemberChange?: (member: CBTForceMember, index: number) => void;
}

@Component({
    selector: 'ammo-loadout-dialog',
    imports: [SwipeDirective, AmmoLoadoutPanelComponent],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: { class: 'fullscreen-dialog-host glass' },
    templateUrl: './ammo-loadout-dialog.component.html',
    styleUrl: './ammo-loadout-dialog.component.scss',
})
export class AmmoLoadoutDialogComponent {
    readonly unitNames = inject(UnitNameService);
    readonly data = inject<AmmoLoadoutDialogData>(DIALOG_DATA);
    private readonly dialogRef = inject<DialogRef<void, AmmoLoadoutDialogComponent>>(DialogRef);
    private readonly keyboardShortcuts = inject(KeyboardShortcutService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly options = inject(OptionsService);
    private readonly toast = inject(ToastService);
    private readonly dialogs = inject(DialogsService);
    readonly runtime = signal(this.createRuntime(this.data.member));
    readonly unitList = computed(() => this.data.member.force.members().filter(isCBTForceMember));
    readonly unitIndex = signal(Math.max(0, this.unitList().findIndex(unit => unit.id === this.data.member.id)));
    readonly unit = computed(() => this.runtime().member);
    readonly hasPrev = computed(() => this.unitIndex() > 0);
    readonly hasNext = computed(() => this.unitIndex() < this.unitList().length - 1);
    readonly prevUnit = computed(() => this.hasPrev() ? this.unitList()[this.unitIndex() - 1] ?? null : null);
    readonly nextUnit = computed(() => this.hasNext() ? this.unitList()[this.unitIndex() + 1] ?? null : null);
    readonly prevUnitLabel = computed(() => this.unitNames.name(this.prevUnit()?.entity));
    readonly nextUnitLabel = computed(() => this.unitNames.name(this.nextUnit()?.entity));
    readonly incomingRuntime = signal<EquipmentPanelRuntimeController | null>(null);
    readonly isSwipeAnimating = signal(false);
    readonly isSwiping = signal(false);
    readonly currentPanelOffset = signal('0');
    readonly incomingPanelOffset = signal('100%');
    readonly incomingPanelRef = viewChild<ElementRef<HTMLElement>>('incomingPanel');

    constructor() {
        this.keyboardShortcuts.register({
            id: 'ammo-loadout-dialog',
            dialogRef: this.dialogRef,
            handle: event => this.handleShortcutKeyDown(event),
        }, this.destroyRef);
        this.destroyRef.onDestroy(() => {
            this.runtime().dispose();
            this.incomingRuntime()?.dispose();
        });
    }

    unitTitle(): string {
        return this.unitNames.name(this.unit().entity);
    }

    unitModel(unit: CBTForceMember | null): string {
        return unit?.entity.model() ?? '';
    }

    unitChassis(unit: CBTForceMember | null): string {
        return this.unitNames.chassis(unit?.entity);
    }

    readOnly(): boolean {
        return this.unit().force.readOnly();
    }

    onPrev(): void {
        if (this.hasPrev() && !this.isSwipeAnimating() && !this.isSwiping()) {
            this.setActiveUnitIndex(this.unitIndex() - 1);
        }
    }

    onNext(): void {
        if (this.hasNext() && !this.isSwipeAnimating() && !this.isSwiping()) {
            this.setActiveUnitIndex(this.unitIndex() + 1);
        }
    }

    readonly shouldBlockSwipe = (): boolean => {
        if (this.isSwiping()) return false;
        if (this.isSwipeAnimating()) return true;
        return !this.hasPrev() && !this.hasNext();
    };

    onSwipeStart(): void {
        if (this.isSwipeAnimating()) return;
        this.isSwiping.set(true);
        this.currentPanelOffset.set('0');
        this.setIncomingUnit(null);
    }

    onSwipeMove(event: SwipeMoveEvent): void {
        if (this.isSwipeAnimating()) return;

        const deltaX = event.deltaX;
        if (deltaX > 0 && this.hasPrev()) {
            this.setIncomingUnit(this.prevUnit());
            this.currentPanelOffset.set(`${deltaX}px`);
            this.incomingPanelOffset.set(`calc(-100% + ${deltaX}px)`);
        } else if (deltaX < 0 && this.hasNext()) {
            this.setIncomingUnit(this.nextUnit());
            this.currentPanelOffset.set(`${deltaX}px`);
            this.incomingPanelOffset.set(`calc(100% + ${deltaX}px)`);
        } else {
            this.currentPanelOffset.set(`${deltaX * 0.3}px`);
            this.setIncomingUnit(null);
        }
    }

    onSwipeEnd(event: SwipeEndEvent): void {
        if (this.isSwipeAnimating()) {
            this.isSwiping.set(false);
            return;
        }

        this.isSwiping.set(false);
        if (!event.success) {
            void this.animateSwipeCancel();
        } else if (event.direction === 'left' && this.hasNext()) {
            void this.completeSwipeAnimation('left', this.unitIndex() + 1);
        } else if (event.direction === 'right' && this.hasPrev()) {
            void this.completeSwipeAnimation('right', this.unitIndex() - 1);
        } else {
            void this.animateSwipeCancel();
        }
    }

    close(): void {
        this.dialogRef.close();
    }

    private handleShortcutKeyDown(event: KeyboardEvent): boolean {
        if (event.ctrlKey || event.altKey || event.metaKey) return false;
        if (event.key === 'ArrowLeft') {
            this.onPrev();
            return true;
        }
        if (event.key === 'ArrowRight') {
            this.onNext();
            return true;
        }
        return false;
    }

    private async animateSwipeCancel(): Promise<void> {
        this.isSwipeAnimating.set(true);
        this.currentPanelOffset.set('0');
        const incoming = this.incomingRuntime()?.member;
        if (incoming) {
            const incomingIndex = this.unitList().findIndex(unit => unit.id === incoming.id);
            this.incomingPanelOffset.set(incomingIndex < this.unitIndex() ? '-100%' : '100%');
        }
        await this.waitForTransitionEnd();
        this.resetSwipeState();
    }

    private async completeSwipeAnimation(direction: 'left' | 'right', newIndex: number): Promise<void> {
        this.isSwipeAnimating.set(true);
        this.currentPanelOffset.set(direction === 'left' ? '-100%' : '100%');
        this.incomingPanelOffset.set('0');
        await this.waitForTransitionEnd();

        const promoted = this.incomingRuntime();
        this.incomingRuntime.set(null);
        this.setActiveUnitIndex(newIndex, promoted);
        setTimeout(() => this.resetSwipeState(), 100);
    }

    private waitForTransitionEnd(): Promise<void> {
        return new Promise(resolve => {
            const panel = this.incomingPanelRef()?.nativeElement;
            if (!panel) {
                setTimeout(resolve, 320);
                return;
            }

            const handler = (event: TransitionEvent) => {
                if (event.propertyName !== 'transform' || event.target !== panel) return;
                panel.removeEventListener('transitionend', handler);
                requestAnimationFrame(() => resolve());
            };
            panel.addEventListener('transitionend', handler);
            setTimeout(() => {
                panel.removeEventListener('transitionend', handler);
                resolve();
            }, 400);
        });
    }

    private resetSwipeState(): void {
        this.isSwipeAnimating.set(false);
        this.isSwiping.set(false);
        this.currentPanelOffset.set('0');
        this.incomingPanelOffset.set('100%');
        this.setIncomingUnit(null);
    }

    private setActiveUnitIndex(
        index: number,
        preparedRuntime: EquipmentPanelRuntimeController | null = null,
    ): void {
        const nextUnit = this.unitList()[index];
        if (!nextUnit) {
            preparedRuntime?.dispose();
            return;
        }

        const current = this.runtime();
        if (current.member.id === nextUnit.id) {
            this.unitIndex.set(index);
            preparedRuntime?.dispose();
            return;
        }

        const nextRuntime = preparedRuntime?.member.id === nextUnit.id
            ? preparedRuntime
            : this.createRuntime(nextUnit);
        if (preparedRuntime && preparedRuntime !== nextRuntime) preparedRuntime.dispose();

        this.unitIndex.set(index);
        this.runtime.set(nextRuntime);
        current.dispose();
        this.data.onMemberChange?.(nextUnit, index);
    }

    private setIncomingUnit(member: CBTForceMember | null): void {
        const current = this.incomingRuntime();
        if (current?.member.id === member?.id) return;
        current?.dispose();
        this.incomingRuntime.set(member ? this.createRuntime(member) : null);
    }

    private createRuntime(member: CBTForceMember): EquipmentPanelRuntimeController {
        return new EquipmentPanelRuntimeController(member, this.options, this.toast, this.dialogs);
    }
}
