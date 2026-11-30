import type { EntityId, World } from '@/server/state/World'
import { DeterministicRng } from '../state/DeterministicRng'
import { cellPosition, type GameplayDefinitions, isPoolRow, isWaterCell, type LevelDefinition, zombieRowY } from '@/shared/content/gameplay'
import { GRAVE, GRAVE_MAX_RISE_DELAY, GRAVE_RISEN_COUNTER, GRAVE_VARIANTS, graveAt, graveRiseCounter } from '@/shared/content/graves'
import { holdsCell } from '@/shared/content/planting'
import type { GraveSnapshot } from '@/shared/protocol'
import { pickWeighted } from '@/shared/random'
import { BoardSeedResource, LevelStateResource, RandomResource, WaveResource } from '../state/resources'
import { spawnZombie } from '../zombies/spawn'
import { poolSplash, riseOutOfWater } from '../zombies/swim'
import type { Zombie } from '../zombies/Zombie'
import { emitServerEvent, EventQueueResource } from '../state/events'
import { levelAwardDropped } from '../level/levelAward'
import { lawnPlants } from '../level/lawn'
import { gridItems } from './gridItems'

/** A grave (GraveSnapshot), a grid item. */
export type Grave = Omit<GraveSnapshot, 'entityId'> & { id: EntityId }

/** Mix the cell coordinates with the saved seed, then use MurmurHash3's 32-bit finalizer. */
export function graveCellLook(seed: number, row: number, column: number): Pick<Grave, 'variant' | 'offsetX' | 'offsetY'> {
    let hash = seed ^ Math.imul(row, 0x9e3779b1) ^ Math.imul(column, 0x85ebca77)
    hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
    hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
    const value = (hash ^ (hash >>> 16)) >>> 0
    const offsets = Math.floor(value / GRAVE_VARIANTS)
    return { variant: value % GRAVE_VARIANTS, offsetX: offsets % 10 - 5, offsetY: Math.floor(offsets / 10) % 10 - 5 }
}

/** The graves on the lawn, in slot order (EntityList). */
export function graves(world: World): Grave[] {
    return [...world.gridItems].filter((item): item is Grave => item.typeId === GRAVE)
}

/** Board::AddAGraveStone: a grave in the cell, with its look and how late it rises. `more`: what it has besides. */
export function createGrave(world: World, row: number, column: number, more: Pick<Grave, 'riseAtTick' | 'team'> = {}): EntityId {
    const random = world.resources.get(RandomResource)
    const entity = world.createEntity()
    const look = graveCellLook(world.resources.get(BoardSeedResource), row, column)
    world.insert(world.gridItems, { id: entity, typeId: GRAVE, column, row, ...look,
        riseDelay: random.integer(0, GRAVE_MAX_RISE_DELAY), ...more })
    return entity
}

/**
 * Challenge::GraveDangerSpawnGraveAt, and WhackAZombiePlaceGraves for each grave it picks: a grave rises in the cell
 * from `riseAtTick` (one without rises with the level's own, in the intro), and every plant holding the cell dies
 * (Plant::Die, silently). A grave already there is replaced and rises again, which the original's CanAddGraveStoneAt
 * would not pick. The original kills every plant whose mPlantCol and row are the cell's; a rolling nut keeps the
 * column it was planted in but holds no cell (holdsCell), so here it rolls on. `team`: a grave on the plants' side,
 * whose zombies rise on that side.
 */
export function placeGrave(world: World, definitions: GameplayDefinitions, row: number, column: number, riseAtTick: number | undefined,
    team?: 'plants'): EntityId {
    for (const plant of lawnPlants(world)) if (holdsCell(definitions.plants, plant, row, column)) world.destroyEntity(plant.id)
    const old = graveAt(gridItems(world), row, column)
    if (old) world.destroyEntity(old.entityId)
    return createGrave(world, row, column, { ...(riseAtTick === undefined ? {} : { riseAtTick }), ...(team ? { team } : {}) })
}

/** Board::AddGraveStones retries inactive and occupied rows using its own level RNG (1096, 0x40c4c0). */
export function createGraves(world: World): void {
    const { definition: level, board } = world.resources.get(LevelStateResource)
    const seed = world.resources.get(BoardSeedResource)
    const random = new DeterministicRng((seed + (level.adventureIndex ?? 0)) >>> 0)
    const rowCount = Math.max(6, board.rows) // 1096 also draws the reserved sixth row on five-row lawns.
    for (const { column, count } of level.graves ?? []) {
        const available = new Set(level.activeRows)
        for (let placed = 0; placed < count;) {
            const row = random.integer(0, rowCount - 1)
            if (available.delete(row)) {
                createGrave(world, row, column)
                placed++
            }
        }
    }
}

