import { type BoardDefinition, type GameplayDefinitions, type GameplayLevels, type ItemDefinition, type LevelDefinition, type Terrain, TERRAINS, type TerrainTable, type ZombieDefinition } from '@/shared/content/gameplayTypes'
import { type Team, zombieFacingRect } from '@/shared/content/teams'
import { array, exact, integer, nonNegativeInteger, oneOf, positiveInteger } from '@/shared/validate'

/** What the definitions of a level and its board give: where its mowers ride, the tools it has and its award's size. */

/**
 * Coin::IsLevelAward: the level's award on the lawn is an item of this type (COIN_FINAL_SEED_PACKET, COIN_NOTE and the
 * rest), dropped, waiting and collected as items are; what it is, its look and its size are the level's `award`.
 */
export const LEVEL_AWARD = 'pvz:level-award'

/** A seed packet's size (IMAGE_SEEDS' cel): in the bank, in the chooser, and a seed award's. */
export const SEED_PACKET_SIZE = Object.freeze({ width: 50, height: 70 })

/**
 * The level comes after the Adventure's level `index` (Board::mLevel > index), as a level outside the Adventure
 * (`adventureIndex` absent) always does: the original's other modes pass every check of the level number.
 */
export function pastAdventureLevel(level: LevelDefinition, index: number): boolean {
    return level.adventureIndex === undefined || level.adventureIndex > index
}

/** The level has waves, listed or built by its rule: one without (the sandboxes) has none due and never ends. */
export function levelHasWaves(level: LevelDefinition): boolean {
    return level.waves !== undefined || level.rules !== undefined
}

/** CutScene::PlaceStreetZombies: the street's slots for a level's zombies, where the level gives none (`previewCapacity`). */
export const STREET_CAPACITY = 10

/**
 * CutScene::PlaceStreetZombies: the zombies standing in the street as the level opens, in the order they take their
 * places there. First one of each that stands there whatever its share (ZombieDefinition.streetFirst: the Zomboni);
 * then the others, the level's slots apportioned from the counts of its waves' zombies, those first counted too, each
 * at least one. Left out are the zombie that leads the flag waves (the settings' `flagWave`'s, the flag zombie) and any
 * kept off the street (ZombieDefinition.offStreet: the bobsled team). A board with water (StageHasPool) has one of the
 * settings' `poolPreview` besides, whatever its waves bring and counted in no share (the Ducky Tube Zombie). The
 * original makes each a zombie of its list (ZOMBIE_WAVE_CUTSCENE), whose slots the level's first zombies take once the
 * intro is over (Board::RemoveCutsceneZombies): the server holds as many (EntityList.reserve), and the client draws them.
 */
export function streetZombies(level: LevelDefinition, counts: Readonly<Record<string, number>>,
    { flagWave, poolPreview, boards, zombies }: Pick<GameplayDefinitions, 'flagWave' | 'poolPreview' | 'boards' | 'zombies'>): string[] {
    const capacity = level.previewCapacity ?? STREET_CAPACITY
    const entries = Object.entries(counts).filter(([id, count]) => count > 0 && id !== flagWave.zombie && id !== poolPreview && !zombies[id]?.offStreet)
    const total = entries.reduce((sum, [, count]) => sum + count, 0)
    const first = entries.filter(([id]) => zombies[id]?.streetFirst).map(([id]) => id)
    const shared = entries.filter(([id]) => !zombies[id]?.streetFirst)
        .flatMap(([id, count]) => Array.from({ length: Math.max(1, Math.min(count, Math.floor(count * capacity / total))) }, () => id))
    const street = [...first, ...shared]
    return poolPreview !== undefined && hasWater(boards[level.board].terrain) ? [...street, poolPreview] : street
}

/** The level award's size on the lawn (Coin::CoinInitialize's mWidth, mHeight): a seed award's is its packet's. */
export function levelAwardSize(award: LevelDefinition['award']): { readonly width: number; readonly height: number } {
    return award.kind === 'seed' ? SEED_PACKET_SIZE : award
}

