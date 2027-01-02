import type { Team } from '@/shared/protocol'
import { CRATER } from './craters'
import { GRAVE } from './graves'
import { RAKE } from './rakes'

/**
 * The things of a cell a grid item seed puts down (GridItemSeedDefinition), none of which the original has a seed for:
 * each one's side unless its packet says otherwise, the things in a cell that keep it out, whether it goes onto land
 * alone, and whether its seed says how long it lasts (`ticks`).
 */
export const GRID_ITEM_SEEDS: Readonly<Record<string, {
    readonly team: Team, readonly keptOffBy: readonly string[], readonly land?: true, readonly ticks?: true
}>> = {
    // The zombies', as every grave of the original is, and kept off by a crater too (Board::CanAddGraveStoneAt).
    [GRAVE]: { team: 'zombies', keptOffBy: [GRAVE, CRATER] },
    // The plants', as a doom-shroom's is, for its seed's `ticks`.
    [CRATER]: { team: 'plants', keptOffBy: [GRAVE, CRATER], ticks: true },
    // The player's, on land as Board::PlaceRake lays one (PLANTROW_NORMAL), beside whatever else is in the cell.
    [RAKE]: { team: 'plants', keptOffBy: [RAKE], land: true },
}

/** The thing of `typeId` in a cell, among the things of the cells: a snapshot's `gridItems`, or the server's. */
export function gridItemAt<T extends { readonly typeId: string, readonly row: number, readonly column: number }>(
    items: readonly T[] | undefined, typeId: string, row: number, column: number): T | undefined {
    return items?.find(item => item.typeId === typeId && item.row === row && item.column === column)
}
