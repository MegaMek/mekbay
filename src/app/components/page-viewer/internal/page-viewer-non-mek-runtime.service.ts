// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { Injectable,inject } from '@angular/core';
import { outputToObservable } from '@angular/core/rxjs-interop';
import { merge,takeUntil } from 'rxjs';
import type { CBTUnitCommand } from '../../../models/runtime/unit-command';
import { isUnitEditContextCurrent,type UnitEditContext } from '../../../models/runtime/unit-edit-context';
import type { RecordSheetInteraction,RecordSheetInteractionHandler } from '../record-sheet-interaction';
import { recordSheetInventorySource,type RecordSheetInventorySource } from '../record-sheet-inventory';

import { CrewMember,type CrewMemberState } from '../../../models/crew-member.model';
import type { CBTForceMember } from '../../../models/force-member.model';
import { isCBTMekForceMember } from '../../../models/force-member.model';
import { rollD6 } from '../../../models/runtime/mek-automation-rules';
import type {
NonMekRecordSheetCrewPosition,
NonMekRecordSheetDamageTrack,
NonMekRecordSheetSnapshot,
} from '../../../models/runtime/non-mek-record-sheet';
import type { UnitConditionKey } from '../../../models/unit-condition.model';
import { projectNonMekMovementCapabilities } from '../../../models/runtime/non-mek-unit-instance';
import { hasNonMekRuntime } from '../../../models/cbt-unit-snapshot';
import { isCumulativeSystemDamage } from '../../../models/rules/system-damage-rules';
import { AERO_CRITICAL_LABELS } from '../../../models/rules/aero-critical-rules';
import { THROUGH_ARMOR } from '../record-sheet-random-hit-result';

import {
crewStateDefinitions,
unitConditionControls,
} from '../../../models/unit-status-presentation';
import { DialogsService } from '../../../services/dialogs.service';
import { internalBayAccepts, internalCargoBays, internalPassengerLoad, usedBayCapacity, type InternalBayLoad } from '../../../models/runtime/internal-bay-loads';
import { isAeroEntity } from '../../../models/entity/utils/entity-type-guards';
import { workingBayDoors } from '../../../models/rules/system-damage-rules';
import { LoggerService } from '../../../services/logger.service';
import { OptionsService } from '../../../services/options.service';
import { UnitNameService } from '../../../services/unit-name.service';
import { isAirshipSpeed, suggestedVelocityRecordValue,VELOCITY_RECORD_LABELS } from '../../../models/aerospace-velocity-record.model';
import {
namedDamagePicker,
recordSheetDamageChoices,
recordSheetDamageCommand,
type RecordSheetDamagePickerRange,
} from '../mek-record-sheet-interaction.util';
import {
bindNonMekRecordSheet,
type NonMekRecordSheetBinding,
} from '../non-mek-record-sheet-binder';
import { nonMekHitArcs,resolveNonMekHitLocation,type NonMekHitArc } from '../../../models/runtime/non-mek-hit-location';
import { PageViewerOverlayService } from './page-viewer-overlay.service';
import type { PickerChoice } from '../../picker/picker.interface';
import { elevationAt, MAX_NON_MEK_ELEVATION } from '../../../models/elevation-record.model';

interface BoundEntitySheetPage {
    readonly svg: SVGSVGElement;
    readonly binding: NonMekRecordSheetBinding;
}

interface BoundEntitySheets {
    readonly member: CBTForceMember;
    readonly pages: Map<SVGSVGElement, BoundEntitySheetPage>;
    readonly subscription: { unsubscribe(): void };
}

/** Direct non-Mek Entity + sparse-runtime binding for a supplied record sheet. */
@Injectable()
export class PageViewerNonMekRuntimeService {
    private readonly unitNames = inject(UnitNameService);
    private readonly logger = inject(LoggerService);
    private readonly dialogs = inject(DialogsService);
    private readonly overlays = inject(PageViewerOverlayService);
    private readonly options = inject(OptionsService);
    private readonly bound = new Map<string, BoundEntitySheets>();

    bind(member: CBTForceMember, svg: SVGSVGElement): boolean {
        if (isCBTMekForceMember(member)) return false;
        let current = this.bound.get(member.id);
        // A layout change replaces this member's sheets. Keep other pages only within the same set.
        if (current && (current.member !== member || [...current.pages.keys()].some(page =>
            !member.recordSheets().includes(page) || page.classList.contains('read-only') !== member.force.readOnly()))) {
            this.destroyBinding(member.id);
            current = undefined;
        }
        if (current?.pages.has(svg)) return true;

        const snapshot = this.snapshot(member);
        if (!snapshot) return false;
        svg.classList.toggle('read-only', member.force.readOnly());
        const handle: RecordSheetInteractionHandler = (interaction, event) => this.handle(member, interaction, event);
        const binding = bindNonMekRecordSheet(
            svg,
            snapshot,
            member.force.readOnly() ? undefined : handle,
            handle,
            recordSheetInventorySource(member, this.overlays.livePlay(member)),
        );
        // Read-only viewers still own presentation controls such as page flips.
        svg.classList.add('interactive-sheet');
        if (!current) {
            current = {
                member,
                pages: new Map(),
                subscription: merge(member.force.changed, member.force.sessionChanged).subscribe(changedUnitIds => {
                    if (changedUnitIds?.includes(member.id) ?? true) this.render(member);
                }),
            };
            this.bound.set(member.id, current);
        }
        current.pages.set(svg, { svg, binding });
        this.unitNames.applyToRecordSheet(svg, member.entity);
        this.reportLayoutIssues(svg, snapshot, binding.initialIssues);
        return true;
    }

