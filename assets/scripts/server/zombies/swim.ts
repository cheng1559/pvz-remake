import type { World } from '@/server/state/World'
import type { AnimationRandom } from '@/shared/content/animation'
import { type GameplayDefinitions, type ZombieDefinition, zombieOverWater } from '@/shared/content/gameplay'
import { SURFACING } from '@/shared/content/hitRects'
import { zombieTeam } from '@/shared/content/teams'
import { isDeadOrDying } from '@/shared/content/zombieStates'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource } from '../state/resources'
import { chillZombie } from './damage'
import type { Zombie } from './Zombie'

/**
 * A zombie in water (Zombie::mInPool), which any zombie goes into, though the original's waves send only those of
 * ZombieTypeCanGoInPool down a pool row: it sinks into it a pixel a tick, swims there if its body has a `swim`
 * (Zombie.walkAgainAtWater), and comes up out of it as it reaches dry cells. Its body sits `sunk` below where it stands, the
 * water hiding the rest (hitRects' swum).
 */

/** Zombie::UpdateZombiePool: how far a zombie of its full size goes down into the water (40, times its scale). */
export const POOL_DEPTH = 40
const poolDepth = (definition: ZombieDefinition) => Math.trunc(POOL_DEPTH * (definition.scale ?? 1))

/** Zombie::ApplyChill(true): how long a zombie frozen at the water's edge stays chilled, whatever froze its side. */
const ICE_TRAP_CHILL_TICKS = 2000

/**
 * Zombie::UpdateZombiePool, as its tick's actions start: going in, it goes a pixel further down a tick to its depth,
 * where it sets off swimming (StartWalkAnim); coming out, a pixel up a tick until it is out of the water; dragged under, a
 * pixel down a tick.
 */
export function updatePool(zombie: Zombie, definition: ZombieDefinition, random: AnimationRandom): void {
    if (zombie.poolHeight === 'out') {
        if ((zombie.sunk! -= zombie.poolRise()) > 0) return
        delete zombie.sunk
        delete zombie.poolHeight
    } else if (zombie.poolHeight === 'in') {
        const depth = poolDepth(definition)
        if (++zombie.sunk! < depth) return
        zombie.sunk = depth
        delete zombie.poolHeight
        // Going in it walked, never ate (CheckIfPreyCaught waits); a kind's own move (a vault) sets it off as it ends.
        if (zombie.state === 'walking') zombie.walkAgainAtWater(random)
    } else if (zombie.poolHeight === 'under') zombie.sunk!++
}

/**
 * Zombie::DragUnder: it goes under, and stops eating, with a splash, wherever it has got to: out of the water by now too. One
 * dying or burned stays as it is. Differs from the original, whose zombie comes up out of the water again if it reaches its
 * end meanwhile (checkForPool).
 */
export function dragUnder(world: World, zombie: Zombie, random: AnimationRandom): void {
    if (!isDeadOrDying(zombie)) {
        zombie.sunk ??= 0
        zombie.poolHeight = 'under'
        if (zombie.state === 'eating') {
            zombie.state = 'walking'
            zombie.stopEating(random)
        }
    }
    poolSplash(world, zombie, Math.trunc(zombie.position.x), false)
}

/**
 * Zombie::RiseFromGrave on a pool's board: it comes up out of the water it is in (SURFACING), with a splash
 * (PoolSplash(false)), in it from the start as deep as it swims, on its swim (StartWalkAnim), with seaweed on it. It
 * neither goes in nor splashes again once it is up. Its splash is as it is in the water: a snorkel zombie's under it
 * (PoolSplash's PHASE_SNORKEL_WALKING_IN_POOL, Snorkel.splashShift).
 */
export function riseOutOfWater(world: World, zombie: Zombie, definition: ZombieDefinition, random: AnimationRandom): void {
    zombie.riseTicks = SURFACING.ticks
    zombie.sunk = poolDepth(definition)
    zombie.seaweed = true
    zombie.walkAgainAtWater(random)
    poolSplash(world, zombie, Math.trunc(zombie.position.x), false)
}

/**
 * A zombie put down over water (zombieOverWater), which the original has none of: in it at once as deep as it swims, setting off
 * on its swim, with a splash, heard as a plant's put down in water is, as it is in the water: a snorkel zombie's under it
 * (PoolSplash's PHASE_SNORKEL_WALKING_IN_POOL, Snorkel.splashShift).
 */
export function putInWater(world: World, zombie: Zombie, definition: ZombieDefinition, random: AnimationRandom): void {
    zombie.sunk = poolDepth(definition)
    zombie.walkAgainAtWater(random)
    poolSplash(world, zombie, Math.trunc(zombie.position.x), false)
}

/**
 * Zombie::CheckForPool, once it has walked or eaten, from `x` (Zombie::mX, where it stood as its tick began): over
 * water (zombieOverWater, by its Zombie.poolProbe), neither going in nor out already, nor in the air, it goes in with a splash
 * (`zombieSplashed`), unless its side is frozen (LevelState.iceTrap), which freezes it on the edge as long as that and
 * chills it; out of water it comes up out of it, walking again (StartWalkAnim), with a splash too.
 */
export function checkForPool(world: World, definitions: GameplayDefinitions, zombie: Zombie, x: number, random: AnimationRandom): void {
    if (zombie.poolHeight !== undefined || zombie.state === 'airborne') return
    const level = world.resources.get(LevelStateResource)
    const water = zombieOverWater(level.board, level.terrain, { poolProbe: zombie.poolProbe() }, zombieTeam(zombie), zombie.position.row, x)
    if (zombie.sunk === undefined && water) {
        const frozen = level.iceTrap?.[zombieTeam(zombie)]
        if (frozen) {
            zombie.frozenTicks = frozen
            chillZombie(world, definitions, zombie, ICE_TRAP_CHILL_TICKS)
            return
        }
        zombie.poolHeight = 'in'
        zombie.sunk = 0
        poolSplash(world, zombie, x, true)
    } else if (zombie.sunk !== undefined && !water) {
        zombie.poolHeight = 'out'
        if (zombie.state === 'walking') zombie.walkAgainAtWater(random)
        poolSplash(world, zombie, x, false)
    }
}

/**
 * Zombie::PoolSplash: REANIM_SPLASH and PARTICLE_PLANTING_POOL where it is (Zombie::mX, mY), with FOLEY_ZOMBIESPLASH
 * going `into` the water and FOLEY_PLANT_WATER coming out (`zombieSplashed`), its sled's if it has one (Zombie.sledSplash).
 * Coming down into it from a `jump`, it splashes at its landing's `x` as the dolphin rider does (UpdateZombieDolphinRider).
 */
export function poolSplash(world: World, zombie: Zombie, x: number, into: boolean, jump = false): void {
    const { position } = zombie, shift = zombie.splashShift()
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieSplashed', {
        entityId: zombie.id, typeId: zombie.typeId, x: x + shift.x, y: Math.trunc(position.y) + shift.y, row: position.row, into,
        ...jump ? { jump: true } : {}, ...zombie.sledSplash() ? { sled: true } : {},
    })
}
