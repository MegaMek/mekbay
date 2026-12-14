// Copyright (C) 2026 The MegaMek Team
// SPDX-License-Identifier: GPL-3.0-or-later
// Author: Drake

import { GameSystem, Rulebook } from '../../models/common.model';
import { createEmptyArc } from '../../models/entity/utils/alpha-strike/damage/damage-types';
import type { Faction } from '../../models/factions.model';
import type { ForceUnit } from '../../models/force-unit.model';
import { createEmptyUnit, type TestUnitOverrides } from '../../testing/unit-test-helpers';
import { getFormationDefinitions } from './formation-definitions';
import { FormationAnalyzer } from './formation-analysis.util';
import { FormationSolver } from './formation-solver.util';

const CLAN_FACTION: Faction = {
    id: 1,
    name: 'Clan Wolf',
    group: 'IS Clan',
    img: '',
    eras: {},
};

function createUnit(name: string, overrides: TestUnitOverrides = {}) {
    const { as: asOverrides, ...unitOverrides } = overrides;

    return createEmptyUnit({
        name,
        chassis: name,
        model: 'Prime',
        year: 3050,
        type: 'Mek',
        subtype: 'BattleMek',
        weightClass: 'Medium',
        role: 'Skirmisher',
        ...unitOverrides,
        as: {
            TP: 'BM',
            SZ: 2,
            ...asOverrides,
        },
    });
}

function createForceUnit(
    unit: ReturnType<typeof createUnit>,
    gameSystem = GameSystem.AS,
    options: { faction?: Faction; pilotSkill?: number; gunnerySkill?: number } = {},
): ForceUnit {
    const force = {
        faction: () => options.faction ?? null,
        era: () => null,
        techBase: () => 'Inner Sphere',
        gameSystem,
    };

    return {
        force,
        getSummary: () => unit,
        getFormationSummary: () => unit,
        getBv: () => 0,
        pilotSkill: () => options.pilotSkill ?? 4,
        gunnerySkill: () => options.gunnerySkill ?? 4,
    } as unknown as ForceUnit;
}

function definition(id: string, gameSystem = GameSystem.AS) {
    const result = FormationAnalyzer.getDefinitionById(id, gameSystem);
    expect(result).not.toBeNull();
    return result!;
}

