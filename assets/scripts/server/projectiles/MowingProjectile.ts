import type { World } from '@/server/state/World'
import { animateCurveFloat, startLayer } from '@/shared/content/animation'
import { type GameplayDefinitions, isPoolRow, isWaterCell, pixelColumn, type ProjectileDefinition, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import { isHostile, PLANT_WIDTH, plantTeam, projectileTeam, type Team, zombieTeam } from '@/shared/content/teams'
import { MOWERED_ANIMATION } from '@/shared/content/zombieAnimation'
import { nonNegativeInteger } from '@/shared/validate'
import { stackOf } from '../combat/targets'
import { getDebugRules } from '../debug/debugRules'
import { plantInPlay } from '../level/lawn'
import { dropZombieLoot } from '../level/loot'
import type { Plant } from '../plants/Plant'
import { LevelStateResource, RandomResource } from '../state/resources'
import type { Zombie } from '../zombies/Zombie'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { destroyZombie, dropZombieHelm, dropZombieShield, flattenZombie, isFlattenableZombie } from '../zombies/damage'
import { zombiePartDropped } from '../zombies/parts'
import { Projectile, type ProjectileConfig, type ProjectileHit, type ProjectileTarget } from './Projectile'

/** LawnMower::mChompCounter: a mower a zombie sets off chews on it for less than on the ones it runs into after. */
const CHOMP_READY_TICKS = 25
const CHOMP_ACTIVE_TICKS = 50
/** The original's mower slows from its 3.33 a tick to 1 as it chews: this much of its speed. */
const CHOMP_SPEED_SCALE = 1 / 3.33

export interface MowingProjectile {
    /** LawnMower::mChompCounter: the ticks left chewing, slowed. */
    chompCounter: number
}

/**
 * A lawn mower running (the definition's kind `mowing`): a projectile that crushes whatever of the other side it meets,
 * a zombie mowed down (Zombie::MowDown) and a plant squashed, slowing as it chews (LawnMower::UpdatePlaying). A row's
 * mower (Mower) sets off as one; a plant may fire one too.
 */
export class MowingProjectile extends Projectile {
    static readonly config: readonly ProjectileConfig[] = []

    /** One ready to chew. */
    constructor(typeId: string, definition: ProjectileDefinition, motion: string) {
        super(typeId, definition, motion)
        this.chompCounter = 0
    }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { chompCounter, ...rest } = fields
        this.chompCounter = nonNegativeInteger(chompCounter, `${name}.chompCounter`)
        super.restoreOwn(rest, name)
    }

    /** LawnMower::UpdatePlaying: it slows toward a third of its speed and back as it chews. */
    speedScale(): number {
        return this.chompCounter > 0 ? animateCurveFloat(CHOMP_ACTIVE_TICKS, 0, --this.chompCounter, 1, CHOMP_SPEED_SCALE, 'bounce-slow-middle') : 1
    }

    /** It takes the other side's zombies (mowsZombie), and their plants unless /plantinvincible keeps them. */
    canHit({ world }: ProjectileHit, target: ProjectileTarget, overlap: number): boolean {
        const team = projectileTeam(this)
        return overlap > 0 && ('zombie' in target ? mowsZombie(target.zombie, team) : !getDebugRules(world).plantInvincible && isHostile(plantTeam(target.plant), team))
    }

    strike({ world, definitions }: ProjectileHit, target: ProjectileTarget): void {
        if ('zombie' in target) this.mowZombie(world, definitions, target.zombie)
        else this.mowPlant(world, definitions, target.plant)
    }

    /** LawnMower::StartMower: as it sets off, it crushes the zombie that set it off, chewing on it for less. */
    mowTrigger(world: World, definitions: GameplayDefinitions, trigger: Zombie): void {
        this.mowZombie(world, definitions, trigger)
        this.chompCounter = CHOMP_READY_TICKS
    }

    /**
     * Zombie::MowDown, and it chews on it: DropShield(0U) and DropHelm(0U), then the flag; it drops loot like any other
     * death. One that cannot be flattened as it stands (isFlattenableZombie) goes in a puff instead: its head, arm and
     * armor drop, but not in a pool row, and it is gone at once (DieWithLoot).
     */
    private mowZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
        const { id: entity, position } = zombie
        this.chompCounter = CHOMP_ACTIVE_TICKS
        const events = world.resources.get(EventQueueResource)
        if (!isFlattenableZombie(zombie)) {
            emitServerEvent(events, 'zombiePuffed', { mowerId: this.id, zombieId: entity, typeId: zombie.typeId, x: position.x, y: position.y, row: position.row })
            if (!isPoolRow(world.resources.get(LevelStateResource).terrain, position.row)) {
                for (const part of ['head', 'arm'] as const) {
                    const has = part === 'head' ? 'hasHead' : 'hasArm'
                    if (!zombie[has]) continue
                    zombie[has] = false
                    zombiePartDropped(world, entity, part)
                }
                dropZombieHelm(world, definitions, zombie)
                dropZombieShield(world, definitions, zombie)
            }
            destroyZombie(world, definitions, entity, world)
            return
        }
        dropZombieShield(world, definitions, zombie)
        dropZombieHelm(world, definitions, zombie)
        zombie.dropCarried(world)
        flattenZombie(world, definitions, zombie)
        dropZombieLoot(world, definitions, entity, world)
        emitServerEvent(events, 'zombieMowered', { mowerId: this.id, zombieId: entity })
    }

    /**
     * It crushes a plant past its own end (an explode-o-nut does not go off): it is out of play at once (`mowered`) and
     * stays for its squashing, as a mowed zombie does, tipped the way it runs (`team`). In water, where nothing is
     * flattened, it goes in a puff as a zombie does (`plantPuffed`), and what else of its side stands on its cell with it
     * the same tick, in the one puff: a lily pad with the plant on it, whichever of them it met first.
     */
    private mowPlant(world: World, definitions: GameplayDefinitions, plant: Plant): void {
        // One of a stack it met may have gone with another of it.
        if (plantInPlay(world, plant.id) !== plant) return
        const team = projectileTeam(this), { board, terrain } = world.resources.get(LevelStateResource), { position } = plant
        this.chompCounter = CHOMP_ACTIVE_TICKS
        if (isWaterCell(terrain, position.row, pixelColumn(board, position.x + PLANT_WIDTH / 2))) {
            emitServerEvent(world.resources.get(EventQueueResource), 'plantPuffed',
                { mowerId: this.id, plantId: plant.id, typeId: plant.typeId, x: position.x, y: position.y, row: position.row })
            for (const other of stackOf(world, definitions.plants, plant)) if (isHostile(plantTeam(other), team)) world.destroyEntity(other.id)
            return
        }
        // Its ice goes with it, breaking nothing off, as a mowed zombie's (Zombie::MowDown).
        delete plant.frozenTicks
        const squash = startLayer(MOWERED_ANIMATION, {}, ZOMBIE_CLIPS.mowered, world.resources.get(RandomResource))
        plant.state = 'mowered'
        plant.mowered = { squash, ...(team === 'zombies' ? { left: true as const } : {}) }
        emitServerEvent(world.resources.get(EventQueueResource), 'plantMowered', { mowerId: this.id, plantId: plant.id })
    }
}

/** LawnMower::UpdatePlaying (EffectedByDamage(127)): a mower takes the other side's zombies, dying ones too, once. */
export function mowsZombie(zombie: Zombie, team: Team): boolean {
    return zombie.state !== 'mowered' && isHostile(zombieTeam(zombie), team)
}
