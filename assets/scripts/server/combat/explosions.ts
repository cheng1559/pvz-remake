import { getBoardBounds, circleRectOverlap } from './collision'
import { RandomResource } from '../state/resources'
import type { Zombie } from '../zombies/Zombie'
import { EventQueueResource, emitServerEvent } from '../state/events'
import type { ExplosionDefinition, GameplayDefinitions } from '@/shared/content/gameplay'
import type { EntityRemover, Position, World } from '@/server/state/World'
import { damageZombie, destroyZombie, isTargetableZombie } from '../zombies/damage'
import { isHostile, plantFacingX, type Team, teamDirection, zombieTeam } from '@/shared/content/teams'
import { isDeadOrDying } from '@/shared/content/zombieStates'
import { hostilePlants, zombieRect } from './targets'
import { damagePlant } from '../plants/damage'

const BURNED_TICKS = 300

const CHARRED_RATE_MIN = 0.9

const CHARRED_RATE_MAX = 1.1

/** The blast's center, its offset mirrored across a plant facing left. */
export function explosionCenter(origin: { x: number, y: number }, explosion: ExplosionDefinition, team: Team): { x: number, y: number } {
    return { x: origin.x + plantFacingX(explosion.offset.x, team), y: origin.y + explosion.offset.y }
}

/**
 * Board::KillAllZombiesInRadius. Burning explosions also reach dying and vaulting zombies;
 * plain blasts, like the potato mine, only hit zombies on the ground. Returns the zombies it took out: every one it
 * burned, and every one left dead or dying (so a burning blast counts dying zombies again, as the original does).
 */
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
    let kills = 0
    const { x, y } = explosionCenter(origin, explosion, team)
    for (const zombie of world.zombies) {
        const { id: entity, position } = zombie
        if (Math.abs(position.row - origin.row) > explosion.rowRange || zombie.state === 'burned' || !isHostile(zombieTeam(zombie), team)) continue
        if (!explosion.burn && !isTargetableZombie(zombie, team)) continue
        // Zombie::GetZombieRect, in whole pixels.
        const rect = zombieRect(world, definitions, zombie)
        if (rect.x > getBoardBounds(world).right || !circleRectOverlap(x, y, explosion.radius, rect)) continue
        // Zombie::ApplyBurn chars a zombie whose body has less health than the blast; a tougher one only takes the damage.
        const burned = explosion.burn && zombie.health < explosion.damage
        if (burned) burnZombie(world, definitions, zombie, remover)
        else damageZombie(world, definitions, entity, explosion.damage, { leaveBody: false }, remover)
        if (burned || zombie.health === 0 || isDeadOrDying(zombie)) kills++
    }
    // Hostile plants take the blast's damage; `kills` stays the zombies'.
    const plantX = x + teamDirection(team) * plantReach
    for (const { plant, rect } of hostilePlants(world, definitions, team)) {
        if (Math.abs(plant.position.row - origin.row) > explosion.rowRange) continue
        if (rect.x > getBoardBounds(world).right || !circleRectOverlap(plantX, y, explosion.radius, rect)) continue
        damagePlant(world, definitions, plant.id, explosion.damage, remover)
    }
    return kills
}

function burnZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie, remover: EntityRemover): void {
    const { id: entity, position } = zombie, events = world.resources.get(EventQueueResource)
    // Zombie::ApplyBurn removes bodies that are already falling or in the air, any coming up out of the ground
    // (PHASE_RISING_FROM_GRAVE, PHASE_DANCER_RISING) and any in water (mInPool), with its loot (DieWithLoot): no charred
    // remains.
    if (zombie.state === 'dying' || zombie.state === 'mowered' || zombie.state === 'airborne' || zombie.riseTicks
        || zombie.sunk !== undefined) {
        destroyZombie(world, definitions, entity, remover)
        return
    }
    if (!zombie.hasHead) {
        // Zombie::ApplyBurn's RemoveIceTrap, which breaks nothing off.
        delete zombie.frozenTicks
        zombie.state = 'burned'
        zombie.deathTicksRemaining = BURNED_TICKS
        emitServerEvent(events, 'zombieBurned', { entityId: entity })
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
