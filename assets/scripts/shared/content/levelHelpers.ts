import { type BoardDefinition, type GameplayDefinitions, type GameplayLevels, type ItemDefinition, type LevelDefinition, type Terrain, TERRAINS, type TerrainTable } from '@/shared/content/gameplayTypes'
import { array, oneOf } from '@/shared/validate'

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
 * CutScene::PlaceStreetZombies: the zombies standing in the street as the level opens, the level's slots apportioned
 * from the counts of its waves' zombies, leaving out the zombie that leads the flag waves (the settings' `flagWave`'s,
 * the flag zombie). A board with water (StageHasPool) has one of the settings' `poolPreview` besides, whatever its waves
 * bring and counted in no share (the Ducky Tube Zombie). The original makes each a zombie of its list
 * (ZOMBIE_WAVE_CUTSCENE), whose slots the level's first zombies take once the intro is over
 * (Board::RemoveCutsceneZombies): the server holds as many (EntityList.reserve), and the client draws them.
 */
export function streetZombies(level: LevelDefinition, counts: Readonly<Record<string, number>>,
    { flagWave, poolPreview, boards }: Pick<GameplayDefinitions, 'flagWave' | 'poolPreview' | 'boards'>): string[] {
    const capacity = level.previewCapacity ?? STREET_CAPACITY
    const entries = Object.entries(counts).filter(([id, count]) => count > 0 && id !== flagWave.zombie && id !== poolPreview)
    const total = entries.reduce((sum, [, count]) => sum + count, 0)
    const street = entries.flatMap(([id, count]) => Array.from({ length: Math.max(1, Math.min(count, Math.floor(count * capacity / total))) }, () => id))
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
        const extra = definition?.clickPadding ?? padding?.size ?? 0, below = padding?.height ?? 0
        if (x >= item.x - extra && x < item.x + size.width + extra && y >= item.y - extra && y < item.y + size.height + extra + below) return item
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
 * row (Board::PixelToGridX) and x is left of the board's last column (the original's mX < 680).
 */
export function overWater(board: Pick<BoardDefinition, 'columns' | 'origin' | 'cell'>, terrain: TerrainTable, row: number, x: number): boolean {
    return x < board.origin.x + (board.columns - 1) * board.cell.width
        && isWaterCell(terrain, row, pixelColumn(board, x + 75)) && isWaterCell(terrain, row, pixelColumn(board, x + 45))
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
