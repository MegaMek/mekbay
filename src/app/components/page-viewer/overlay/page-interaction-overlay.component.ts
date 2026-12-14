// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { Overlay } from '@angular/cdk/overlay';
import { ComponentPortal } from '@angular/cdk/portal';
import {
ChangeDetectionStrategy,
Component,
computed,
DestroyRef,
effect,
ElementRef,
inject,
Injector,
input,
signal,
} from '@angular/core';
import { merge } from 'rxjs';
import type { CBTForce } from '../../../models/cbt-force.model';
import { hasNonMekRuntime } from '../../../models/cbt-unit-snapshot';
import { isCBTMekForceMember } from '../../../models/force-member.model';
import { mekTurnPanelPhase } from '../../../models/runtime/mek-turn-panel';
import { CBTAutomationToastService } from '../../../services/cbt-automation-toast.service';
import { DialogsService } from '../../../services/dialogs.service';
import { ForceWorkspaceStateService } from '../../../services/force-workspace-state.service';
import { GameTurnService } from '../../../services/game-turn.service';
import { heatAutomationPolicy, OptionsService } from '../../../services/options.service';
import { OverlayManagerService } from '../../../services/overlay-manager.service';
import { ToastService } from '../../../services/toast.service';
import { mekTurnMovementIndicator, nonMekTurnMovementIndicator } from '../../../utils/turn-movement-indicator.util';
import { AmmoLoadoutDialogComponent, type AmmoLoadoutDialogData } from '../../unit-equipment/ammo-loadout-dialog.component';
import { WeaponTargetsOverlayController } from '../../unit-equipment/weapon-targets-overlay.controller';
import {
UnitNotificationBadgesComponent,
type UnitNotificationActivation,
} from '../../unit-notification-badges/unit-notification-badges.component';
import { projectRuntimeUnitNotifications } from '../../unit-notification-badges/unit-notification-runtime.util';
import { PageViewerStateService } from '../internal/page-viewer-state.service';
import type { PageViewerMember } from '../internal/types';
import { togglePsrWarningOverlay } from './page-psr-warning-panel.component';
import { toggleRuntimeHistoryOverlay } from './page-runtime-history-panel.component';
import { PageTurnSummaryPanelComponent } from './page-turn-summary-panel.component';

const PAGE_TARGETS_OVERLAY_PREFIX = 'page-viewer-targets';

/*
 * 
 * PageInteractionOverlayComponent - Interaction overlay for a single page in the page viewer.
 * 
 * This component provides turn tracking UI controls placed on each page/unit.
 */

@Component({
    selector: 'page-interaction-overlay',
    changeDetection: ChangeDetectionStrategy.OnPush,
    imports: [UnitNotificationBadgesComponent],
    templateUrl: './page-interaction-overlay.component.html',
    host: {
        '[class.fixed-mode]': 'mode() === "fixed"'
    },
    styleUrl: './page-interaction-overlay.component.scss'
})
export class PageInteractionOverlayComponent {
    private injector = inject(Injector);
    private destroyRef = inject(DestroyRef);
    private dialogsService = inject(DialogsService);
    private overlayManager = inject(OverlayManagerService);
    protected readonly optionsService = inject(OptionsService);
    private overlay = inject(Overlay);
    private host = inject(ElementRef<HTMLElement>);
    private pageViewerState = inject(PageViewerStateService);
    private forceWorkspace = inject(ForceWorkspaceStateService);
    private toastService = inject(ToastService);
    private readonly automationToasts = inject(CBTAutomationToastService);
    private readonly automationToastVisibilityOwner = {};
    private targetsOverlay = new WeaponTargetsOverlayController({
        overlay: this.overlay,
        overlayManager: this.overlayManager,
        injector: this.injector,
        destroyRef: this.destroyRef
    });