    cleanupUnused(keepUnitIds: ReadonlySet<string>): void {
        for (const unitId of [...this.bound.keys()]) {
            if (!keepUnitIds.has(unitId)) this.destroyBinding(unitId);
        }
    }

    clear(): void {
        for (const unitId of [...this.bound.keys()]) this.destroyBinding(unitId);
        this.overlays.clearSheetControls();
    }

    private snapshot(member: CBTForceMember, context?: UnitEditContext): NonMekRecordSheetSnapshot | null {
        const snapshot = member.nonMekRecordSheetSnapshot();
        return snapshot && (!context || isUnitEditContextCurrent(context, snapshot.editContext)) ? snapshot : null;
    }

    private render(member: CBTForceMember): void {
        const current = this.bound.get(member.id);
        const snapshot = this.snapshot(member);
        if (!current || current.member !== member || !snapshot) return;
        const inventory = recordSheetInventorySource(member, this.overlays.livePlay(member));
        for (const page of current.pages.values()) this.renderPage(page, snapshot, inventory, member);
    }

    private renderPage(
        page: BoundEntitySheetPage,
        snapshot: NonMekRecordSheetSnapshot,
        inventory: RecordSheetInventorySource | null,
        member: CBTForceMember,
    ): void {
        const issues = page.binding.render(snapshot, inventory);
        this.unitNames.applyToRecordSheet(page.svg, member.entity);
        this.reportLayoutIssues(page.svg, snapshot, issues);
    }

    private reportLayoutIssues(svg: SVGSVGElement, snapshot: NonMekRecordSheetSnapshot, issues: readonly string[]): void {
        if (issues.length > 0 && svg.dataset['mekbayPartialSheet'] !== '1') {
            this.logger.warn(`Record-sheet layout omissions for ${snapshot.displayName}: ${issues.join('; ')}`);
        }
    }

    handle(member: CBTForceMember, interaction: RecordSheetInteraction, event: Event): void {
        const snapshot = this.snapshot(member);
        if (!snapshot || !isUnitEditContextCurrent(interaction.context, snapshot.editContext)) return;
        if (interaction.kind === 'reference-table') {
            this.overlays.openReferenceTable(member);
            return;
        }
        if (interaction.kind === 'movement') {
            void this.selectMovement(member, interaction, snapshot);
            return;
        }
        if (interaction.kind === 'open-ammo-loadout') {
            this.overlays.openAmmoLoadoutDialog(member.id, event);
            return;
        }
        if (interaction.kind === 'random-hit') {
            this.openRandomHitPicker(member, interaction, event);
            return;
        }
        if (interaction.kind === 'heat-preview') {
            this.overlays.setHeatPreview(member.id, interaction);
            return;
        }
        if (interaction.kind === 'heat-preview-end') {
            this.overlays.clearHeatPreview(member.id);
            return;
        }
        if (interaction.kind === 'heat') {
            this.overlays.clearHeatPreview(member.id);
            void this.setHeat(member, interaction.heat, interaction.context);
            return;
        }
        if (interaction.kind === 'heat-overflow') {
            void this.promptHeat(member, snapshot);
            return;
        }
        if (interaction.kind === 'apply-heat') {
            void this.applyHeat(member, snapshot, interaction.settle);
            return;
        }
        if (interaction.kind === 'fire-selected-weapons') {
            void this.overlays.fireSelectedWeapons(member);
            return;
        }
        if (interaction.kind === 'clear-weapon-selections') {
            void this.overlays.clearWeaponSelections(member);
            return;
        }
        if (interaction.kind === 'heat-sinks-off') {
            if (!snapshot.heat.tracked) return;
            this.overlays.openActiveHeatSinksPicker(member.id, event, snapshot.heat.heatSinkCount,
                snapshot.heat.heatsinksOffNext ?? snapshot.heat.heatsinksOff, heatsinksOff => void this.overlays.dispatch(member,
                    { type: 'set-heatsinks-off', heatsinksOff }, snapshot.editContext));
            return;
        }
        if (interaction.kind === 'velocity-record') {
            this.openVelocityRecordPicker(member, interaction, snapshot, event);
            return;
        }
        if (interaction.kind === 'inventory-selection') {
            void this.overlays.selectInventory(member, interaction, event);
            return;
        }
        if (interaction.kind === 'inventory-aim') {
            void this.overlays.aimInventory(member, interaction);
            return;
        }
        if (interaction.kind === 'show-swarmer') {
            this.overlays.showSwarmer(member);
            return;
        }
        if (interaction.kind === 'elevation') {
            this.openElevationPicker(member, snapshot, event, interaction.context, interaction.turn);
            return;
        }
        if (interaction.kind === 'infantry-strength') {
            void this.applyInfantryStrengthSelection(member, interaction, snapshot);
            return;
        }
        if (interaction.kind === 'damage-track') {
            void this.handleDamageTrack(member, interaction, snapshot, event);
            return;
        }
        if (interaction.kind === 'condition') {
            void this.setCondition(member, interaction.condition, !snapshot.conditions.includes(interaction.condition), interaction.context);
            return;
        }
        if (interaction.kind === 'condition-menu') {
            this.overlays.openConditionMenu(
                member,
                event,
                unitConditionControls(snapshot.conditionControlKeys).filter(control => control.placement === 'menu'),
                condition => snapshot.conditions.includes(condition),
                snapshot.editContext,
                internalCargoBays(member.entity).length ? { label: 'Manage internal bay loads', run: () => void this.editBayLoads(member) } : undefined,
                key => { if (key !== 'hitched') return false; void this.editTractor(member); return true; },
            );
            return;
        }
        if (interaction.kind === 'crew-wounds') {
            void this.setCrewWounds(member, interaction.positionId, interaction.wounds, snapshot);
            return;
        }
        if (interaction.kind === 'crew-state-menu') {
            this.openCrewStateMenu(member, interaction.positionId, snapshot, event);
            return;
        }
        if (interaction.kind === 'crew-profile') {
            this.overlays.editCrewPosition(member, interaction.positionId);
            return;
        }
        if (interaction.kind === 'crew-skill') {
            this.openCrewSkillPicker(member, interaction, snapshot, event);
            return;
        }
        if (interaction.kind === 'armor' || interaction.kind === 'internal') {
            this.openDamagePicker(member, interaction, snapshot, event);
        }
    }

