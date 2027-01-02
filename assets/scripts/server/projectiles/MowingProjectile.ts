import type { EntityRemover, World } from '@/server/state/World'
import { animateCurveFloat, startLayer } from '@/shared/content/animation'
import { type GameplayDefinitions, isPoolRow, type ProjectileDefinition, waterAt, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import { isHostile, PLANT_WIDTH, plantTeam, projectileTeam, type Team, zombieTeam } from '@/shared/content/teams'
import { MOWERED_ANIMATION } from '@/shared/content/zombieAnimation'
import { nonNegativeInteger } from '@/shared/validate'
import { stackOf } from '../combat/targets'
import { plantInPlay, entityHeld } from '../level/lawn'
import { tryDropLevelAward } from '../level/levelAward'
import { dropZombieLoot } from '../level/loot'
import type { Plant } from '../plants/Plant'
import { LevelStateResource, RandomResource } from '../state/resources'
import type { Zombie } from '../zombies/Zombie'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { destroyZombie, dropZombieHelm, dropZombieShield, flattenZombie, isFlattenableZombie } from '../zombies/damage'
import { zombiePartDropped } from '../zombies/parts'
import { heightOverGround, STRAIGHT, STRAIGHT_SPEED } from './motions'
import { Projectile, type ProjectileConfig, type ProjectileHit, type ProjectileTarget } from './Projectile'

/** LawnMower::mChompCounter: a mower a zombie sets off chews on it for less than on the ones it runs into after. */
const CHOMP_READY_TICKS = 25
export const CHOMP_ACTIVE_TICKS = 50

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

    /** LawnMower::UpdatePlaying: it slows from its own speed to 1 a tick and back as it chews. */
    speedScale(): number {
        return this.chompCounter > 0 ? animateCurveFloat(CHOMP_ACTIVE_TICKS, 0, --this.chompCounter, 1, 1 / (this.definition.speed ?? STRAIGHT_SPEED), 'bounce-slow-middle') : 1
    }

    /** A row's, or one a plant fires along the ground: not one that flies over it. */
    ridesRow(world: World): boolean {
        return this.motion === STRAIGHT && heightOverGround(world, this) <= 0
    }

    /**
     * Moved on for this tick. LawnMower::Update: along its row (ridesRow), over water it sinks (`mowerSunk`), as the
     * original's does past x 50 in a pool row: where 10 behind it and its front are both over water.
     */
    ride(world: World, remover: EntityRemover): void {
        if (!this.ridesRow(world) || !this.overWater(world, -10, 50)) return
        const { id, typeId, position } = this
        emitServerEvent(world.resources.get(EventQueueResource), 'mowerSunk', {
            entityId: id, typeId, x: position.x, y: position.y, row: position.row, ...(projectileTeam(this) === 'zombies' ? { team: 'zombies' } : {}),
        })
        remover.destroyEntity(id)
    }

    /** Water under both `rear` and `front` from its corner, forward (turned round on the zombies' side, within its hitbox). */
    protected overWater(world: World, rear: number, front: number): boolean {
        const { board, terrain } = world.resources.get(LevelStateResource), { position, definition: { hitbox } } = this
        const left = projectileTeam(this) === 'zombies', mirror = 2 * hitbox.x + hitbox.width
        return [rear, front].every(x => waterAt(board, terrain, position.row, position.x + (left ? mirror - x : x)))
    }

    /** It runs along the ground. */
    fliesOver(): boolean {
        return false
    }

    /** It takes the other side's zombies (mowsZombie), but for those a plant holds (entityHeld), and their plants. */
    canHit({ world }: ProjectileHit, target: ProjectileTarget, overlap: number): boolean {
        const team = projectileTeam(this)
        return overlap > 0 && ('zombie' in target ? mowsZombie(target.zombie, team) && !entityHeld(world, target.zombie.id) : isHostile(plantTeam(target.plant), team))
    }

    strike({ world, definitions }: ProjectileHit, target: ProjectileTarget): void {
        if ('zombie' in target) this.mowZombie(world, definitions, target.zombie)
        // One of a stack it met may have gone with another of it (takeStack).
        else if (plantInPlay(world, target.plant.id) === target.plant) this.mowPlant(world, definitions, target.plant)
    }

    /** LawnMower::StartMower: as it sets off, it crushes the zombie that set it off, chewing on it for less. */
    mowTrigger(world: World, definitions: GameplayDefinitions, trigger: Zombie): void {
        this.mowZombie(world, definitions, trigger)
        this.chompCounter = CHOMP_READY_TICKS
    }

    /**
     * Zombie::MowDown, and it chews on it: DropShield(0U) and DropHelm(0U), then the flag; it drops loot like any other
     * death. One that cannot be flattened as it stands (isFlattenableZombie) goes in a puff instead: its head, arm and
     * armor drop, but not in a pool row, and it is gone at once (DieWithLoot), with what goes with it (mowAway).
     */
    protected mowZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
        const { id: entity, position } = zombie
        this.chompCounter = CHOMP_ACTIVE_TICKS
        if (zombie.mowedOwnWay(world, world)) return
        const events = world.resources.get(EventQueueResource)
        if (!isFlattenableZombie(zombie)) {
            emitServerEvent(events, 'zombiePuffed', { mowerId: this.id, zombieId: entity, typeId: zombie.typeId, x: position.x, y: position.y, row: position.row })
            if (!isPoolRow(world.resources.get(LevelStateResource).terrain, position.row)) {
                for (const part of ['head', 'arm'] as const) {
                    const has = part === 'head' ? 'hasHead' : 'hasArm'
                    if (!zombie[has] || !zombie.losesParts()) continue
                    zombie[has] = false
                    zombiePartDropped(world, entity, part)
                }
                dropZombieHelm(world, definitions, zombie)
                dropZombieShield(world, definitions, zombie)
            }
            this.mowAway(world, definitions, zombie)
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
     * Zombie::DieWithLoot under a mower: the zombie it takes is gone with its loot, and those that go with it
     * (Zombie.mowedWith: a bobsled team's rest, BobsledDie) without theirs, the level's award, if theirs, from the last of
     * them (TrySpawnLevelAward). It goes first, as the rest may go with it (Zombie.companions).
     */
    protected mowAway(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
        const others = zombie.mowedWith(world)
        if (others.length) tryDropLevelAward(world, world, zombie.id, ...others)
        destroyZombie(world, definitions, zombie.id, world)
        for (const id of others) world.destroyEntity(id)
    }

    /**
     * It crushes a plant past its own end (an explode-o-nut does not go off): it is out of play at once (`mowered`) and
     * stays for its squashing, as a mowed zombie does, tipped the way it runs (`team`). In water, where nothing is
     * flattened, it goes in a puff as a zombie does (`plantPuffed`), and what else of its side stands on its cell with it
     * the same tick, in the one puff: a lily pad with the plant on it, whichever of them it met first.
     */
    protected mowPlant(world: World, definitions: GameplayDefinitions, plant: Plant): void {
        const team = projectileTeam(this), { board, terrain } = world.resources.get(LevelStateResource), { position } = plant
        this.chompCounter = CHOMP_ACTIVE_TICKS
        if (waterAt(board, terrain, position.row, position.x + PLANT_WIDTH / 2)) {
            emitServerEvent(world.resources.get(EventQueueResource), 'plantPuffed',
                { mowerId: this.id, plantId: plant.id, typeId: plant.typeId, x: position.x, y: position.y, row: position.row })
            this.takeStack(world, definitions, plant)
            return
        }
        // Its ice goes with it, breaking nothing off, as a mowed zombie's (Zombie::MowDown).
        delete plant.frozenTicks
        const squash = startLayer(MOWERED_ANIMATION, {}, ZOMBIE_CLIPS.mowered, world.resources.get(RandomResource))
        plant.state = 'mowered'
        plant.mowered = { squash, ...(team === 'zombies' ? { left: true as const } : {}) }
        emitServerEvent(world.resources.get(EventQueueResource), 'plantMowered', { mowerId: this.id, plantId: plant.id })
    }

    /** A plant it takes whole, with what else of its side stands on its cell. */
    protected takeStack(world: World, definitions: GameplayDefinitions, plant: Plant): void {
        for (const other of stackOf(world, definitions.plants, plant)) if (isHostile(plantTeam(other), projectileTeam(this))) world.destroyEntity(other.id)
    }
}

/** LawnMower::UpdatePlaying (EffectedByDamage(127)): a mower takes the other side's zombies, dying ones too, once. */
export function mowsZombie(zombie: Zombie, team: Team): boolean {
    return zombie.state !== 'mowered' && isHostile(zombieTeam(zombie), team) && !zombie.outOfReach(true)
}
