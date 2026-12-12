// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later

import { CrewMember, type CrewMemberRuntimeState } from './crew-member.model';
import { asCrewPositionId, type CrewPositionId } from './entity/entity-identifiers';
import {
    addForcePerson,
    assignedForcePerson,
    assignForcePerson,
    changedForcePersonnelIds,
    createForcePerson,
    forcePersonnelCrewAssignment,
    updateForcePerson,
    type ForcePersonnelSnapshot,
} from './force-personnel';
import type { CrewAssignment } from './runtime/crew-assignment';
import type { SerializedCBTForceV2 } from './runtime/persistence-v2';

/** Both ends of a reassignment need replacement; reserve-only edits need none. */
export function affectedPersonnelUnitIds(
    before: ForcePersonnelSnapshot,
    after: ForcePersonnelSnapshot,
): ReadonlySet<string> {
    const beforeBindings = new Map(before.assignments.map(assignment => [assignment.personId, assignment]));
    const afterBindings = new Map(after.assignments.map(assignment => [assignment.personId, assignment]));
    const affected = new Set<string>();
    for (const personId of changedForcePersonnelIds(before, after)) {
        const oldBinding = beforeBindings.get(personId);
        const newBinding = afterBindings.get(personId);
        if (oldBinding) affected.add(oldBinding.unitId);
        if (newBinding) affected.add(newBinding.unitId);
    }
    return affected;
}

/**
 * Health follows each person: departing occupants retain it in reserve, and
 * incoming occupants move it into their new station's runtime state.
 */
export function planPersonnelCrewEdits(
    personnel: ForcePersonnelSnapshot,
    instanceIds: readonly string[],
    healthByPerson: ReadonlyMap<string, CrewMemberRuntimeState>,
) {
    const people = new Map(personnel.people.map(person => [person.id, person]));
    const assigned = new Set(personnel.assignments.map(assignment => assignment.personId));
    let next = personnel;
    for (const [personId, health] of healthByPerson) {
        if (people.has(personId) && !assigned.has(personId)) {
            next = updateForcePerson(next, personId, {
                health: CrewMember.from(health).isPristine() ? undefined : health,
            });
        }
    }
    const edits = instanceIds.map(instanceId => {
        const health = new Map<CrewPositionId, CrewMemberRuntimeState>();
        for (const assignment of personnel.assignments) {
            if (assignment.unitId !== instanceId) continue;
            const person = people.get(assignment.personId)!;
            const state = CrewMember.from(healthByPerson.get(person.id) ?? person.health);
            if (!state.isPristine()) health.set(asCrewPositionId(assignment.positionId), state.toRuntimeState());
            if (person.health !== undefined) next = updateForcePerson(next, person.id, { health: undefined });
        }
        return Object.freeze({ instanceId, assignment: forcePersonnelCrewAssignment(next, instanceId), health });
    });
    return Object.freeze({ personnel: next, edits: Object.freeze(edits) });
}

export function personnelFromProfiles(
    snapshot: ForcePersonnelSnapshot,
    envelope: SerializedCBTForceV2,
    liveProfiles?: ReadonlyMap<string, CrewAssignment>,
    synchronizeCommanders = true,
): ForcePersonnelSnapshot {
    let personnel = snapshot;
    const commanderUnits = new Set(envelope.roster.groups.flatMap(group => group.members.filter(member => member.commander).map(member => member.instanceId)));
    for (const entry of envelope.units) {
        const profiles = (liveProfiles?.get(entry.instanceId) ?? entry.unit.deployment.values.crewAssignment).positions;
        const retained = new Set(profiles.map(position => position.positionId as string));
        const assignments = personnel.assignments.filter(assignment => assignment.unitId !== entry.instanceId || retained.has(assignment.positionId));
        if (assignments.length !== personnel.assignments.length) personnel = Object.freeze({ people: personnel.people, assignments: Object.freeze(assignments) });
        for (const profile of profiles) {
            const previous = assignedForcePerson(personnel, entry.instanceId, profile.positionId);
            const patch = { name: profile.name, gunnery: profile.gunnery, piloting: profile.piloting,
                aeroGunnery: profile.aeroGunnery, aeroPiloting: profile.aeroPiloting, health: undefined };
            if (previous) {
                const same = (previous.name ?? '') === profile.name
                    && (previous.gunnery ?? 4) === profile.gunnery && (previous.piloting ?? 5) === profile.piloting
                    && (previous.aeroGunnery ?? 4) === (profile.aeroGunnery ?? 4)
                    && (previous.aeroPiloting ?? 5) === (profile.aeroPiloting ?? 5) && previous.health === undefined;
                if (!same) personnel = updateForcePerson(personnel, previous.id, patch);
            } else {
                const person = createForcePerson(patch);
                personnel = assignForcePerson(addForcePerson(personnel, person), entry.instanceId, profile.positionId, person.id);
            }
        }
        if (!synchronizeCommanders) continue;
        const occupants = personnel.assignments.filter(assignment => assignment.unitId === entry.instanceId)
            .map(assignment => personnel.people.find(person => person.id === assignment.personId)!);
        const commander = commanderUnits.has(entry.instanceId);
        if (!commander) {
            for (const person of occupants) if (person.commander) personnel = updateForcePerson(personnel, person.id, { commander: undefined });
        } else if (!occupants.some(person => person.commander) && occupants[0]) {
            personnel = updateForcePerson(personnel, occupants[0].id, { commander: true });
        }
    }
    return personnel;
}

export function rosterWithPersonnelCommanders(
    roster: SerializedCBTForceV2['roster'],
    personnel: ForcePersonnelSnapshot,
): SerializedCBTForceV2['roster'] {
    const commanders = new Set(personnel.people.filter(person => person.commander).map(person => person.id));
    const commanderUnits = new Set(personnel.assignments.filter(assignment => commanders.has(assignment.personId)).map(assignment => assignment.unitId));
    return Object.freeze({ ...roster, groups: Object.freeze(roster.groups.map(group => Object.freeze({
        ...group, members: Object.freeze(group.members.map(member => {
            const { commander: _commander, ...identity } = member;
            return Object.freeze({ ...identity, ...(commanderUnits.has(member.instanceId) ? { commander: true as const } : {}) });
        })),
    }))) });
}