/**
 * Board::MouseHitTest over Coin::MouseHitTest: the topmost item at (x, y) that is not being collected, the last listed
 * (the order the server makes them in, which the snapshot keeps). An item takes clicks its `clickPadding` further around
 * (the sun's), or the level's `itemClickPadding` (Whack-a-Zombie's, with more below). Without `award`, the level's award
 * is passed over. The server collects what it finds; the client asks it only where a press goes.
 */
export function itemAt<Item extends { typeId: string, state: string, x: number, y: number }>(items: readonly Item[],
    definitions: Readonly<Record<string, ItemDefinition>>, level: LevelDefinition, x: number, y: number, award = true): Item | undefined {
    const padding = level.itemClickPadding
    for (let index = items.length - 1; index >= 0; index--) {
        const item = items[index], isAward = item.typeId === LEVEL_AWARD
        if (!award && isAward) continue
        const definition = isAward ? undefined : definitions[item.typeId], size = isAward ? levelAwardSize(level.award) : definition
        if (!size || item.state === 'collecting') continue
        const extra = definition?.clickPadding ?? padding?.size ?? 0, below = padding?.height ?? 0, top = item.y + (definition?.clickOffsetY ?? 0)
        if (x >= item.x - extra && x < item.x + size.width + extra && y >= top - extra && y < top + size.height + extra + below) return item
    }
    return undefined
}

/**
 * Zombie::GetBodyDamageIndex, GetHelmDamageIndex and GetShieldDamageIndex, Plant::AnimateNuts: 2 below a third of the
 * maximum, 1 below two thirds, otherwise 0, each third rounded down as the original's integer division does.
 */
export function damageIndex(health: number, maxHealth: number): number {
    return health < Math.trunc(maxHealth / 3) ? 2 : health < Math.trunc(maxHealth * 2 / 3) ? 1 : 0
}

/** Board::GridToPixelX and GridToPixelY: the top left of a cell on the board. */
export function cellPosition(board: BoardDefinition, row: number, column: number): { x: number, y: number } {
    return { x: board.origin.x + column * board.cell.width, y: board.origin.y + row * board.cell.height }
}

/** A table of terrain, of a board, a save or a snapshot: of `size`, when it is the size of a board's. */
export function parseTerrain(value: unknown, name: string, size?: { readonly rows: number, readonly columns: number }): Terrain[][] {
    const table = array(value, name).map((row, index) => array(row, `${name}[${index}]`)
        .map((cell, column) => oneOf(cell, TERRAINS, `${name}[${index}][${column}]`)))
    if (size && (table.length !== size.rows || table.some(row => row.length !== size.columns))) {
        throw new Error(`${name} must have ${size.rows} rows of ${size.columns} cells`)
    }
    return table
}

/** The terrain of a frame's level, as the client has it: its board's own, unless `/terrain` changed it (WorldSnapshot.terrain). */
export function worldTerrain(definitions: Pick<GameplayDefinitions, 'boards'>, level: Pick<LevelDefinition, 'board'>,
    world: { readonly terrain?: TerrainTable }): TerrainTable {
    return world.terrain ?? definitions.boards[level.board].terrain
}

/** Board::IsPoolSquare: a cell of water; none off the board. */
export function isWaterCell(terrain: TerrainTable, row: number, column: number): boolean {
    return terrain[row]?.[column] === 'water'
}

/** Board::StageHasPool: any cell of it is water. */
export function hasWater(terrain: TerrainTable): boolean {
    return terrain.some(row => row.includes('water'))
}

/**
 * Board::mPlantRow's PLANTROW_POOL: a row whose every cell is water. What the original goes by a pool row for (which
 * zombies a wave sends down it, its mower, a zombie's ducky tube) holds for it alone, not for a row with water cells.
 */
export function isPoolRow(terrain: TerrainTable, row: number): boolean {
    return terrain[row]?.every(cell => cell === 'water') ?? false
}

