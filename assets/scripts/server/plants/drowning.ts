import type { EntityId, EntityRemover, GameSystem, World } from '@/server/state/World'
import { type GameplayDefinitions, hasWater, isWaterCell } from '@/shared/content/gameplay'
import { cellPlant, holdsCell, plantLayer } from '@/shared/content/planting'
import { breakIce } from '../combat/ice'
import { lawnPlants, plantInPlay, plantsInPlay } from '../level/lawn'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource } from '../state/resources'
import type { Plant } from './Plant'

/**
 * What stands in water stands on a lily pad, and goes under without it. Not in the original, whose lily pads nothing
 * takes from under a plant, and whose nuts are bowled on a lawn alone.
 */

/** Plant::mWidth / 2 and mHeight / 2. */
const PLANT_MIDDLE = 40

/**
 * A plant goes under (`plantDrowned`): it is gone, neither eaten nor going off. Its ice breaks off, as off one struck down.
 * One `dragged` under (by a tangle kelp) says so.
 */
export function drownPlant(world: World, plant: Plant, remover: EntityRemover, dragged = false): void {
    breakIce(world, plant)
    const { id, typeId, position } = plant
    emitServerEvent(world.resources.get(EventQueueResource), 'plantDrowned', {
        entityId: id, typeId, x: position.x, y: position.y, row: position.row, ...dragged ? { dragged } : {},
    })
    remover.destroyEntity(id)
}

/** Open water under a plant at board (`x`, `y`): the cell its middle is in is water with no lily pad, of either side, in it. */
export function overOpenWater(world: World, definitions: GameplayDefinitions, x: number, y: number): boolean {
    const { board, terrain } = world.resources.get(LevelStateResource)
    // The board's ends do not hold it in: past them it is in no cell.
    const { origin, cell } = board
    const row = Math.floor((y + PLANT_MIDDLE - origin.y) / cell.height), column = Math.floor((x + PLANT_MIDDLE - origin.x) / cell.width)
    return isWaterCell(terrain, row, column) && !cellPlant(definitions.plants, lawnPlants(world), row, column, 'under')
}

/**
 * As a tick ends: where a lily pad in water has gone since the last, whatever took it (a blast, spores, a bite, a mower),
 * what stood on it goes under with it. One with no pad under it from the start (`/plant`) stands as it did.
 */
export function createDrowningSystem(world: World, definitions: GameplayDefinitions): GameSystem {
    /** The pads in water as the last tick left them. */
    const pads = new Map<EntityId, Plant>()
    const note = () => {
        const { terrain } = world.resources.get(LevelStateResource)
        for (const plant of plantsInPlay(world)) {
            if (plantLayer(definitions.plants[plant.typeId]) === 'under' && isWaterCell(terrain, plant.position.row, plant.column)) pads.set(plant.id, plant)
        }
    }
    note()
    return {
        id: 'pvz:drowning',
        run({ commands }) {
            const { terrain } = world.resources.get(LevelStateResource)
            for (const [id, pad] of pads) {
                if (plantInPlay(world, id)) continue
                pads.delete(id)
                const { column, position: { row } } = pad
                const lawn = lawnPlants(world)
                // Another may lie there by now (`/plantanywhere`), or it is land (`/terrain`).
                if (!isWaterCell(terrain, row, column) || cellPlant(definitions.plants, lawn, row, column, 'under')) continue
                for (const plant of lawn) {
                    if (holdsCell(definitions.plants, plant, row, column)) drownPlant(world, plantInPlay(world, plant.id)!, commands)
                }
            }
            if (hasWater(terrain)) note()
        },
    }
}
