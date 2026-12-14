// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Overlay } from '@angular/cdk/overlay';
import { NgTemplateOutlet } from '@angular/common';
import {
ChangeDetectionStrategy,
Component,
DestroyRef,
ElementRef,
Injector,
computed,
effect,
inject,
signal,
untracked,
viewChild,
} from '@angular/core';
import type { CBTUnitCommand } from '../../models/runtime/unit-command';
import { type UnitEditContext } from '../../models/runtime/unit-edit-context';
import { InventoryControlOpforService } from '../../services/inventory-control-opfor.service';
import { UnitNameService } from '../../services/unit-name.service';
import type { DirectRecordSheetInteraction } from '../page-viewer/record-sheet-interaction';


import {
isCBTForceMember,
isCBTMekForceMember,
type CBTForceMember,
} from '../../models/force-member.model';
import type { EquipmentPanelTarget } from '../../models/runtime/equipment-panel';
import {
mekRecordSheetSlotLines,
type MekRecordSheetArmorFace,
type MekRecordSheetCrewPosition,
type MekRecordSheetCriticalSlot,
type MekRecordSheetLocation,
type MekRecordSheetSnapshot,
} from '../../models/runtime/mek-record-sheet';
import type {
NonMekRecordSheetArmorFace,
NonMekRecordSheetCrewPosition,
NonMekRecordSheetDamageTrack,
NonMekRecordSheetLocation,
NonMekRecordSheetSnapshot,
} from '../../models/runtime/non-mek-record-sheet';

import { TooltipDirective } from '../../directives/tooltip.directive';
import { hasMekRuntime } from '../../models/cbt-unit-snapshot';
import { CrewMember,MAX_CREW_WOUNDS,type CrewMemberState } from '../../models/crew-member.model';
import { getMekLocationLabel, type MekLocation } from '../../models/entity/types';
import {
MEK_CREW_STATE_CONTROLS,
mekUnitConditionControls,
} from '../../models/mek-record-sheet-controls';
import type { UnitConditionKey } from '../../models/unit-condition.model';
import {
crewStateDefinitions,
getUnitConditionDefinition,
unitConditionControls,
type UnitConditionControl,
} from '../../models/unit-status-presentation';
import type { SystemDamageKind } from '../../models/rules/system-damage-rules';
import { compareSystemDamageScopes, systemDamageStageCaption, systemDamageSystemLabel } from '../../models/runtime/system-damage-presentation';
import { CBTAutomationToastService } from '../../services/cbt-automation-toast.service';
import { DialogsService } from '../../services/dialogs.service';
import { AttackResolutionService } from '../../services/attack-resolution.service';
import { ForcePilotEditorService } from '../../services/force-pilot-editor.service';
import { ForceWorkspaceCommandsService } from '../../services/force-workspace-commands.service';
import { ForceWorkspaceStateService } from '../../services/force-workspace-state.service';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { OptionsService } from '../../services/options.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';
import { ToastService } from '../../services/toast.service';
import { mekCriticalEquipmentRuns } from '../../utils/mek-critical-display.util';
import {
mekCriticalLocationMatrix,
mekCriticalTableRowCount,
mekDamageLocationOrder,
} from '../../utils/mek-location-layout.util';
import { EquipmentPanelRuntimeController } from '../unit-equipment/equipment-panel-runtime.controller';
import { WeaponTargetsOverlayController } from '../unit-equipment/weapon-targets-overlay.controller';
import { PageViewerMekInteractionService } from '../page-viewer/internal/page-viewer-mek-interaction.service';
import { PageViewerNonMekRuntimeService } from '../page-viewer/internal/page-viewer-non-mek-runtime.service';
import { PageViewerOverlayService } from '../page-viewer/internal/page-viewer-overlay.service';
import { PageViewerStateService } from '../page-viewer/internal/page-viewer-state.service';
import { recordSheetCommand } from '../page-viewer/mek-record-sheet-interaction.util';
import { toggleRuntimeHistoryOverlay } from '../page-viewer/overlay/page-runtime-history-panel.component';
import { mekPsrDisplayModifiers } from '../page-viewer/overlay/page-turn-summary.util';
import { PageViewerZoomPanService } from '../page-viewer/page-viewer-zoom-pan.service';
import type { TooltipLine } from '../tooltip/tooltip.component';
import { UnitIconComponent } from '../unit-icon/unit-icon.component';
import { WeaponsEquipmentPanelComponent } from '../unit-equipment/weapons-equipment-panel.component';
import { AmmoLoadoutPanelComponent } from '../unit-equipment/ammo-loadout-panel.component';
import { TacticalArmorLayoutDirective } from './tactical-armor-layout.directive';
import { TacticalPipMatrixDirective } from './tactical-pip-matrix.directive';
import { TacticalHeatScaleComponent } from './tactical-heat-scale.component';
import { TacticalTurnTrackerComponent } from './tactical-turn-tracker.component';

/** Slots rolled with the same first die: 1-3 or 4-6 on twelve-slot locations, all slots otherwise. */
interface MekCriticalBlock {
    readonly roll: '1-3' | '4-6' | null;
    readonly slots: readonly MekRecordSheetCriticalSlot[];
    /** Where each multi-slot equipment slot sits in its run, cut at the block edge; absent for single slots. */
    readonly runs: ReadonlyMap<number, 'start' | 'middle' | 'end'>;
}

