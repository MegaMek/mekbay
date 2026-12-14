// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { DialogRef, DIALOG_DATA } from '@angular/cdk/dialog';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';

import type { CBTMekForceMember } from '../../models/force-member.model';
import type { ComponentId } from '../../models/entity/entity-identifiers';
import { TestBipedMekEntity } from '../../models/entity/testing/test-entities';
import type { EquipmentPanelComponent } from '../../models/runtime/equipment-panel';
import { KeyboardShortcutService } from '../../services/keyboard-shortcut.service';
import { OptionsService } from '../../services/options.service';
import { ToastService } from '../../services/toast.service';
import { AmmoLoadoutDialogComponent, type AmmoLoadoutDialogData } from './ammo-loadout-dialog.component';

interface MemberFixture {
    readonly id: string;
    readonly chassis: string;
    readonly model: string;
}

function createMembers(definitions: readonly MemberFixture[]): CBTMekForceMember[] {
    const changed = new Subject<void>();
    let members: CBTMekForceMember[] = [];
    const byId = new Map(definitions.map(definition => [definition.id, definition] as const));
    const force = {
        changed,
        sessionChanged: new Subject<void>(),
        members: () => members,
        readOnly: () => false,
        getWeaponAttackContext: () => ATTACK_CONTEXT,
        getEquipmentPanelSnapshot: (id: string) => {
            const definition = byId.get(id)!;
            return {
                displayName: `${definition.chassis} ${definition.model}`,
                unitType: 'Mek',
                tracksHeat: true,
                stateRevision: 1,
                targetRegistryRevision: 1,
                crew: { gunnery: 3, piloting: 4 },
                components: [],
                physicalAttacks: [],
                targets: [],
                heat: { current: 0, pending: null, sinksOff: 0 },
            };
        },
        getEquipmentInteractions: () => [],
        getAttackerTargeting: () => ({ stateRevision: 1, registryRevision: 1, state: {} }),
        getC3State: () => 'none',
        getMekRecordSheetSnapshot: () => ({ conditions: [] }),
    };
    members = definitions.map(definition => {
        const entity = new TestBipedMekEntity();
        entity.chassis.set(definition.chassis);
        entity.model.set(definition.model);
        return {
            kind: 'cbt',
            id: definition.id,
            entity,
            force,
        } as unknown as CBTMekForceMember;
    });
    return members;
}

function createMember(): CBTMekForceMember {
    return createMembers([{
        id: 'unit:crab',
        chassis: 'Crab',
        model: 'CRB-20',
    }])[0]!;
}

function createDialog(data: AmmoLoadoutDialogData) {
    const dialogRef = { close: jasmine.createSpy('close') };
    const toast = jasmine.createSpyObj('ToastService', ['showToast']);
    const keyboardShortcuts = { register: jasmine.createSpy('register') };
    TestBed.configureTestingModule({
        imports: [AmmoLoadoutDialogComponent],
        providers: [
            { provide: DIALOG_DATA, useValue: data },
            { provide: DialogRef, useValue: dialogRef },
            { provide: OptionsService, useValue: {
                options: () => ({ trackPhaseAndTurn: true }),
                cbtAutomationMode: () => 'yes',
            } },
            { provide: ToastService, useValue: toast },
            { provide: KeyboardShortcutService, useValue: keyboardShortcuts },
        ],
    });
    const fixture = TestBed.createComponent(AmmoLoadoutDialogComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, dialogRef, keyboardShortcuts };
}

