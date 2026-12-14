// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { AS_SPECIAL_ABILITIES } from '../../models/as-abilities.model';
import { GameSystem } from '../../models/common.model';
import { parseASDamageValue } from '../as-damage.util';
import { ARC_DAMAGE_SPECIALS, getASSpecialToken, parseASSpecials } from '../as-special-filter.util';
import { isClan, isSteelViper } from '../org/org-registry.util';
import type { FormationFactKey, FormationPredicateId } from './formation-requirement.model';
import type { FormationUnitFacts } from './formation-facts.util';

type FormationPredicate = (facts: FormationUnitFacts, gameSystem: GameSystem) => boolean;

const FIGHTER_AS_TYPES = new Set(['AF', 'CF']);
const TRANSPORT_AS_TYPES = new Set(['AF', 'CF', 'SC', 'DS', 'DA']);
const EW_SPECIALS = ['PRB', 'AECM', 'BH', 'ECM', 'LPRB', 'LECM', 'LTAG', 'TAG', 'WAT'];
const AS_HORDE_DAMAGE_LIMIT = 2;
const DAMAGE_SPECIALS = new Set(AS_SPECIAL_ABILITIES
    .filter(ability => ability.displaysDamage)
    .flatMap(ability => ability.tag)
    .map(getASSpecialToken));

function isCBTFighter(facts: FormationUnitFacts): boolean {
    return facts.unitType === 'Aero'
        && (facts.unitSubtype.includes('Aerospace Fighter')
            || facts.unitSubtype.includes('Conventional Fighter'));
}

function isSupportAircraft(facts: FormationUnitFacts): boolean {
    return facts.unitSubtype.includes('Fixed Wing Support Vehicle');
}

function isTransportSquadronUnit(facts: FormationUnitFacts, gameSystem: GameSystem): boolean {
    if (gameSystem === GameSystem.AS) {
        const asType = facts.asType ?? '';
        return TRANSPORT_AS_TYPES.has(asType)
            || (asType === 'SV' && isSupportAircraft(facts));
    }

    return isCBTFighter(facts)
        || isSupportAircraft(facts)
        || (facts.unitType === 'Aero'
            && (facts.unitSubtype.includes('Small Craft')
                || facts.unitSubtype.includes('DropShip')));
}

function hasAsSpecialPrefix(facts: FormationUnitFacts, prefix: string): boolean {
    return facts.asSpecials.some(special => special.startsWith(prefix));
}

function hasAnyAsSpecialPrefix(facts: FormationUnitFacts, prefixes: readonly string[]): boolean {
    return prefixes.some(prefix => hasAsSpecialPrefix(facts, prefix));
}

function meetsHordeSpecialDamageLimit(specials: readonly string[]): boolean {
    return parseASSpecials(specials).occurrences.every(({ token, values }) => {
        // AS:CE p. 47. The ART suffix counts weapons. Only Long Tom and cruise missiles exceed 2 damage.
        if (token === 'ARTLT' || token.startsWith('ARTCM')) return false;
        return !DAMAGE_SPECIALS.has(token) || values.every(value => value === null || value.rank <= AS_HORDE_DAMAGE_LIMIT);
    });
}

function meetsHordeDamageLimit(facts: FormationUnitFacts, gameSystem: GameSystem): boolean {
    if (gameSystem === GameSystem.CBT) return facts.cbt.damageAt9 <= 10;
    const standard = Math.max(facts.asShortDamage, facts.asMediumDamage, facts.asLongDamage, facts.asExtremeDamage);
    if (standard > AS_HORDE_DAMAGE_LIMIT) return false;
    return meetsHordeSpecialDamageLimit(facts.asSpecials) && facts.asArcs.every(arc =>
        ARC_DAMAGE_SPECIALS.every(kind => Object.values(arc[kind]).every(value =>
            (parseASDamageValue(value) ?? 0) <= AS_HORDE_DAMAGE_LIMIT))
        && meetsHordeSpecialDamageLimit(arc.specials));
}

