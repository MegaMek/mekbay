import type { MekEntity } from '../../models/entity/entities/mek/mek-entity';
import type { MekConfig } from '../../models/entity/types/mek';
import { isMekWithArmsEntity } from '../../models/entity/utils/entity-type-guards';
import { physicalEquipmentKindFromFlags } from '../../models/entity/utils/physical-weapon-kernel';
import { CanonPipRenderer } from './canon-pip-renderer';
import {
    PaperdollGenerator, type PaperdollArmEnd, type PaperdollOptions, type PaperdollPipCounts,
} from './paperdoll-generator';

const STRUCTURE_LOCATIONS = ['HD', 'CT', 'LT', 'RT', 'LA', 'RA', 'LL', 'RL'] as const;
export type MekStructureTonnage = number | Readonly<Record<string, number>>;

export interface MekPaperdollOptions extends Omit<PaperdollOptions, 'type' | 'canonicalPips'> {
    assetUrl?: string;
    /** Exact internal counts for superheavy and non-biped chassis. */
    structurePipCounts?: PaperdollPipCounts;
}

/** LAMs share the biped silhouettes, views and canonical pip map. */
export function usesBipedMekPaperdoll(chassis: MekEntity['chassisConfig']): boolean {
    return chassis === 'Biped' || chassis === 'LAM';
}

/** What each arm of a Mek's paperdoll ends in: its lowest actuator, or the claw that takes the place of its hand. */
export function mekPaperdollArmEnds(entity: MekEntity): Readonly<Record<string, PaperdollArmEnd>> | undefined {
    if (!isMekWithArmsEntity(entity)) return undefined;
    const lowerArms = entity.hasLowerArmActuator(), hands = entity.hasHandActuator();
    const clawed = new Set(entity.equipment()
        .filter(mount => mount.equipment && physicalEquipmentKindFromFlags(mount.equipment.flags) === 'hand-claw')
        .flatMap(mount => mount.getOccupiedLocations()));
    const end = (side: 'left' | 'right', arm: string): PaperdollArmEnd =>
        hands[side] ? 'hand' : !lowerArms[side] ? 'upper-arm' : clawed.has(arm) ? 'claw' : 'lower-arm';
    return { LA: end('left', 'LA'), RA: end('right', 'RA') };
}

/** Mek-specific defaults and the authored biped map; each view has its own output. */
export class MekPaperdollGenerator {
    /** The front or rear armor diagram of a chassis; a LAM is drawn as a biped. */
    public static armorAsset(config: MekConfig, rear = false): string {
        const chassis = config === 'Quad' ? 'quad' : config === 'QuadVee' ? 'quadvee' : config === 'Tripod' ? 'tripod' : 'biped';
        return `/images/paperdolls/${chassis}-armor${rear ? '-back' : ''}.svg`;
    }

    public static async createArmorPaperdoll(
        width: number,
        height: number,
        armor: PaperdollPipCounts,
        options: MekPaperdollOptions = {},
    ): Promise<SVGGElement> {
        return PaperdollGenerator.createPaperdoll(
            options.assetUrl ?? '/images/paperdolls/biped-armor.svg', width, height, { armor },
            { ...options, pipLayout: options.pipLayout ?? 'canon', canonicalPips: (type, location, w, h, pipOptions) =>
                type === 'armor' && typeof armor[location] === 'number'
                    ? CanonPipRenderer.createArmorPips(location, armor[location], w, h, pipOptions)
                    : null },
        );
    }

    public static createArmorRearPaperdoll(
        width: number,
        height: number,
        armor: PaperdollPipCounts,
        options: MekPaperdollOptions = {},
    ): Promise<SVGGElement> {
        return this.createArmorPaperdoll(width, height, armor, {
            ...options, assetUrl: options.assetUrl ?? '/images/paperdolls/biped-armor-back.svg',
        });
    }

    public static createStructurePaperdoll(
        width: number,
        height: number,
        tonnage: MekStructureTonnage,
        options: MekPaperdollOptions = {},
    ): Promise<SVGGElement> {
        const locationTonnage = (location: string): number | undefined =>
            typeof tonnage === 'number' ? tonnage : tonnage[location];
        const structure = options.structurePipCounts ?? Object.fromEntries(STRUCTURE_LOCATIONS.map(location =>
            [location, CanonPipRenderer.getStructurePipCount(locationTonnage(location) ?? 0, location)]));
        return PaperdollGenerator.createPaperdoll(
            options.assetUrl ?? '/images/paperdolls/biped-structure.svg', width, height, { structure },
            { ...options, type: 'structure', pipLayout: options.pipLayout ?? 'canon',
                canonicalPips: (type, location, w, h, pipOptions) => {
                    const mass = locationTonnage(location);
                    return type === 'structure' && typeof mass === 'number'
                        ? CanonPipRenderer.createStructurePips(mass, location, w, h, pipOptions)
                        : null;
                } },
        );
    }
}