describe('AmmoLoadoutDialogComponent', () => {
    it('uses the chosen name order even when the runtime snapshot contains the canonical title', () => {
        const member = createMember();
        member.entity.chassis.set('Mad Cat');
        member.entity.clanName.set('Timber Wolf');
        const { component } = createDialog({ member });
        spyOn(TestBed.inject(OptionsService), 'options').and.returnValue({ displayUnitNameFormat: 'clanInnerSphere' } as never);
        expect(component.unitTitle()).toBe('Timber Wolf (Mad Cat) CRB-20');
        expect(component.unitChassis(member)).toBe('Timber Wolf (Mad Cat)');
    });

    it('opens the ammo loadout directly for the sheet unit', () => {
        const { fixture, component } = createDialog({ member: createMember() });

        expect(fixture.nativeElement.querySelector('[role="tablist"]')).toBeNull();
        expect(component.unitTitle()).toBe('Crab CRB-20');
        expect(fixture.nativeElement.querySelector('ammo-loadout-panel')).not.toBeNull();
        expect(fixture.nativeElement.querySelector('weapons-equipment-panel')).toBeNull();
        expect(fixture.nativeElement.querySelector('button[aria-label="Reset ammo loadout"]')).toBeNull();
    });

    it('dismisses the loadout dialog from its footer', () => {
        const { fixture, dialogRef } = createDialog({ member: createMember() });

        expect(fixture.nativeElement.querySelector('.wide-dialog-title button')).toBeNull();
        const footer = fixture.nativeElement.querySelector('.ammo-loadout-dialog-footer-center') as HTMLElement;
        expect(footer.textContent).toContain('DISMISS');
        (footer.querySelector('button:last-child') as HTMLButtonElement).click();
        expect(dialogRef.close).toHaveBeenCalledOnceWith();
    });

    it('shows the matching reset action for the loadout and disables it while busy or unchanged', () => {
        const { fixture, component } = createDialog({ member: createMember() });
        const runtime = component.runtime();
        const reset = spyOn(runtime, 'resetAmmoLoadout').and.resolveTo();
        const row: EquipmentPanelComponent = {
            componentId: 'mount:ammo' as ComponentId,
            label: 'AC/10 Ammo',
            locations: [],
            status: 'available',
            previewStatus: 'available',
            modes: [],
            jammed: false,
            ammo: {
                defaultMunitionKey: 'AC10', munitionKey: 'AC10', displayName: 'AC/10 Ammo',
                capacity: 10, remaining: 3,
                loadouts: [{ munitionKey: 'AC10', displayName: 'AC/10 Ammo', capacity: 10, equipment: {} as never }],
            },
        };
        runtime.snapshot.update(panel => ({ ...panel, components: [row] }));
        fixture.detectChanges();

        const button = fixture.nativeElement.querySelector(
            '.ammo-loadout-dialog-footer-center button[aria-label="Reset ammo loadout"]',
        ) as HTMLButtonElement;
        const dismiss = button.nextElementSibling as HTMLButtonElement;
        expect(button.offsetWidth).toBe(button.offsetHeight);
        expect(button.offsetHeight).toBe(dismiss.offsetHeight);
        expect(button.disabled).toBeFalse();
        button.click();
        expect(reset).toHaveBeenCalledOnceWith();

        runtime.busy.set(true);
        fixture.detectChanges();
        expect(button.disabled).toBeTrue();
        runtime.busy.set(false);
        runtime.snapshot.update(panel => ({
            ...panel, components: [{ ...row, ammo: { ...row.ammo!, remaining: 10 } }],
        }));
        fixture.detectChanges();
        expect(button.disabled).toBeTrue();
        spyOn(runtime.member.force, 'readOnly').and.returnValue(true);
        runtime.snapshot.update(panel => ({ ...panel, components: [row] }));
        fixture.detectChanges();
        expect(button.disabled).toBeTrue();
    });

    it('ports previous/next navigation over direct force members and updates page selection', () => {
        const [first, second] = createMembers([
            { id: 'unit:crab', chassis: 'Crab', model: 'CRB-20' },
            { id: 'unit:atlas', chassis: 'Atlas', model: 'AS7-D' },
        ]);
        const onMemberChange = jasmine.createSpy('onMemberChange');
        const { fixture, component } = createDialog({ member: first!, onMemberChange });

        expect(component.hasPrev()).toBeFalse();
        expect(component.hasNext()).toBeTrue();
        expect(fixture.nativeElement.querySelector('.footer-nav-right')).not.toBeNull();

        component.onNext();
        fixture.detectChanges();

        expect(component.unit()).toBe(second!);
        expect(component.runtime().member).toBe(second!);
        expect(component.unitTitle()).toBe('Atlas AS7-D');
        expect(onMemberChange).toHaveBeenCalledOnceWith(second!, 1);
        expect(component.hasPrev()).toBeTrue();
        expect(component.hasNext()).toBeFalse();
    });

    it('registers production left/right shortcuts for direct member navigation', () => {
        const [first, second] = createMembers([
            { id: 'unit:crab', chassis: 'Crab', model: 'CRB-20' },
            { id: 'unit:atlas', chassis: 'Atlas', model: 'AS7-D' },
        ]);
        const { component, keyboardShortcuts } = createDialog({ member: first! });
        const registration = keyboardShortcuts.register.calls.mostRecent().args[0];

        expect(registration.handle(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBeTrue();
        expect(component.unit()).toBe(second!);
        expect(registration.handle(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))).toBeTrue();
        expect(component.unit()).toBe(first!);
        expect(registration.handle(new KeyboardEvent('keydown', { key: 'ArrowRight', ctrlKey: true }))).toBeFalse();
    });
});

const ATTACK_CONTEXT = Object.freeze({
    gunnery: 4,
    pilotingSkill: 5,
    movementMode: null,
    allowExtremeRange: false,
    missingMovementModifier: false,
    attackModifierBreakdown: [],
    c3Available: false,
    c3DegradationSource: 'none' as const,
});