    // Inputs
    member = input<PageViewerMember | null>(null);
    force = input<CBTForce | null>(null);
    private readonly runtimeVersion = signal(0);
    readonly isMek = computed(() => isCBTMekForceMember(this.member()));
    readonly supportsTargeting = computed(() => {
        this.runtimeVersion();
        const member = this.member();
        return member !== null && member.force.getAttackerTargeting(member.id) !== null;
    });
    protected readonly targetCount = computed(() =>
        this.member()?.force.queryInventoryControlTargetRegistry().targets.length ?? 0);
    readonly turn = computed(() => {
        this.runtimeVersion();
        const member = this.member();
        return isCBTMekForceMember(member) ? member.force.getMekTurnPanelSnapshot(
            member.id,
        ) : null;
    });
    readonly notificationSnapshot = computed(() => {
        this.runtimeVersion();
        const member = this.member();
        return member
            ? projectRuntimeUnitNotifications(
                member.force.getUnitSnapshot(member.id),
                {
                    pilotSkillCheck: this.optionsService.cbtAutomationMode('pilotSkillCheck'),
                    pilotHitsAndConsciousnessCheck: this.optionsService.cbtAutomationMode(
                        'pilotHitsAndConsciousnessCheck',
                    ),
                    heatAndDissipationResolution: this.optionsService.cbtAutomationMode(
                        'heatAndDissipationResolution',
                    ),
                    heatEffectsCheck: this.optionsService.cbtAutomationMode('heatEffectsCheck'),
                },
            )
            : null;
    });
    private readonly entityTurn = computed(() => {
        this.runtimeVersion();
        const member = this.member();
        if (!member || isCBTMekForceMember(member)) return null;
        const snapshot = member.force.getUnitSnapshot(member.id);
        return snapshot && hasNonMekRuntime(snapshot) ? snapshot : null;
    });
    /**
     * When 'fixed', the overlay is bound to the container and stays stable during zoom/pan.
     * When 'page', the overlay is bound to the page-wrapper and moves with zoom/pan.
     * Page mode is the normal multi-page layout; fixed mode is opt-in.
     */
    mode = input<'fixed' | 'page'>('page');
    showTopRightControls = input(true);
    readonly sharedPage = input(false);
    
    get nativeElement(): HTMLElement {
        return this.host.nativeElement;
    }

    protected readonly gameTurn = inject(GameTurnService);
    dirtyPhase = computed(() => {
        this.runtimeVersion();
        const member = this.member();
        return member?.force.getUnitSnapshot(member.id)?.query.hasPendingPhaseChanges() === true;
    });

    currentPhase = computed(() => {
        const turn = this.turn();
        return turn ? mekTurnPanelPhase(turn) : this.entityTurn() ? 'T' : 'M';
    });

    readonly movementIndicator = computed(() =>
        mekTurnMovementIndicator(this.turn()) ?? nonMekTurnMovementIndicator(this.entityTurn()));

    turnTrackerVisible = computed(() => !this.pageViewerState.ammoLoadoutDialogOpen()
        && (!this.sharedPage() || this.forceWorkspace.selectedUnit() === this.member()));

    constructor() {
        effect(() => {
            const member = this.member();
            this.automationToasts.setVisibleUnitIds(
                this.automationToastVisibilityOwner,
                member ? [member.id] : [],
            );
        });
        this.destroyRef.onDestroy(() => this.automationToasts.clearVisibleUnitIds(
            this.automationToastVisibilityOwner,
        ));
        effect(onCleanup => {
            const member = this.member();
            if (!member) return;
            const subscription = merge(member.force.changed, member.force.sessionChanged).subscribe(changedUnitIds => {
                if (changedUnitIds?.includes(member.id) ?? true) {
                    this.runtimeVersion.update(value => value + 1);
                }
            });
            onCleanup(() => subscription.unsubscribe());
        });
        effect(() => {
            if (this.pageViewerState.ammoLoadoutDialogOpen()) {
                this.closeAllOverlays();
            }
        });
    }

    openTurnSummary(event: Event): void {
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;

        const member = this.member();
        if (!member) return;
        const overlayKey = `turnSummary-${member.id}`;

        // Toggle: close if already open
        if (this.overlayManager.has(overlayKey)) {
            this.overlayManager.closeManagedOverlay(overlayKey);
            return;
        }

        this.closeAllOverlays();

        const target = event.currentTarget as HTMLElement || (event.target as HTMLElement);

        const portal = new ComponentPortal(PageTurnSummaryPanelComponent, null, this.injector);

        const { componentRef } = this.overlayManager.createManagedOverlay<PageTurnSummaryPanelComponent>(overlayKey, target, portal, {
            hasBackdrop: false,
            panelClass: 'turn-summary-overlay-panel',
            closeOnOutsideClick: false,
            closeOnOutsideClickOnly: true,
            sensitiveAreaReferenceElement: this.nativeElement,
            scrollStrategy: this.overlay.scrollStrategies.reposition()
        });

        if (componentRef) {
            componentRef.setInput('member', member);
        }
    }

    openPsrWarning(event: Event): void {
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;
        const member = this.member();
        togglePsrWarningOverlay(
            isCBTMekForceMember(member) ? member : null,
            this.overlayManager,
            this.injector,
            this.overlay,
            () => this.closeAllOverlays(),
        );
    }

