import type { WorldSnapshot } from '@/shared/protocol'
import type { BoardDefinition, GameplayDefinitions, LevelDefinition, PlantDefinition, PlantSeedDefinition, SeedDefinition, TerrainTable } from './gameplay'
import { icedCell, type IceTrail, isWaterCell, worldTerrain } from './levelHelpers'
import { GRAVE, graveAt } from './graves'
import { CRATER, craterAt } from './craters'
import { GRID_ITEM_SEEDS, gridItemAt } from './gridItems'
import { RAKE } from './rakes'
import { graveTeam, isHostile, plantTeam, type Team } from './teams'
import type { PlantState } from './plantKinds'

/**
 * Board::CanPlantAt and the cell rules it stands on, once for both sides: the server plants by them and the client's
 * planting preview and shovel highlight show them. Each side reads its own lawn (the server's World, the client's
 * WorldSnapshot) through a PlantingLawn.
 */

/** A plant as the cell rules read it; one out of play (in the air or mowed: PlantState) is no plant any more. */
export interface CellPlant {
    readonly typeId: string
    readonly state: PlantState
    readonly row: number
    readonly column: number
    readonly team?: Team
}

/**
 * Whether a plant holds the cell (row, column), so nothing else goes there: neither one that does not occupy its cell (a
 * rolling nut, which keeps the column it was planted in) nor one in the air or crushed by a mower holds any.
 */
export function holdsCell(plants: GameplayDefinitions['plants'], plant: CellPlant, row: number, column: number): boolean {
    return plant.state === 'idle' && plants[plant.typeId].occupiesCell !== false && plant.row === row && plant.column === column
}

/**
 * Board::GetPlantsOnLawn: the layer of its cell a plant takes, under the cell's own plant (`under`: the lily pad's
 * mUnderPlant) or its own (`normal`: mNormalPlant). A cell holds one plant of each.
 */
export type PlantLayer = 'under' | 'normal'

export function plantLayer(definition: Pick<PlantDefinition, 'layer'>): PlantLayer {
    return definition.layer ?? 'normal'
}

/**
 * Whether a plant of layer `layer` lies over one of layer `other` in the cell they share, `later` when it is the later
 * of the two in slot order: the cell's own plant lies over the one under it (Board::GetTopPlantAt, whose orders all put
 * mNormalPlant over mUnderPlant), and of two stacked alike (`/plantanywhere`, `/plant`) the later one over the other.
 */
export function liesOver(layer: PlantLayer, other: PlantLayer, later: boolean): boolean {
    return layer === other ? later : layer === 'normal'
}

/**
 * The plant holding a cell (holdsCell), if any: the top one (liesOver), the one zombies eat and projectiles hit first
 * (Board::GetTopPlantAt) and the shovel digs up. With `layer`, the cell's plant of that layer.
 */
export function cellPlant<T extends CellPlant>(plants: GameplayDefinitions['plants'], lawn: readonly T[], row: number, column: number, layer?: PlantLayer): T | undefined {
    let under: T | undefined
    for (let i = lawn.length - 1; i >= 0; i--) {
        const plant = lawn[i]
        if (!holdsCell(plants, plant, row, column)) continue
        const own = plantLayer(plants[plant.typeId])
        if (own === (layer ?? 'normal')) return plant
        under ??= plant
    }
    return layer === undefined ? under : undefined
}

/**
 * A plant in water itself, holding a cell of water with no lily pad under it: the pad, and what is planted in water. One on
 * a pad is on the pad.
 */
export function plantInWater(plants: GameplayDefinitions['plants'], terrain: TerrainTable, lawn: readonly CellPlant[], plant: CellPlant): boolean {
    const { row, column } = plant
    return isWaterCell(terrain, row, column) && holdsCell(plants, plant, row, column)
        && (plantLayer(plants[plant.typeId]) === 'under' || !cellPlant(plants, lawn, row, column, 'under'))
}