interface MekCriticalGroup {
    readonly code: MekLocation;
    readonly label: string;
    /** Left/right pairing order used when the table collapses to two columns. */
    readonly pairOrder: number;
    readonly destroyed: boolean;
    readonly blocks: readonly MekCriticalBlock[];
}

/** One vertical column of the paper critical table; stacks never align rows across columns. */
interface MekCriticalStack {
    readonly key: 'left-arm' | 'left-body' | 'center' | 'right-body' | 'right-arm';
    readonly groups: readonly MekCriticalGroup[];
}

interface TacticalDamageTrackGroup {
    readonly system: SystemDamageKind;
    readonly label: string;
    readonly stages: readonly Readonly<{
        readonly track: NonMekRecordSheetDamageTrack;
        readonly caption: string;
    }>[];
}

type TacticalCrewPosition = MekRecordSheetCrewPosition | NonMekRecordSheetCrewPosition;

interface TacticalConditionStatus {
    readonly key: string;
    readonly label: string;
    readonly color: string;
}

const TACTICAL_DAMAGE_PIP_THRESHOLD = 100;

const CREW_WOUND_STEPS = Object.freeze([
    Object.freeze({ wounds: 1, label: '3+' }),
    Object.freeze({ wounds: 2, label: '5+' }),
    Object.freeze({ wounds: 3, label: '7+' }),
    Object.freeze({ wounds: 4, label: '10+' }),
    Object.freeze({ wounds: 5, label: '11+' }),
    Object.freeze({ wounds: 6, label: 'X' }),
] as const);

const CREW_POSITION_LABELS = Object.freeze(['Pilot', 'Gunner', 'Officer'] as const);

