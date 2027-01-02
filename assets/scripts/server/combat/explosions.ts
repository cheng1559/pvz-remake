import { getBoardBounds, circleRectOverlap } from './collision'
import { RandomResource } from '../state/resources'
import type { Zombie } from '../zombies/Zombie'
import { EventQueueResource, emitServerEvent } from '../state/events'
import type { ExplosionDefinition, FireStrip, GameplayDefinitions, Rect } from '@/shared/content/gameplay'
import type { EntityRemover, Position, World } from '@/server/state/World'
import { damageZombie, destroyZombie, isTargetableZombie } from '../zombies/damage'
import { isHostile, plantFacingX, type Team, teamDirection, zombieTeam } from '@/shared/content/teams'
import { isDeadOrDying } from '@/shared/content/zombieStates'
import { hostilePlants, zombieRect } from './targets'
import { damagePlant } from '../plants/damage'
import { warm } from './ice'

const BURNED_TICKS = 300

const CHARRED_RATE_MIN = 0.9

const CHARRED_RATE_MAX = 1.1

/** The blast's center, its offset mirrored across a plant facing left. */
export function explosionCenter(origin: { x: number, y: number }, explosion: ExplosionDefinition, team: Team): { x: number, y: number } {
    return { x: origin.x + plantFacingX(explosion.offset.x, team), y: origin.y + explosion.offset.y }
}

/** Board::KillAllZombiesInRadius: a blast (blast) about a point. Returns the zombies it took out. */
export function explode(
    world: World,
    definitions: GameplayDefinitions,
    origin: Position,
    explosion: ExplosionDefinition,
    remover: EntityRemover,
    /** The side that set it off; it spares its own (Zombie::EffectedByDamage). */
    team: Team = 'plants',
    /** How much further forward the blast sits against hostile plants (PlantTargeting.plantReach). */
    plantReach = 0,
): number {
    const { x, y } = explosionCenter(origin, explosion, team)
    const within = (centerX: number): Reach => (row, rect) =>
        Math.abs(row - origin.row) <= explosion.rowRange && circleRectOverlap(centerX, y, explosion.radius, rect)
    return blast(world, definitions, explosion, team, remover, within(x), within(x + teamDirection(team) * plantReach))
}

/**
 * Plant::BurnRow, for the side that set it off: everything hostile on the strips burns, each once, rid of its cold first
 * (Zombie::RemoveColdEffects). The original's burns a whole row, and no plants.
 */
export function burnStrips(world: World, definitions: GameplayDefinitions, strips: readonly FireStrip[], damage: number, team: Team, remover: EntityRemover): void {
    const on: Reach = (row, rect) => strips.some(({ row: burns, left = -Infinity, right = Infinity }) =>
        burns === row && rect.x < right && rect.x + rect.width > left)
    blast(world, definitions, { damage, burn: true, warms: true }, team, remover, on)
}

/** Whether a blast reaches what is on a row, with this rect. */
type Reach = (row: number, rect: Rect) => boolean

/**
 * What a blast does to all it reaches of the other side: `damage` is the zombies'. A burning one also reaches dying and vaulting zombies (its
 * damage flags, Plant::GetDamageRangeFlags); a plain one, like the potato mine's, only those on the ground; neither one
 * out of its reach (Zombie.outOfReach), nor past the board's end one not hit there (Zombie.reachedOffBoard). Returns the
 * zombies it took out: every one it burned, and every one left dead or dying (so a burning blast counts dying zombies
 * again, as the original does).
 */
function blast(
    world: World,
    definitions: GameplayDefinitions,
    { damage, burn, warms, submerged }: { damage: number, burn: boolean, warms?: true, submerged?: true },
    team: Team,
    remover: EntityRemover,
    reaches: Reach,
    reachesPlant = reaches,
): number {
    let kills = 0
    for (const zombie of world.zombies) {
        if (zombie.state === 'burned' || !isHostile(zombieTeam(zombie), team)) continue
        if (burn ? zombie.outOfReach(true) : !isTargetableZombie(zombie, team, submerged)) continue
        // Zombie::GetZombieRect, in whole pixels.
        const rect = zombieRect(world, zombie)
        if (rect.x > getBoardBounds(world).right && !zombie.reachedOffBoard() || !reaches(zombie.position.row, rect)) continue
        if (warms) warm(zombie)
        // Zombie::ApplyBurn chars a zombie whose body has less health than the blast; a tougher one only takes the damage.
        const burned = burn && zombie.health < damage
        if (burned) burnZombie(world, definitions, zombie, remover)
        else damageZombie(world, definitions, zombie.id, damage, { hitsShieldAndBody: true, leaveBody: false }, remover)
        if (burned || zombie.health === 0 || isDeadOrDying(zombie)) kills++
    }
    // Hostile plants are destroyed, whatever health they have, as by the blasts plants meet in the original, a
    // jack-in-the-box zombie's (Board::KillAllPlantsInRadius) and a jalapeno zombie's. Those set none of them off, where
    // an explode-o-nut goes off here. `kills` stays the zombies'.
    for (const { plant, rect } of hostilePlants(world, definitions, team)) {
        if (rect.x > getBoardBounds(world).right || !reachesPlant(plant.position.row, rect)) continue
        if (warms) warm(plant)
        damagePlant(world, definitions, plant.id, plant.health, remover)
    }
    return kills
}

function burnZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie, remover: EntityRemover): void {
    const { id: entity, position } = zombie, events = world.resources.get(EventQueueResource)
    // Its kind's own way: a bobsled team burns together, each of it as it stands.
    if (zombie.burnedOwnWay(world, remover)) return
    if (burnsAway(zombie)) {
        destroyZombie(world, definitions, entity, remover)
        return
    }
    if (!zombie.hasHead) {
        burnInPlace(world, zombie)
        return
    }
    const random = world.resources.get(RandomResource)
    emitServerEvent(events, 'zombieCharred', {
        entityId: entity,
        typeId: zombie.typeId,
        row: position.row,
        x: position.x + 22,
        y: position.y - 10,
        rate: CHARRED_RATE_MIN + random.nextFloat() * (CHARRED_RATE_MAX - CHARRED_RATE_MIN),
        // A zombie facing right crumbles facing right; the client mirrors it.
        ...(zombie.team === 'plants' ? { team: 'plants' } : {}),
    })
    destroyZombie(world, definitions, entity, remover)
}

/**
 * Zombie::ApplyBurn removes bodies that are already falling or in the air, any coming up out of the ground
 * (PHASE_RISING_FROM_GRAVE, PHASE_DANCER_RISING) and any in water (mInPool), with its loot (DieWithLoot): no charred
 * remains.
 */
export function burnsAway(zombie: Zombie): boolean {
    return zombie.state === 'dying' || zombie.state === 'mowered' || zombie.state === 'airborne' || zombie.riseTicks > 0 || zombie.sunk !== undefined
}

/** Zombie::ApplyBurn for one that burns where it stands (PHASE_ZOMBIE_BURNED), rid of its ice, which breaks nothing off (RemoveIceTrap). */
export function burnInPlace(world: World, zombie: Zombie): void {
    delete zombie.frozenTicks
    zombie.state = 'burned'
    zombie.deathTicksRemaining = BURNED_TICKS
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieBurned', { entityId: zombie.id })
}
