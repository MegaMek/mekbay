// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { asComponentId, asCrewPositionId, asCriticalSlotId, asLocationId } from '../entity/entity-identifiers';
import {
    MAX_MEK_TURN_COLLECTION_ENTRIES,
    MekTurnStateValidationError,
    canonicalizeMekTurnStateV2,
    createPristineMekTurnStateV2,
    deserializeMekTurnStateV2,
    mekTurnStatesEqualV2,
    serializeMekTurnStateV2,
} from './mek-turn-state-v2';

describe('Mek V2 turn state', () => {
    it('restores pending artillery without any encounter targets or mounted ammo selections', () => {
        const shot = { id: 'launch', componentId: asComponentId('mount:1'), weaponId: 'ISArrowIV', ammoId: 'ISArrowIVAmmo',
            targetId: 'manual', targetName: 'Hex 0712', impactTurn: 2, targetNumber: 8, ruleset: 'core-2026' } as const;
        const turn = canonicalizeMekTurnStateV2({ ...createPristineMekTurnStateV2(), artillery: [shot] });
        expect(deserializeMekTurnStateV2(JSON.parse(JSON.stringify(serializeMekTurnStateV2(turn)))).artillery).toEqual([shot]);
        expect(() => deserializeMekTurnStateV2({ artillery: [{ ...shot, impactTurn: 0 }] })).toThrow();
    });

    it('canonicalizes live turn facts and round-trips its sorted immutable heat ledger', () => {
        const pilotId = asCrewPositionId('crew:0');
        const state = canonicalizeMekTurnStateV2({
            ...createPristineMekTurnStateV2(),
            turnCounter: 3,
            airborne: false,
            weaponsHeat: 8,
            settledHeat: new Map([
                ['weapons', 8],
                ['movement', 3],
            ]),
            heatDissipationConsumed: 7,
            spotting: true,
            phaseStateChanged: true,
            endTurnCheckpoint: 'phase-ended',
            pendingFallConsequences: {
                eventId: 'fall:unit:3',
                totalDamage: 10,
                hitArcLabel: 'Front',
                applyPilotHits: true,
                forceSeatbeltFailure: false,
                seatbeltPositionIds: [pilotId],
                headHits: 1,
                stage: 'crew-hits',
                seatbeltFailures: [pilotId],
            },
        });

        const serialized = serializeMekTurnStateV2(state);
        expect(serialized.turnCounter).toBe(3);
        expect(serialized.settledHeat).toEqual([{ sourceId: 'movement', heat: 3 }, { sourceId: 'weapons', heat: 8 }]);
        expect(serialized.heatDissipationConsumed).toBe(7);
        expect(serialized.endTurnCheckpoint).toBe('phase-ended');
        expect(serialized.pendingFallConsequences).toEqual({
            eventId: 'fall:unit:3',
            totalDamage: 10,
            hitArcLabel: 'Front',
            applyPilotHits: true,
            forceSeatbeltFailure: false,
            seatbeltPositionIds: [pilotId],
            headHits: 1,
            stage: 'crew-hits',
            seatbeltFailures: [pilotId],
        });

        const restored = deserializeMekTurnStateV2(JSON.parse(JSON.stringify(serialized)));
        expect(mekTurnStatesEqualV2(restored, state)).toBeTrue();
        expect(Object.isFrozen(restored)).toBeTrue();
        expect(Object.isFrozen(restored.pendingFallConsequences)).toBeTrue();
        expect(Object.isFrozen(restored.pendingFallConsequences?.seatbeltFailures)).toBeTrue();
        expect(() => (restored.settledHeat as Map<string, number>).set('other', 1)).toThrowError(TypeError);
    });

    it('uses one canonical sparse pristine representation', () => {
        const pristine = createPristineMekTurnStateV2();
        expect(serializeMekTurnStateV2(pristine)).toEqual({});
        expect(pristine.turnCounter).toBe(0);
        expect(mekTurnStatesEqualV2(deserializeMekTurnStateV2({}), pristine)).toBeTrue();
        expect(deserializeMekTurnStateV2({
            endTurnCheckpoint: 'heat-staged',
        }).endTurnCheckpoint).toBe('heat-staged');
    });

    it('round-trips the crew owing a consciousness roll and never stores an empty list', () => {
        const due = [asCrewPositionId('crew:0'), asCrewPositionId('crew:1')];
        const state = canonicalizeMekTurnStateV2({ ...createPristineMekTurnStateV2(), consciousnessRollsDue: due });
        const serialized = serializeMekTurnStateV2(state);

        expect(serialized.consciousnessRollsDue).toEqual(due);
        expect(mekTurnStatesEqualV2(deserializeMekTurnStateV2(JSON.parse(JSON.stringify(serialized))), state))
            .toBeTrue();
        expect(() => deserializeMekTurnStateV2({ consciousnessRollsDue: [] }))
            .toThrowError(MekTurnStateValidationError);
    });

    it('round-trips the exact ordered critical cursor without rerolling it', () => {
        const locationId = asLocationId('mek:location:CT');
        const state = canonicalizeMekTurnStateV2({
            ...createPristineMekTurnStateV2(),
            pendingCriticalEvents: [{
                type: 'critical-chance',
                eventId: 'critical:unit:7:ct',
                locationId,
                target: 'pending',
                roll: [1, 1],
                modifier: -3,
                total: -1,
                result: 'none',
                breakdown: [{ label: 'Reinforced structure', value: -1 }],
                effects: ['No critical hits'],
                caseIIDiscards: [],
            }, {
                type: 'critical-hit',
                eventId: 'critical:unit:8:ct',
                locationId,
                target: 'committed',
                locationDestroyed: true,
                remainingHits: 2,
                caseIIDiscards: [false, true],
                roll: [4, 2], rolledSlotId: asCriticalSlotId('critical:mek:location:CT:7'),
            }, {
                // "Ask" automation: the player still owes this roll.
                type: 'critical-chance',
                eventId: 'critical:unit:9:ct',
                locationId,
                target: 'pending',
                modifier: -1,
                breakdown: [{ label: 'Reinforced structure', value: -1 }],
                caseII: true,
            }],
        });

        const serialized = serializeMekTurnStateV2(state);
        const restored = deserializeMekTurnStateV2(JSON.parse(JSON.stringify(serialized)));

        expect(restored.pendingCriticalEvents).toEqual(state.pendingCriticalEvents);
        expect(Object.isFrozen(restored.pendingCriticalEvents)).toBeTrue();
        expect(Object.isFrozen(restored.pendingCriticalEvents?.[0])).toBeTrue();
        expect(restored.pendingCriticalEvents?.every(event =>
            !('caseIIDiscards' in event) || Object.isFrozen(event.caseIIDiscards))).toBeTrue();
        const hit = restored.pendingCriticalEvents?.[1];
        expect(hit?.type === 'critical-hit' && Object.isFrozen(hit.roll)).toBeTrue();
    });

    it('keeps the outstanding hits when a saved slot selection is incomplete', () => {
        const hit = { type: 'critical-hit', eventId: 'owed', locationId: asLocationId('mek:location:LT'), target: 'pending',
            remainingHits: 2, caseIIDiscards: [false, false] } as const;
        for (const selection of [{ roll: [1, 4] }, { rolledSlotId: 'critical:mek:location:LT:3' }]) {
            const saved = deserializeMekTurnStateV2({ pendingCriticalEvents: [{ ...hit, ...selection }] });
            expect(serializeMekTurnStateV2(saved).pendingCriticalEvents).toEqual([hit]);
        }
    });

    it('round-trips sparse production cover without adding a parallel UI state', () => {
        const state = canonicalizeMekTurnStateV2({
            ...createPristineMekTurnStateV2(),
            cover: 'underwater-depth-2',
        });

        expect(serializeMekTurnStateV2(state)).toEqual({ cover: 4 });
        expect(deserializeMekTurnStateV2({ cover: 7 }).cover)
            .toBe('building-2');
        expect(() => deserializeMekTurnStateV2({ cover: 9 }))
            .toThrowError(MekTurnStateValidationError, /serialized unit cover/);
    });

    it('fails closed on unknown fields, non-canonical order/defaults, and oversized collections', () => {
        expect(() => deserializeMekTurnStateV2({ future: true }))
            .toThrowError(MekTurnStateValidationError, /unknown field/);
        expect(() => deserializeMekTurnStateV2({ moveMode: 'walk' }))
            .toThrowError(MekTurnStateValidationError, /unknown field/);
        expect(() => deserializeMekTurnStateV2({ weaponsHeat: 0 }))
            .toThrowError(MekTurnStateValidationError, /sparse number must be positive/);
        for (const outsideHeat of [2.5, 500]) {
            expect(() => deserializeMekTurnStateV2({ outsideHeat }))
                .toThrowError(MekTurnStateValidationError, /whole number from 0 to 15/);
        }
        expect(() => deserializeMekTurnStateV2({ endTurnCheckpoint: 'complete' }))
            .toThrowError(MekTurnStateValidationError, /valid End Turn checkpoint/);
        expect(() => deserializeMekTurnStateV2({
            pendingFallConsequences: {
                eventId: 'fall:invalid',
                totalDamage: 5,
                hitArcLabel: 'Front',
                applyPilotHits: true,
                forceSeatbeltFailure: false,
                seatbeltPositionIds: ['crew:0'],
                headHits: 0,
                stage: 'seatbelts',
                seatbeltFailures: ['crew:0'],
            },
        })).toThrowError(MekTurnStateValidationError, /only valid at the crew-hits stage/);
        expect(() => deserializeMekTurnStateV2({
            pendingCriticalEvents: [{
                type: 'critical-hit',
                eventId: 'critical:invalid',
                locationId: 'mek:location:CT',
                target: 'committed',
                remainingHits: 2,
                caseIIDiscards: [false],
            }],
        })).toThrowError(MekTurnStateValidationError, /one CASE II result per remaining hit/);
        expect(() => deserializeMekTurnStateV2({
            settledHeat: [
                { sourceId: 'z', heat: 1 },
                { sourceId: 'a', heat: 1 },
            ],
        })).toThrowError(MekTurnStateValidationError, /unique and sorted/);
        expect(() => deserializeMekTurnStateV2({
            settledHeat: Array.from(
                { length: MAX_MEK_TURN_COLLECTION_ENTRIES + 1 },
                (_, index) => ({ sourceId: `source:${index}`, heat: 1 }),
            ),
        })).toThrowError(MekTurnStateValidationError, /at most 256/);
    });
});