    private async editTractor(member: CBTForceMember): Promise<void> {
        const snap = member.force.getUnitSnapshot(member.id);
        if (!snap || !hasNonMekRuntime(snap)) return;
        const members = member.force.getCBTMembers();
        const tractors = members.filter(m => m.id !== member.id && m.entity.equipment().some(mount => mount.equipment?.hasFlag('F_TRACTOR_MODIFICATION'))
            && !member.force.getUnitSnapshot(m.id)?.query.destroyed()).filter(m => {
            const seen = new Set([member.id]);
            let id: string | undefined = m.id;
            while (id) {
                if (seen.has(id)) return false;
                seen.add(id);
                const other = member.force.getUnitSnapshot(id);
                id = other && hasNonMekRuntime(other) ? other.state.towedBy : undefined;
            }
            return true;
        });
        const choice = await this.dialogs.choose('Trailer hitch', 'Select the tractor or preceding trailer.',
            [...tractors.map(m => ({ label: m.entity.displayName(), value: m.id })),
                { label: 'Towed by a mobile tractor off this sheet', value: '@table' },
                { label: 'Detached', value: '@detach' }, { label: 'Cancel', value: '' }], '');
        if (!choice) return;
        const update = await member.force.dispatchUnitCommand(member.id, { type: 'set-tractor', unitId: choice.startsWith('@') ? null : choice });
        if (update.accepted) await member.force.dispatchUnitCommand(member.id, { type: 'set-condition', condition: 'hitched', active: choice === '@table' });
    }

