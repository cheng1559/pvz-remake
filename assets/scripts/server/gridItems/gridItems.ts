import type { Entity, World } from '@/server/state/World'
import type { GridItemSnapshot } from '@/shared/protocol'
import type { Crater } from './craters'
import type { Grave } from './graves'
import type { Rake } from './rakes'

/**
 * What stands in a cell without being a plant or a zombie (GridItemSnapshot), by its type: its cell is its own, so it
 * has no position.
 */
export type GridItem = Grave | Crater | Rake

/**
 * The things of the lawn's cells (graves, craters, rakes), each with its entity, as the snapshot lists them; what Mods keep on
 * one goes with the snapshot's `extensions`.
 */
export function gridItems(world: World): GridItemSnapshot[] {
    return [...world.gridItems].map(item => {
        const { id, extensions: _, ...fields } = item as GridItem & Entity
        return { entityId: id, ...fields }
    })
}
