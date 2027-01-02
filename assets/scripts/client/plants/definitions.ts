import type { PlantPresentationDefinition, PlantVisual, PresentationDefinitions } from '@/shared/content/presentation'
import type { GridItemSnapshot } from '@/shared/protocol/index'
import type { SeedDefinition } from '@/shared/content/gameplay'
import { zombieDefinition } from '@/client/zombies/definitions'

export function plantDefinition(definitions: PresentationDefinitions, plantId: string): PlantPresentationDefinition {
    const definition = definitions.plants[plantId]
    if (!definition) throw new Error(`Plant presentation is not installed: ${plantId}`)
    return definition
}

export function plantVisual(definitions: PresentationDefinitions, plantId: string): PlantVisual | undefined {
    return definitions.plants[plantId]?.visual
}

/** What a seed's packet shows and is called (SeedPacket::DrawSeedPacket): its plant's picture, its zombie or a grave. */
export interface PacketSubject {
    /** The plant a plant seed's packet shows; a zombie or grave seed's packet has none. */
    readonly plant?: string
    readonly zombie?: string
    /** The thing of a cell a grid item seed's packet shows (its grid item type). */
    readonly gridItem?: GridItemSnapshot['typeId']
    readonly nameKey: string
    /** A plant's chooser text; the zombies and the grave show their names only. */
    readonly tooltipKey?: string
    /** An upgrade plant's packet has the upgrades' background (Plant::IsUpgrade, SeedPacket::DrawSeedPacket). */
    readonly upgrade?: true
}

export function packetSubject(presentation: PresentationDefinitions, seed: SeedDefinition): PacketSubject {
    // A zombie seed's packet draws its zombie (SEED_ZOMBIE_*), named as the almanac names it.
    if (seed.kind === 'zombie') return { zombie: seed.id, nameKey: zombieDefinition(presentation, seed.id).nameKey }
    // A grid item seed's packet draws what it puts down (one of GRID_ITEM_SEEDS, as its seed was checked), named by its
    // presentation's `nameKey`.
    if (seed.kind === 'gridItem') {
        const nameKey = presentation.gridItems[seed.id]?.nameKey
        if (!nameKey) throw new Error(`Grid item presentation has no nameKey for its seed: ${seed.id}`)
        return { gridItem: seed.id as GridItemSnapshot['typeId'], nameKey }
    }
    return seed.upgrade ? { ...plantPacket(presentation, seed.id), upgrade: true } : plantPacket(presentation, seed.id)
}

/** A plant's seed packet: the plant it shows (`visual.packetPlant`, else the plant itself), its name and its text. */
export function plantPacket(presentation: PresentationDefinitions, plantId: string): { plant: string, nameKey: string, tooltipKey: string } {
    const visual = plantDefinition(presentation, plantId).visual
    return { plant: visual.packetPlant ?? plantId, nameKey: visual.nameKey, tooltipKey: visual.tooltipKey ?? `${visual.nameKey}_TOOLTIP` }
}