function roleIn(facts: FormationUnitFacts, roles: readonly string[]): boolean {
    return roles.includes(facts.role);
}

function roleIncludes(facts: FormationUnitFacts, tokens: readonly string[]): boolean {
    return tokens.some(token => facts.role?.includes(token));
}

function asOrCbt(gameSystem: GameSystem, alphaStrike: boolean, classic: boolean): boolean {
    return gameSystem === GameSystem.AS ? alphaStrike : classic;
}

function isClanForce(facts: FormationUnitFacts): boolean {
    const faction = facts.forceUnit.force.faction();
    return !!faction && isClan(faction);
}

function phalanxInfantry(facts: FormationUnitFacts, gameSystem: GameSystem): boolean {
    return FORMATION_PREDICATES['battle-armor-unit'](facts, gameSystem)
        || (isSteelViper(facts.forceUnit.force.faction()) && FORMATION_PREDICATES['infantry-unit'](facts, gameSystem));
}

export const FORMATION_PREDICATES: Readonly<Record<FormationPredicateId, FormationPredicate>> = {
    'anti-air-equipment': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAnyAsSpecialPrefix(facts, ['FLK', 'AC', 'ART'])
        : facts.cbt.antiAirAutocannon || facts.cbt.artillery || facts.cbtQuirks.includes('Anti-Aircraft Targeting'),
    'anvil-armor': (facts, gameSystem) => asOrCbt(gameSystem, facts.asArmor >= 4, facts.cbtArmor >= 105),
    'anvil-weapon': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAnyAsSpecialPrefix(facts, ['AC', 'FLK', 'LRM', 'SRM'])
        : facts.cbt.autocannon || facts.cbt.lrmOrSrm,
    'artillery-equipment': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAsSpecialPrefix(facts, 'ART')
        : facts.cbt.artillery,
    'assault-armor': (facts, gameSystem) => asOrCbt(gameSystem, facts.asArmor >= 5, facts.cbtArmor >= 135),
    'assault-damage': (facts, gameSystem) => asOrCbt(gameSystem, facts.asMediumDamage >= 3, facts.cbt.damageAt7 >= 25),
    'assault-role-juggernaut': (facts) => facts.role === 'Juggernaut',
    'assault-role-sniper': (facts) => facts.role === 'Sniper',
    'assault-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize >= 4, facts.cbtIsAssaultOrLarger),
    'strategic-allowed': (facts, system) => FORMATION_PREDICATES['strategic-ground'](facts, system)
        || FORMATION_PREDICATES['strategic-aero'](facts, system),
    'strategic-ground': (facts, gameSystem) => FORMATION_PREDICATES['bm-or-mek-unit'](facts, gameSystem)
        || FORMATION_PREDICATES['battle-armor-unit'](facts, gameSystem),
    'ground-unit': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? ['BM', 'IM', 'PM', 'CI', 'BA', 'CV', 'SV', 'MS'].includes(facts.asType ?? '') && !isSupportAircraft(facts)
        : facts.unitType !== 'Aero' && !isSupportAircraft(facts),
    'commander': (facts) => facts.forceUnit.commander?.() === true,
    'ground-commander': (facts, gameSystem) => FORMATION_PREDICATES['commander'](facts, gameSystem)
        && FORMATION_PREDICATES['strategic-ground'](facts, gameSystem),
    'aerospace-unit': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? FIGHTER_AS_TYPES.has(facts.asType ?? '')
        : isCBTFighter(facts),
    'aerospace-superiority-role': (facts) => roleIn(facts, ['Interceptor', 'Fast Dogfighter']),
    'attack-or-dogfighter-role': (facts) => roleIn(facts, ['Attack', 'Attack Fighter', 'Dogfighter']),
    'battle-armor-unit': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'BA'
        : facts.unitSubtype === 'Battle Armor',
    'battle-role': (facts) => roleIn(facts, ['Brawler', 'Sniper', 'Skirmisher']),
    'bm-or-mek-unit': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'BM'
        : facts.unitType === 'Mek',
    'clan-force': (facts) => isClanForce(facts),
    'steel-viper': (facts) => isSteelViper(facts.forceUnit.force.faction()),
    'other-clan': (facts) => !isSteelViper(facts.forceUnit.force.faction()),
    'command-diverse-role': (facts) => roleIn(facts, ['Brawler', 'Striker', 'Scout']),
    'command-heavy-role': (facts) => roleIn(facts, ['Sniper', 'Missile Boat', 'Skirmisher', 'Juggernaut']),
    'combat-vehicle': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'CV' || facts.asType === 'SV'
        : facts.unitType === 'Tank' || facts.unitType === 'VTOL',
    'direct-fire-damage': (facts, gameSystem) => asOrCbt(gameSystem, facts.asLongDamage >= 2, facts.cbt.damageAt18 >= 10),
    'dogfighter-role': (facts) => roleIncludes(facts, ['Dogfighter']),
    'ew-equipment': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAnyAsSpecialPrefix(facts, EW_SPECIALS)
        : facts.cbt.electronicWarfare,
    'fast-assault-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asGroundMove >= 10 || facts.asJumpMove > 0, facts.cbtWalk >= 5 || facts.cbtJump > 0),
    'fire-support-equipment': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAsSpecialPrefix(facts, 'IF')
        : facts.cbt.indirectFire,
    'fire-support-or-dogfighter-role': (facts) => roleIn(facts, ['Fire Support', 'Dogfighter']),
    'fire-support-role': (facts) => facts.role === 'Fire Support',
    'fire-role': (facts) => roleIn(facts, ['Missile Boat', 'Sniper']),
    'heavy-bm-or-mek': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'BM' && facts.asSize >= 3
        : facts.unitType === 'Mek' && facts.cbtIsHeavyOrLarger,
    'heavy-recon-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 8, facts.cbtWalk >= 4),
    'heavy-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize >= 3, facts.cbtIsHeavyOrLarger),
    'horde-damage': meetsHordeDamageLimit,
    'hunter-role': (facts) => roleIn(facts, ['Ambusher', 'Juggernaut']),
    'infantry-unit': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'CI' || facts.asType === 'BA'
        : facts.unitType === 'Infantry',
    'interceptor-role': (facts) => facts.role === 'Interceptor',
    'jump-or-infantry': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asJumpMove > 0 || FORMATION_PREDICATES['infantry-unit'](facts, gameSystem)
        : facts.cbtJump > 0 || facts.unitType === 'Infantry',
    'light-bm-or-mek': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'BM' && facts.asSize === 1
        : facts.unitType === 'Mek' && facts.cbtIsLight,
    'light-fire-role': (facts) => roleIn(facts, ['Missile Boat', 'Sniper']),
    'light-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize === 1, facts.cbtIsLight),
    'long-damage-positive': (facts, gameSystem) => asOrCbt(gameSystem, facts.asLongDamage > 0, facts.cbt.singleWeaponAt18 >= 5),
    'long-damage-strong': (facts, gameSystem) => asOrCbt(gameSystem, facts.asLongDamage > 1, facts.cbt.singleWeaponAt18 >= 5),
    'medium-damage-2': (facts, gameSystem) => asOrCbt(gameSystem, facts.asMediumDamage >= 2, facts.cbt.damageAt9 >= 10),
    'medium-damage-positive': (facts, gameSystem) => asOrCbt(gameSystem, facts.asMediumDamage > 1, facts.cbt.singleWeaponAt15 >= 5),
    'medium-heavy-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize >= 2 && facts.asSize <= 3, facts.cbtIsMedium || (facts.cbtIsHeavyOrLarger && !facts.cbtIsAssaultOrLarger)),
    'medium-plus-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize >= 2, facts.cbtIsMediumOrLarger),
    'medium-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize === 2, facts.cbtIsMedium),
    'phalanx-allowed-unit': (facts, system) => FORMATION_PREDICATES['phalanx-bm-or-mek'](facts, system)
        || FORMATION_PREDICATES['phalanx-ba-or-cv'](facts, system),
    'phalanx-ba-or-cv': (facts, system) => phalanxInfantry(facts, system) || FORMATION_PREDICATES['phalanx-cv'](facts, system),
    'phalanx-bm-or-ba': (facts, system) => phalanxInfantry(facts, system) || FORMATION_PREDICATES['phalanx-bm-or-mek'](facts, system),
    'phalanx-bm-or-mek': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'BM'
        : facts.unitType === 'Mek' && facts.unitSubtype.includes('BattleMek'),
    'phalanx-cv': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'CV'
        : ['Tank', 'VTOL', 'Naval'].includes(facts.unitType) && !facts.unitSubtype.includes('Support Vehicle'),
    'probe-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 10, facts.cbtWalk >= 6),
    'pursuit-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 12, facts.cbtWalk >= 6),
    'ranger-size': (facts, gameSystem) => asOrCbt(gameSystem, facts.asSize < 4, !facts.cbtIsAssaultOrLarger),
    'recon-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 10, facts.cbtWalk >= 5),
    'rifle-autocannon': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? hasAsSpecialPrefix(facts, 'AC') || hasAsSpecialPrefix(facts, 'FLK')
        : facts.cbt.autocannon,
    'rifle-medium-heavy-size': (facts, gameSystem) => FORMATION_PREDICATES['medium-heavy-size'](facts, gameSystem),
    'rifle-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asGroundMove >= 8, facts.cbtWalk >= 4),
    'scout-or-striker-role': (facts) => roleIn(facts, ['Scout', 'Striker']),
    'scout-role': (facts) => facts.role === 'Scout',
    'security-heavy-role': (facts) => roleIn(facts, ['Sniper', 'Missile Boat']),
    'security-light-role': (facts) => roleIn(facts, ['Scout', 'Striker']),
    'short-damage-2': (facts, gameSystem) => asOrCbt(gameSystem, facts.asShortDamage >= 2, facts.cbt.damageAt6 >= 10),
    'slow-urban-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asGroundMove <= 8, facts.cbtWalk <= 4),
    'strategic-aero': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? facts.asType === 'AF'
        : facts.unitType === 'Aero' && facts.unitSubtype.includes('Aerospace Fighter'),
    'strategic-skill-3': (facts, gameSystem) => gameSystem === GameSystem.AS
        ? (facts.pilotSkill ?? Number.POSITIVE_INFINITY) <= 3
        : (facts.gunnerySkill ?? Number.POSITIVE_INFINITY) <= 3,
    'striker-or-skirmisher-role': (facts) => roleIn(facts, ['Striker', 'Skirmisher']),
    'striker-speed': (facts, gameSystem) => asOrCbt(gameSystem, facts.asGroundMove >= 10 || facts.asJumpMove >= 8, facts.cbtWalk >= 5 || facts.cbtJump >= 4),
    'sweep-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 10, facts.cbtWalk >= 5),
    'transport-role': (facts) => roleIncludes(facts, ['Transport']),
    'transport-squadron-unit': (facts, gameSystem) => isTransportSquadronUnit(facts, gameSystem),
    'very-fast-move': (facts, gameSystem) => asOrCbt(gameSystem, facts.asAnyGroundOrJumpMove >= 12, facts.cbtWalk >= 6),
    'vtol-unit': (facts) => facts.unitType === 'VTOL',
};

export function evaluateFormationPredicate(
    predicateId: FormationPredicateId,
    facts: FormationUnitFacts,
    gameSystem: GameSystem,
): boolean {
    return FORMATION_PREDICATES[predicateId](facts, gameSystem);
}

export function getFormationFactValue(
    factKey: FormationFactKey,
    facts: FormationUnitFacts,
): string | number | undefined {
    switch (factKey) {
        case 'asSize':
            return facts.asSize;
        case 'cbtWeightClass':
            return facts.cbtWeightClass;
        case 'chassis':
            return facts.chassis;
    }
}