@Component({
    selector: 'tactical-view',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [
        PageViewerStateService,
        PageViewerOverlayService,
        PageViewerZoomPanService,
        PageViewerMekInteractionService,
        PageViewerNonMekRuntimeService,
    ],
    imports: [NgTemplateOutlet, TacticalHeatScaleComponent, WeaponsEquipmentPanelComponent, AmmoLoadoutPanelComponent, TacticalArmorLayoutDirective, TacticalPipMatrixDirective, TacticalTurnTrackerComponent, UnitIconComponent, TooltipDirective],
    templateUrl: './tactical-view.component.html',
    styleUrl: './tactical-view.component.scss',
})
export class TacticalViewComponent {
    readonly targetNames = inject(InventoryControlOpforService);
    readonly unitNames = inject(UnitNameService);
    private readonly workspace = inject(ForceWorkspaceStateService);
    private readonly forceCommands = inject(ForceWorkspaceCommandsService);
    private readonly keyboardShortcuts = inject(KeyboardShortcutService);
    private readonly options = inject(OptionsService);
    private readonly toast = inject(ToastService);
    private readonly dialogs = inject(DialogsService);
    private readonly attacks = inject(AttackResolutionService);
    private readonly pilotEditor = inject(ForcePilotEditorService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly host = inject(ElementRef<HTMLElement>);
    private readonly injector = inject(Injector);
    private readonly overlay = inject(Overlay);
    private readonly overlayManager = inject(OverlayManagerService);
    private readonly pageViewerOverlay = inject(PageViewerOverlayService);
    private readonly automationToasts = inject(CBTAutomationToastService);
    private readonly automationToastVisibilityOwner = {};
    private readonly mekInteractions = inject(PageViewerMekInteractionService);
    private readonly nonMekInteractions = inject(PageViewerNonMekRuntimeService);
    private readonly targetsOverlay = new WeaponTargetsOverlayController({
        overlay: this.overlay,
        overlayManager: this.overlayManager,
        injector: this.injector,
        destroyRef: this.destroyRef,
    });

    protected readonly crewWoundSteps = CREW_WOUND_STEPS;
    protected readonly damagePipThreshold = TACTICAL_DAMAGE_PIP_THRESHOLD;

    protected readonly member = computed<CBTForceMember | null>(() => {
        const selected = this.workspace.selectedUnit();
        return isCBTForceMember(selected) ? selected : null;
    });
    protected readonly force = computed(() => this.member()?.force ?? null);
    protected readonly readOnly = computed(() => this.force()?.readOnly() ?? true);
    protected readonly forceMembers = computed(() => this.force()?.members()
        .filter(isCBTForceMember) ?? []);
    protected readonly unitIndex = computed(() => {
        const member = this.member();
        return member ? this.forceMembers().findIndex(candidate => candidate.id === member.id) : -1;
    });
    protected readonly canNavigate = computed(() => this.forceMembers().length > 1);
    protected readonly previousNavigationUnit = computed<CBTForceMember | null>(() => {
        const members = this.forceMembers();
        const index = this.unitIndex();
        return members.length > 1 && index >= 0
            ? members[(index - 1 + members.length) % members.length] ?? null
            : null;
    });
    protected readonly nextNavigationUnit = computed<CBTForceMember | null>(() => {
        const members = this.forceMembers();
        const index = this.unitIndex();
        return members.length > 1 && index >= 0
            ? members[(index + 1) % members.length] ?? null
            : null;
    });
    protected readonly pendingDamage = computed(() => this.options.options().trackPhaseAndTurn);
    protected readonly equipmentRuntime = signal<EquipmentPanelRuntimeController | null>(null);
    protected readonly artilleryArrival = computed(() => {
        const runtime = this.equipmentRuntime();
        if (!runtime) return null;
        runtime.snapshot();
        return this.attacks.artilleryArrival(runtime.member);
    });
    protected readonly weaponsPanel = viewChild(WeaponsEquipmentPanelComponent);
    protected readonly turnTracker = viewChild(TacticalTurnTrackerComponent);
    protected readonly ammoLoadoutExpanded = signal(false);
    protected readonly conditionMenuExpanded = signal(false);
    protected readonly hoveredCriticalComponentId = signal<string | null>(null);

    protected readonly mekSnapshot = computed<MekRecordSheetSnapshot | null>(() => {
        this.equipmentRuntime()?.snapshot();
        const member = this.member();
        return isCBTMekForceMember(member) ? member.mekRecordSheetSnapshot() : null;
    });
    protected readonly nonMekSnapshot = computed<NonMekRecordSheetSnapshot | null>(() => {
        this.equipmentRuntime()?.snapshot();
        const member = this.member();
        return member && !isCBTMekForceMember(member) ? member.nonMekRecordSheetSnapshot() : null;
    });
    protected readonly mekPsrModifiers = computed(() => {
        const snapshot = this.mekSnapshot();
        return snapshot ? mekPsrDisplayModifiers(snapshot.movement.projection) : Object.freeze([]);
    });
    protected readonly mekPsrModifierTotal = computed(() => this.mekPsrModifiers()
        .reduce((total, modifier) => total + modifier.modifier, 0));
    protected readonly mekPsrModifierTooltip = computed<readonly TooltipLine[]>(() => {
        const modifiers = this.mekPsrModifiers();
        return Object.freeze([
            Object.freeze({ value: 'Piloting Skill Roll Modifier', isHeader: true }),
            ...(modifiers.length > 0
                ? modifiers.map(modifier => Object.freeze({
                    label: modifier.reason,
                    value: this.formatModifier(modifier.modifier),
                }))
                : [Object.freeze({ label: 'No active modifiers', value: '+0' })]),
            Object.freeze({ isBreak: true }),
            Object.freeze({ label: 'Final modifier', value: this.formatModifier(this.mekPsrModifierTotal()) }),
        ]);
    });
    protected readonly nonMekConditionControls = computed(() => {
        const snapshot = this.nonMekSnapshot();
        return snapshot && !this.readOnly() ? unitConditionControls(snapshot.conditionControlKeys) : [];
    });
    protected readonly mekConditionControls = computed(() => {
        const snapshot = this.mekSnapshot();
        return snapshot && !this.readOnly() ? mekUnitConditionControls(snapshot.ruleset) : [];
    });
    protected readonly activeConditionControls = computed<readonly UnitConditionControl[]>(() =>
        this.mekSnapshot() ? this.mekConditionControls() : this.nonMekConditionControls());
    protected readonly primaryConditionControls = computed(() => Object.freeze(
        this.activeConditionControls().filter(control => control.placement === 'button'),
    ));
    protected readonly menuConditionControls = computed(() => Object.freeze(
        this.activeConditionControls().filter(control => control.placement === 'menu'),
    ));
    protected readonly hasExpandableConditionMenu = computed(() =>
        this.primaryConditionControls().length > 0 && this.menuConditionControls().length > 0);
    protected readonly visibleConditionControls = computed<readonly UnitConditionControl[]>(() => {
        const primary = this.primaryConditionControls();
        const menu = this.menuConditionControls();
        if (primary.length === 0) return menu;
        if (menu.length === 0) return primary;
        if (this.conditionMenuExpanded()) return Object.freeze([...primary, ...menu]);
        return Object.freeze([
            ...primary,
            ...menu.filter(control => this.unitConditionActive(control.key)),
        ]);
    });
    protected readonly unitDestroyed = computed(() =>
        (this.mekSnapshot() ?? this.nonMekSnapshot())?.destroyed === true);
    protected readonly passiveConditionStatuses = computed<readonly TacticalConditionStatus[]>(() => {
        const mek = this.mekSnapshot();
        const snapshot = mek ?? this.nonMekSnapshot();
        if (!snapshot) return Object.freeze([]);

        const statuses: TacticalConditionStatus[] = [];
        const added = new Set<string>();
        const add = (status: TacticalConditionStatus): void => {
            if (added.has(status.key)) return;
            added.add(status.key);
            statuses.push(Object.freeze(status));
        };

        if (mek?.crippled) {
            const crippled = getUnitConditionDefinition('crippled');
            add({ key: crippled.key, label: crippled.label, color: crippled.color });
        }

        const controllable = new Set(this.activeConditionControls().map(control => control.key));
        for (const key of snapshot.conditions) {
            if (controllable.has(key)) continue;
            const condition = getUnitConditionDefinition(key);
            add({ key: condition.key, label: condition.label, color: condition.color });
        }
        return Object.freeze(statuses);
    });
    protected readonly crew = computed<readonly TacticalCrewPosition[]>(() =>
        this.mekSnapshot()?.crew ?? this.nonMekSnapshot()?.crew ?? Object.freeze([]));
    protected readonly crewStateControls = computed(() => {
        if (this.mekSnapshot()) return MEK_CREW_STATE_CONTROLS;
        const snapshot = this.nonMekSnapshot();
        return snapshot ? crewStateDefinitions(snapshot.crewStateControlKeys) : [];
    });
    protected readonly mekCriticalStacks = computed<readonly MekCriticalStack[]>(() => {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return Object.freeze([]);
        const slotsByCode = new Map<MekLocation, MekRecordSheetCriticalSlot[]>();
        for (const slot of snapshot.criticalSlots) {
            if (slot.components.length === 0 && slot.committedHits === 0 && slot.previewHits === 0) continue;
            const slots = slotsByCode.get(slot.locationCode) ?? [];
            slots.push(slot);
            slotsByCode.set(slot.locationCode, slots);
        }
        const [[arm, head, otherArm], [torso, center, otherTorso], [leg, centerLeg, otherLeg]] =
            mekCriticalLocationMatrix(snapshot.identity.form);
        const standard = [arm, head, otherArm, torso, center, otherTorso, leg, centerLeg, otherLeg];
        const extras = [...slotsByCode.keys()].filter(code => !standard.includes(code));
        const pairOrder = [head, center, arm, otherArm, torso, otherTorso, leg, otherLeg, centerLeg, ...extras];
        const locations = new Map(snapshot.locations.map(location => [location.code, location]));
        const group = (code: MekLocation | null): MekCriticalGroup | null => {
            const slots = code === null ? undefined : slotsByCode.get(code);
            if (code === null || !slots) return null;
            const location = locations.get(code);
            // The sheet's runs: consecutive slots each holding only the same hittable equipment.
            const slotEquipment: string[][] = [];
            for (const slot of slots) {
                const [component, ...others] = slot.components;
                if (slot.hittable && component && others.length === 0 && component.system === undefined) {
                    slotEquipment[slot.slotIndex] = [component.componentId];
                }
            }
            const runs = mekCriticalEquipmentRuns(slotEquipment);
            const block = (roll: MekCriticalBlock['roll'], first: number, last: number): MekCriticalBlock => {
                const positions = new Map<number, 'start' | 'middle' | 'end'>();
                for (const run of runs) {
                    const start = Math.max(run.first, first);
                    const end = Math.min(run.last, last);
                    for (let slotIndex = start; start < end && slotIndex <= end; slotIndex++) {
                        positions.set(slotIndex, slotIndex === start ? 'start' : slotIndex === end ? 'end' : 'middle');
                    }
                }
                return {
                    roll,
                    slots: slots.filter(slot => slot.slotIndex >= first && slot.slotIndex <= last),
                    runs: positions,
                };
            };
            const blocks = mekCriticalTableRowCount(code) === 12
                ? [block('1-3', 0, 5), block('4-6', 6, 11)].filter(entry => entry.slots.length > 0)
                : [block(null, 0, Number.MAX_SAFE_INTEGER)];
            return Object.freeze({
                code,
                label: getMekLocationLabel(code) ?? code,
                pairOrder: pairOrder.indexOf(code),
                destroyed: location?.previewStructurallyDestroyed === true || location?.previewDetached === true,
                blocks: Object.freeze(blocks.map(block => Object.freeze(block))),
            });
        };
        const stack = (key: MekCriticalStack['key'], codes: readonly (MekLocation | null)[]): MekCriticalStack =>
            Object.freeze({
                key,
                groups: Object.freeze(codes.map(group).filter((entry): entry is MekCriticalGroup => entry !== null)),
            });
        return Object.freeze([
            stack('left-arm', [arm]),
            stack('left-body', [torso, leg]),
            stack('center', [head, center, centerLeg, ...extras]),
            stack('right-body', [otherTorso, otherLeg]),
            stack('right-arm', [otherArm]),
        ]);
    });
    protected readonly damageTrackGroups = computed<readonly TacticalDamageTrackGroup[]>(() => {
        const snapshot = this.nonMekSnapshot();
        const entity = this.member()?.entity;
        if (!snapshot || !entity) return Object.freeze([]);
        const groups = new Map<SystemDamageKind, TacticalDamageTrackGroup['stages'][number][]>();
        for (const track of snapshot.damageTracks) {
            if (track.system === 'bay-door') continue;
            const stages = groups.get(track.system) ?? [];
            stages.push(Object.freeze({ track, caption: systemDamageStageCaption(entity, track) }));
            groups.set(track.system, stages);
        }
        return Object.freeze([...groups].map(([system, stages]) => {
            stages.sort((left, right) => compareSystemDamageScopes(left.track.scope, right.track.scope));
            // A lone stage needs no "1" caption; its box reads like a single sheet pip.
            if (stages.length === 1 && stages[0].caption === String(stages[0].track.stage)) {
                stages[0] = Object.freeze({ ...stages[0], caption: '' });
            }
            return Object.freeze({ system, label: systemDamageSystemLabel(system), stages: Object.freeze(stages) });
        }));
    });
    /** Each bay has its own door count. Losing a bay's last door matters even if other bays still work. */
    protected readonly bayDoors = computed(() => {
        const tracks = this.nonMekSnapshot()?.damageTracks.filter(track => track.system === 'bay-door');
        const entity = this.member()?.entity;
        if (!tracks?.length || !entity) return null;
        let total = 0;
        let working = 0;
        let blocked = 0;
        const bays = tracks.map(track => {
            const available = track.maximumHits - this.nonMekTrackHits(track);
            total += track.maximumHits;
            working += available;
            if (!available) blocked++;
            return { track, caption: systemDamageStageCaption(entity, track), available };
        });
        return { total, working, blocked, bays };
    });
    protected readonly orderedMekLocations = computed<readonly MekRecordSheetLocation[]>(() => {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return Object.freeze([]);
        const order = mekDamageLocationOrder(snapshot.identity.form);
        const priority = new Map(order.map((code, index) => [code, index]));
        return Object.freeze([...snapshot.locations].sort((left, right) =>
            (priority.get(left.code) ?? Number.MAX_SAFE_INTEGER)
            - (priority.get(right.code) ?? Number.MAX_SAFE_INTEGER)));
    });
    protected readonly targets = computed<readonly EquipmentPanelTarget[]>(() =>
        this.equipmentRuntime()?.snapshot().targets ?? Object.freeze([]));
    protected readonly supportsTargeting = computed(() => {
        this.equipmentRuntime()?.snapshot();
        const member = this.member();
        return member !== null && member.force.getAttackerTargeting(member.id) !== null;
    });
    constructor() {
        effect(() => {
            const member = this.member();
            this.conditionMenuExpanded.set(false);
            this.ammoLoadoutExpanded.set(false);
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
            this.overlayManager.closeManagedOverlay('tactical-targets');
            this.targetsOverlay.clearRef();
            if (!member) {
                this.equipmentRuntime.set(null);
                return;
            }
            // Only another unit rebuilds the runtime: reading its first snapshot here must not tie this effect,
            // which closes the targets window, to every change of the force.
            const runtime = untracked(() => new EquipmentPanelRuntimeController(
                member,
                this.options,
                this.toast,
                this.dialogs,
                this.attacks,
            ));
            this.equipmentRuntime.set(runtime);
            onCleanup(() => {
                runtime.dispose();
                if (isCBTMekForceMember(member)) this.mekInteractions.cleanup(member.id);
                else this.nonMekInteractions.clear();
            });
        });
        this.keyboardShortcuts.register({
            id: 'tactical-view',
            active: () => this.member() !== null,
            handle: event => this.handleShortcut(event),
        }, this.destroyRef);
    }

    protected jumpToSection(id: string): void {
        const section = this.host.nativeElement.querySelector('#' + id) as HTMLElement | null;
        section?.scrollIntoView({ block: 'start' });
        section?.focus({ preventScroll: true });
    }

    /** The loadout opens at the top of the inventory, which may have scrolled away under its pinned heading. */
    protected artilleryTiming(impactTurn: number): string {
        const arrival = this.artilleryArrival();
        if (!arrival || arrival.currentTurn === null) return '';
        if (impactTurn === arrival.turn && arrival.waitingForPhase) return `Awaiting ${arrival.waitingForPhase}`;
        const remaining = impactTurn - arrival.currentTurn;
        if (remaining > 0) return `${remaining} ${remaining === 1 ? 'turn' : 'turns'} left`;
        return remaining === 0 ? 'Due this turn' : 'Overdue';
    }

    protected async resolveArtillery(runtime: EquipmentPanelRuntimeController): Promise<void> {
        if (runtime.busy() || runtime.member.force.readOnly()) return;
        runtime.busy.set(true);
        try {
            await this.attacks.resolveArtillery(runtime.member);
        } finally {
            runtime.busy.set(false);
            runtime.refresh();
        }
    }

    protected toggleAmmoLoadout(): void {
        this.ammoLoadoutExpanded.update(expanded => !expanded);
        if (this.ammoLoadoutExpanded()) {
            this.host.nativeElement.querySelector('#tactical-weapons')?.scrollIntoView({ block: 'start' });
        }
    }

    protected previousUnit(): void {
        this.forceCommands.selectPreviousUnit();
    }

    protected nextUnit(): void {
        this.forceCommands.selectNextUnit();
    }

    protected toggleConditionMenu(): void {
        if (!this.hasExpandableConditionMenu()) return;
        this.conditionMenuExpanded.update(expanded => !expanded);
    }

    protected unitConditionActive(key: UnitConditionKey): boolean {
        const snapshot = this.mekSnapshot() ?? this.nonMekSnapshot();
        return snapshot?.conditions.includes(key) ?? false;
    }

    protected toggleUnitCondition(key: UnitConditionKey): void {
        if (this.mekSnapshot()) {
            void this.toggleMekCondition(key);
            return;
        }
        void this.toggleNonMekCondition(key);
    }

    protected openReferenceTables(member: CBTForceMember): void {
        this.overlayManager.closeAllManagedOverlays();
        this.pageViewerOverlay.openReferenceTable(member);
    }

    protected showSheetView(): void {
        this.overlayManager.closeAllManagedOverlays();
        if (this.options.options().cbtUnitViewMode !== 'sheet') {
            void this.options.setOption('cbtUnitViewMode', 'sheet');
        }
    }

    protected openTargets(event: MouseEvent): void {
        event.stopPropagation();
        const member = this.member();
        if (!member || !this.supportsTargeting()) return;
        const key = 'tactical-targets';
        if (this.targetsOverlay.has(key)) {
            this.targetsOverlay.close(key);
            return;
        }
        this.overlayManager.closeAllManagedOverlays();
        this.targetsOverlay.open({
            overlayKey: key,
            target: event.currentTarget as HTMLElement,
            member,
            sensitiveAreaReferenceElement: this.host.nativeElement,
        });
    }

    protected openLog(event: MouseEvent): void {
        event.stopPropagation();
        const force = this.force();
        if (!force) return;
        toggleRuntimeHistoryOverlay(
            force,
            this.member()?.id ?? null,
            event.currentTarget as HTMLElement,
            this.host.nativeElement,
            this.overlayManager,
            this.overlay,
            this.injector,
            () => this.overlayManager.closeAllManagedOverlays(),
        );
    }

    protected pips(maximum: number): readonly number[] {
        return Array.from({ length: Math.max(0, Math.trunc(maximum)) }, (_, index) => index + 1);
    }

    protected pipGroups(maximum: number): readonly (readonly number[])[] {
        const renderedMaximum = Math.min(
            TACTICAL_DAMAGE_PIP_THRESHOLD,
            Math.max(0, Math.trunc(maximum)),
        );
        const groups: number[][] = [];
        for (let first = 1; first <= renderedMaximum; first += 5) {
            groups.push(Array.from(
                { length: Math.min(5, renderedMaximum - first + 1) },
                (_value, index) => first + index,
            ));
        }
        return groups;
    }

    protected damageTrackValue(remaining: number, maximum: number): string {
        return remaining === maximum ? `${remaining}` : `${remaining}/${maximum}`;
    }

    protected formatModifier(value: number): string {
        return value >= 0 ? `+${value}` : `${value}`;
    }

    protected crewPositionLabel(index: number): string {
        return CREW_POSITION_LABELS[index] ?? `Crew ${index + 1}`;
    }

    protected editCrew(): void {
        const member = this.member();
        if (!member || this.readOnly()) return;
        void this.pilotEditor.editUnit(member.force, member.id);
    }

    protected mekArmorRemaining(face: MekRecordSheetArmorFace): number {
        return this.pendingDamage() ? face.previewRemaining : face.committedRemaining;
    }

    protected mekInternalRemaining(location: MekRecordSheetLocation): number {
        return this.pendingDamage()
            ? location.previewRemainingInternal
            : location.committedRemainingInternal;
    }

    protected mekCriticalHits(slot: MekRecordSheetCriticalSlot): number {
        return this.pendingDamage() ? slot.previewHits : slot.committedHits;
    }

    protected nonMekArmorRemaining(face: NonMekRecordSheetArmorFace): number {
        return this.pendingDamage() ? face.previewRemaining : face.remaining;
    }

    protected nonMekInternalRemaining(location: NonMekRecordSheetLocation): number {
        return this.pendingDamage() ? location.previewRemainingInternal : location.remainingInternal;
    }

    protected nonMekTrackHits(track: NonMekRecordSheetDamageTrack): number {
        return this.pendingDamage() ? track.previewHits : track.committedHits;
    }

    protected criticalLabel(slot: MekRecordSheetCriticalSlot): string {
        return mekRecordSheetSlotLines(slot).join('\n');
    }

    protected criticalIntermediatePips(slot: MekRecordSheetCriticalSlot): readonly number[] {
        const componentCapacity = slot.hitCapacity - (slot.armored ? 1 : 0);
        return this.pips(Math.max(0, componentCapacity - 1));
    }

    protected criticalArmorHit(slot: MekRecordSheetCriticalSlot): boolean {
        return slot.armored && this.mekCriticalHits(slot) > 0;
    }

    protected criticalIntermediateHit(slot: MekRecordSheetCriticalSlot, index: number): boolean {
        return this.mekCriticalHits(slot) > (slot.armored ? 1 : 0) + index - 1;
    }

    protected criticalDestroyed(slot: MekRecordSheetCriticalSlot): boolean {
        return this.mekCriticalHits(slot) >= slot.hitCapacity;
    }

    protected activateMekCritical(slot: MekRecordSheetCriticalSlot, event: MouseEvent): void {
        if (this.readOnly() || !slot.hittable) return;
        const member = this.member();
        const snapshot = isCBTMekForceMember(member) ? member.mekRecordSheetSnapshot() : null;
        if (!isCBTMekForceMember(member) || !snapshot) return;
        const componentIds = slot.components.map(component => component.componentId);
        const hasHandler = this.equipmentRuntime()?.interactions()
            .some(interaction => componentIds.includes(interaction.componentId)) === true;
        const needsPicker = slot.hitCapacity > 1
            || slot.components.some(component => component.ammo !== undefined)
            || hasHandler;
        if (!needsPicker) {
            void this.adjustMekCritical(slot, this.mekCriticalHits(slot) > 0 ? -1 : 1);
            return;
        }
        this.mekInteractions.handle(member, {
            kind: 'critical',
            slotId: slot.slotId,
            componentIds,
            button: 'primary',
            context: snapshot.editContext,
        }, event);
    }

    protected openMekArmorPicker(face: MekRecordSheetArmorFace, event: MouseEvent): void {
        const member = this.member();
        const snapshot = isCBTMekForceMember(member) ? member.mekRecordSheetSnapshot() : null;
        if (!isCBTMekForceMember(member) || !snapshot || this.readOnly()) return;
        this.mekInteractions.handle(member, {
            kind: 'armor',
            faceId: face.faceId,
            locationId: face.locationId,
            button: 'primary',
            context: snapshot.editContext,
        }, event);
    }

    protected openMekInternalPicker(location: MekRecordSheetLocation, event: MouseEvent): void {
        const member = this.member();
        const snapshot = isCBTMekForceMember(member) ? member.mekRecordSheetSnapshot() : null;
        if (!isCBTMekForceMember(member) || !snapshot || this.readOnly()) return;
        this.mekInteractions.handle(member, {
            kind: 'internal',
            locationId: location.locationId,
            button: 'primary',
            context: snapshot.editContext,
        }, event);
    }

    protected openNonMekDamagePicker(
        interaction: Readonly<{
            readonly kind: 'armor';
            readonly faceId: NonMekRecordSheetArmorFace['faceId'];
            readonly locationId: NonMekRecordSheetArmorFace['locationId'];
        }> | Readonly<{
            readonly kind: 'internal';
            readonly locationId: NonMekRecordSheetLocation['locationId'];
        }>,
        event: MouseEvent,
    ): void {
        const member = this.member();
        const snapshot = member && !isCBTMekForceMember(member)
            ? member.nonMekRecordSheetSnapshot()
            : null;
        if (!member || isCBTMekForceMember(member) || !snapshot || this.readOnly()) return;
        if (interaction.kind === 'internal' && member.entity.entityType === 'BattleArmor') {
            const location = snapshot.locations.find(candidate => candidate.locationId === interaction.locationId);
            if (location?.maximumInternal === 1) {
                void this.adjustNonMekInternal(
                    location,
                    this.nonMekInternalRemaining(location) > 0 ? 1 : -1,
                );
                return;
            }
        }
        this.nonMekInteractions.handle(member, {
            ...interaction,
            context: snapshot.editContext,
        } as Extract<DirectRecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>, event);
    }

    protected openNonMekTrackPicker(track: NonMekRecordSheetDamageTrack, event: MouseEvent): void {
        const member = this.member();
        const snapshot = this.nonMekSnapshot();
        if (!member || isCBTMekForceMember(member) || !snapshot || this.readOnly()) return;
        this.nonMekInteractions.handle(member, {
            kind: 'damage-track',
            damageTrackId: track.damageTrackId,
            context: snapshot.editContext,
        }, event);
    }

    protected async toggleMekCondition(key: UnitConditionKey): Promise<void> {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return;
        await this.dispatchMekInteraction(key === 'shutdown'
            ? { kind: 'shutdown', context: snapshot.editContext }
            : { kind: 'condition', condition: key, context: snapshot.editContext });
    }

    protected async adjustMekArmor(face: MekRecordSheetArmorFace, delta: 1 | -1): Promise<void> {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return;
        await this.dispatchMekInteraction({
            kind: 'armor',
            faceId: face.faceId,
            locationId: face.locationId,
            button: delta > 0 ? 'primary' : 'secondary',
            context: snapshot.editContext,
        }, delta);
    }

    protected async adjustMekInternal(location: MekRecordSheetLocation, delta: 1 | -1): Promise<void> {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return;
        await this.dispatchMekInteraction({
            kind: 'internal',
            locationId: location.locationId,
            button: delta > 0 ? 'primary' : 'secondary',
            context: snapshot.editContext,
        }, delta);
    }

    protected async adjustMekCritical(slot: MekRecordSheetCriticalSlot, delta: 1 | -1): Promise<void> {
        const snapshot = this.mekSnapshot();
        if (!snapshot) return;
        await this.dispatchMekInteraction({
            kind: 'critical',
            slotId: slot.slotId,
            componentIds: slot.components.map(component => component.componentId),
            button: delta > 0 ? 'primary' : 'secondary',
            context: snapshot.editContext,
        }, delta);
    }

    protected async setHeat(heat: number | null): Promise<void> {
        const mek = this.mekSnapshot();
        if (mek) {
            await this.dispatchMekInteraction({ kind: 'heat', heat, context: mek.editContext });
        } else if (this.nonMekSnapshot()?.heat.tracked) {
            await this.sendNonMekCommand({
                type: 'set-pending-heat', heat,
            });
        }
    }

    protected async applyHeat(action: 'current' | 'resolve'): Promise<void> {
        const settle = action === 'resolve' ? true : undefined;
        const mek = this.mekSnapshot();
        if (mek) await this.dispatchMekInteraction({ kind: 'apply-heat', settle, context: mek.editContext });
        else await this.sendNonMekCommand({ type: 'apply-heat', settle });
    }

    protected setCrewWounds(position: TacticalCrewPosition, wounds: number): void {
        void (this.mekSnapshot() ? this.setMekCrewWounds(position, wounds) : this.setNonMekCrewWounds(position, wounds));
    }

    protected toggleCrewState(position: TacticalCrewPosition, state: CrewMemberState): void {
        void (this.mekSnapshot() ? this.toggleMekCrewState(position, state) : this.toggleNonMekCrewState(position, state));
    }

    private async setMekCrewWounds(position: TacticalCrewPosition, wounds: number): Promise<void> {
        const snapshot = this.mekSnapshot();
        const current = snapshot?.crew.find(candidate => candidate.positionId === position.positionId);
        if (!snapshot || !current || !Number.isSafeInteger(wounds)) return;
        const boundedWounds = Math.max(1, Math.min(MAX_CREW_WOUNDS, wounds));
        await this.dispatchMekInteraction({
            kind: 'crew-wounds',
            positionId: current.positionId,
            wounds: current.state.wounds === boundedWounds ? boundedWounds - 1 : boundedWounds,
            context: snapshot.editContext,
        });
    }

    private async toggleMekCrewState(
        position: TacticalCrewPosition,
        state: CrewMemberState,
    ): Promise<void> {
        if (state !== 'unconscious' && state !== 'ejected') return;
        const snapshot = this.mekSnapshot();
        if (!snapshot) return;
        const current = snapshot.crew.find(candidate => candidate.positionId === position.positionId);
        if (!current) return;
        await this.sendMekCommand({
            type: 'set-crew-state',
            positionId: current.positionId,
            wounds: current.state.wounds,
            unconscious: state === 'unconscious' ? !current.state.unconscious : current.state.unconscious,
            ejected: state === 'ejected' ? !current.state.ejected : current.state.ejected,
        }, snapshot.editContext);
    }

    protected async toggleNonMekCondition(key: UnitConditionKey): Promise<void> {
        const snapshot = this.nonMekSnapshot();
        if (!snapshot) return;
        await this.sendNonMekCommand({
            type: 'set-condition',
            condition: key,
            active: !snapshot.conditions.includes(key),
        }, snapshot.editContext);
    }

    protected async adjustNonMekArmor(face: NonMekRecordSheetArmorFace, delta: 1 | -1): Promise<void> {
        const snapshot = this.nonMekSnapshot();
        if (!snapshot) return;
        await this.sendNonMekCommand(delta > 0
            ? {
                type: 'damage-armor',
                faceId: face.faceId,
                amount: delta,
                target: this.damageTarget(),
            }
            : {
                type: 'repair-armor',
                faceId: face.faceId,
                amount: Math.abs(delta),
                target: this.damageTarget(),
            }, snapshot.editContext);
    }

    protected async adjustNonMekInternal(location: NonMekRecordSheetLocation, delta: 1 | -1): Promise<void> {
        const snapshot = this.nonMekSnapshot();
        if (!snapshot) return;
        await this.sendNonMekCommand(delta > 0
            ? {
                type: 'damage-internal',
                locationId: location.locationId,
                amount: delta,
                target: this.damageTarget(),
            }
            : {
                type: 'repair-internal',
                locationId: location.locationId,
                amount: Math.abs(delta),
                target: this.damageTarget(),
            }, snapshot.editContext);
    }

    protected async adjustNonMekTrack(track: NonMekRecordSheetDamageTrack, delta: 1 | -1): Promise<void> {
        const snapshot = this.nonMekSnapshot();
        if (!snapshot) return;
        await this.sendNonMekCommand(delta > 0
            ? {
                type: 'damage-track',
                damageTrackId: track.damageTrackId,
                amount: delta,
                target: this.damageTarget(),
                timestamp: Date.now(),
            }
            : {
                type: 'repair-damage-track',
                damageTrackId: track.damageTrackId,
                amount: Math.abs(delta),
                target: this.damageTarget(),
            }, snapshot.editContext);
    }

    private async setNonMekCrewWounds(
        position: TacticalCrewPosition,
        wounds: number,
    ): Promise<void> {
        const snapshot = this.nonMekSnapshot();
        const current = snapshot?.crew.find(candidate => candidate.positionId === position.positionId);
        if (!snapshot || !current || !Number.isSafeInteger(wounds)) return;
        const boundedWounds = Math.max(1, Math.min(CREW_WOUND_STEPS.length, wounds));
        await this.sendNonMekCommand({
            type: 'set-crew-state',
            positionId: current.positionId,
            wounds: current.state.wounds === boundedWounds ? boundedWounds - 1 : boundedWounds,
            unconscious: current.state.unconscious,
            ejected: current.state.ejected,
        }, snapshot.editContext);
    }

    private async toggleNonMekCrewState(
        position: TacticalCrewPosition,
        selected: CrewMemberState,
    ): Promise<void> {
        if (selected !== 'unconscious'
            && selected !== 'ejected'
            && selected !== 'killed'
            && selected !== 'stunned') return;
        const snapshot = this.nonMekSnapshot();
        const current = snapshot?.crew.find(candidate => candidate.positionId === position.positionId);
        if (!snapshot || !current) return;
        const active = CrewMember.from(current.state).hasState(selected);
        await this.sendNonMekCommand({
            type: 'set-crew-state',
            positionId: current.positionId,
            wounds: current.state.wounds,
            unconscious: selected === 'unconscious' || selected === 'stunned'
                ? !active
                : current.state.unconscious,
            ejected: selected === 'ejected' ? !active : current.state.ejected,
            ...(selected === 'killed' ? { dead: !active } : {}),
        }, snapshot.editContext);
    }

    private handleShortcut(event: KeyboardEvent): boolean {
        if (event.ctrlKey || event.altKey || event.metaKey || !this.canNavigate()) return false;
        if (event.key === 'ArrowLeft') {
            this.previousUnit();
            return true;
        }
        if (event.key === 'ArrowRight') {
            this.nextUnit();
            return true;
        }
        return false;
    }

    private damageTarget(): 'committed' | 'pending' {
        return this.pendingDamage() ? 'pending' : 'committed';
    }

    private async dispatchMekInteraction(
        interaction: DirectRecordSheetInteraction,
        delta?: number,
    ): Promise<void> {
        const member = this.member();
        const snapshot = this.mekSnapshot();
        const unit = member?.force.getUnitSnapshot(member.id);
        if (!isCBTMekForceMember(member) || !snapshot || !unit || !hasMekRuntime(unit)) return;
        const command = recordSheetCommand(interaction, {
            query: unit.query,
            heatSinkCount: unit.entity.bulkHeatSinkCount(),
        }, this.pendingDamage(), delta);
        await this.sendMekCommand(command, interaction.context);
    }

    private async sendMekCommand(command: CBTUnitCommand, context?: UnitEditContext): Promise<void> {
        const member = this.member();
        if (!isCBTMekForceMember(member) || this.readOnly()) return;
        const result = await member.force.dispatchUnitCommand(member.id, command, context);
        if (!result.accepted) this.showRejectedEdit('This force is read-only.');
    }

    private async sendNonMekCommand(command: CBTUnitCommand, context?: UnitEditContext): Promise<void> {
        const member = this.member();
        if (!member || isCBTMekForceMember(member) || this.readOnly()) return;
        const result = await member.force.dispatchUnitCommand(member.id, command);
        if (!result.accepted) this.showRejectedEdit('This force is read-only.');
    }

    private showRejectedEdit(reason: unknown): void {
        this.toast.showToast(`Tactical edit rejected: ${String(reason ?? 'unknown reason')}`, 'error');
    }
}
