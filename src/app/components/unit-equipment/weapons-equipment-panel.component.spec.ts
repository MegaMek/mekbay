// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { ArtilleryRange } from '../../models/rules/artillery-range';

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';

import { asComponentId, asLocationId } from '../../models/entity/entity-identifiers';
import { TestBipedMekEntity } from '../../models/entity/testing/test-entities';
import { asEncounterTargetId } from '../../models/runtime/encounter-runtime';
import type { CBTEquipmentInteraction } from '../../models/cbt-force.types';
import type { EquipmentPanelComponent, MekPhysicalAttackRow } from '../../models/runtime/equipment-panel';
import type { EquipmentPanelRuntimeController } from './equipment-panel-runtime.controller';
import { WeaponsEquipmentPanelComponent } from './weapons-equipment-panel.component';
import { asUnitUuid } from '../../services/unit-catalog/unit-catalog.types';
import { InventoryControlOpforService } from '../../services/inventory-control-opfor.service';
import { OverlayManagerService } from '../../services/overlay-manager.service';

const ZERO_HIT = Object.freeze({
    profile: Object.freeze([0]),
    value: 0,
    changed: false,
    weakened: false,
    modifierBreakdown: Object.freeze([]),
});
const ZERO_HITS_BY_RANGE = Object.freeze({
    short: ZERO_HIT,
    medium: ZERO_HIT,
    long: ZERO_HIT,
    extreme: ZERO_HIT,
});

