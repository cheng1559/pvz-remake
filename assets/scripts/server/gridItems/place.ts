import type { EntityId, World } from '@/server/state/World'
import { CRATER } from '@/shared/content/craters'
import type { GameplayDefinitions } from '@/shared/content/gameplay'
import { GRAVE } from '@/shared/content/graves'
import type { Team } from '@/shared/content/teams'
import { placeCrater } from './craters'
import { placeGrave } from './graves'
import { placeRake } from './rakes'

/**
 * A grid item seed's thing (GRID_ITEM_SEEDS) put down in a cell, and `/griditem`'s, of `team`'s side: a grave rising
 * from `tick` (placeGrave), a crater for `ticks` (placeCrater), or a rake lying there (placeRake).
 */
export function placeGridItem(world: World, definitions: GameplayDefinitions, typeId: string, row: number, column: number,
    { team, tick, ticks }: { team: Team, tick: number, ticks?: number }): EntityId {
    if (typeId === GRAVE) return placeGrave(world, definitions, row, column, tick, team === 'plants' ? 'plants' : undefined)
    if (typeId === CRATER) return placeCrater(world, definitions, row, column, ticks!, team)
    return placeRake(world, row, column, team)
}