/** Board::PickSpecialGraveStone runs once after all opening graves, including Whack-a-Zombie's, are in place. */
export function pickSpecialGrave(world: World): void {
    const opening = graves(world)
    if (opening.length) opening[world.resources.get(RandomResource).integer(0, opening.length - 1)].special = true
}

/** Zombie::RiseFromGrave: a zombie of a type where one comes up in a cell. */
function spawnZombieInCell(world: World, definitions: GameplayDefinitions, typeId: string, row: number, column: number): Zombie {
    const { board } = world.resources.get(LevelStateResource)
    return world.zombies.get(spawnZombie(world, definitions, typeId, row, cellPosition(board, row, column).x - 25, zombieRowY(board, row)))!
}

/**
 * Zombie::RiseFromGrave: a zombie comes up out of a grave over `riseTicks`, on the grave's side: one of the plants' side
 * raises its zombies on that side. Every zombie a grave raises comes this way; its event names the grave's cell, whose
 * dirt it comes up through (ZombieView.rose). Out of a grave in water it comes as the original's come up out of the pool,
 * in their own time (riseOutOfWater); the original has no grave there.
 */
export function raiseZombieFromGrave(world: World, definitions: GameplayDefinitions, grave: Pick<Grave, 'row' | 'column' | 'team'>,
    typeId: string, riseTicks: number): EntityId {
    const zombie = spawnZombieInCell(world, definitions, typeId, grave.row, grave.column), entityId = zombie.id
    if (isWaterCell(world.resources.get(LevelStateResource).terrain, grave.row, grave.column)) {
        riseOutOfWater(zombie, definitions.zombies[typeId], world.resources.get(RandomResource))
    } else zombie.riseTicks = riseTicks
    if (grave.team) zombie.team = grave.team
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieRoseFromGrave', { entityId, row: grave.row, column: grave.column })
    return entityId
}

/** The last wave schedules a second group, 200 ticks later; none rises once the award has dropped. Never rerolled on restore. */
export function updateGraveSpawns(world: World, definitions: GameplayDefinitions, tick: number): void {
    const waves = world.resources.get(WaveResource)
    if (waves.graveRiseAtTick === undefined || tick < waves.graveRiseAtTick) return
    waves.graveRiseAtTick = undefined
    if (levelAwardDropped(world)) return
    // The final wave opens only fully risen graves. The level's starting graves rose during the intro.
    const risen = graves(world).filter(grave => (graveRiseCounter(grave, tick) ?? GRAVE_RISEN_COUNTER) >= GRAVE_RISEN_COUNTER)
    spawnZombiesFromGraves(world, definitions, risen)
}

/**
 * Board::SpawnZombiesFromGraves, on the final wave's timer or immediately for /raisezombies: one out of each grave and,
 * on a board with pool rows, some out of the pool. The original's pool has no graves, and opens none.
 */
export function spawnZombiesFromGraves(world: World, definitions: GameplayDefinitions, from = graves(world)): number {
    const choices = world.resources.get(LevelStateResource).definition.graveZombies
    if (!choices?.length) return 0
    const random = world.resources.get(RandomResource), raised = spawnZombiesFromPool(world, definitions, choices)
    for (const grave of from) {
        raiseZombieFromGrave(world, definitions, grave, pickWeighted(choices, random).id, 150)
    }
    return raised + from.length
}

/**
 * Board::SpawnZombiesFromPool: how many come up out of the pool, and the column, from 0, they come up in or right of. The
 * original has 2 in its levels 21, 22, 31 and 32, not in yet.
 */
const POOL_ZOMBIES = { count: 3, fromColumn: 5 }

/**
 * Board::SpawnZombiesFromPool: zombies come up out of the pool rows (riseOutOfWater), each in a cell of its own, with a
 * splash, unless the board keeps the zombies' side frozen.
 */
function spawnZombiesFromPool(world: World, definitions: GameplayDefinitions, choices: NonNullable<LevelDefinition['graveZombies']>): number {
    const { definition, board, terrain, iceTrap } = world.resources.get(LevelStateResource), random = world.resources.get(RandomResource)
    if (iceTrap?.zombies) return 0
    const cells: Array<[number, number]> = []
    for (let column = POOL_ZOMBIES.fromColumn; column < board.columns; column++) {
        for (const row of definition.activeRows) if (isPoolRow(terrain, row)) cells.push([row, column])
    }
    const count = Math.min(POOL_ZOMBIES.count, cells.length)
    for (let raised = 0; raised < count; raised++) {
        const [[row, column]] = cells.splice(random.integer(0, cells.length - 1), 1), { id } = pickWeighted(choices, random)
        const zombie = spawnZombieInCell(world, definitions, id, row, column)
        riseOutOfWater(zombie, definitions.zombies[id], random)
        poolSplash(world, zombie, Math.trunc(zombie.position.x), false)
    }
    return count
}