function createRuntime() {
    const weaponId = asComponentId('component:laser');
    const ammoId = asComponentId('component:ammo');
    const weaponRow = {
        componentId: weaponId,
        label: 'Large Laser',
        profile: { stats: { toHitModifier: 0 } },
        locations: [{ locationId: 'location:ra', code: 'RA', status: 'available', exposed: false }],
        status: 'available',
        previewStatus: 'available',
        modes: ['Standard', 'Rapid'],
        defaultMode: 'Standard',
        mode: 'Standard',
        jammed: false,
        weapon: {
            heat: 8,
            firingHeat: 8,
            selectable: true,
            damage: 8,
            damageText: '8',
            damageTextByRange: { short: '8', medium: '8', long: '8', extreme: '8' },
            hit: { default: ZERO_HIT, byRange: ZERO_HITS_BY_RANGE, indirectByRange: ZERO_HITS_BY_RANGE },
            toHitModifier: 0,
            hitModifierBreakdown: [],
            ranges: [5, 10, 15, 20],
            minimumRange: 0,
            ammoSources: [{
                componentId: ammoId,
                label: 'Laser Magazine',
                location: 'RT',
                status: 'available',
                munitionKey: 'ammo:laser',
                remaining: 4,
                capacity: 5,
                loadouts: [],
            }],
        },
    } as unknown as EquipmentPanelComponent;
    const ammoRow = {
        componentId: ammoId,
        label: 'Laser Magazine',
        locations: [{ locationId: 'location:rt', code: 'RT', status: 'available', exposed: false }],
        status: 'available',
        previewStatus: 'available',
        modes: [],
        jammed: false,
        ammo: {
            defaultMunitionKey: 'ammo:laser',
            munitionKey: 'ammo:laser',
            displayName: 'Laser Ammo',
            remaining: 4,
            capacity: 5,
            loadouts: [{ munitionKey: 'ammo:laser', displayName: 'Laser Ammo', capacity: 5, profile: {} }],
        },
    } as unknown as EquipmentPanelComponent;
    const physicalRow = {
        target: { kind: 'intrinsic', actionId: 'intrinsic:punch:LA' },
        label: 'Punch',
        locationIds: [asLocationId('location:la')],
        locationCodes: ['LA'],
        hitModifiers: [0],
        hitModifierBreakdown: [],
        available: true,
        selectable: true,
        firingHeat: 0,
        meetsWaterCover: true,
        effect: {
            kind: 'damage', damage: 5, maximumDamage: 5, baseDamage: 5,
            weakened: false, boosted: false,
        },
    } as const satisfies MekPhysicalAttackRow;
    const chargeRow = {
        ...physicalRow,
        target: { kind: 'intrinsic', actionId: 'intrinsic:charge' },
        label: 'Charge',
        locationIds: [],
        locationCodes: [],
        hitModifiers: ['versus'],
    } as const satisfies MekPhysicalAttackRow;
    const selectTarget = jasmine.createSpy('selectTarget').and.resolveTo();
    const selectPhysicalTarget = jasmine.createSpy('selectPhysicalTarget').and.resolveTo();
    const configureAmmo = jasmine.createSpy('configureAmmo').and.resolveTo();
    const changeStatus = jasmine.createSpy('changeStatus').and.resolveTo();
    const chooseInteraction = jasmine.createSpy('chooseInteraction').and.resolveTo();
    const fire = jasmine.createSpy('fire').and.resolveTo();
    const reorderEquipmentRows = jasmine.createSpy('reorderEquipmentRows').and.resolveTo();
    const interaction = {
        componentId: weaponId,
        componentLabel: 'Large Laser',
        choices: [{
            command: {
                instanceId: 'unit:1',
                entityUuid: asUnitUuid('019f6767-0dcb-7bb8-992f-aef08202f5e1'),
                componentId: weaponId,
                handlerId: 'equipment-power-handler',
                value: 'off',
            },
            interactionKind: 'equipment-power',
            label: 'Power off',
            active: false,
            disabled: false,
            displayType: 'button',
        }],
    } as const satisfies CBTEquipmentInteraction;
    const snapshot = {
        displayName: 'Crab CRB-20',
        unitType: 'Mek',
        tracksHeat: true,
        ruleset: 'core-2026',
        stateRevision: 1,
        targetRegistryRevision: 1,
        crew: { gunnery: 3, piloting: 4 },
        components: [weaponRow, ammoRow],
        physicalAttacks: [physicalRow, chargeRow],
        targets: [],
        heat: { current: 0, pending: null, sinksOff: 0 },
    } as const;
    const runtime = {
        snapshot: () => snapshot,
        weapons: () => [weaponRow],
        equipment: () => [],
        ammo: () => [ammoRow],
        interactions: () => [interaction],
        member: {
            id: 'unit:1',
            entity: new TestBipedMekEntity(),
            force: {
                readOnly: () => false,
                getMekTurnPanelSnapshot: () => ({ movementState: { movement: null } }),
            },
        },
        locations: () => 'RA',
        weaponDamage: () => '8',
        physicalDamage: () => '5',
        selectedTarget: () => '',
        selectedAmmo: () => `${ammoId}\u0000ammo:laser`,
        interaction: jasmine.createSpy('interaction').and.callFake(
            (row: EquipmentPanelComponent) => row.componentId === weaponId ? interaction : undefined,
        ),
        selectedHeatProjection: () => null,
        attackContext: () => ({
            gunnery: 4,
            pilotingSkill: 5,
            movementMode: null,
            allowExtremeRange: true,
            missingMovementModifier: false,
            attackModifierBreakdown: [],
            c3Available: false,
            c3DegradationSource: 'none',
        }),
        supportsMekTurnTools: () => true,
        selectTarget,
        selectPhysicalTarget,
        selectWeaponAmmo: jasmine.createSpy('selectWeaponAmmo').and.resolveTo(),
        configureAmmo,
        changeStatus,
        chooseInteraction,
        resetSelections: jasmine.createSpy('resetSelections').and.resolveTo(),
        hasSelections: () => false,
        fire,
        reorderEquipmentRows,
    } as unknown as EquipmentPanelRuntimeController;
    return {
        runtime, weaponRow, ammoRow, physicalRow, selectTarget, selectPhysicalTarget,
        configureAmmo, changeStatus, chooseInteraction, fire, reorderEquipmentRows,
    };
}