/** Board::ToolHitTestHelper: the shovel digs up a cell's plant, but neither a grave buster nor a plant on the zombies' side. */
export function canShovel(plants: GameplayDefinitions['plants'], plant: { readonly typeId: string, readonly team?: Team }): boolean {
    return !plants[plant.typeId].graveBuster && plantTeam(plant) === 'plants'
}

/**
 * Board::ToolHitTestHelper's TOPPLANT_DIGGING_ORDER: what the shovel digs up in a cell, its plants top first (liesOver:
 * the cell's own over the one under it, of two alike the later), if it can (canShovel). Not in the original, whose
 * plants are of one side: it passes over those of the zombies' side to one of the plants' side under them; one of the
 * plants' side it cannot dig up (a grave buster) keeps it from what is under, as the original's pumpkin keeps it from a
 * lily pad.
 */
export function shovelTarget<T extends CellPlant>(plants: GameplayDefinitions['plants'], lawn: readonly T[], row: number, column: number): T | undefined {
    for (const layer of SHOVEL_ORDER) {
        for (let i = lawn.length - 1; i >= 0; i--) {
            const plant = lawn[i]
            if (!holdsCell(plants, plant, row, column) || plantLayer(plants[plant.typeId]) !== layer || plantTeam(plant) !== 'plants') continue
            return canShovel(plants, plant) ? plant : undefined
        }
    }
    return undefined
}

/** TOPPLANT_DIGGING_ORDER: mNormalPlant, then mUnderPlant. */
const SHOVEL_ORDER: readonly PlantLayer[] = ['normal', 'under']

/** What a planting decision reads of a lawn: the server builds one over its World, the client over a WorldSnapshot (snapshotLawn). */
export interface PlantingLawn {
    readonly level: LevelDefinition
    readonly board: Pick<BoardDefinition, 'rows' | 'columns' | 'bounds' | 'origin' | 'cell'>
    /** What each cell is now (LevelState.terrain). */
    readonly terrain: TerrainTable
    /** The ice zombonis left (LevelState.iceTrails). */
    readonly iceTrails?: readonly IceTrail[]
    /** The level's rule, for its share of the decision. */
    readonly rule?: LevelPlantingRule
    /** `/plantanywhere` (DebugRules.plantAnywhere): any seed goes into any cell of the board. */
    readonly anywhere?: boolean
    /** The plant holding a cell (cellPlant), if any; with `layer`, its plant of that layer. */
    plantAt(row: number, column: number, layer?: PlantLayer): { readonly typeId: string, readonly team?: Team } | undefined
    /** The grave in a cell (graveAt), if any. */
    graveAt(row: number, column: number): { readonly team?: Team } | undefined
    /** The crater in a cell (craterAt), if any. */
    craterAt(row: number, column: number): object | undefined
    /** The thing of `typeId` in a cell (gridItemAt), if any. */
    gridItemAt(typeId: string, row: number, column: number): object | undefined
}

/**
 * A level rule's share of Board::CanPlantAt (Challenge::CanPlantAt). A rule writes it once and gives the same function to
 * both its sides, the server's LevelRuleDefinition and the client's LevelRuleView, so planting and its preview agree.
 */
export interface LevelPlantingRule {
    /**
     * False keeps the cell closed to a plant seed (the server refuses it as out of range). Asked before the planting
     * line, the cell's plant and its grave.
     */
    canPlantAt?(lawn: PlantingLawn, seed: PlantSeedDefinition, row: number, column: number): boolean
}

/**
 * Why a seed cannot go into a cell (Board::CanPlantAt's PlantingReason). The server answers each with its rejection and
 * advice; the client only needs whether there is one.
 */
