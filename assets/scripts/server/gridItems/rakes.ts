import type { EntityId, GameSystem, World } from '@/server/state/World'
import { cellPosition, type GameplayDefinitions, isPoolRow } from '@/shared/content/gameplay'
import { RAKE, RAKE_COLUMN, RAKE_DAMAGE, RAKE_HIT_TICK, RAKE_LAST_ROW, RAKE_REACH, RAKE_TICKS } from '@/shared/content/rakes'
import { isHostile, mirrorRect, type Team } from '@/shared/content/teams'
import type { RakeSnapshot } from '@/shared/protocol'
import { pickWeighted } from '@/shared/random'
import { rectOverlap } from '../combat/collision'
import { zombieRect } from '../combat/targets'
import { OwnedItemsResource } from '../mowers/mowers'
import { levelRule } from '../rules/registry'
import { emitServerEvent, EventQueueResource } from '../state/events'
import { LevelStateResource, RandomResource, WaveResource } from '../state/resources'
import { damageZombie, isTargetableZombie } from '../zombies/damage'
import type { Zombie } from '../zombies/Zombie'

/** A rake (RakeSnapshot), a grid item. */
export type Rake = Omit<RakeSnapshot, 'entityId'> & { id: EntityId }

/** A rake's side: the plants' (the player's) unless it was put down on the zombies' (a rake seed's packet of that side). */
export const rakeTeam = (rake: { readonly team?: Team }): Team => rake.team ?? 'plants'

/** The rakes on the lawn, in slot order (EntityList). */
export function rakes(world: World): Rake[] {
    return [...world.gridItems].filter((item): item is Rake => item.typeId === RAKE)
}

/** A rake in the cell, lying there until a zombie of the other side than `team` comes over it (GRIDITEM_STATE_RAKE_ATTRACTING). */
export function placeRake(world: World, row: number, column: number, team: Team = 'plants'): EntityId {
    const entity = world.createEntity()
    world.insert(world.gridItems, { id: entity, typeId: RAKE, column, row, state: 'attracting', ...(team === 'zombies' ? { team } : {}) })
    return entity
}

/**
 * Board::PlaceRake: a player who has a rake left (the store's `rakeItem`, three to a purchase) has one laid in the eighth
 * column of a land row of the first five, picked at random, on a level zombies walk into from the right
 * (Board::StageHasZombieWalkInFromRight): one whose waves come, not one whose rule raises its own zombies
 * (Whack-a-Zombie) nor one without waves. Laying it uses one up, which the app takes off the profile (`purchaseUsed`).
 * Only a profile that says it has one left gets one, where an absent list of the store's items counts every one as
 * bought (OwnedItemsResource). It is laid with the lawn's other things (placeLawnItems): on a level with a seed chooser
 * as the seeds are confirmed, so one bought from the chooser's store is laid too, about 240 ms before the original lays
 * it as the pan back to the lawn starts (TimePanLeftStart); on one without, as the level starts, as the original does.
 */
export function placeLevelRake(world: World, definitions: GameplayDefinitions): void {
    const item = definitions.rakeItem
    if (!item || !world.resources.has(OwnedItemsResource) || !world.resources.get(OwnedItemsResource).includes(item)) return
    if (levelRule(world)?.spawnsZombies || !world.resources.get(WaveResource).plan.length) return
    const { definition: { activeRows }, terrain } = world.resources.get(LevelStateResource)
    const rows = activeRows.filter(row => row <= RAKE_LAST_ROW && !isPoolRow(terrain, row)).sort((left, right) => left - right)
    if (!rows.length) return
    const { row } = pickWeighted(rows.map(row => ({ row, weight: 1 })), world.resources.get(RandomResource))
    placeRake(world, row, RAKE_COLUMN)
    emitServerEvent(world.resources.get(EventQueueResource), 'purchaseUsed', { item })
}

/**
 * Board::PickRowForNewZombie: the rake that draws a zombie of `team` coming on into its row, where that row takes it:
 * the first still waiting for its first (GRIDITEM_STATE_RAKE_ATTRACTING) of the other side. The original, with a rake
 * at most, asks only that one (GetRake).
 */
export function attractingRake(world: World, team: Team): Rake | undefined {
    return rakes(world).find(rake => rake.state === 'attracting' && isHostile(rakeTeam(rake), team))
}

/**
 * GridItem::RakeFindZombie: the first zombie in the list on the rake's row whose body comes over its reach from its
 * cell's left (RAKE_REACH), or touches it: one of the other side that ground weapons hit (isTargetableZombie,
 * EffectedByDamage(1): standing on the ground, not dying, not mind-controlled), but not a bobsled team with its sled
 * (Zombie.keptFromRakes). One of the zombies' side reaches as far from its cell's right, turned round within it.
 */
function rakeTarget(world: World, rake: Rake): Zombie | undefined {
    const { board } = world.resources.get(LevelStateResource), team = rakeTeam(rake)
    const reach = mirrorRect({ x: 0, width: RAKE_REACH }, board.cell.width, team === 'zombies')
    const left = Math.trunc(cellPosition(board, rake.row, rake.column).x) + reach.x
    for (const zombie of world.zombies) {
        if (zombie.position.row !== rake.row || !isTargetableZombie(zombie, team) || zombie.keptFromRakes()) continue
        if (rectOverlap({ x: left, width: reach.width }, zombieRect(world, zombie)) >= 0) return zombie
    }
    return undefined
}

/**
 * GridItem::UpdateRake, before the plants and the zombies (Board::UpdateGridItems): a rake a zombie comes over is set
 * off (`rakeSwung`, FOLEY_SWING) and swings up; RAKE_HIT_TICK ticks later it hits the zombie over it then, if any, for
 * RAKE_DAMAGE (`rakeHit`, FOLEY_BONK), and it goes RAKE_TICKS after it was set off.
 */
export function createRakeSystem(definitions: GameplayDefinitions): GameSystem {
    return {
        id: 'pvz:rakes',
        run({ world, commands }) {
            const level = world.resources.get(LevelStateResource)
            if (level.result !== 'playing' || level.paused) return
            const events = world.resources.get(EventQueueResource)
            for (const rake of rakes(world)) {
                if (rake.ticks === undefined) {
                    if (!rakeTarget(world, rake)) continue
                    rake.state = 'triggered'
                    rake.ticks = 0
                    emitServerEvent(events, 'rakeSwung', { entityId: rake.id })
                    continue
                }
                if (++rake.ticks === RAKE_HIT_TICK) {
                    const zombie = rakeTarget(world, rake)
                    if (zombie) {
                        damageZombie(world, definitions, zombie.id, RAKE_DAMAGE)
                        emitServerEvent(events, 'rakeHit', { entityId: rake.id })
                    }
                }
                if (rake.ticks >= RAKE_TICKS) commands.destroyEntity(rake.id)
            }
        },
    }
}
