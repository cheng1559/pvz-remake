import type { Terrain } from '@/shared/content/gameplay'
import type { LevelState } from '../state/resources'

/**
 * `/terrain`: a cell of the level, or its whole row without a column, is `terrain` from now on (LevelState.terrain). What
 * is in it stays, a plant with no lily pad under it too. Not the original's, which keeps the terrain a level starts with;
 * the background stays as it is.
 */
export function setTerrain(level: LevelState, terrain: Terrain, row: number, column?: number): void {
    const own = level.board.terrain
    const table = level.terrain.map((cells, at) => at !== row ? cells : cells.map((cell, index) => column === undefined || index === column ? terrain : cell))
    level.terrain = table.every((cells, at) => cells.every((cell, index) => cell === own[at][index])) ? own : table
}