    private async editBayLoads(member: CBTForceMember): Promise<void> {
        const snap = member.force.getUnitSnapshot(member.id);
        if (!snap || !hasNonMekRuntime(snap)) return;
        const bays = internalCargoBays(member.entity);
        const bayId = bays.length === 1 ? bays[0]!.id : await this.dialogs.choose('Internal bay', 'Choose a bay.',
            [...bays.map(b => ({ value: b.id, label: b.label })), { value: '', label: 'Cancel' }], '');
        const bay = bays.find(b => b.id === bayId);
        if (!bay) return;
        const transporter = member.entity.transporters().find(t => t.id === bayId);
        if (isAeroEntity(member.entity) && transporter?.kind === 'bay' && workingBayDoors(transporter, snap.state.damageTracks) === 0) {
            await this.dialogs.choose('Internal bay', 'This bay has no working doors.', [{label: 'Close', value: true}], true);
            return;
        }
        if (snap.state.pendingCombat.lostCargo?.length) {
            await this.dialogs.choose('Internal bay', 'Resolve pending cargo damage before changing the manifest.', [{ label: 'Close', value: true }], true);
            return;
        }
        const loads = [...snap.state.internalBayLoads ?? []];
        const space = Math.max(0, bay.capacity - usedBayCapacity(bay, loads));
        const inUse = new Set(member.force.getCBTMembers().flatMap(m => {
            const other = member.force.getUnitSnapshot(m.id);
            return other && hasNonMekRuntime(other) ? (other.state.internalBayLoads ?? []).flatMap(row => 'unitId' in row ? [row.unitId] : []) : [];
        }));
        const others = member.force.getCBTMembers().filter(m => m.id !== member.id && internalBayAccepts(member.entity, bay.id, m.entity));
        const memberName = (id: string) => others.find(m => m.id === id)?.entity.displayName() ?? id;
        const options = [
            ...loads.flatMap((row, index) => row.bay === bay.id ? [{ value: 'remove:' + index,
                label: 'Unload ' + ('unitId' in row ? memberName(row.unitId) : row.cargo) }] : []),
            ...(bay.cargo && space > 0 ? [{ value: 'cargo', label: 'Load cargo' }] : []),
            ...others.filter(m => bay.troops && usedBayCapacity(bay, [internalPassengerLoad(member.entity, bay.id, m.entity, m.id)]) <= space && !inUse.has(m.id) && !member.force.getUnitSnapshot(m.id)?.query.destroyed())
                .map(m => ({ value: 'unit:' + m.id, label: 'Embark ' + m.entity.displayName() })),
            { value: '', label: 'Cancel' },
        ];
        const picked = await this.dialogs.choose('Internal bay loads', bay.label, options, '');
        if (!picked) return;
        let updated: InternalBayLoad[];
        if (picked.startsWith('remove:')) updated = loads.filter((_, i) => i !== Number(picked.slice(7)));
        else if (picked === 'cargo') {
            const cargo = (await this.dialogs.prompt('Cargo type or item', 'Load cargo'))?.trim();
            if (!cargo) return;
            const tons = Number(await this.dialogs.prompt('Tons carried', 'Load ' + cargo, '1'));
            if (!(tons > 0 && Number.isFinite(tons))) return;
            if (tons > space) {
                await this.dialogs.choose('Load cargo', 'Only ' + space + ' tons of space remain in this bay.', [{ label: 'Close', value: true }], true);
                return;
            }
            const same = loads.find(row => row.bay === bay.id && 'cargo' in row && row.cargo === cargo);
            updated = same ? loads.map(row => row === same ? { ...row, tons: row.tons + tons } : row) : [...loads, { bay: bay.id, cargo, tons }];
        } else {
            const unit = others.find(m => m.id === picked.slice(5));
            if (!unit) return;
            updated = [...loads, internalPassengerLoad(member.entity, bay.id, unit.entity, unit.id)];
        }
        const fresh = member.force.getUnitSnapshot(member.id);
        if (fresh?.query.stateRevision === snap.query.stateRevision) {
            await this.overlays.dispatch(member, { type: 'set-internal-bay-loads', loads: updated }, snap.editContext);
        }
    }

    private openCrewSkillPicker(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { kind: 'crew-skill' }>,
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
    ): void {
        const position = snapshot.crew.find(row => row.positionId === interaction.positionId);
        if (!position || position.effectiveState === 'vacant') return;
        const gunnery = interaction.skill === 'gunnery' || interaction.skill === 'aeroGunnery';
        const field = member.entity.unitType() === 'Aero'
            ? (gunnery ? 'aeroGunnery' : 'aeroPiloting')
            : (gunnery ? 'gunnery' : 'piloting');
        this.overlays.openCrewSkillPicker(member, event, interaction.positionId, field, interaction.context);
    }

    private async selectMovement(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { kind: 'movement' }>,
        snapshot: NonMekRecordSheetSnapshot,
    ): Promise<void> {
        const current = member.force.getUnitSnapshot(member.id);
        if (!current || !hasNonMekRuntime(current)) return;
        // A Glider ProtoMek's Ground, Cruise and Flank each declare whether it is on the ground or in the air.
        const airborne = interaction.airborne;
        const changesAirborne = airborne !== undefined && current.state.turn.airborne !== airborne;
        const selected = snapshot.movementSelection.selectedMode === interaction.mode && !changesAirborne;
        const option = snapshot.movementSelection.options.find(option => option.mode === interaction.mode
            && (option.airborne === undefined || airborne === undefined || option.airborne === airborne));
        if (!selected && !option?.legal) return;
        const context = changesAirborne
            ? await this.overlays.dispatch(member, { type: 'set-airborne', airborne }, interaction.context)
            : interaction.context;
        const unit = member.force.getUnitSnapshot(member.id);
        if (!context || !unit || !hasNonMekRuntime(unit)) return;
        const capabilities = projectNonMekMovementCapabilities(unit.entity, unit.index, unit.state,
            unit.ruleset, unit.crewAssignment);
        await this.overlays.dispatch(member, {
            type: 'set-movement',
            movement: selected ? null : {
                mode: interaction.mode, distance: option!.minimumMp,
                boosterComponentIds: interaction.mode === 'run' ? capabilities.boosterComponentIds : [],
            },
        }, context);
    }