/** Board::PixelToGridX: the column of board x `x`, those past either end in the column there; -1 left of the lawn. */
export function pixelColumn(board: Pick<BoardDefinition, 'columns' | 'origin' | 'cell'>, x: number): number {
    if (x < board.origin.x) return -1
    return Math.min(board.columns - 1, Math.max(0, Math.floor((x - board.origin.x) / board.cell.width)))
}

/** Water at board `x` of a row, on the lawn: none past either end of it. */
export function waterAt(board: Pick<BoardDefinition, 'columns' | 'origin' | 'cell'>, terrain: TerrainTable, row: number, x: number): boolean {
    return x < board.origin.x + board.columns * board.cell.width && isWaterCell(terrain, row, pixelColumn(board, x))
}

/**
 * Zombie::CheckForPool's test: a zombie at `x` in `row` is over water where x + 75 and x + 45 are both over water of the
 * row (Board::PixelToGridX) and x is left of the board's last column (the original's mX < 680). With `team`, in its side's
 * own board x (sideX), the row's columns as that side has them (sideColumn): the plants' mirrored, which the original has none of.
 */
export function overWater(board: Pick<BoardDefinition, 'columns' | 'origin' | 'cell'>, terrain: TerrainTable, row: number, x: number,
    team: Team = 'zombies'): boolean {
    return x < board.origin.x + (board.columns - 1) * board.cell.width
        && isWaterCell(terrain, row, sideColumn(board, pixelColumn(board, x + 75), team))
        && isWaterCell(terrain, row, sideColumn(board, pixelColumn(board, x + 45), team))
}

/**
 * Zombie::CheckForPool's test for a zombie of `definition` and `team` at `x` in `row`: overWater, or, with a `poolProbe`
 * (which the original has none of), where the pixels `front` and `back` right of it are both over water of the row
 * (waterAt), one going right having them as far in from its right.
 */
export function zombieOverWater(board: Parameters<typeof overWater>[0], terrain: TerrainTable, definition: Pick<ZombieDefinition, 'poolProbe'>,
    team: Team, row: number, x: number): boolean {
    const probe = definition.poolProbe
    if (!probe) return overWater(board, terrain, row, x)
    return [probe.front, probe.back].every(at => waterAt(board, terrain, row, x + zombieFacingRect({ x: at, width: 1 }, team).x))
}

/**
 * Whether a zombie that comes on at `x` in `row` wears its ducky tube: one that can (ZombieDefinition.tube), in a pool row
 * (Zombie::LoadPlainZombieReanim) or, of which the original has none, on the water of another.
 */
export function wearsTube({ tube }: { readonly tube?: true }, board: Parameters<typeof overWater>[0], terrain: TerrainTable, row: number, x: number): boolean {
    return !!tube && (isPoolRow(terrain, row) || overWater(board, terrain, row, Math.trunc(x)))
}

/** PlantDrawHeightOffset's floating: it goes round every 200 ticks. */
const FLOAT_PERIOD = 200

/**
 * PlantDrawHeightOffset's floating and GridItem::DrawCrater's sway: what lies in water bobs up to 2 px down and up as
 * `counter` goes (Board::mMainCounter on the board: the gameplay tick), each row against the one beside it and each
 * column an eighth of a turn on from the last; in the original's Y-down pixels.
 */
export function waterFloat(row: number, column: number, counter: number): number {
    return Math.sin(row * Math.PI + column * Math.PI / 4 + (counter % FLOAT_PERIOD) * (2 * Math.PI / FLOAT_PERIOD)) * 2
}

/** waterFloat in a cell of water (Board::IsPoolSquare); nothing elsewhere. */
export function cellFloat(terrain: TerrainTable, row: number, column: number, counter: number): number {
    return isWaterCell(terrain, row, column) ? waterFloat(row, column, counter) : 0
}

/** Zombie::GetPosYBasedOnRow: where a zombie in a row stands, 30 above its cells. */
export function zombieRowY(board: BoardDefinition, row: number): number {
    return cellPosition(board, row, 0).y - 30
}