export type PlantingRefusal =
    /** Off the board's rows, or in a row the level does not play. */
    | 'row-not-active'
    /** Off the board's columns. */
    | 'column-out-of-range'
    /** The level's rule keeps the cell closed (LevelPlantingRule). */
    | 'rule-closed'
    /** Right of the level's planting line (PLANTING_NOT_PASSED_LINE). */
    | 'past-line'
    /** A plant holds the cell. */
    | 'cell-occupied'
    /** A grave seed's or a crater seed's cell has a grave already (CanAddGraveStoneAt keeps a grave off a crater too). */
    | 'cell-has-grave'
    /** A grave seed's or a crater seed's cell has a crater already. */
    | 'cell-has-crater'
    /** A rake seed's cell has a rake already. */
    | 'cell-has-rake'
    /** A plant's cell has a crater (PLANTING_NOT_ON_CRATER). */
    | 'not-on-crater'
    /** A plant's cell has a grave (PLANTING_NOT_ON_GRAVE). */
    | 'not-on-grave'
    /** A grave buster's cell has no grave (PLANTING_ONLY_ON_GRAVES). */
    | 'cell-needs-grave'
    /** An aquatic seed needs a pool square (PLANTING_ONLY_IN_POOL). */
    | 'cell-needs-water'
    /** A land plant goes onto water only on a lily pad (PLANTING_NOT_ON_WATER). */
    | 'cell-needs-lily-pad'
    /** A plant that needs soil goes neither onto water nor onto a lily pad (SeedDefinition.needsSoil); a rake seed's rake onto no water. */
    | 'cell-needs-soil'
    /** An upgrade plant goes only onto the plant it upgrades (PLANTING_NEEDS_UPGRADE: PlantSeedDefinition.upgrade). */
    | 'cell-needs-upgrade'
    /** A grave buster's cell has a grave of its own side, which it does not eat. */
    | 'cell-has-own-grave'
    /** A plant's cell has the ice a zomboni of the other side left (Board::IsIceAt, PLANTING_NOT_HERE). */
    | 'cell-has-ice'
    /** Not in the original: a zombie seed of ice (the bobsled team's) goes only onto its side's own ice (Board::IsIceAt). */
    | 'cell-needs-ice'

/** What a grid item seed's thing answers for a cell with a thing that keeps it out (GRID_ITEM_SEEDS). */
const GRID_ITEM_REFUSALS: Readonly<Record<string, PlantingRefusal>> = { [GRAVE]: 'cell-has-grave', [CRATER]: 'cell-has-crater', [RAKE]: 'cell-has-rake' }

/** Why a cell is out of play: off the board, or in a row the level does not play, which `/plantanywhere` plays too. */
export function cellOutOfPlay(lawn: PlantingLawn, row: number, column: number): 'row-not-active' | 'column-out-of-range' | undefined {
    if (!Number.isInteger(row) || row < 0 || row >= lawn.board.rows || !lawn.anywhere && !lawn.level.activeRows.includes(row)) return 'row-not-active'
    if (!Number.isInteger(column) || column < 0 || column >= lawn.board.columns) return 'column-out-of-range'
    return undefined
}

