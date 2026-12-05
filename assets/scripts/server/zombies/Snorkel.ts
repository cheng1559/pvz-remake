import type { BoardDefinition } from '@/shared/content/gameplayTypes'
import { type AnimationClip, overWater, ZOMBIE_CLIPS, type ZombieDefinition } from '@/shared/content/gameplay'
import type { EntityRemover, SystemContext, World } from '@/server/state/World'
import { type AnimationRandom, passedMark } from '@/shared/content/animation'
import { dived, DIVE, type ZombieSink } from '@/shared/content/hitRects'
import { teamDirection, zombieTeam } from '@/shared/content/teams'
import type { JsonObject } from '@/shared/protocol'
import { oneOf } from '@/shared/validate'
import { LevelStateResource, RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { playZombie, stepZombie, zombieBody } from './animation'
import { damageZombie } from './damage'
import { poolSplash } from './swim'
import { type PlantFinder, Zombie } from './Zombie'

/**
 * Its phases (Zombie::mZombiePhase): on land (PHASE_SNORKEL_WALKING), jumping into the water (INTO_POOL), swimming under it
 * (WALKING_IN_POOL), coming up to eat (UP_TO_EAT), eating up there (EATING_IN_POOL) and going back down (DOWN_FROM_EAT).
 */
export const SNORKEL_PHASES = ['land', 'diving', 'swimming', 'up', 'eating', 'down'] as const
export type SnorkelPhase = typeof SNORKEL_PHASES[number]

/** Its clips beyond every zombie's (ZOMBIE_CLIPS). */
export const SNORKEL_CLIPS = { dive: 'dive', under: 'under', up: 'up', down: 'down' } as const

/** Zombie::UpdateZombieSnorkel and PickRandomSpeed: how fast it goes jumping in, and under water (CHILLED_SPEED_FACTOR slows the latter). */
const DIVE_SPEED = 0.2, SWIM_SPEED = 0.3, CHILLED_SPEED_FACTOR = 0.4

/** INTO_POOL: how far through its jump it splashes. */
const DIVE_SPLASH = 0.83

/**
 * The original's pool is water from the board's left to x 680 for a zombie (CheckForPool): it jumps in at x 720 and
 * comes out at 25 going left, at 641 going right. Over any water (overWater), as far ahead of where another zombie goes
 * in or out (Not in the original, which has no other water).
 */
const DIVE_AHEAD = 41, OUT_AHEAD = 31, OUT_BEHIND = 39

/** Zombie::UpdateZombieSnorkel: out of the water it leaps this far on, and comes up from this far below, two a tick (UpdateZombiePool). */
const LEAP = 15, OUT_DEPTH = 90, RISE = 2

/** Projectile::FindCollisionTarget: what comes down on it under the water reaches it only this far down (mPosZ). */
const LOB_DEPTH = 45

/** Plant::Fire: a thrower aims this much short of it under the water. */
const LOB_SHORT = 40

/** Zombie::PoolSplash under the water (WALKING_IN_POOL): its splash is this far left and down (a tangle kelp's on it). */
const SPLASH_SHIFT = { x: -37, y: 8 }

export interface Snorkel {
    phase: SnorkelPhase
}

/**
 * The snorkel zombie (Zombie::UpdateZombieSnorkel): it walks on land, jumps into the water before others would go in
 * (`airborne`), swims under it at its own speed, out of reach of all but what reaches under water (Zombie.submerged),
 * comes up to eat and goes back down, and leaps out at the far end. It goes in and out of water itself, not as other
 * zombies do (CheckForPool). Killed on land or jumping in, it is gone at once (PlayDeathAnim); its head lost under the
 * water, it is gone with its loot (UpdateDamageStates). On land it eats nothing (CheckIfPreyCaught).
 */
export class Snorkel extends Zombie {
    /**
     * Its own clips: its jump in, held; its swim under water, at its own pace and no ground's; its way up and back down,
     * held. It needs no death to fall on (never on land), and dies down into the water.
     */
    static validate(definition: ZombieDefinition, id: string): void {
        const { clips } = definition.animation, { dive, under, up, down } = SNORKEL_CLIPS
        const needs = (name: string, has: (clip: AnimationClip) => unknown, why: string) => {
            if (!clips[name] || !has(clips[name])) throw new Error(`zombies.${id}.animation.clips.${name} must be a clip that ${why}`)
        }
        for (const name of [dive, up, down]) needs(name, clip => clip.fps && clip.hold, 'is held and has fps')
        needs(under, clip => clip.fps && !clip.ground, 'has fps, without a ground')
        needs(ZOMBIE_CLIPS.waterDeath, clip => clip.fps && clip.hold, 'is held and has fps')
    }

    /** One comes on walking on land. */
    constructor(...args: ConstructorParameters<typeof Zombie>) {
        super(...args)
        this.phase = 'land'
    }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { phase, ...rest } = fields
        this.phase = oneOf(phase, SNORKEL_PHASES, `${name}.phase`)
        super.restoreOwn(rest, name)
    }

    private get inWater(): boolean {
        return this.phase !== 'land' && this.phase !== 'diving'
    }

    /** PickRandomSpeed: under the water, SWIM_SPEED. */
    protected speedRange(): { min: number, max: number } {
        return this.inWater ? { min: SWIM_SPEED, max: SWIM_SPEED } : super.speedRange()
    }

    /** StartWalkAnim: under the water it swims, at its swim's own pace. */
    walkAgain(random: AnimationRandom): void {
        if (!this.inWater) {
            super.walkAgain(random)
            return
        }
        this.speedPerTick = this.pickSpeed(random)
        playZombie(this, this.definition.animation, SNORKEL_CLIPS.under, random)
    }

    /**
     * UpdateZombieWalking: under the water it goes at its own speed, not as far as its clip's ground; going back down it
     * stays where it is, as that ground does.
     */
    glide(): number | undefined {
        if (!this.inWater) return undefined
        return this.phase === 'swimming' ? this.speedPerTick * (this.chillSlows() ? CHILLED_SPEED_FACTOR : 1) : 0
    }

    /** It goes into the water and out of it itself (act). */
    checksPool(): boolean {
        return false
    }

    /** UpdateZombiePool: it comes up out of the water two a tick. */
    poolRise(): number {
        return RISE
    }

    act(context: SystemContext, _plants: PlantFinder): boolean {
        const { world } = context, random = world.resources.get(RandomResource), level = world.resources.get(LevelStateResource)
        const { position } = this, x = Math.trunc(position.x), direction = teamDirection(zombieTeam(this))
        if (this.phase === 'diving') {
            const body = zombieBody(this), clip = this.definition.animation.clips[SNORKEL_CLIPS.dive], previous = body.time
            stepZombie(this, this.definition.animation, random)
            position.x += direction * DIVE_SPEED
            if (passedMark(clip, previous, body.time, DIVE_SPLASH)) {
                emitServerEvent(world.resources.get(EventQueueResource), 'zombieSplashed', {
                    entityId: this.id, typeId: this.typeId, x, y: Math.trunc(position.y), row: position.row, into: true, dive: true,
                })
            }
            if (body.time < clip.frames) return true
            // Under the water, mAltitude as its jump left it.
            this.phase = 'swimming'
            this.state = 'walking'
            this.sunk = -DIVE.lift
            this.walkAgain(random)
            return true
        }
        if (this.phase === 'land') {
            // It jumps in where the water starts ahead of it, going left; going right it walks on (aBackwards).
            if (this.state !== 'walking' || direction > 0 || !overWater(level.board, level.terrain, position.row, x - DIVE_AHEAD)) return false
            this.phase = 'diving'
            this.state = 'airborne'
            playZombie(this, this.definition.animation, SNORKEL_CLIPS.dive, random)
            return true
        }
        if (this.phase === 'up' || this.phase === 'down') {
            const body = zombieBody(this)
            if (body.time < this.definition.animation.clips[body.clip].frames) return false
            // Up, it eats (EATING_IN_POOL); down, it swims, or comes up again for what it caught meanwhile.
            if (this.phase === 'up') {
                this.phase = 'eating'
                playZombie(this, this.definition.animation, ZOMBIE_CLIPS.eat, random)
            } else if (this.state === 'eating') {
                this.phase = 'up'
                playZombie(this, this.definition.animation, SNORKEL_CLIPS.up, random)
            } else {
                this.phase = 'swimming'
                this.walkAgain(random)
            }
            return false
        }
        if (this.phase !== 'swimming' || this.poolHeight === 'under') return false
        if (!this.hasHead) {
            // TakeDamage(1800, 9U): past its shield, without a flash; it falls in the water.
            damageZombie(world, this.definitions, this.id, 1800, { flash: false, bypassShield: true }, context.commands)
            return true
        }
        const out = direction < 0 ? !overWater(level.board, level.terrain, position.row, x - OUT_AHEAD)
            : !overWater(level.board, level.terrain, position.row, x + OUT_BEHIND)
        if (!out) return false
        // It leaps out, from far down, and walks on; its splash is where it stood (mX), as any zombie's coming out.
        position.x += direction * LEAP
        this.phase = 'land'
        this.sunk = OUT_DEPTH
        this.poolHeight = 'out'
        poolSplash(world, this, x, false)
        this.walkAgain(random)
        return true
    }

    /** CheckIfPreyCaught: on land (PHASE_SNORKEL_WALKING) it looks for nothing to eat. */
    eats(): boolean {
        return this.phase !== 'land' && super.eats()
    }

    /** StartEating: swimming, it comes up first (UP_TO_EAT); caught as it goes back down, once it is down (act). */
    startEating(random: AnimationRandom): void {
        this.state = 'eating'
        if (this.phase !== 'swimming') return
        this.phase = 'up'
        playZombie(this, this.definition.animation, SNORKEL_CLIPS.up, random)
    }

    /** StopEating: it goes back down (DOWN_FROM_EAT). */
    stopEating(random: AnimationRandom): void {
        if (this.phase !== 'up' && this.phase !== 'eating') return
        this.phase = 'down'
        playZombie(this, this.definition.animation, SNORKEL_CLIPS.down, random)
    }

    /** Zombie::EffectedByDamage's `submerged`: in the water and not eating. */
    submerged(): boolean {
        return this.sunk !== undefined && this.state !== 'eating'
    }

    /** Projectile::FindCollisionTarget: swimming, only what has come down LOB_DEPTH reaches it. */
    lobDepth(): number | undefined {
        return this.phase === 'swimming' ? LOB_DEPTH : undefined
    }

    /** Plant::Fire: swimming, a thrower aims LOB_SHORT short of it. */
    lobShort(): number {
        return this.phase === 'swimming' ? LOB_SHORT : 0
    }

    /** PoolSplash: swimming, its splash is further left and down. */
    splashShift(): { x: number, y: number } {
        return this.phase === 'swimming' ? SPLASH_SHIFT : { x: 0, y: 0 }
    }

    /** PlayDeathAnim: on land or jumping in, it is gone at once (DieNoLoot). */
    dieOwnWay(_world: World, remover: EntityRemover): boolean {
        if (this.inWater) return false
        remover.destroyEntity(this.id)
        return true
    }

    /** UpdateDamageStates: its head lost swimming, it is gone, with its loot. */
    goesWithHead(): boolean {
        return this.phase === 'swimming'
    }

    /** DropArm: none jumping in. */
    keepsArm(): boolean {
        return this.phase === 'diving'
    }

    /** GetDrawPos jumping in (dived). */
    sink(board: BoardDefinition): ZombieSink | undefined {
        if (this.phase !== 'diving') return super.sink(board)
        return dived(Math.min(1, zombieBody(this).time / this.definition.animation.clips[SNORKEL_CLIPS.dive].frames))
    }

    protected snapshotOwn(): JsonObject {
        return { phase: this.phase }
    }

    /** Put down over water (putInWater) or out of a grave in it (riseOutOfWater): it swims under it at once. */
    walkAgainAtWater(random: AnimationRandom): void {
        this.phase = 'swimming'
        this.sunk = -DIVE.lift
        this.walkAgain(random)
    }

    /** In the air only jumping in; in the water on its own clips. */
    validSaved(body: AnimationClip): boolean {
        if (this.state === 'airborne' || this.phase === 'diving') return this.state === 'airborne' && this.phase === 'diving'
        return this.inWater || super.validSaved(body)
    }
}
