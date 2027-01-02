import type { EntityId, World } from '@/server/state/World'
import type { CellPlant } from '@/shared/content/planting'
import type { Plant } from '../plants/Plant'

/** What stands on the lawn, as the shared cell rules (shared/content/planting, graveAt) and the level read it. */

/**
 * The plants in play (Plant.inPlay), in slot order (EntityList): what the lawn takes for its plants, every system but
 * what each does of its own (livePlants), the squashing of a mowed one and what is saved or shown of all of them
 * (World.plants).
 */
export function* plantsInPlay(world: World): Generator<Plant> {
    for (const plant of world.plants) if (plant.inPlay) yield plant
}

/** Board::CountSunFlowers: how many plants in play make sun (Plant.makesSun), which the sunflower tutorials count. */
export function countSunFlowers(world: World): number {
    let count = 0
    for (const plant of plantsInPlay(world)) if (plant.makesSun()) count++
    return count
}

/** The plants that still do what they do and are animated: those in play, and one in the air. */
export function* livePlants(world: World): Generator<Plant> {
    for (const plant of world.plants) if (plant.inPlay || plant.state === 'airborne') yield plant
}

/** Zombie::IsTangleKelpTarget of them all: the zombies and the plants a plant holds (Plant.holding, a tangle kelp's). */
export function heldEntities(world: World): ReadonlySet<EntityId> {
    const held = new Set<EntityId>()
    for (const plant of plantsInPlay(world)) {
        const entity = plant.holding()
        if (entity !== undefined) held.add(entity)
    }
    return held
}

/** Zombie::IsTangleKelpTarget: a plant holds this one. */
export function entityHeld(world: World, id: EntityId): boolean {
    for (const plant of plantsInPlay(world)) if (plant.holding() === id) return true
    return false
}

/** The plant of `id` while it is in play. */
export function plantInPlay(world: World, id: EntityId): Plant | undefined {
    const plant = world.plants.get(id)
    return plant?.inPlay ? plant : undefined
}

/** The lawn's plants, each with its row (plantsInPlay), as the cells' rules take them (CellPlant). */
export function lawnPlants(world: World): Array<CellPlant & { id: EntityId }> {
    return [...plantsInPlay(world)].map(plant => ({ ...plant, row: plant.position.row }))
}

/**
 * The mowers still waiting at their rows' ends (Mower, MOWER_READY; Board::CountUntriggerLawnMowers counts them), each
 * by its row, which has one at most.
 */
export function readyMowers(world: World): Map<number, EntityId> {
    const mowers = new Map<number, EntityId>()
    for (const mower of world.mowers) mowers.set(mower.position.row, mower.id)
    return mowers
}

/**
 * Board::mLawnMowers.mSize: the lawn's mowers, waiting or set off: the rows' (Mower), and the mowing projectiles they run
 * as (Projectile.ridesRow).
 */
export function lawnMowerCount(world: World): number {
    return [...world.mowers].length + [...world.projectiles].filter(projectile => projectile.ridesRow(world)).length
}