describe('FormationSolver', () => {
    it('exposes blueprints for the first migrated formation slice', () => {
        expect(FormationSolver.hasBlueprint('anti-mech-lance')).toBeTrue();
        expect(FormationSolver.hasBlueprint('anti-air-lance')).toBeTrue();
        expect(FormationSolver.hasBlueprint('not-migrated')).toBeFalse();
    });

    it('has a blueprint for every current formation definition', () => {
        const missingBlueprintIds = [GameSystem.CBT, GameSystem.AS]
            .flatMap(gameSystem => getFormationDefinitions(gameSystem))
            .filter((formationDefinition) => !FormationSolver.hasBlueprint(formationDefinition.id))
            .map((formationDefinition) => formationDefinition.id);

        expect(missingBlueprintIds).toEqual([]);
    });

    it('validates Anti-Mech Lance infantry requirements for Alpha Strike and CBT', () => {
        const alphaStrikeUnits = [
            createForceUnit(createUnit('BA-1', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } })),
            createForceUnit(createUnit('CI-1', { type: 'Infantry', subtype: 'Conventional Infantry', as: { TP: 'CI' } })),
            createForceUnit(createUnit('BA-2', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } })),
        ];
        const cbtUnits = [
            createForceUnit(createUnit('Inf-1', { type: 'Infantry', subtype: 'Conventional Infantry' }), GameSystem.CBT),
            createForceUnit(createUnit('Inf-2', { type: 'Infantry', subtype: 'Conventional Infantry' }), GameSystem.CBT),
            createForceUnit(createUnit('Inf-3', { type: 'Infantry', subtype: 'Battle Armor' }), GameSystem.CBT),
        ];
        const invalidUnits = [
            ...alphaStrikeUnits.slice(0, 2),
            createForceUnit(createUnit('PM-1', { type: 'ProtoMek', subtype: 'ProtoMek', as: { TP: 'PM' } })),
        ];

        expect(FormationSolver.evaluateDefinition(definition('anti-mech-lance'), alphaStrikeUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('anti-mech-lance', GameSystem.CBT), cbtUnits, GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('anti-mech-lance'), invalidUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('checks Assault and Direct Fire Stars from card values rebuilt by Unit Details', () => {
        const star = ([
            ['Kodiak', 'Brawler', 4, 9, '7', '1'],
            ['Behemoth 2', 'Juggernaut', 4, 10, '5', '3'],
            ['Viper', 'Skirmisher', 3, 7, '4', '3'],
            ['Thunder Stallion', 'Missile Boat', 4, 9, '5', '4'],
            ['Atlas C', 'Juggernaut', 4, 10, '6', '2'],
        ] as const).map(([name, role, SZ, Arm, dmgM, dmgL]) => createForceUnit(
            createUnit(name, { role, as: { SZ, Arm, dmg: { dmgM, dmgL } } }),
            GameSystem.AS, { faction: CLAN_FACTION },
        ));

        expect(FormationSolver.evaluateDefinition(definition('assault-lance'), star, GameSystem.AS)?.valid).toBeTrue();
        const directFire = definition('direct-fire-lance');
        const result = FormationSolver.evaluateDefinition(directFire, star, GameSystem.AS)!;
        expect(result.valid).toBeFalse();
        expect(result.constraints.find(c => c.predicate === 'direct-fire-damage')?.mismatchingUnitIndexes).toEqual([0]);
        const replacement = createForceUnit(
            createUnit('Replacement', { as: { SZ: 3, Arm: 5, dmg: { dmgM: '2', dmgL: '2' } } }),
            GameSystem.AS, { faction: CLAN_FACTION },
        );
        const revised = [replacement, ...star.slice(1)];
        expect(FormationSolver.evaluateDefinition(directFire, revised, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('assault-lance'), revised, GameSystem.AS)?.valid).toBeTrue();
    });

    it('validates flattened Anti-Air Lance parent and equipment requirements', () => {
        const validUnits = [
            createForceUnit(createUnit('Fire-1', { role: 'Missile Boat', as: { specials: ['FLK1/1/1'] } })),
            createForceUnit(createUnit('Fire-2', { role: 'Sniper', as: { specials: ['AC1/1/1'] } })),
            createForceUnit(createUnit('Fire-3', { role: 'Sniper' })),
            createForceUnit(createUnit('Line-1', { role: 'Brawler' })),
        ];
        const missingFireRoleUnits = [
            createForceUnit(createUnit('AA-1', { role: 'Missile Boat', as: { specials: ['FLK1/1/1'] } })),
            createForceUnit(createUnit('AA-2', { role: 'Brawler', as: { specials: ['AC1/1/1'] } })),
            createForceUnit(createUnit('AA-3', { role: 'Brawler' })),
            createForceUnit(createUnit('AA-4', { role: 'Brawler' })),
        ];
        const missingEquipmentUnits = [
            createForceUnit(createUnit('Fire-4', { role: 'Missile Boat', as: { specials: ['FLK1/1/1'] } })),
            createForceUnit(createUnit('Fire-5', { role: 'Sniper' })),
            createForceUnit(createUnit('Fire-6', { role: 'Sniper' })),
        ];

        expect(FormationSolver.evaluateDefinition(definition('anti-air-lance'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('anti-air-lance'), missingFireRoleUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('anti-air-lance'), missingEquipmentUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('qualifies through the authored ideal-role alternative', () => {
        const lightBrawlers = [
            createForceUnit(createUnit('Light-1', { role: 'Brawler', weightClass: 'Light', as: { SZ: 1 } })),
            createForceUnit(createUnit('Light-2', { role: 'Brawler', weightClass: 'Light', as: { SZ: 1 } })),
            createForceUnit(createUnit('Light-3', { role: 'Brawler', weightClass: 'Light', as: { SZ: 1 } })),
        ];
        const evaluation = FormationSolver.evaluateDefinition(
            definition('battle-lance'),
            lightBrawlers,
            GameSystem.AS,
        );

        expect(evaluation?.qualifiedByIdealRole).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('battle-lance'), lightBrawlers, GameSystem.AS)?.valid).toBeTrue();
    });

    it('enforces Battle Lance vehicle pairs only in CBT', () => {
        const vehicleA = createUnit('Vehicle-A', { type: 'Tank', subtype: 'Combat Vehicle', weightClass: 'Heavy', role: 'Brawler', as: { TP: 'CV', SZ: 3 } });
        const vehicleB = createUnit('Vehicle-B', { type: 'Tank', subtype: 'Combat Vehicle', weightClass: 'Heavy', role: 'Sniper', as: { TP: 'CV', SZ: 3 } });
        const validVehiclePairs = [
            createForceUnit(vehicleA), createForceUnit({ ...vehicleA }),
            createForceUnit(vehicleB), createForceUnit({ ...vehicleB }),
        ];
        const unmatchedVehicles = validVehiclePairs.map((forceUnit) => {
            const unit = forceUnit.getSummary();
            return createForceUnit(createUnit('Same custom name', {
                isCustom: true,
                type: 'Tank',
                subtype: 'Combat Vehicle',
                weightClass: 'Heavy',
                role: unit.role,
                as: { TP: 'CV', SZ: 3 },
            }));
        });

        expect(FormationSolver.evaluateDefinition(definition('battle-lance', GameSystem.CBT), validVehiclePairs, GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('battle-lance', GameSystem.CBT), unmatchedVehicles, GameSystem.CBT)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('battle-lance'), unmatchedVehicles, GameSystem.AS)?.valid).toBeTrue();
    });

    it('requires every non-Fire-Support fighter in a Fire Support Squadron to be a Dogfighter', () => {
        const validUnits = Array.from({ length: 6 }, (_, index) => createForceUnit(createUnit(`Fighter-${index}`, {
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            role: index < 3 ? 'Fire Support' : 'Dogfighter',
            as: { TP: 'AF' },
        })));
        const invalidUnits = [
            ...validUnits.slice(0, 5),
            createForceUnit(createUnit('Interceptor', {
                type: 'Aero',
                subtype: 'Aerospace Fighter',
                role: 'Interceptor',
                as: { TP: 'AF' },
            })),
        ];

        expect(FormationSolver.evaluateDefinition(definition('fire-support-squadron'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('fire-support-squadron'), invalidUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('does not count the distinct Fast Dogfighter role toward a Strike Squadron majority', () => {
        const units = Array.from({ length: 6 }, (_, index) => createForceUnit(createUnit(`Strike-${index}`, {
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            role: index < 4 ? 'Fast Dogfighter' : 'Interceptor',
            as: { TP: 'AF' },
        })));

        expect(FormationSolver.evaluateDefinition(definition('strike-squadron'), units, GameSystem.AS)?.valid).toBeFalse();
    });

    it('limits standard aerospace squadrons to aerospace and conventional fighters', () => {
        const alphaStrikeFighters = Array.from({ length: 6 }, (_, index) => createForceUnit(createUnit(`AS-Fighter-${index}`, {
            type: 'Aero',
            subtype: index === 5 ? 'Conventional Fighter' : 'Aerospace Fighter',
            role: index < 4 ? 'Interceptor' : 'Fast Dogfighter',
            as: { TP: index === 5 ? 'CF' : 'AF' },
        })));
        const alphaStrikeWithWarShip = [
            ...alphaStrikeFighters.slice(0, 5),
            createForceUnit(createUnit('WarShip', {
                type: 'Aero',
                subtype: 'WarShip',
                role: 'Fast Dogfighter',
                as: { TP: 'WS' },
            })),
        ];
        const classicFighters = Array.from({ length: 6 }, (_, index) => createForceUnit(createUnit(`CBT-Fighter-${index}`, {
            type: 'Aero',
            subtype: index === 5 ? 'Conventional Fighter' : 'Aerospace Fighter',
            role: index < 4 ? 'Interceptor' : 'Fast Dogfighter',
            as: { TP: index === 5 ? 'CF' : 'AF' },
        }), GameSystem.CBT));
        const classicWithDropShip = [
            ...classicFighters.slice(0, 5),
            createForceUnit(createUnit('DropShip', {
                type: 'Aero',
                subtype: 'Spheroid DropShip',
                role: 'Fast Dogfighter',
                as: { TP: 'DS' },
            }), GameSystem.CBT),
        ];

        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron'), alphaStrikeFighters, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron'), alphaStrikeWithWarShip, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron', GameSystem.CBT), classicFighters, GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron', GameSystem.CBT), classicWithDropShip, GameSystem.CBT)?.valid).toBeFalse();
    });

    it('allows only the listed Transport Squadron craft and airborne support vehicles', () => {
        const permittedTransportUnits: Array<{ name: string; overrides: TestUnitOverrides }> = [
            { name: 'Aerospace Fighter', overrides: { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } } },
            { name: 'Conventional Fighter', overrides: { type: 'Aero', subtype: 'Conventional Fighter', as: { TP: 'CF' } } },
            { name: 'Small Craft', overrides: { type: 'Aero', subtype: 'Spheroid Small Craft', as: { TP: 'SC' } } },
            { name: 'Spheroid DropShip', overrides: { type: 'Aero', subtype: 'Spheroid DropShip', as: { TP: 'DS' } } },
            { name: 'Aerodyne DropShip', overrides: { type: 'Aero', subtype: 'Aerodyne DropShip', as: { TP: 'DA' } } },
            { name: 'Fixed-Wing Support Vehicle', overrides: { type: 'Aero', subtype: 'Fixed Wing Support Vehicle', as: { TP: 'SV' } } },
        ];
        const alphaStrikeUnits = permittedTransportUnits.map(({ name, overrides }) => createForceUnit(createUnit(name, {
            ...overrides,
            role: 'Transport',
        })));
        const cbtUnits = permittedTransportUnits.map(({ name, overrides }) => createForceUnit(createUnit(name, {
            ...overrides,
            role: 'Transport',
        }), GameSystem.CBT));
        const alphaStrikeWithGroundSupportVehicle = [
            ...alphaStrikeUnits.slice(0, 6),
            createForceUnit(createUnit('Ground Support Vehicle', {
                type: 'Tank',
                subtype: 'Support Vehicle',
                moveType: 'Wheeled',
                role: 'Transport',
                as: { TP: 'SV' },
            })),
        ];
        const classicWithJumpShip = [
            ...cbtUnits.slice(0, 6),
            createForceUnit(createUnit('JumpShip', {
                type: 'Aero',
                subtype: 'JumpShip',
                role: 'Transport',
                as: { TP: 'JS' },
            }), GameSystem.CBT),
        ];

        expect(FormationSolver.evaluateDefinition(definition('transport-squadron'), alphaStrikeUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('transport-squadron'), alphaStrikeWithGroundSupportVehicle, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('transport-squadron', GameSystem.CBT), cbtUnits, GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('transport-squadron', GameSystem.CBT), classicWithJumpShip, GameSystem.CBT)?.valid).toBeFalse();
    });

    it('does not require a same-model pair in a Vehicle Command Lance', () => {
        const units = [
            createForceUnit(createUnit('Command Vehicle A', { type: 'Tank', subtype: 'Combat Vehicle', role: 'Sniper', as: { TP: 'CV' } })),
            createForceUnit(createUnit('Command Vehicle B', { type: 'Tank', subtype: 'Combat Vehicle', role: 'Juggernaut', as: { TP: 'CV' } })),
            createForceUnit(createUnit('Escort Vehicle', { type: 'Tank', subtype: 'Combat Vehicle', role: 'Scout', as: { TP: 'CV' } })),
        ];

        expect(FormationSolver.evaluateDefinition(definition('vehicle-command-lance'), units, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('vehicle-command-lance', GameSystem.CBT), units, GameSystem.CBT)?.valid).toBeTrue();
    });

    it('validates Order Lance same tier and same chassis constraints', () => {
        const validUnits = [
            createForceUnit(createUnit('Panther-1', { chassis: 'Panther', as: { SZ: 2 } })),
            createForceUnit(createUnit('Panther-2', { chassis: 'Panther', as: { SZ: 2 } })),
            createForceUnit(createUnit('Panther-3', { chassis: 'Panther', as: { SZ: 2 } })),
        ];
        const mixedSizeUnits = [
            ...validUnits.slice(0, 2),
            createForceUnit(createUnit('Panther-4', { chassis: 'Panther', as: { SZ: 3 } })),
        ];
        const mixedChassisUnits = [
            ...validUnits.slice(0, 2),
            createForceUnit(createUnit('Dragon-1', { chassis: 'Dragon', as: { SZ: 2 } })),
        ];

        expect(FormationSolver.evaluateDefinition(definition('order-lance'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('order-lance'), mixedSizeUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('order-lance'), mixedChassisUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('uses candidate decisions to preserve or obtain an Order Lance', () => {
        const currentUnits = [
            createForceUnit(createUnit('Panther-1', { chassis: 'Panther', as: { SZ: 2 } })),
            createForceUnit(createUnit('Panther-2', { chassis: 'Panther', as: { SZ: 2 } })),
        ];
        const matchingCandidate = createForceUnit(createUnit('Panther-3', { chassis: 'Panther', as: { SZ: 2 } }));
        const wrongChassisCandidate = createForceUnit(createUnit('Dragon-1', { chassis: 'Dragon', as: { SZ: 2 } }));

        const matchingDecision = FormationSolver.evaluateSearchCandidate(
            definition('order-lance'),
            currentUnits,
            matchingCandidate,
            GameSystem.AS,
        );
        const wrongChassisDecision = FormationSolver.evaluateSearchCandidate(
            definition('order-lance'),
            currentUnits,
            wrongChassisCandidate,
            GameSystem.AS,
        );

        expect(matchingDecision.allowed).toBeTrue();
        expect(matchingDecision.fillsDeficit).toBeTrue();
        expect(wrongChassisDecision.allowed).toBeFalse();
        expect(wrongChassisDecision.violatesHardConstraint).toBeTrue();
    });

    it('does not treat minimum unit count progress as filling Artillery Fire requirements', () => {
        const artilleryCandidate = createForceUnit(createUnit('Artillery-1', { as: { specials: ['ART-LT'] } }));
        const lineCandidate = createForceUnit(createUnit('Line-1'));

        const artilleryDecision = FormationSolver.evaluateSearchCandidate(
            definition('artillery-fire-lance'),
            [],
            artilleryCandidate,
            GameSystem.AS,
            { maxUnits: 4 },
        );
        const lineDecision = FormationSolver.evaluateSearchCandidate(
            definition('artillery-fire-lance'),
            [],
            lineCandidate,
            GameSystem.AS,
            { maxUnits: 4 },
        );

        expect(artilleryDecision.allowed).toBeTrue();
        expect(artilleryDecision.fillsDeficit).toBeTrue();
        expect(lineDecision.allowed).toBeTrue();
        expect(lineDecision.fillsDeficit).toBeFalse();
    });

    it('validates Rogue Star same-model pair requirements', () => {
        const adder = createUnit('Adder Prime', { as: { TP: 'BM' } });
        const validUnits = [
            createForceUnit(adder, GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit({ ...adder }, GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Kit Fox Prime', { as: { TP: 'BM' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Nova Prime', { as: { TP: 'BM' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Stormcrow Prime', { as: { TP: 'BM' } }), GameSystem.AS, { faction: CLAN_FACTION }),
        ];
        const invalidUnits = validUnits.map((forceUnit) => createForceUnit(createUnit(forceUnit.getSummary().name, {
            isCustom: true,
            as: { TP: 'BM' },
        }), GameSystem.AS, { faction: CLAN_FACTION }));

        expect(FormationSolver.evaluateDefinition(definition('rogue-star'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('rogue-star'), invalidUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.prepareSearch(definition('rogue-star'), validUnits, GameSystem.AS).current.valid).toBeTrue();
        expect(FormationSolver.prepareSearch(definition('rogue-star'), invalidUnits, GameSystem.AS).current.status).toBe('partial');
    });

    for (const system of [GameSystem.AS, GameSystem.CBT]) {
        it(`checks designation on command rosters while keeping candidates searchable in ${system}`, () => {
            for (const id of ['command-lance', 'vehicle-command-lance']) {
                const target = definition(id, system);
                const units = ['Sniper', 'Missile Boat', 'Brawler', 'Scout'].map((role, i) =>
                    Object.assign(createForceUnit(createUnit(role, {
                        role, type: 'Tank', subtype: 'Combat Vehicle', as: { TP: 'CV' },
                    }), system), { commander: () => i === leader }));
                let leader = -1;
                expect(FormationSolver.evaluateDefinition(target, units, system)?.failedConstraintIds)
                    .toEqual(['designated-commander']);
                expect(FormationSolver.prepareSearch(target, units, system).current.valid).toBeTrue();
                leader = 0;
                expect(FormationSolver.evaluateDefinition(target, units, system)?.valid).toBeTrue();
            }
        });

        it(`allows Steel Viper infantry substitution only in a BattleMech or combat vehicle Phalanx in ${system}`, () => {
            const target = definition('phalanx-star', system);
            const viper = { ...CLAN_FACTION, name: 'Clan Steel Viper' };
            const valid = (faction: Faction, core: TestUnitOverrides, support: TestUnitOverrides) => {
                const units = [core, core, core, core, support].map((unit, i) =>
                    createForceUnit(createUnit(String(i), unit), system, { faction }));
                return FormationSolver.evaluateDefinition(target, units, system)?.valid;
            };
            const ci = { type: 'Infantry', subtype: 'Conventional Infantry', as: { TP: 'CI' } } as const;
            const ba = { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } } as const;
            expect(valid(viper, {}, ci)).toBeTrue();
            expect(valid(CLAN_FACTION, {}, ci)).toBeFalse();
            expect(valid(CLAN_FACTION, {}, ba)).toBeTrue();
            expect(valid(CLAN_FACTION, { subtype: 'Industrial Mek', as: { TP: 'IM' } }, ba)).toBeFalse();
            expect(valid(CLAN_FACTION, {}, { type: 'Tank', subtype: 'Support Vehicle', as: { TP: 'SV' } })).toBeFalse();
        });

        it(`requires four ground Points, a ground commander and one aerospace fighter Point in ${system}`, () => {
            const target = definition('strategic-command-star', system);
            const viper = { ...CLAN_FACTION, name: 'Clan Steel Viper' };
            const star = (faction: Faction, fighters: number, leader: number, dropShip = false) => {
                const members = Array.from({ length: 4 + fighters }, (_, i) => {
                    const unit = createUnit(String(i), i < 4 ? { weightClass: 'Heavy', as: { SZ: 3 } } : {
                        type: 'Aero', subtype: dropShip ? 'Aerodyne DropShip' : 'Aerospace Fighter', as: { TP: dropShip ? 'DS' : 'AF' },
                    });
                    return Object.assign(createForceUnit(unit, system, { faction, pilotSkill: 3, gunnerySkill: 3 }),
                        { commander: () => i === leader });
                });
                return FormationSolver.evaluateDefinition(target, members, system);
            };
            expect(star(CLAN_FACTION, 2, 0)?.valid).toBeTrue();
            expect(star(CLAN_FACTION, 1, 0)?.valid).toBeFalse();
            expect(star(CLAN_FACTION, 2, 5)?.failedConstraintIds).toEqual(['designated-commander']);
            expect(star(CLAN_FACTION, 2, 0, true)?.valid).toBeFalse();
            expect(star(viper, 1, 0)?.valid).toBeTrue();
            expect(star(viper, 2, 0)?.valid).toBeFalse();
        });
    }

    it('validates Strategic Command Star aerospace, skill, and heavy Mek constraints', () => {
        const validUnits = [
            createForceUnit(createUnit('Timber Wolf', { weightClass: 'Heavy', as: { TP: 'BM', SZ: 3 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Dire Wolf', { weightClass: 'Assault', as: { TP: 'BM', SZ: 4 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 2 }),
            createForceUnit(createUnit('Visigoth', { type: 'Aero', subtype: 'Aerospace Fighter', role: 'Interceptor', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Batu', { type: 'Aero', subtype: 'Aerospace Fighter', role: 'Fast Dogfighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Elemental', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];
        const shortStar = [...validUnits];
        validUnits.push(createForceUnit(createUnit('Mad Dog', { weightClass: 'Heavy', as: { SZ: 3 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }));
        const oneAeroUnit = [
            validUnits[0],
            validUnits[1],
            validUnits[2],
            validUnits[4],
            createForceUnit(createUnit('Executioner', { weightClass: 'Assault', as: { TP: 'BM', SZ: 4 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];
        const lowSkillUnits = validUnits.map((forceUnit, index) => createForceUnit(forceUnit.getSummary(), GameSystem.AS, {
            faction: CLAN_FACTION,
            pilotSkill: index === 0 ? 4 : 3,
        }));
        const warshipUnits = [
            ...validUnits,
            createForceUnit(createUnit('Vincent Corvette', { type: 'Aero', subtype: 'WarShip', as: { TP: 'WS', SZ: 5 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];
        const industrialMekUnits = [
            createForceUnit(createUnit('Visigoth II', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Batu II', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('IndustrialMech A', { weightClass: 'Heavy', as: { TP: 'IM', SZ: 3 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('IndustrialMech B', { weightClass: 'Assault', as: { TP: 'IM', SZ: 4 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];

        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), shortStar, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), oneAeroUnit, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), lowSkillUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), warshipUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(definition('strategic-command-star'), industrialMekUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('allows Strategic Command search to pick a first heavy Mek setup unit', () => {
        const definitionUnderTest = definition('strategic-command-star');
        const currentUnits = [
            createForceUnit(createUnit('Visigoth', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Batu', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];
        const heavyMek = createForceUnit(createUnit('Timber Wolf', { weightClass: 'Heavy', as: { TP: 'BM', SZ: 3 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 });
        const lightMek = createForceUnit(createUnit('Adder', { weightClass: 'Light', as: { TP: 'BM', SZ: 1 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 });
        const heavyMekDecision = FormationSolver.evaluateSearchCandidate(definitionUnderTest, currentUnits, heavyMek, GameSystem.AS, { maxUnits: 12 });

        expect(heavyMekDecision.allowed).toBeTrue();
        expect(heavyMekDecision.fillsDeficit).toBeTrue();
        expect(FormationSolver.evaluateSearchCandidate(definitionUnderTest, currentUnits, lightMek, GameSystem.AS, { maxUnits: 12 }).allowed).toBeFalse();
    });

    it('guides Strategic Command search away from extra aerospace after the AF requirement is met', () => {
        const definitionUnderTest = definition('strategic-command-star');
        const currentUnits = [
            createForceUnit(createUnit('Visigoth', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
            createForceUnit(createUnit('Batu', { type: 'Aero', subtype: 'Aerospace Fighter', as: { TP: 'AF' } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 }),
        ];

        const search = FormationSolver.prepareSearch(definitionUnderTest, currentUnits, GameSystem.AS);
        expect(search.evaluateCandidate(currentUnits[0]).allowed).toBeFalse();
        const lightMek = createForceUnit(createUnit('Adder', { as: { TP: 'BM', SZ: 1 } }), GameSystem.AS, { faction: CLAN_FACTION, pilotSkill: 3 });
        expect(search.evaluateCandidate(lightMek).allowed).toBeFalse();
    });

    it('validates Phalanx Star allowed unit types and combined-arms shape', () => {
        const validUnits = [
            createForceUnit(createUnit('Warhawk', { as: { TP: 'BM' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Summoner', { as: { TP: 'BM' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Elemental A', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Elemental B', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } }), GameSystem.AS, { faction: CLAN_FACTION }),
            createForceUnit(createUnit('Elemental C', { type: 'Infantry', subtype: 'Battle Armor', as: { TP: 'BA' } }), GameSystem.AS, { faction: CLAN_FACTION }),
        ];
        const invalidAerospaceUnits = validUnits.map((_, index) => createForceUnit(createUnit(`Aero-${index}`, {
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            as: { TP: 'AF' },
        }), GameSystem.AS, { faction: CLAN_FACTION }));

        expect(FormationSolver.evaluateDefinition(definition('phalanx-star'), validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('phalanx-star'), invalidAerospaceUnits, GameSystem.AS)?.valid).toBeFalse();
    });

    it('uses proper strict majority for Interceptor Squadron role requirements', () => {
        const fourOfSevenInterceptors = Array.from({ length: 7 }, (_, index) => createForceUnit(createUnit(`Aero-${index}`, {
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            role: index < 4 ? 'Interceptor' : 'Fast Dogfighter',
            as: { TP: 'AF' },
        })));
        const threeOfSevenInterceptors = fourOfSevenInterceptors.map((_, index) => createForceUnit(createUnit(`Aero-B-${index}`, {
            type: 'Aero',
            subtype: 'Aerospace Fighter',
            role: index < 3 ? 'Interceptor' : 'Fast Dogfighter',
            as: { TP: 'AF' },
        })));

        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron'), fourOfSevenInterceptors, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(definition('interceptor-squadron'), threeOfSevenInterceptors, GameSystem.AS)?.valid).toBeFalse();
    });

    for (const system of [GameSystem.AS, GameSystem.CBT]) {
        it(`excludes a light fourth unit from a Rifle Lance meeting its 75% quota in ${system}`, () => {
            const rifle = definition('rifle-lance', system);
            const core = Array.from({ length: 3 }, (_, i) => createForceUnit(createUnit(`Medium ${i}`, {
                walk: 4,
                classicFormation: { autocannon: true },
                as: { SZ: 2, MVm: { '': 8 }, specials: ['AC1/1/-'] },
            }), system));
            const light = createForceUnit(createUnit('Light', {
                weightClass: 'Light', walk: 6, as: { SZ: 1, MVm: { '': 12 } },
            }), system);
            const assault = createForceUnit(createUnit('Assault', {
                weightClass: 'Assault', walk: 4, as: { SZ: 4, MVm: { '': 8 } },
            }), system);
            const result = FormationSolver.evaluateDefinition(rifle, [...core, light], system)!;
            expect(result.failedConstraintIds).toEqual(['rifle-no-light']);
            expect(result.constraints.find(c => c.constraintId === 'rifle-no-light')?.mismatchingUnitIndexes).toEqual([3]);
            const search = FormationSolver.prepareSearch(rifle, core, system, { maxUnits: 4 });
            expect(search.evaluateCandidate(light).allowed).toBeFalse();
            expect(search.evaluateCandidate(assault).allowed).toBeTrue();
        });
    }

    it('accepts 5 to 10 Size 1 Horde units with damage up to 2, ignoring non-damage ratings', () => {
        const horde = definition('horde');
        const units = Array.from({ length: 11 }, (_, i) => createForceUnit(createUnit(`Horde ${i}`, {
            as: {
                SZ: 1, dmg: { dmgS: '2', dmgM: '2', dmgL: '0*', dmgE: '-' },
                specials: ['CAR4', 'MHQ3', 'IT5', 'C3M3', 'IF2', 'TUR(2/2/-, LRM0*/2/2)', 'ARTLTC-1'],
            },
        })));
        for (const count of [4, 5, 10, 11]) {
            expect(FormationSolver.evaluateDefinition(horde, units.slice(0, count), GameSystem.AS)?.valid)
                .withContext(`unit count ${count}`).toBe(count === 5 || count === 10);
        }
        const larger = createForceUnit(createUnit('Medium', { as: { SZ: 2 } }));
        expect(FormationSolver.evaluateDefinition(horde, [...units.slice(0, 4), larger], GameSystem.AS)?.valid).toBeFalse();
    });

    it('rejects a Horde unit with any damage value above 2, including special and turret attacks', () => {
        const horde = definition('horde');
        const core = Array.from({ length: 4 }, (_, i) => createForceUnit(createUnit(`Light ${i}`, { as: { SZ: 1 } })));
        const search = FormationSolver.prepareSearch(horde, core, GameSystem.AS, { maxUnits: 5 });
        const frontArc = createEmptyArc();
        frontArc.STD.dmgL = '3';
        const cases: TestUnitOverrides['as'][] = [
            { dmg: { dmgS: '3' } }, { dmg: { dmgM: '3' } }, { dmg: { dmgL: '3' } }, { dmg: { dmgE: '3' } },
            { usesArcs: true, frontArc },
            { usesArcs: true, rearArc: { ...createEmptyArc(), specials: ['FLK1/3/1/-'] } },
            ...['IF3', 'REAR3/-/-', 'FLK-/3/1', 'TUR(3/1/-)', 'TUR(2/1/-, LRM-/2/3)', 'ARTLT-1', 'ARTCM5-1']
                .map(special => ({ specials: [special] })),
        ];
        for (const as of cases) {
            const unit = createForceUnit(createUnit('High damage', { as: { SZ: 1, ...as } }));
            const result = FormationSolver.evaluateDefinition(horde, [...core, unit], GameSystem.AS)!;
            expect(result.failedConstraintIds).withContext(JSON.stringify(as)).toEqual(['horde-low-damage']);
            expect(search.evaluateCandidate(unit).allowed).withContext(JSON.stringify(as)).toBeFalse();
        }
    });

    it('keeps the Classic Horde limit at 10 damage at 9 hexes', () => {
        const horde = definition('horde', GameSystem.CBT);
        const light = (md: string) => createForceUnit(createUnit('Light', {
            weightClass: 'Light',
            classicFormation: { damageAt9: Number(md) },
        }), GameSystem.CBT);
        const core = Array.from({ length: 4 }, () => light('10'));
        expect(FormationSolver.evaluateDefinition(horde, [...core, light('10')], GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(horde, [...core, light('11')], GameSystem.CBT)?.valid).toBeFalse();
    });

    it('validates Swarm VTOL and size constraints and exposes Coordinated Fire', () => {
        const validUnits = Array.from({ length: 4 }, (_, index) => createForceUnit(createUnit(`Swarm-${index}`, {
            type: 'VTOL',
            subtype: 'Combat Vehicle',
            weightClass: 'Medium',
            as: { TP: 'CV', SZ: 2 },
        })));
        const tooFewUnits = validUnits.slice(0, 3);
        const mixedUnitType = [
            ...validUnits.slice(0, 3),
            createForceUnit(createUnit('Ground Unit', { as: { TP: 'CV', SZ: 2 } })),
        ];
        const heavyVtol = [
            ...validUnits.slice(0, 3),
            createForceUnit(createUnit('Heavy VTOL', {
                type: 'VTOL',
                subtype: 'Combat Vehicle',
                weightClass: 'Heavy',
                as: { TP: 'CV', SZ: 3 },
            })),
        ];
        const swarm = definition('swarm');

        expect(FormationSolver.evaluateDefinition(swarm, validUnits, GameSystem.AS)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(swarm, validUnits, GameSystem.CBT)?.valid).toBeTrue();
        expect(FormationSolver.evaluateDefinition(swarm, tooFewUnits, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(swarm, tooFewUnits, GameSystem.CBT)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(swarm, mixedUnitType, GameSystem.AS)?.valid).toBeFalse();
        expect(FormationSolver.evaluateDefinition(swarm, heavyVtol, GameSystem.AS)?.valid).toBeFalse();
        expect(swarm.effectDescription).toContain('standard weapon attack');
        const swarmEffectGroup = swarm.effectGroups?.[0];
        expect(swarmEffectGroup?.distribution).toBe('formation-wide');
        if (swarmEffectGroup?.distribution === 'formation-wide') {
            expect(swarmEffectGroup.formationWideAbilities[0]).toEqual(jasmine.objectContaining({
                id: 'coordinated_fire',
                name: 'Coordinated Fire',
                summary: jasmine.arrayContaining(['The formation may make a standard weapon attack against a target within Short Range and Line of Sight of all members as if it were a single Unit.']),
                rulesRef: [{ book: Rulebook.FMMERC, page: 52 }],
            }));
        }
    });
});