    async openNotification({ kind, event }: UnitNotificationActivation): Promise<void> {
        if (kind === 'fall') {
            const pendingFall = this.notificationSnapshot()?.pendingEvents.some(candidate =>
                candidate.kind === 'fall' && candidate.count > 0) === true;
            if (!pendingFall) {
                this.openPsrWarning(event);
                return;
            }
        }
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;
        const member = this.member();
        if (!member) return;
        this.closeAllOverlays();
        await member.force.resolvePendingUnitAutomation(member.id);
    }

    toggleUnitView(event: Event): void {
        event.stopPropagation();
        this.closeAllOverlays();
        const mode = this.optionsService.options().cbtUnitViewMode;
        void this.optionsService.setOption('cbtUnitViewMode', mode === 'sheet' ? 'tactical' : 'sheet');
    }

    openTargets(event: MouseEvent): void {
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;

        const member = this.member();
        if (!member || !this.supportsTargeting()) return;

        const overlayKey = this.targetsOverlayKey(member.id);
        if (this.targetsOverlay.has(overlayKey)) {
            this.targetsOverlay.close(overlayKey);
            return;
        }

        this.closeAllOverlays();

        const target = event.currentTarget as HTMLElement;
        this.targetsOverlay.open({
            overlayKey,
            target,
            member,
            sensitiveAreaReferenceElement: this.nativeElement
        });
    }

    openRuntimeHistory(event: MouseEvent): void {
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;
        const force = this.force();
        if (!force) return;
        toggleRuntimeHistoryOverlay(
            force,
            this.member()?.id ?? null,
            event.currentTarget as HTMLElement,
            this.nativeElement,
            this.overlayManager,
            this.overlay,
            this.injector,
            () => this.closeAllOverlays(),
        );
    }

    openAmmoLoadoutDialog(event: Event): void {
        event.stopPropagation();
        if (!this.turnTrackerVisible()) return;

        const member = this.member();
        if (!member) return;

        this.closeAllOverlays();
        this.pageViewerState.beginAmmoLoadoutDialog();
        const ref = this.dialogsService.createDialog<void>(AmmoLoadoutDialogComponent, {
            ariaLabel: 'Ammo Loadout',
            panelClass: 'fullscreen-dialog',
            data: {
                member,
                onMemberChange: selected => this.forceWorkspace.selectUnit(selected),
            } satisfies AmmoLoadoutDialogData,
        });
        ref.closed.subscribe(() => this.pageViewerState.endAmmoLoadoutDialog());
    }

    private targetsOverlayKey(unitId: string): string {
        return `${PAGE_TARGETS_OVERLAY_PREFIX}-${unitId}`;
    }

    async endPhase(event: MouseEvent) {
        event.stopPropagation();
        this.closeAllOverlays();
        await this.dispatchTurnBoundary('end-phase');
    }

    async endTurn(event: MouseEvent) {
        event.stopPropagation();
        await this.dispatchTurnBoundary('end-turn');
    }

    private async dispatchTurnBoundary(type: 'end-phase' | 'end-turn'): Promise<void> {
        const member = this.member();
        const snapshot = this.turn();
        if (!member) return;
        try {
            const result = isCBTMekForceMember(member) && snapshot
                ? await member.force.dispatchUnitCommand(member.id, type === 'end-turn'
                    ? {
                        type,
                        policy: heatAutomationPolicy(this.optionsService),
                    }
                    : {
                        type,
                    })
                : type === 'end-phase'
                    ? await this.dispatchEntityTurnBoundary(member, 'end-phase')
                    : await this.dispatchEntityTurnBoundary(member, 'end-turn');
            if (result === null) return;
            if (!result.accepted) {
                this.toastService.showToast('This force is read-only.', 'error');
            }
        } catch (error) {
            this.toastService.showToast(
                `Turn action failed: ${error instanceof Error ? error.message : 'unexpected error'}`,
                'error',
            );
        }
    }

    private dispatchEntityTurnBoundary(
        member: PageViewerMember,
        kind: 'end-phase' | 'end-turn',
    ) {
        const snapshot = member.force.getUnitSnapshot(member.id);
        if (!snapshot || !hasNonMekRuntime(snapshot)) return Promise.resolve(null);
        return member.force.dispatchUnitCommand(member.id, {
            type: kind,
            policy: 'automatic',
        });
    }

    /**
     * Closes all currently managed overlays.
     */
    closeAllOverlays(): void {
        this.overlayManager.closeAllManagedOverlays();
        this.targetsOverlay.clearRef();
    }
}