/** Board::CanPlantAt: why `seed`, held on `team`'s side, cannot go into the cell, or nothing when it can. */
export function plantingRefusal(lawn: PlantingLawn, seed: SeedDefinition, team: Team, row: number, column: number): PlantingRefusal | undefined {
    const outOfPlay = cellOutOfPlay(lawn, row, column)
    if (outOfPlay) return outOfPlay
    // `/plantanywhere`: whatever the level, the cell or what stands there. A plant goes over one there; a grave seed's
    // grave replaces one there (placeGrave), and a crater seed's crater likewise (placeCrater).
    if (lawn.anywhere) return undefined
    // Challenge::IZombieMouseDownWithZombie: a zombie goes into any cell of an active row, whatever stands there. Not in
    // the original: one of a water seed (the snorkel zombie's) into a water cell alone, one of an ice seed (the bobsled
    // team's) onto its side's ice alone.
    if (seed.kind === 'zombie') {
        return seed.placement === 'water' && !isWaterCell(lawn.terrain, row, column) ? 'cell-needs-water'
            : seed.placement === 'ice' && !icedCell(lawn.iceTrails, lawn.board, lawn.terrain, row, column, team) ? 'cell-needs-ice' : undefined
    }
    // A grid item seed's thing (GRID_ITEM_SEEDS): any cell of an active row that none of what keeps it out is in, a grave
    // or a crater killing the plants there as Grave Danger's graves come (placeGrave, placeCrater), a rake lying beside
    // them; a rake on land alone, as Board::PlaceRake lays one.
    if (seed.kind === 'gridItem') {
        const { keptOffBy, land } = GRID_ITEM_SEEDS[seed.id]
        if (land && isWaterCell(lawn.terrain, row, column)) return 'cell-needs-soil'
        const kept = keptOffBy.find(typeId => lawn.gridItemAt(typeId, row, column))
        return kept === undefined ? undefined : GRID_ITEM_REFUSALS[kept]
    }
    if (lawn.rule?.canPlantAt?.(lawn, seed, row, column) === false) return 'rule-closed'
    // The level's red line (Wall-nut Bowling's): nothing right of its column.
    const line = lawn.level.plantingLine
    if (line && column > line.column) return 'past-line'
    // Board::CanPlantAt from here, in its order. Graves block planting, except that a plant placed on graves (the Grave
    // Buster) needs one, of the other side, to eat, with no plant of the cell's own there.
    const grave = lawn.graveAt(row, column)
    if (seed.placement === 'grave') {
        if (lawn.plantAt(row, column, 'normal')) return 'cell-occupied'
        return !grave ? 'cell-needs-grave' : isHostile(graveTeam(grave), team) ? undefined : 'cell-has-own-grave'
    }
    if (grave) return 'not-on-grave'
    // A crater keeps out every plant, of either side.
    if (lawn.craterAt(row, column)) return 'not-on-crater'
    // Board::IsIceAt: none onto a zomboni's ice. Not in the original, which has the zombies' ice alone: a side's own ice
    // keeps none of its plants out.
    if (icedCell(lawn.iceTrails, lawn.board, lawn.terrain, row, column, team === 'plants' ? 'zombies' : 'plants')) return 'cell-has-ice'
    // Not in the original, which has one side's plants alone: none goes onto a plant under it of the other side (a lily
    // pad), which holds the cell.
    const under = lawn.plantAt(row, column, 'under')
    if (under && isHostile(plantTeam(under), team)) return 'cell-occupied'
    // An aquatic plant goes into water only, into a cell with no plant in it.
    const water = isWaterCell(lawn.terrain, row, column)
    if (seed.placement === 'water') return !water ? 'cell-needs-water' : lawn.plantAt(row, column) ? 'cell-occupied' : undefined
    // Any other goes onto water only on a lily pad, and one that needs soil onto neither.
    if ((water || under) && seed.needsSoil) return 'cell-needs-soil'
    if (water && !under) return 'cell-needs-lily-pad'
    // The cell's own plant holds it; one under it (a lily pad) takes one over it. An upgrade goes onto none but the
    // plant it upgrades, which it replaces (Plant::IsUpgradableTo); not in the original, whose plants are of one side,
    // onto that of its own side alone.
    const normal = lawn.plantAt(row, column, 'normal')
    if (seed.upgrade) return normal?.typeId === seed.upgrade.of && !isHostile(plantTeam(normal), team) ? undefined : 'cell-needs-upgrade'
    return normal ? 'cell-occupied' : undefined
}

/** The client's lawn: a snapshot's plants and things of the cells, on the level's board, with its rule's view. */
export function snapshotLawn(definitions: Pick<GameplayDefinitions, 'plants' | 'boards'>, level: LevelDefinition,
    snapshot: Pick<WorldSnapshot, 'plants' | 'gridItems' | 'debug' | 'terrain' | 'iceTrails'>, rule?: LevelPlantingRule): PlantingLawn {
    return {
        level, board: definitions.boards[level.board], terrain: worldTerrain(definitions, level, snapshot), iceTrails: snapshot.iceTrails, rule,
        anywhere: snapshot.debug?.plantAnywhere === true,
        plantAt: (row, column, layer) => cellPlant(definitions.plants, snapshot.plants, row, column, layer),
        graveAt: (row, column) => graveAt(snapshot.gridItems, row, column),
        craterAt: (row, column) => craterAt(snapshot.gridItems, row, column),
        gridItemAt: (typeId, row, column) => gridItemAt(snapshot.gridItems, typeId, row, column),
    }
}
