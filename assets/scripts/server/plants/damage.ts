import { EventQueueResource, emitServerEvent } from '../state/events'
import { type ExplosionDefinition, type GameplayDefinitions, waterAt } from '@/shared/content/gameplay'
import type { EntityRemover, World } from '@/server/state/World'
import type { Plant } from './Plant'
import { explode, explosionCenter } from '../combat/explosions'
import { PLANT_WIDTH, plantTeam } from '@/shared/content/teams'
import { getDebugRules } from '../debug/debugRules'
import { chillPlant } from './chill'
import { breakIce } from '../combat/ice'
import { plantInPlay } from '../level/lawn'
import { LevelStateResource } from '../state/resources'

export const RECENTLY_EATEN_TICKS = 50

/**
 * Damage to a plant: a hostile plant's attack, which follows the original's zombie pea (Projectile::DoImpact; its plants
 * never face each other), the damage coming off the plant's health with a 25-tick flash whatever the plant is doing;
 * or a zombie's bite (Zombie::EatPlant), whose chew flashed it already. A plant left with none is destroyed, as if eaten.
 */
export function damagePlant(
    world: World,
    definitions: GameplayDefinitions,
    entity: number,
    damage: number,
    remover: EntityRemover,
    /** A snow pea's chill (see chill.ts). */
    chillTicks?: number,
    /** The zombie biting it, which has eaten it when it is gone (`plantEaten`). */
    eater?: number,
): void {
    const plant = plantInPlay(world, entity)
    if (!plant || plant.health <= 0) return
    if (chillTicks !== undefined) chillPlant(world, definitions, plant, chillTicks)
    const events = world.resources.get(EventQueueResource)
    // `/plantinvincible` keeps the damage off, not the flash or a nut's slowing as it is chewed.
    if (eater === undefined) emitServerEvent(events, 'plantHit', { plantId: entity })
    else plant.recentlyEatenCounter = RECENTLY_EATEN_TICKS
    if (getDebugRules(world).plantInvincible) return
    plant.health = Math.max(0, plant.health - damage)
    if (plant.health > 0) return
    if (eater !== undefined) emitServerEvent(events, 'plantEaten', { zombieId: eater, plantId: entity })
    destroyEatenPlant(world, definitions, entity, remover)
}

/** A plant gone by a bite or a blow; one that explodes when destroyed goes off. */
export function destroyEatenPlant(world: World, definitions: GameplayDefinitions, entity: number, remover: EntityRemover): void {
    const plant = plantInPlay(world, entity)!
    // The ice it is in breaks off, as off a zombie that dies in it.
    breakIce(world, plant)
    const explosion = definitions.plants[plant.typeId].deathExplosion
    if (explosion) detonatePlant(world, definitions, entity, explosion, remover)
    else remover.destroyEntity(entity)
}

/**
 * Plant::Squish: a plant something comes down on (a squash): its kind does what it does then (Plant.squished), or it is
 * crushed, whatever its health (`plantSquished`, over water with `water`), as if eaten.
 */
export function squishPlant(world: World, definitions: GameplayDefinitions, plant: Plant, remover: EntityRemover): void {
    if (plantInPlay(world, plant.id) !== plant || plant.health <= 0 || plant.squished(world, remover)) return
    const { board, terrain } = world.resources.get(LevelStateResource), { id, position } = plant
    const water = waterAt(board, terrain, position.row, position.x + PLANT_WIDTH / 2)
    // What it was and where it stood: it lies there flat a while, which only the client draws.
    emitServerEvent(world.resources.get(EventQueueResource), 'plantSquished', {
        plantId: id, typeId: plant.typeId, x: position.x, y: position.y, row: position.row, ...(plant.team === 'zombies' ? { team: 'zombies' } : {}),
        ...(water ? { water } : {}),
    })
    destroyEatenPlant(world, definitions, id, remover)
}

/**
 * Plant::DoSpecial for a plant that blows up (a fuse, a potato mine, an explode-o-nut): the blast, then the plant is
 * gone: spent as it goes off, so that what it sets off does not set it off again. A potato mine's blast reaches its
 * `plantReach` further for hostile plants.
 */
export function detonatePlant(world: World, definitions: GameplayDefinitions, entity: number, explosion: ExplosionDefinition, remover: EntityRemover): void {
    const plant = plantInPlay(world, entity)!, position = plant.position, team = plantTeam(plant)
    plant.health = 0
    // `kills`: what Board::KillAllZombiesInRadius returns, which Plant::DoSpecial checks for achievements.
    const kills = explode(world, definitions, position, explosion, remover, team, definitions.plants[plant.typeId].mine?.targeting.plantReach)
    emitServerEvent(world.resources.get(EventQueueResource), 'plantExploded', {
        entityId: entity, typeId: plant.typeId, row: position.row, kills, ...explosionCenter(position, explosion, team),
        // A plant facing left mirrors its effect's offset too.
        ...(team === 'zombies' ? { team } : {}),
    })
    remover.destroyEntity(entity)
}