/** Where a mower rides in a row: a level's waits there, and a mowing projectile runs there, on the ground. */
export function mowerY(board: BoardDefinition, row: number): number {
    return cellPosition(board, row, 0).y + 23
}

/** The ground of a row, where a mower's wheels stand (mowerY and its height): what is thrown comes down there. */
export function rowGroundY(board: BoardDefinition, row: number): number {
    return mowerY(board, row) + 80
}

/**
 * The tools a level has: the ones levels award (the 1-4 shovel) that the profile records (`owned`), on any level but
 * one with tools of its own (Whack a Zombie's none). CutScene::ShowShovel: the original shows the shovel from the
 * level after the one that drops it; here the collected award records it. Without a player (`owned` absent) and with
 * `/cheatseed` (`cheatSeeds`), every one counts as collected.
 */
export function levelTools(levels: GameplayLevels, level: LevelDefinition, owned: readonly string[] | undefined, cheatSeeds: boolean): string[] {
    if (level.tools) return [...level.tools]
    const awards = Object.values(levels.levels).flatMap(entry => entry.award.kind === 'tool' ? [entry] : [])
        .sort((a, b) => (a.adventureIndex ?? Number.MAX_SAFE_INTEGER) - (b.adventureIndex ?? Number.MAX_SAFE_INTEGER))
    return [...new Set(awards.map(entry => entry.award.id).filter(id => owned === undefined || cheatSeeds || owned.includes(id)))]
}

/**
 * Board::mIceMinX and mIceTimer of a row: the ice a zomboni left behind it, its side's. `edge`: where it ends, in its
 * side's own board x (sideX): the zombies' runs from there to the board's right, as the original's; the plants', its
 * mirror image, from the board's left (not in the original, which has the zombies' alone). `ticks`: how long it has left.
 */
export interface IceTrail { row: number; team: Team; edge: number; ticks: number }

/** Board::IsIceAt: a cell has a trail's ice from `cell` past its end, unless it ends past `far`. */
export const ICE_TRAIL = { cell: 12, far: 750 } as const

/** Board x as a side going left has it: the zombies' own, the plants' mirrored across the board. */
export function sideX(board: Pick<BoardDefinition, 'bounds'>, x: number, team: Team): number {
    return team === 'zombies' ? x : board.bounds.left + board.bounds.right - x
}

/** A column as a side going left has it (sideX): the zombies' own, the plants' mirrored across the board. */
export function sideColumn(board: Pick<BoardDefinition, 'columns'>, column: number, team: Team): number {
    return team === 'zombies' ? column : board.columns - 1 - column
}

/**
 * Board::IsIceAt for the ice of `side`: whether a cell has it. Not in the original, whose zomboni never goes into water:
 * a cell of water has none.
 */
export function icedCell(trails: readonly IceTrail[] | undefined, board: Pick<BoardDefinition, 'bounds' | 'columns' | 'origin' | 'cell'>,
    terrain: TerrainTable, row: number, column: number, side: Team): boolean {
    if (!trails || isWaterCell(terrain, row, column)) return false
    for (const trail of trails) {
        if (trail.row !== row || trail.team !== side || trail.edge > ICE_TRAIL.far) continue
        // Board::PixelToGridXKeepOnBoard, in the side's own columns.
        const first = Math.max(0, pixelColumn(board, trail.edge + ICE_TRAIL.cell))
        if (sideColumn(board, column, side) >= first) return true
    }
    return false
}

/** The ice trails of a save or a snapshot. */
export function parseIceTrails(value: unknown, name: string): IceTrail[] {
    return array(value, name).map((entry, index) => {
        const source = exact(entry, ['row', 'team', 'edge', 'ticks'], `${name}[${index}]`)
        return {
            row: nonNegativeInteger(source.row, `${name}[${index}].row`), team: oneOf(source.team, ['plants', 'zombies'] as const, `${name}[${index}].team`),
            edge: integer(source.edge, `${name}[${index}].edge`), ticks: positiveInteger(source.ticks, `${name}[${index}].ticks`),
        }
    })
}