    private openRandomHitPicker(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'random-hit' }>,
        event: Event,
    ): void {
        this.overlays.openRandomHitPicker(member.id, interaction.element, event, nonMekHitArcs(member.entity), arc => {
            const snapshot = this.snapshot(member, interaction.context);
            const hit = snapshot && resolveNonMekHitLocation(member.entity, snapshot, arc as NonMekHitArc,
                rollD6() + rollD6(), () => rollD6());
            if (!hit) return null;
            const warningLines: string[] = [];
            if (hit.effects?.includes('through-armor')) warningLines.push(THROUGH_ARMOR);
            if (hit.effects?.includes('motive')) {
                warningLines.push(member.entity.unitType() === 'VTOL' ? 'ROTOR HIT' : 'MOTIVE DAMAGE');
            }
            if (hit.effects?.includes('critical')) warningLines.push('CRITICAL HIT CHECK');
            if (hit.aeroCritical) warningLines.push('POTENTIAL CRITICAL', AERO_CRITICAL_LABELS[hit.aeroCritical].toUpperCase());
            return { locationCode: hit.locationCode, transferredFrom: hit.transferredFrom, rear: false, warningLines };
        });
    }

    private async setHeat(member: CBTForceMember, heat: number | null, context: UnitEditContext): Promise<void> {
        if (!this.snapshot(member, context)?.heat.tracked) return;
        await this.overlays.dispatch(member, {
            type: 'set-pending-heat',
            heat: heat === null ? null : Math.max(0, Math.trunc(heat)),
        }, context);
    }

    private async applyHeat(member: CBTForceMember, snapshot: NonMekRecordSheetSnapshot, settle?: true): Promise<void> {
        if (!snapshot.heat.tracked || snapshot.heat.pending === null) return;
        await this.overlays.dispatch(member, { type: 'apply-heat', settle }, snapshot.editContext);
    }

    private async promptHeat(member: CBTForceMember, snapshot: NonMekRecordSheetSnapshot): Promise<void> {
        const heat = await this.overlays.promptWholeNumber('Heat', snapshot.heat.pending ?? snapshot.heat.current);
        if (heat !== null) await this.setHeat(member, heat, snapshot.editContext);
    }

    /** Sets one velocity record cell, starting from the latest value in its row; a secondary click clears it. */
    private openVelocityRecordPicker(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'velocity-record' }>,
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
    ): void {
        const { turn, field } = interaction;
        const write = (value: number | null): void => {
            if (this.snapshot(member, interaction.context)) {
                void this.overlays.dispatch(member, { type: 'set-velocity-record', turn, field, value }, interaction.context);
            }
        };
        if (event.type === 'contextmenu') {
            this.overlays.closePicker();
            write(null);
            return;
        }
        const airship = member.entity.motiveType() === 'Airship';
        const selected = suggestedVelocityRecordValue(snapshot.velocityRecord, turn, field, airship);
        // Thrust is bounded by the unit's maximum thrust and altitude by the low-altitude map; velocity has headroom.
        const limit = field === 'thrust' ? member.entity.runMP() : field === 'altitude' ? 10 : 30;
        this.overlays.openNumberPicker(member.id, event, {
            min: 0,
            max: Math.max(limit, selected),
            selected,
            ...(airship && isAirshipSpeed(field) ? { choices: Array.from({ length: Math.max(limit, selected) * 4 + 1 },
                (_, i) => ({ value: i / 4, label: String(i / 4) })) } : {}),
            title: airship && field === 'velocity'
                ? `Turns ${turn - (turn - 1) % 4}–${turn - (turn - 1) % 4 + 3} Velocity`
                : `Turn ${turn} ${VELOCITY_RECORD_LABELS[field]}`,
            linear: true,
        }, write);
    }

    private async setCondition(member: CBTForceMember, condition: UnitConditionKey, active: boolean, context: UnitEditContext): Promise<void> {
        if (this.snapshot(member, context)) await this.overlays.dispatch(member, { type: 'set-condition', condition, active }, context);
    }

    private async setCrewWounds(
        member: CBTForceMember,
        positionId: NonMekRecordSheetSnapshot['crew'][number]['positionId'],
        wounds: number,
        snapshot: NonMekRecordSheetSnapshot,
    ): Promise<void> {
        const position = snapshot?.crew.find(row => row.positionId === positionId);
        if (!snapshot || !position) return;
        await this.overlays.dispatch(member, {
            type: 'set-crew-state',
            positionId,
            wounds,
            unconscious: position.state.unconscious,
            ejected: position.state.ejected,
        }, snapshot.editContext);
    }

    private openCrewStateMenu(
        member: CBTForceMember,
        positionId: NonMekRecordSheetSnapshot['crew'][number]['positionId'],
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
    ): void {
        const position = snapshot.crew.find(row => row.positionId === positionId);
        const anchor = event.currentTarget;
        if (!position || !(anchor instanceof Element)) return;
        const controls = crewStateDefinitions(snapshot.crewStateControlKeys);
        if (controls.length === 0) return;
        const { componentRef, closed } = this.overlays.openStateMenu(member.id, 'crew-state', anchor, event);
        componentRef.setInput('choices', controls.map(control => ({
            key: control.key,
            label: control.label,
            color: control.color,
            active: CrewMember.from(position.state).hasState(control.key),
        })));
        outputToObservable(componentRef.instance.selected).pipe(takeUntil(closed)).subscribe(selected => {
            const command = nonMekCrewStateCommand(position, snapshot.crewStateControlKeys, selected);
            if (command) void this.overlays.dispatch(member, command, snapshot.editContext);
            this.overlays.closeMenu('crew-state');
        });
    }

    private async handleDamageTrack(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'damage-track' }>,
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
    ): Promise<void> {
        const track = snapshot.damageTracks.find(candidate =>
            candidate.damageTrackId === interaction.damageTrackId);
        if (!track) return;
        if (isCumulativeSystemDamage(track)) {
            await this.setSystemDamageLevel(member, snapshot, track);
            return;
        }
        if (track.maximumHits === 1) {
            const pending = this.options.options().trackPhaseAndTurn;
            const hits = pending ? track.previewHits : track.committedHits;
            await this.dispatchDamageTrackDelta(member, track, hits > 0 ? -1 : 1, interaction.context);
            return;
        }
        this.openDamageTrackPicker(member, track, event, interaction.context);
    }

    /**
     * The Elevation tracker, or one turn of the Elevation Track: pick the Elevation from a vertical list, 0 setting the
     * unit down, or type a higher one after its last choice; a secondary click on a track turn clears it.
     */
    private openElevationPicker(
        member: CBTForceMember,
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
        context: UnitEditContext,
        turn?: number,
    ): void {
        if (snapshot.elevation === null) return;
        const write = (elevation: number | null): void => {
            void this.overlays.dispatch(member, { type: 'set-elevation', elevation, ...(turn === undefined ? {} : { turn }) },
                context);
        };
        if (turn !== undefined && event.type === 'contextmenu') {
            this.overlays.closePicker();
            write(null);
            return;
        }
        const current = turn === undefined ? snapshot.elevation : elevationAt(snapshot.elevationRecord, turn);
        const title = turn === undefined ? 'Elevation' : `Turn ${turn} Elevation`;
        const recorded = snapshot.elevationRecord.find(entry => entry.turn === (turn ?? snapshot.currentTurn));
        const pick = (elevation: number | null): void => {
            if (elevation !== null && elevation !== recorded?.value) write(elevation);
        };
        this.overlays.openChoicePicker(member.id, event, {
            values: elevationChoices(current),
            selected: current,
            title,
            style: 'linear',
            onPick: choice => {
                this.overlays.closePicker();
                if (choice.value === TYPED_ELEVATION) {
                    void this.overlays.promptWholeNumber(title, current, MAX_NON_MEK_ELEVATION).then(pick);
                } else {
                    pick(Number(choice.value));
                }
            },
        });
    }

    private openDamageTrackPicker(
        member: CBTForceMember,
        track: NonMekRecordSheetDamageTrack,
        event: Event,
        context: UnitEditContext,
    ): void {
        const pending = this.options.options().trackPhaseAndTurn;
        const range = nonMekDamageTrackPickerRange(track, pending ? track.previewHits : track.committedHits);
        this.overlays.openNumberPicker(member.id, event, {
            min: range.min,
            max: range.max,
            selected: range.max >= 1 ? 1 : 0,
            title: track.label,
            targetType: 'motive',
            choices: recordSheetDamageChoices(range.min, range.max),
        }, delta => {
            if (delta !== 0) void this.dispatchDamageTrackDelta(member, track, delta, context);
        });
    }

    /** Clicking a counter stage fills up to it; clicking the highest hit stage steps back one level. */
    private async setSystemDamageLevel(
        member: CBTForceMember,
        snapshot: NonMekRecordSheetSnapshot,
        selected: NonMekRecordSheetDamageTrack,
    ): Promise<void> {
        const pending = this.options.options().trackPhaseAndTurn;
        const hits = (track: NonMekRecordSheetDamageTrack) => pending ? track.previewHits : track.committedHits;
        const activeLevel = snapshot.damageTracks
            .filter(track => track.system === selected.system && isCumulativeSystemDamage(track) && hits(track) > 0)
            .reduce((highest, track) => Math.max(highest, track.stage ?? 0), 0);
        const selectedLevel = selected.stage ?? 0;
        const level = activeLevel > selectedLevel
            ? selectedLevel
            : hits(selected) > 0 ? selectedLevel - 1 : selectedLevel;
        await this.overlays.dispatch(member, {
            type: 'set-system-damage-level',
            system: selected.system,
            level,
            target: pending ? 'pending' : 'committed',
            timestamp: Date.now(),
        }, snapshot.editContext);
    }

    private async dispatchDamageTrackDelta(
        member: CBTForceMember,
        track: NonMekRecordSheetDamageTrack,
        delta: number,
        context: UnitEditContext,
    ): Promise<boolean> {
        const snapshot = this.snapshot(member, context);
        if (!snapshot || delta === 0) return false;
        const target = this.options.options().trackPhaseAndTurn ? 'pending' : 'committed';
        const command: CBTUnitCommand = delta > 0
            ? {
                type: 'damage-track',
                damageTrackId: track.damageTrackId,
                amount: delta,
                target,
                timestamp: Date.now(),
            }
            : {
                type: 'repair-damage-track',
                damageTrackId: track.damageTrackId,
                amount: -delta,
                target,
            };
        return await this.overlays.dispatch(member, command, context) !== null;
    }

    private openDamagePicker(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>,
        snapshot: NonMekRecordSheetSnapshot,
        event: Event,
    ): void {
        const pending = this.options.options().trackPhaseAndTurn;
        const range = nonMekDamagePickerRange(interaction, snapshot, pending);
        const location = snapshot.locations.find(candidate => candidate.locationId === interaction.locationId);
        const face = interaction.kind === 'armor'
            ? location?.armor.find(candidate => candidate.faceId === interaction.faceId) : undefined;
        const ruleset = member.force.getUnitSnapshot(member.id)?.ruleset;
        // The kinds of damage this face's armor treats by rules of its own.
        const named = ruleset && location && face ? namedDamagePicker(ruleset, member.entity, {
            armorType: member.entity.armorAt(location.code)?.type ?? null,
            armor: pending ? face.previewRemaining : face.remaining,
            internal: pending ? location.previewRemainingInternal : location.remainingInternal,
        }, range.max) : null;
        const max = named?.max ?? range.max;
        this.overlays.openNumberPicker(member.id, event, {
            min: range.min,
            max,
            threshold: range.threshold,
            selected: 0,
            title: range.title,
            targetType: 'armor',
            choices: recordSheetDamageChoices(range.min, max),
            modes: named?.modes,
        }, (delta, kind) => {
            if (delta !== 0) void this.dispatchDamage(member, interaction, delta, named?.marks(delta, kind));
        });
    }

    private async applyInfantryStrengthSelection(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'infantry-strength' }>,
        snapshot: NonMekRecordSheetSnapshot,
    ): Promise<void> {
        const location = snapshot.locations.find(candidate => candidate.locationId === interaction.locationId);
        const strength = interaction.strength;
        if (!location || !Number.isSafeInteger(strength)
            || strength < 1 || strength > location.maximumInternal) return;
        const pending = this.options.options().trackPhaseAndTurn;
        const remaining = pending ? location.previewRemainingInternal : location.remainingInternal;
        const nextRemaining = remaining >= strength ? strength - 1 : strength;
        const delta = remaining - nextRemaining;
        if (delta === 0) return;
        const accepted = await this.dispatchDelta(member, {
            kind: 'internal',
            locationId: interaction.locationId,
            context: snapshot.editContext,
        }, delta, pending ? 'pending' : 'committed');
        if (accepted) this.showDamageToast(member, interaction.locationId, delta);
    }

    private async dispatchDamage(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>,
        delta: number,
        named?: Readonly<{ armor: number; internal: number }> | null,
    ): Promise<void> {
        const snapshot = this.snapshot(member, interaction.context);
        if (!snapshot) return;
        const target = this.options.options().trackPhaseAndTurn ? 'pending' : 'committed';
        let context = interaction.context;
        // Damage of a named kind marks what the armor's own rules make of it; plain damage marks point for point.
        const parts = named ? [
            { interaction, delta: named.armor },
            { interaction: { kind: 'internal' as const, locationId: interaction.locationId, context }, delta: named.internal },
        ].filter(part => part.delta > 0) : nonMekDamageParts(interaction, snapshot, delta, target === 'pending');
        for (const part of parts) {
            const accepted = await this.dispatchDelta(member, { ...part.interaction, context }, part.delta, target);
            if (!accepted) return;
            context = accepted;
        }
        this.showDamageToast(
            member,
            interaction.locationId,
            named ? named.armor + named.internal : delta,
            interaction.kind === 'armor' ? interaction.faceId : undefined,
        );
    }

    private dispatchDelta(
        member: CBTForceMember,
        interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>,
        delta: number,
        target: 'committed' | 'pending',
    ): Promise<UnitEditContext | null> {
        return this.overlays.dispatch(member, recordSheetDamageCommand(interaction, delta, target), interaction.context);
    }

    private showDamageToast(
        member: CBTForceMember,
        locationId: string,
        delta: number,
        armorFaceId?: string,
    ): void {
        const location = this.snapshot(member)?.locations.find(candidate => candidate.locationId === locationId);
        if (!location) return;
        const pending = this.options.options().trackPhaseAndTurn;
        const face = armorFaceId === undefined
            ? undefined
            : location.armor.find(candidate => candidate.faceId === armorFaceId);
        const locationCode = location.sheetCode || location.code;
        this.overlays.showDamageToast(member.id, delta, face ? {
            part: face.face === 'rear' ? 'rear armor' : 'armor',
            locationCode,
            remaining: pending ? face.previewRemaining : face.remaining,
            maximum: face.maximum,
            key: `armor-${face.faceId}`,
        } : {
            part: 'internal',
            locationCode,
            remaining: pending ? location.previewRemainingInternal : location.remainingInternal,
            maximum: location.maximumInternal,
            key: `internal-${location.locationId}`,
        });
    }

    private destroyBinding(unitId: string): void {
        this.overlays.clearUnitControls(unitId);
        const current = this.bound.get(unitId);
        if (!current) return;
        current.subscription.unsubscribe();
        for (const page of current.pages.values()) {
            page.binding.destroy();
            page.svg.classList.remove('interactive-sheet');
        }
        this.bound.delete(unitId);
    }
}