function createMachineGunArrayRuntime(
    mode: 'Linked' | 'Off' = 'Linked',
    ruleset: 'core-2026' | 'total-warfare' = 'core-2026',
    unavailableMember = -1,
) {
    const base = createRuntime();
    const controllerId = asComponentId('component:mga');
    const memberIds = [0, 1, 2].map(index => asComponentId(`component:mg-${index + 1}`));
    const relation = Object.freeze({
        kind: 'machine-gun-array' as const,
        controllerId,
        memberIds: Object.freeze(memberIds),
    });
    const members = Object.freeze(memberIds.map((componentId, index) => Object.freeze({
        componentId,
        status: index === unavailableMember ? 'destroyed' as const : 'available' as const,
        operational: index !== unavailableMember,
    })));
    const operationalMemberIds = Object.freeze(members
        .filter(member => member.operational)
        .map(member => member.componentId));
    const controllerFacts = Object.freeze({
        relation,
        role: 'controller' as const,
        subjectId: controllerId,
        controllerStatus: 'available' as const,
        controllerMode: mode,
        members,
        operationalMemberIds,
        canFire: mode === 'Linked' && operationalMemberIds.length > 0,
    });
    const controller = {
        ...base.weaponRow,
        componentId: controllerId,
        label: 'Machine Gun Array',
        modes: ['Linked', 'Off'],
        defaultMode: 'Linked',
        mode,
        bay: controllerFacts,
        weapon: { ...base.weaponRow.weapon!, selectable: controllerFacts.canFire },
    } satisfies EquipmentPanelComponent;
    const memberRows = memberIds.map((componentId, index) => {
        const operational = index !== unavailableMember;
        return {
            ...base.weaponRow,
            componentId,
            label: `Machine Gun ${index + 1}`,
            status: operational ? 'available' as const : 'destroyed' as const,
            previewStatus: operational ? 'available' as const : 'destroyed' as const,
            modes: [],
            defaultMode: undefined,
            mode: undefined,
            bay: Object.freeze({
                relation,
                role: 'member' as const,
                subjectId: componentId,
                controllerStatus: 'available' as const,
                controllerMode: mode,
                members,
                operationalMemberIds,
                canFire: operational && mode === 'Off',
            }),
            weapon: { ...base.weaponRow.weapon!, selectable: operational && mode === 'Off' },
        } satisfies EquipmentPanelComponent;
    });
    const rows = [memberRows[1]!, controller, memberRows[0]!, memberRows[2]!];
    const snapshot = Object.freeze({
        ...base.runtime.snapshot(),
        ruleset,
        components: rows,
    });
    const runtime = {
        ...base.runtime,
        snapshot: () => snapshot,
        weapons: () => rows,
        equipment: () => [],
        interactions: () => [],
        interaction: () => undefined,
        locations: () => 'LT',
    } as unknown as EquipmentPanelRuntimeController;
    return { runtime, controller, memberRows };
}

function createComponent(runtime: EquipmentPanelRuntimeController) {
    TestBed.configureTestingModule({ imports: [WeaponsEquipmentPanelComponent] });
    const fixture = TestBed.createComponent(WeaponsEquipmentPanelComponent);
    fixture.componentRef.setInput('runtime', runtime);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance };
}