/** Map one shared crew-state menu selection to the sparse Entity command shape. */
export function nonMekCrewStateCommand(
    position: NonMekRecordSheetCrewPosition,
    controls: readonly CrewMemberState[],
    selected: string,
): CBTUnitCommand | null {
    const control = controls.find(key => key === selected);
    if (control !== 'unconscious'
        && control !== 'ejected'
        && control !== 'killed'
        && control !== 'stunned') return null;
    const active = CrewMember.from(position.state).hasState(control);
    return Object.freeze({
        type: 'set-crew-state',
        positionId: position.positionId,
        wounds: position.state.wounds,
        unconscious: control === 'unconscious' || control === 'stunned'
            ? !active
            : position.state.unconscious,
        ejected: control === 'ejected' ? !active : position.state.ejected,
        ...(control === 'killed' ? { dead: !active } : {}),
    });
}

export function nonMekDamageTrackPickerRange(
    track: NonMekRecordSheetDamageTrack,
    currentHits: number,
): Readonly<{ readonly min: number; readonly max: number }> {
    return Object.freeze({
        min: -currentHits,
        max: track.maximumHits - currentHits,
    });
}

export function nonMekDamagePickerRange(
    interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>,
    snapshot: NonMekRecordSheetSnapshot,
    pending: boolean,
): RecordSheetDamagePickerRange {
    const location = snapshot.locations.find(candidate => candidate.locationId === interaction.locationId);
    if (!location) throw new Error(`Unknown Entity location ${interaction.locationId}`);
    if (interaction.kind === 'internal') {
        const remaining = pending ? location.previewRemainingInternal : location.remainingInternal;
        return {
            min: -(location.maximumInternal - remaining),
            max: remaining,
            title: `${location.sheetCode || location.code} Internal`,
        };
    }
    const face = location.armor.find(candidate => candidate.faceId === interaction.faceId);
    if (!face) throw new Error(`Unknown Entity armor face ${interaction.faceId}`);
    const remaining = pending ? face.previewRemaining : face.remaining;
    const internalRemaining = pending ? location.previewRemainingInternal : location.remainingInternal;
    // A Battle Armor trooper row is one track: its picker also repairs internal damage.
    const repairableInternal = location.combinedPips ? location.maximumInternal - internalRemaining : 0;
    return {
        min: -(face.maximum - remaining + repairableInternal),
        max: remaining + internalRemaining,
        threshold: remaining,
        title: `${location.sheetCode || location.code}${face.face === 'rear' ? ' (Rear)' : ''} Armor`,
    };
}

/**
 * Splits one picked damage (positive) or repair (negative) into ordered location commands.
 * Damage strikes armor first and the rest reaches internal structure. Repairs restore only
 * the picked part, except on a Battle Armor trooper row, which restores internal structure
 * before armor so its single picker undoes damage in reverse.
 */
export function nonMekDamageParts(
    interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>,
    snapshot: NonMekRecordSheetSnapshot,
    delta: number,
    pending: boolean,
): readonly Readonly<{
    interaction: Extract<RecordSheetInteraction, { readonly kind: 'armor' | 'internal' }>;
    delta: number;
}>[] {
    const location = snapshot.locations.find(candidate => candidate.locationId === interaction.locationId);
    if (!location) return [];
    const internalRemaining = pending ? location.previewRemainingInternal : location.remainingInternal;
    if (interaction.kind === 'internal') {
        const amount = delta > 0 ? Math.min(delta, internalRemaining) : delta;
        return amount === 0 ? [] : [{ interaction, delta: amount }];
    }
    const face = location.armor.find(candidate => candidate.faceId === interaction.faceId);
    if (!face) return [];
    const internal = { kind: 'internal' as const, locationId: location.locationId, context: interaction.context };
    const armorRemaining = pending ? face.previewRemaining : face.remaining;
    const [first, firstAmount, second] = delta > 0
        ? [interaction, Math.min(delta, armorRemaining), internal] as const
        : location.combinedPips
            ? [internal, -Math.min(-delta, location.maximumInternal - internalRemaining), interaction] as const
            : [interaction, delta, internal] as const;
    return [
        { interaction: first, delta: firstAmount },
        // Damage beyond the remaining structure has nowhere left to go in this location.
        { interaction: second, delta: delta > 0 ? Math.min(delta - firstAmount, internalRemaining) : delta - firstAmount },
    ].filter(part => part.delta !== 0);
}

/** Every Elevation up to 20, then coarser steps to the ceiling, and the current Elevation. */
/** The Elevation picker lists 0 to 20, and the unit's own when higher; its last choice asks for a higher one. */
const LISTED_ELEVATIONS = 20;
const TYPED_ELEVATION = 'typed';

function elevationChoices(current: number): PickerChoice[] {
    const listed = [...new Set([...Array.from({ length: LISTED_ELEVATIONS + 1 }, (_, value) => value), current])]
        .sort((left, right) => left - right);
    return [...listed.map(value => ({ label: String(value), value })), { label: '...', value: TYPED_ELEVATION }];
}