describe('WeaponsEquipmentPanelComponent', () => {
    it('aligns range values with their headings when optional columns change or a row omits Min', () => {
        const { runtime } = createRuntime();
        const { fixture } = createComponent(runtime);
        const panel = fixture.nativeElement as HTMLElement;
        const target = { targetId: asEncounterTargetId('target:a'), letter: 'A', name: 'Target A', color: '#123456', readOnly: false };
        const center = (element: Element) => {
            const { left, width } = element.getBoundingClientRect();
            return left + width / 2;
        };

        for (const width of [800, 1440]) {
            panel.style.width = width + 'px';
            for (const allowExtremeRange of [false, true]) {
                for (const tracksHeat of [false, true]) {
                    fixture.componentRef.setInput('runtime', {
                        ...runtime,
                        snapshot: () => ({ ...runtime.snapshot(), tracksHeat, targets: tracksHeat ? [] : [target] }),
                        attackContext: () => ({ ...runtime.attackContext(), allowExtremeRange }),
                    });
                    fixture.detectChanges();
                    const headings = panel.querySelectorAll('.weapon-equipment-header .range-header');
                    expect(headings[0].getBoundingClientRect().width).toBeGreaterThan(0);
                    for (const row of panel.querySelectorAll('.weapon-equipment-row')) {
                        const cells = row.querySelectorAll('.range-cell');
                        expect(cells.length).toBe(allowExtremeRange ? 4 : 3);
                        cells.forEach((cell, index) => {
                            expect(center(cell)).withContext(`${width}px ${cell.getAttribute('data-label')}`)
                                .toBeCloseTo(center(headings[index]), 0);
                        });
                    }
                }
            }
        }
    });

    it('shows the mapsheet legend only while a displayed weapon range carries the double dagger', () => {
        const { runtime, weaponRow } = createRuntime();
        const { fixture } = createComponent(runtime);
        const panel = fixture.nativeElement as HTMLElement;
        expect(panel.querySelector('.range-footnote')).toBeNull();
        const artillery = ArtilleryRange.fromWeapon('ARROW_IV', 8)!;
        for (const [ruleset, range, note, width] of [
            ['core-2026', artillery, '‡ distance in mapsheets. See Core p. 182 (Artillery) and p. 63 (To-hit).', 360],
            ['total-warfare', artillery, '‡ distance in mapsheets. See Artillery (TO:AR, pp. 147–154).', 960],
            ['total-warfare', ArtilleryRange.airDefense, undefined, 960],
        ] as const) {
            panel.style.width = width + 'px';
            const arrow = { ...weaponRow, weapon: { ...weaponRow.weapon!, artilleryRange: range } };
            fixture.componentRef.setInput('runtime', { ...runtime, weapons: () => [arrow],
                snapshot: () => ({ ...runtime.snapshot(), ruleset }) });
            fixture.detectChanges();
            expect(panel.querySelector('.range-long')?.textContent?.trim()).toBe(range.rangeTexts[2]);
            const ranged = panel.querySelector('.weapon-equipment-section')!;
            expect(ranged.querySelector('.section-title-text')?.textContent).toBe('Ranged Weapons');
            const footnote = ranged.querySelector('.weapon-equipment-list + .range-footnote:last-child');
            expect(footnote?.textContent?.trim()).toBe(note);
            expect(panel.querySelectorAll('.range-footnote').length).toBe(note ? 1 : 0);
            if (footnote) {
                const heading = getComputedStyle(ranged.querySelector('.section-title')!);
                expect(getComputedStyle(footnote).paddingInline).toBe(heading.paddingInline);
            }
        }
    });

    it('shows the targeted artillery distance in Med and highlights Lng only on the maximum mapsheet', () => {
        const { runtime, weaponRow } = createRuntime();
        const { fixture } = createComponent(runtime);
        const targetId = asEncounterTargetId('target:a');
        const artillery = ArtilleryRange.fromWeapon('ARROW_IV', 8)!;
        const arrow = { ...weaponRow, label: 'Arrow IV', weapon: { ...weaponRow.weapon!,
            artilleryRange: artillery, ranges: artillery.hexRanges, disabledTargetReasons: {},
            selection: { kind: 'target' as const, targetId },
        } };
        for (const [distance, mediumText, highlightedColumn] of [
            [17, '—', 'short'],
            [35, '3‡', 'medium'],
            [51, '3‡', 'medium'],
            [120, '—', 'long'],
            [136, '—', 'long'],
            [137, '9‡', null],
        ] as const) {
            const target = { targetId, letter: 'A', name: 'Target A', color: '#123456', readOnly: false, local: { distance } };
            fixture.componentRef.setInput('runtime', { ...runtime, weapons: () => [arrow],
                snapshot: () => ({ ...runtime.snapshot(), components: [arrow], targets: [target] }) });
            fixture.detectChanges();
            const row = (fixture.nativeElement as HTMLElement).querySelector('.weapon-equipment-row')!;
            expect(row.querySelector('.range-medium')?.textContent?.trim()).withContext(`${distance} hexes`).toBe(mediumText);
            expect(row.querySelector('.range-long')?.textContent?.trim()).toBe('8‡');
            const highlighted = row.querySelectorAll('.selected-range');
            expect(highlighted.length).toBe(highlightedColumn ? 1 : 0);
            if (highlightedColumn) expect(highlighted[0].classList).toContain(`range-${highlightedColumn}`);
        }
    });

    it('selects a tactical weapon from its name while leaving secondary controls independent', () => {
        const harness = createRuntime();
        const { fixture, component } = createComponent(harness.runtime);
        fixture.detectChanges();
        const row = fixture.nativeElement.querySelector('.weapon-equipment-row') as HTMLElement;
        (row.querySelector('.equipment-name') as HTMLElement).click();
        expect(harness.selectTarget).toHaveBeenCalledOnceWith([harness.weaponRow], 'selected');
        harness.selectTarget.calls.reset();
        (row.querySelector('.secondary-controls-toggle') as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(harness.selectTarget).not.toHaveBeenCalled();
        expect(component.expandedControls().has(harness.weaponRow.componentId)).toBeTrue();
        expect(row.classList.contains('controls-expanded')).toBeTrue();
    });

    it('does not toggle a tactical selection twice when a checkbox or range is clicked', () => {
        const harness = createRuntime();
        const { fixture } = createComponent(harness.runtime);
        fixture.detectChanges();
        const row = fixture.nativeElement.querySelector('.weapon-equipment-row') as HTMLElement;
        (row.querySelector('.select-cell input') as HTMLInputElement).click();
        expect(harness.selectTarget).toHaveBeenCalledOnceWith([harness.weaponRow], 'selected');
        harness.selectTarget.calls.reset();
        (row.querySelector('.range-short') as HTMLButtonElement).click();
        expect(harness.selectTarget).toHaveBeenCalledOnceWith([harness.weaponRow], 'range:short');
    });

    for (const selection of [
        { kind: 'selected' },
        { kind: 'manual-range', range: 'long' },
    ] as const) {
        it(`assigns a target from the yellow square when a target becomes available for a ${selection.kind} weapon`, () => {
            TestBed.overrideProvider(InventoryControlOpforService, { useValue: { targetName: (_id: string, name: string) => name } });
            const harness = createRuntime();
            const target = { targetId: asEncounterTargetId('target:a'), letter: 'A', name: 'Target A', color: '#123456',
                readOnly: false, unitType: 'terrain' as const };
            let weaponRow: EquipmentPanelComponent = { ...harness.weaponRow, weapon: {
                ...harness.weaponRow.weapon!, selection, disabledTargetReasons: {},
            } };
            let targets: (typeof target)[] = [];
            const runtime = {
                ...harness.runtime, weapons: () => [weaponRow],
                snapshot: () => ({ ...harness.runtime.snapshot(), components: [weaponRow, harness.ammoRow], targets }),
            } as unknown as EquipmentPanelRuntimeController;
            const { fixture } = createComponent(runtime);
            const row = () => (fixture.nativeElement as HTMLElement).querySelector('.weapon-equipment-row')!;
            expect(row().querySelector<HTMLInputElement>('.select-cell input')?.checked).toBeTrue();

            targets = [target];
            fixture.componentRef.setInput('runtime', { ...runtime });
            fixture.detectChanges();
            const square = row().querySelector<HTMLButtonElement>('.select-cell button.bt-checkbox.checked')!;
            const overlay = TestBed.inject(OverlayContainer).getContainerElement();
            const open = spyOn(TestBed.inject(OverlayManagerService), 'createManagedOverlay').and.callThrough();
            square.click();
            expect(open.calls.mostRecent().args[1]).toBe(square);
            expect(harness.selectTarget).not.toHaveBeenCalled();
            const targetChoice = overlay.querySelector<HTMLButtonElement>('.target-choices button')!;
            expect(targetChoice.textContent).toContain('Target A');
            targetChoice.click();
            expect(harness.selectTarget).toHaveBeenCalledOnceWith([weaponRow], target.targetId);

            weaponRow = { ...weaponRow, weapon: { ...weaponRow.weapon!, selection: { kind: 'target', targetId: target.targetId } } };
            fixture.componentRef.setInput('runtime', { ...runtime });
            fixture.detectChanges();
            const assigned = row().querySelector<HTMLButtonElement>('.select-cell button')!;
            expect(assigned.textContent?.trim()).toBe('A');
            row().querySelector<HTMLElement>('.equipment-name')!.click();
            expect(open.calls.mostRecent().args[1]).toBe(assigned);
            overlay.querySelector<HTMLButtonElement>('button[aria-label="No target"]')!.click();
            expect(harness.selectTarget).toHaveBeenCalledWith([weaponRow], '');
        });
    }

    it('selects every usable ranged weapon from the group checkbox in one runtime call', () => {
        const harness = createRuntime();
        const secondRow = { ...harness.weaponRow, componentId: asComponentId('component:laser-2') };
        const destroyedRow = {
            ...harness.weaponRow,
            componentId: asComponentId('component:laser-3'),
            status: 'destroyed',
            previewStatus: 'destroyed',
        } as EquipmentPanelComponent;
        const weapons = [harness.weaponRow, secondRow, destroyedRow];
        const snapshot = { ...harness.runtime.snapshot(), components: [...weapons, harness.ammoRow] };
        const runtime = {
            ...harness.runtime,
            snapshot: () => snapshot,
            weapons: () => weapons,
        } as unknown as EquipmentPanelRuntimeController;
        const { fixture } = createComponent(runtime);

        (fixture.nativeElement.querySelector('.ranged-select-all') as HTMLInputElement).click();

        expect(harness.selectTarget).toHaveBeenCalledOnceWith([harness.weaponRow, secondRow], 'selected');
    });

    it('prevents weapon selection from a read-only tactical row', () => {
        const harness = createRuntime();
        spyOn(harness.runtime.member.force, 'readOnly').and.returnValue(true);
        const { fixture } = createComponent(harness.runtime);

        (fixture.nativeElement.querySelector('.equipment-name') as HTMLElement).click();

        expect(harness.selectTarget).not.toHaveBeenCalled();
    });

    it('groups a linked MGA under its controller and exposes one logical fire/ammo control', () => {
        const harness = createMachineGunArrayRuntime();
        const { fixture, component } = createComponent(harness.runtime);
        const ranged = component.groups()[0]!;
        const rangedElement = fixture.nativeElement.querySelectorAll('.weapon-equipment-section')[0] as HTMLElement;
        const rows = Array.from(
            rangedElement.querySelectorAll('.weapon-equipment-row'),
        ) as HTMLElement[];

        expect(ranged.rows.map(row => row.id)).toEqual([
            'component:mga',
            'component:mg-1',
            'component:mg-2',
            'component:mg-3',
        ]);
        expect(rows[0]!.classList).toContain('mga-array-row');
        expect(rows.slice(1).every(row => row.classList.contains('mga-member-controlled'))).toBeTrue();
        expect(rows.slice(1).every(row => row.querySelector('.mga-branch') !== null)).toBeTrue();
        expect(rows.flatMap(row => Array.from(row.querySelectorAll('.select-cell input, .select-cell button'))))
            .toHaveSize(1);
        expect(rangedElement.querySelectorAll('.ammo-cell')).toHaveSize(1);
        expect(component.machineGunArraySummary(ranged.rows[0]!))
            .toBe('3 guns · 3 ammo/attack · Cluster +2');
        expect(ranged.rows.slice(1).map(row => component.machineGunArrayMemberSummary(row)))
            .toEqual(['Linked', 'Linked', 'Linked']);
    });

    it('restores individual MGA members while unlinked and uses the TW cluster label', () => {
        const unlinked = createMachineGunArrayRuntime('Off');
        const unlinkedView = createComponent(unlinked.runtime);
        const rows = unlinkedView.component.groups()[0]!.rows;
        const rangedElement = unlinkedView.fixture.nativeElement
            .querySelectorAll('.weapon-equipment-section')[0] as HTMLElement;

        expect(unlinkedView.component.isSelectable(rows[0]!)).toBeFalse();
        expect(rows.slice(1).every(row => unlinkedView.component.isSelectable(row))).toBeTrue();
        expect(rangedElement.querySelectorAll('.select-cell input')).toHaveSize(3);
        expect(rangedElement.querySelectorAll('.ammo-cell')).toHaveSize(3);
        expect(unlinkedView.component.machineGunArraySummary(rows[0]!))
            .toBe('3 guns · Individual fire');
        expect(rows.slice(1).map(row => unlinkedView.component.machineGunArrayMemberSummary(row)))
            .toEqual(['Unlinked', 'Unlinked', 'Unlinked']);

    });

    it('uses an unmodified cluster-roll label for a Total Warfare MGA', () => {
        const tw = createMachineGunArrayRuntime('Linked', 'total-warfare');
        const twView = createComponent(tw.runtime);

        expect(twView.component.machineGunArraySummary(twView.component.groups()[0]!.rows[0]!))
            .toBe('3 guns · 3 ammo/attack · Cluster roll');
    });

    it('excludes an unavailable MGA member from controller counts without restoring its fire control', () => {
        const harness = createMachineGunArrayRuntime('Linked', 'core-2026', 1);
        const { component } = createComponent(harness.runtime);
        const rows = component.groups()[0]!.rows;

        expect(component.machineGunArraySummary(rows[0]!))
            .toBe('2/3 guns · 2 ammo/attack · Cluster +2');
        expect(rows.slice(1).map(row => component.machineGunArrayMemberSummary(row)))
            .toEqual(['Linked', 'Excluded from array', 'Linked']);
        expect(rows.slice(1).every(row => !component.isSelectable(row))).toBeTrue();
    });

    it('renders Entity/runtime rows through the original weapons panel', () => {
        const harness = createRuntime();
        const { fixture } = createComponent(harness.runtime);

        expect((Array.from(fixture.nativeElement.querySelectorAll('.section-title-text')) as Element[])
            .map(node => node.textContent?.trim())).toEqual(['Ranged Weapons', 'Physical Weapons']);
        expect(fixture.nativeElement.querySelector('.weapon-equipment-header .name-header')?.textContent?.trim()).toBe('Name');
        expect(fixture.nativeElement.querySelector('.weapon-equipment-row .name-cell')?.textContent).toContain('Large Laser');
        expect(fixture.nativeElement.querySelector('.weapon-equipment-row .heat-cell')?.textContent?.trim()).toBe('8');
        const physical = fixture.nativeElement.querySelectorAll('.weapon-equipment-section')[1];
        expect(physical.querySelector('.weapon-equipment-row .name-cell')?.textContent).toContain('Punch');
        expect(physical.querySelector('.weapon-equipment-row .hit-value')?.textContent?.trim()).toBe('+0');
        expect(physical.querySelector('.weapon-equipment-row .damage-cell')?.textContent?.trim()).toBe('5');
        const physicalRows = fixture.componentInstance.groups()[1]!.rows;
        expect(physicalRows[0]).toEqual(jasmine.objectContaining({
            id: 'physical:intrinsic:punch:LA',
            display: jasmine.objectContaining({ location: 'LA', heat: '—' }),
        }));
        expect(physicalRows[1]).toEqual(jasmine.objectContaining({
            id: 'physical:intrinsic:charge',
            display: jasmine.objectContaining({ location: '—', heat: '—' }),
        }));
        const rangedRow = fixture.componentInstance.groups()[0]!.rows[0]!;
        expect(fixture.componentInstance.ammoDropdownOptions(rangedRow)[0]).toEqual(jasmine.objectContaining({
            label: 'Laser Magazine (4/5)',
            trailingLabel: '(4/5)',
        }));
    });

    it('compares linked pilots for charge and DFA in the row, tooltip and target menu', () => {
        const { runtime } = createRuntime();
        const linked = asEncounterTargetId('opfor:target');
        const manual = asEncounterTargetId('manual');
        const snapshot = runtime.snapshot();
        const charge = snapshot.physicalAttacks[1];
        const targets = [linked, manual].map((targetId, index) => ({
            targetId, letter: 'AB'[index], name: targetId, color: '#fff', readOnly: false,
            local: { distance: 1, manualTnOverride: { modifier: 2 } },
        }));
        const defender = signal<{ piloting: number; immobile: boolean } | undefined>({ piloting: 3, immobile: false });
        const controller = {
            ...runtime,
            snapshot: () => ({ ...snapshot, targets, physicalAttacks: ['charge', 'death-from-above'].map(kind => ({
                ...charge, kind, label: kind, target: { kind: 'intrinsic', actionId: kind },
                selection: { kind: 'target', targetId: linked },
            })) }),
            defenderPiloting: (id: string) => id === linked ? defender() : undefined,
        } as unknown as EquipmentPanelRuntimeController;
        const { component, fixture } = createComponent(controller);
        const badges = () => [...(fixture.nativeElement as HTMLElement).querySelectorAll('.tn-value')]
            .map(element => element.textContent?.trim());
        expect(badges()).toEqual(['7', '7']);
        const rows = component.groups().flatMap(group => group.rows).filter(row => row.physical);
        expect(rows).toHaveSize(2);
        for (const row of rows) {
            // Piloting 4 + (4 - 3) + target 2
            expect(component.targetState(row).targetNumberText).toBe('7');
            expect(component.targetState(row).targetNumberTooltip).toContain({ label: 'Comparative Piloting', value: '+1' });
            expect(component['targetChoiceTargetNumberTexts'](row)).toEqual({ [linked]: '7', [manual]: 'Vs' });
        }
        defender.set({ piloting: 3, immobile: true });
        fixture.detectChanges();
        expect(badges()).toEqual(['6', '6']);
        defender.set(undefined);
        fixture.detectChanges();
        expect(badges()).toEqual(['Vs', 'Vs']);
    });

    it('shows Auto for a TW charge against a building without a defending pilot', () => {
        const { runtime } = createRuntime();
        const target = { id: asEncounterTargetId('building'), letter: 'A', name: 'Hangar', color: '', unitType: 'building' as const,
            readOnly: false, distance: 1, tnModifier: -4 };
        const controller = { ...runtime, snapshot: () => ({ ...runtime.snapshot(), ruleset: 'total-warfare',
            physicalAttacks: runtime.snapshot().physicalAttacks.map(row => ({ ...row, kind: 'charge' })) }) } as unknown as EquipmentPanelRuntimeController;
        const { component } = createComponent(controller);
        const row = component.groups().flatMap(group => group.rows).find(row => row.physical?.label === 'Charge')!;
        expect(component['createPhysicalTargetState'](row, target)).toEqual(jasmine.objectContaining({
            hitText: 'Auto', targetNumberText: 'Auto', invalidTarget: false,
        }));
    });

    it('renders ordinary equipment without requiring a weapon hit resolution', () => {
        const harness = createRuntime();
        const equipment = {
            ...harness.ammoRow,
            componentId: asComponentId('component:ecm'),
            label: 'Guardian ECM Suite',
            ammo: undefined,
            equipment: { toHitModifier: null },
        } as unknown as EquipmentPanelComponent;
        const runtime = {
            ...harness.runtime,
            equipment: () => [equipment],
            locations: (row: EquipmentPanelComponent) => row === equipment ? 'LT' : 'RA',
        } as unknown as EquipmentPanelRuntimeController;

        const { fixture, component } = createComponent(runtime);
        const equipmentGroup = component.groups().find(group => group.id === 'equipment')!;
        const state = component.targetState(equipmentGroup.rows[0]!);

        expect(state).toEqual(jasmine.objectContaining({
            hitText: '',
            damageText: '—',
            hitModifierTooltip: null,
            hitModifierWeakened: false,
            targetNumberText: '',
        }));
        expect(fixture.nativeElement.querySelectorAll('.weapon-equipment-section')).toHaveSize(3);
    });

    it('dispatches selection, range, ammo and lifecycle controls to the typed runtime owner', () => {
        const harness = createRuntime();
        const { fixture } = createComponent(harness.runtime);

        (fixture.nativeElement.querySelector('.weapon-equipment-row .bt-checkbox') as HTMLInputElement).click();
        (fixture.nativeElement.querySelector('.range-short') as HTMLButtonElement).click();
        (fixture.nativeElement.querySelector('.ammo-stepper-button') as HTMLButtonElement).click();
        (fixture.nativeElement.querySelector('.controls-cell .bt-button') as HTMLButtonElement).click();

        expect(harness.selectTarget).toHaveBeenCalledWith([harness.weaponRow], 'selected');
        expect(harness.selectTarget).toHaveBeenCalledWith([harness.weaponRow], 'range:short');
        expect(harness.configureAmmo).toHaveBeenCalledWith(harness.ammoRow, 'ammo:laser', 3);
        expect(harness.chooseInteraction).toHaveBeenCalled();
    });

    it('dispatches physical selection through the typed action owner', () => {
        const harness = createRuntime();
        const { fixture } = createComponent(harness.runtime);
        const physical = fixture.nativeElement.querySelectorAll('.weapon-equipment-section')[1];

        (physical.querySelector('.weapon-equipment-row .bt-checkbox') as HTMLInputElement).click();

        expect(harness.selectPhysicalTarget).toHaveBeenCalledWith(harness.physicalRow, 'selected');
    });

    it('stores reordered physical rows as canonical-index presentation state', () => {
        const harness = createRuntime();
        const { component } = createComponent(harness.runtime);
        const physical = component.groups()[1]!;

        component.drop({ previousIndex: 0, currentIndex: 1 } as never, physical);

        expect(harness.reorderEquipmentRows).toHaveBeenCalledOnceWith('physical', [1, 0]);
    });

    it('does not expose raw catalog modes without a runtime interaction handler', () => {
        const harness = createRuntime();
        (harness.runtime.interaction as jasmine.Spy).and.returnValue(undefined);
        const { fixture, component } = createComponent(harness.runtime);
        const row = component.groups()[0]!.rows[0]!;

        expect(row.component?.modes).toEqual(['Standard', 'Rapid']);
        expect(component.modeChoice(row)).toBeUndefined();
        expect(fixture.nativeElement.querySelector('.mode-choice')).toBeNull();
    });

    it('hides direct component damage controls for Meks', () => {
        const mek = createRuntime();
        const mekView = createComponent(mek.runtime);
        const mekRow = mekView.component.groups()[0]!.rows[0]!;
        const destroyedMekRow = {
            ...mekRow,
            component: { ...mekRow.component!, previewStatus: 'destroyed' } as EquipmentPanelComponent,
        };

        expect(mekView.component.canMarkHit(mekRow)).toBeFalse();
        expect(mekView.component.canRepair(destroyedMekRow)).toBeFalse();
        expect((Array.from(mekView.fixture.nativeElement.querySelectorAll('.controls-cell button')) as HTMLElement[])
            .some(button => button.textContent?.trim() === 'HIT')).toBeFalse();
    });

    it('keeps direct component damage controls for non-Meks', () => {
        const harness = createRuntime();
        const nonMekRuntime = {
            ...harness.runtime,
            supportsMekTurnTools: () => false,
        } as unknown as EquipmentPanelRuntimeController;
        const nonMekView = createComponent(nonMekRuntime);
        const nonMekRow = nonMekView.component.groups()[0]!.rows[0]!;
        const destroyedNonMekRow = {
            ...nonMekRow,
            component: { ...nonMekRow.component!, previewStatus: 'destroyed' } as EquipmentPanelComponent,
        };

        expect(nonMekView.component.canMarkHit(nonMekRow)).toBeTrue();
        expect(nonMekView.component.canRepair(destroyedNonMekRow)).toBeTrue();
        const buttons = Array.from(nonMekView.fixture.nativeElement.querySelectorAll('.controls-cell button')) as HTMLButtonElement[];
        buttons.find(button => button.textContent?.trim() === 'HIT')!.click();
        expect(harness.changeStatus).toHaveBeenCalledOnceWith(nonMekRow.component);
    });

    it('fires only through the retained runtime command', async () => {
        const harness = createRuntime();
        const { component } = createComponent(harness.runtime);

        await component.consumeSelectedHeatAndAmmo();

        expect(harness.fire).toHaveBeenCalledOnceWith();
    });

    it('has no legacy unit or context inputs', () => {
        expect(Object.hasOwn(WeaponsEquipmentPanelComponent.prototype, 'unit')).toBeFalse();
        expect(Object.hasOwn(WeaponsEquipmentPanelComponent.prototype, 'context')).toBeFalse();
    });
});
