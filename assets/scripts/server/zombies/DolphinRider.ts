import type { EntityRemover, SystemContext, World } from '@/server/state/World'
import { type AnimationClip, type BoardDefinition, DOLPHIN_CLIPS, type Rect, ZOMBIE_CLIPS, type ZombieDefinition, type ZombieDolphin } from '@/shared/content/gameplay'
import { type AnimationRandom, animateCurveFloat, passedMark } from '@/shared/content/animation'
import { dolphinRects, dolphinSink, type ZombieSink } from '@/shared/content/hitRects'
import { teamDirection, zombieFacingRect, zombieTeam } from '@/shared/content/teams'
import { DOLPHIN_PHASES, type DolphinPhase } from '@/shared/content/zombieStates'
import type { JsonObject } from '@/shared/protocol'
import { nonNegativeInteger, oneOf } from '@/shared/validate'
import { entityHeld } from '../level/lawn'
import type { Plant } from '../plants/Plant'
import { RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { playZombie, startWalk, stepZombie, zombieBody } from './animation'
import { stopVault } from './PoleVaulter'
import { diveSplash, poolSplash, swimSpeed, waterAhead, waterEnds } from './swim'
import { type PlantFinder, Zombie, type ZombieConfig } from './Zombie'

/** The squash's targeting (PlantTargeting.insetKey), which passes over a rider until it swims (Plant::FindSquashTarget). */
const SQUASH = 'pvz:squash'

/**
 * Zombie::UpdateZombieDolphinRider INTO_POOL: `splash` of the way through its jump in it splashes, its droplets
 * (PARTICLE_PLANTING_POOL) `droplets` right of where it stands; once the jump is through, it rides `back` further left.
 */
const INTO_POOL = { splash: 0.56, droplets: -46, back: 70 }

/**
 * Zombie::UpdateZombieDolphinRider IN_JUMP: its dolphin leaps `speed` a tick, up to `height` higher over the first `riseTicks`
 * (DOLPHIN_JUMP_TIME). `blockedAt` of the way through, a plant that blocks vaults stops it, `blockedBack` right of the
 * plant's corner (stopVault); `splash` of the way through it comes down into the water, its droplets `droplets` right of
 * where it stands, and goes no further; once the jump is through it swims on `back` further left.
 */
const IN_JUMP = { speed: 0.5, height: 10, riseTicks: 120, blockedAt: 0.3, blockedBack: 25, splash: 0.49, droplets: -26, back: 94 }

/**
 * Zombie::UpdateZombieDolphinRider: the original's pool is water from the board's left to x 680 for a zombie: with its dolphin
 * it jumps in at x 720 (700 < mX <= 720), rides out of it at x 10 and swims out going left as far, going right past x 680.
 * Over any water (waterAhead, waterEnds), as far ahead of where another zombie goes in or out, and where its dolphin leaves
 * it then (Not in the original, which has no other water).
 */
const DIVE_AHEAD = 41, OUT_AHEAD = 16, OUT_BEHIND = -1

/** Zombie::UpdateZombieDolphinRider: it comes up out of the water from this far down (mAltitude -40), a pixel a tick (UpdateZombiePool). */
const OUT_DEPTH = 40

/** Plant::Fire: a thrower aims this much further short of it while it rides. */
const LOB_SHORT = 60

export interface DolphinRider {
    /** Zombie::mZombiePhase of the dolphin rider. */
    phase: DolphinPhase
    /** Zombie::mPhaseCounter: the ticks left of its dolphin's rise in its jump (DOLPHIN_JUMP_TIME); 0 otherwise. */
    phaseTicks: number
}

/**
 * The dolphin rider (the definition's `dolphin`; Zombie::UpdateZombieDolphinRider). It walks with its dolphin, jumps into the
 * water (`airborne`) and rides it fast, in reach of all but a squash; on its dolphin it jumps the first plant in its way
 * (`airborne`: only a burning blast or a mower reaches it in either jump) and swims on without it, eating only then. At the
 * water's end it comes out as any zombie does, with its dolphin if it never jumped. It goes into water and out of it itself
 * (checksPool). Killed but swimming, it is gone at once (PlayDeathAnim). On land it eats nothing.
 *
 * Not in the original: over any water it jumps in and comes out as far from where another zombie does, and one of the plants'
 * side is its mirror image. Out of the water with its dolphin it jumps in again at water ahead of it, and without it goes back
 * in as it came out (act).
 */
export class DolphinRider extends Zombie {
    static readonly config: readonly ZombieConfig[] = ['dolphin']

    /**
     * Its own clips: its walk with its dolphin, walking on its ground; its jump in and its dolphin's jump, held; its ride, at its
     * own pace and no ground's; its swim. It needs no death to fall on (it falls only in the water), and dies down into the water.
     */
    static validate(definition: ZombieDefinition, id: string): void {
        const { clips } = definition.animation, { dolphinWalk, dive, ride, jump } = DOLPHIN_CLIPS
        const needs = (name: string, has: (clip: AnimationClip) => unknown, why: string) => {
            if (!clips[name] || !has(clips[name])) throw new Error(`zombies.${id}.animation.clips.${name} must be a clip that ${why}`)
        }
        needs(dolphinWalk, clip => clip.ground && !clip.fps, 'walks on its ground at its speed, without fps')
        for (const name of [dive, jump]) needs(name, clip => clip.fps && clip.hold, 'is held and has fps')
        needs(ride, clip => clip.fps && !clip.ground, 'has fps, without a ground')
        needs(ZOMBIE_CLIPS.swim, clip => clip.ground, 'swims on its ground')
        needs(ZOMBIE_CLIPS.waterDeath, clip => clip.fps && clip.hold, 'is held and has fps')
    }

    /** One comes on walking with its dolphin. */
    constructor(...args: ConstructorParameters<typeof Zombie>) {
        super(...args)
        this.phase = 'land'
        this.phaseTicks = 0
    }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { phase, phaseTicks, ...rest } = fields
        this.phase = oneOf(phase, DOLPHIN_PHASES, `${name}.phase`)
        this.phaseTicks = nonNegativeInteger(phaseTicks, `${name}.phaseTicks`)
        super.restoreOwn(rest, name)
    }

    private get dolphin(): ZombieDolphin { return this.definition.dolphin! }

    /** How far its body is through its clip. */
    private part(): number {
        const body = zombieBody(this)
        return Math.min(1, body.time / this.definition.animation.clips[body.clip].frames)
    }

    /** Zombie::Update: the ticks of its dolphin's rise count down. */
    count(): void {
        if (this.phaseTicks > 0) this.phaseTicks--
    }

    /** PickRandomSpeed: swimming, its own walk's; with its dolphin, or on land without it, its `rideSpeedPerTick`. */
    protected speedRange(): { min: number, max: number } {
        return this.phase === 'swimming' ? super.speedRange() : this.dolphin.rideSpeedPerTick
    }

    /** With its dolphin it walks on its `dolphinWalk`. */
    setOffClip(): string {
        return this.phase === 'land' ? DOLPHIN_CLIPS.dolphinWalk : super.setOffClip()
    }

    /** StartWalkAnim: its speed picked again, it swims (anim_swim) or walks, with its dolphin or not. */
    walkAgain(random: AnimationRandom): void {
        this.speedPerTick = this.pickSpeed(random)
        startWalk(this, this.definition, this.phase === 'swimming' ? ZOMBIE_CLIPS.swim : this.setOffClip(), random)
    }

    /**
     * Put down over water (putInWater) or out of a grave in it (riseOutOfWater), it rides its dolphin at once; gone back into the
     * water without it (act), it swims on there, at the depth it swims at; swimming already (come down after a plant stopped its
     * dolphin's jump), it goes on as it was.
     */
    walkAgainAtWater(random: AnimationRandom): void {
        if (this.phase === 'land') this.ride(random)
        else if (this.phase === 'ashore') {
            this.phase = 'swimming'
            this.sunk = this.poolDepth()
            this.walkAgain(random)
        }
    }

    /** It goes into the water and out of it itself (act). */
    checksPool(): boolean {
        return false
    }

    /**
     * Zombie::UpdateZombiePool: its swim sits where it stands (mAltitude 0), as it rides. Not in the original: going back into the
     * water without its dolphin, it goes as far down as it came up out of it, then swims (walkAgainAtWater).
     */
    poolDepth(): number {
        return this.phase === 'ashore' ? OUT_DEPTH : 0
    }

    /**
     * Zombie::UpdateZombieDolphinRider, nothing of it while a plant holds it (IsTangleKelpTarget). In the air, a tick of its jump
     * in or of its dolphin's jump. With its dolphin on land it jumps in where the water starts ahead of it; riding, it comes out
     * at the water's end, or with its head jumps the first plant in its way; swimming, it comes out at the water's end. Not in the
     * original: out of the water without its dolphin it goes back in where there is water ahead of it again, as it came out.
     * Once it walks or swims again it goes on that tick as it walks (UpdateZombiePosition).
     */
    act({ world }: SystemContext, plants: PlantFinder): boolean {
        if (entityHeld(world, this.id)) return false
        const random = world.resources.get(RandomResource), x = Math.trunc(this.position.x)
        switch (this.phase) {
        case 'diving':
            return this.diving(world, random, x)
        case 'jumping':
            return this.jumping(world, random, x, plants)
        case 'land':
            if (this.state !== 'walking' || this.poolHeight !== undefined || !waterAhead(world, this, x, DIVE_AHEAD)) return false
            this.phase = 'diving'
            this.state = 'airborne'
            playZombie(this, this.definition.animation, DOLPHIN_CLIPS.dive, random)
            return true
        case 'riding':
            if (!waterAhead(world, this, x, OUT_AHEAD)) this.comeOut(world, random, x, 'land')
            else if (this.hasHead && plants(zombieFacingRect(this.dolphin.rideAttack, zombieTeam(this)))) {
                this.jump(world, random)
                return true
            }
            return false
        case 'swimming':
            if (waterEnds(world, this, x, OUT_AHEAD, OUT_BEHIND)) this.comeOut(world, random, x, 'ashore')
            return false
        case 'ashore':
            if (this.state === 'walking' && this.poolHeight === undefined && !waterEnds(world, this, x, OUT_AHEAD, OUT_BEHIND)) {
                // Not in the original: back into the water, with the splash of any zombie going in (PoolSplash(true)).
                this.poolHeight = 'in'
                this.sunk = 0
                poolSplash(world, this, x, true)
            }
            return false
        }
    }

    /** INTO_POOL: a tick of its jump in, splashing part of the way; through, it rides its dolphin, further left. */
    private diving(world: World, random: AnimationRandom, x: number): boolean {
        const body = zombieBody(this), clip = this.definition.animation.clips[DOLPHIN_CLIPS.dive], previous = body.time
        stepZombie(this, this.definition.animation, random)
        if (passedMark(clip, previous, body.time, INTO_POOL.splash)) diveSplash(world, this, x, INTO_POOL.droplets)
        if (body.time < clip.frames) return true
        // In the water (mInPool), as far left as its jump took it there.
        this.position.x += teamDirection(zombieTeam(this)) * INTO_POOL.back
        this.ride(random)
        this.sunk = this.poolDepth()
        return false
    }

    /** RIDING: on its dolphin (anim_ride), at the speed it walked at. */
    private ride(random: AnimationRandom): void {
        this.phase = 'riding'
        this.state = 'walking'
        playZombie(this, this.definition.animation, DOLPHIN_CLIPS.ride, random)
    }

    /** IN_JUMP: its dolphin jumps (FOLEY_DOLPHIN_BEFORE_JUMPING, FOLEY_PLANT_WATER: `dolphinJumped`), going its jump's speed from then. */
    private jump(world: World, random: AnimationRandom): void {
        emitServerEvent(world.resources.get(EventQueueResource), 'dolphinJumped', { entityId: this.id, typeId: this.typeId })
        this.phase = 'jumping'
        this.state = 'airborne'
        this.speedPerTick = IN_JUMP.speed
        this.phaseTicks = IN_JUMP.riseTicks
        playZombie(this, this.definition.animation, DOLPHIN_CLIPS.jump, random)
        this.position.x += teamDirection(zombieTeam(this)) * this.speedPerTick
    }

    /**
     * IN_JUMP: a tick of its dolphin's jump, going up over its rise (mAltitude: TodAnimateCurveFloat). A plant that blocks vaults
     * stops it part of the way (stopVault); further on it comes down into the water, splashing, and goes no further; through, it
     * swims on without its dolphin, further left.
     */
    private jumping(world: World, random: AnimationRandom, x: number, plants: PlantFinder): boolean {
        const body = zombieBody(this), clip = this.definition.animation.clips[DOLPHIN_CLIPS.jump], previous = body.time
        stepZombie(this, this.definition.animation, random)
        this.sunk = -animateCurveFloat(IN_JUMP.riseTicks, 0, this.phaseTicks, 0, IN_JUMP.height)
        const direction = teamDirection(zombieTeam(this))
        if (passedMark(clip, previous, body.time, IN_JUMP.blockedAt)) {
            const plant = plants(zombieFacingRect(this.dolphin.jumpAttack, zombieTeam(this)))?.plant
            if (plant?.blocksVault()) {
                stopVault(world, this, plant, IN_JUMP.blockedBack)
                this.swimOn(random)
                return false
            }
        } else if (passedMark(clip, previous, body.time, IN_JUMP.splash)) {
            diveSplash(world, this, x, IN_JUMP.droplets)
            this.speedPerTick = 0
        } else if (body.time >= clip.frames) {
            this.position.x += direction * IN_JUMP.back
            this.sunk = this.poolDepth()
            this.swimOn(random)
            return false
        }
        this.position.x += direction * this.speedPerTick
        return true
    }

    /** IN_JUMP's end: without its dolphin it swims on (WALKING_IN_POOL), walking again (StartWalkAnim). */
    private swimOn(random: AnimationRandom): void {
        this.phase = 'swimming'
        this.state = 'walking'
        this.phaseTicks = 0
        this.walkAgain(random)
    }

    /**
     * RIDING and WALKING_IN_POOL at the water's end: it comes out of it as any zombie does (HEIGHT_OUT_OF_POOL), from OUT_DEPTH
     * down a pixel a tick, with the splash of one coming out (PoolSplash(false)), walking on at a speed picked anew, with its
     * dolphin (`land`) if it never jumped.
     */
    private comeOut(world: World, random: AnimationRandom, x: number, phase: 'land' | 'ashore'): void {
        this.phase = phase
        this.sunk = OUT_DEPTH
        this.poolHeight = 'out'
        poolSplash(world, this, x, false)
        this.walkAgain(random)
    }

    /** CheckIfPreyCaught: only swimming without its dolphin (WALKING_IN_POOL) does it look for something to eat. */
    eats(): boolean {
        return this.phase === 'swimming' && super.eats()
    }

    /** Zombie::GetZombieAttackRect as its phase has it (dolphinRects). */
    attackRect(): Rect {
        return dolphinRects(this.definition, this.phase).attack
    }

    /** Zombie::mZombieRect as its phase has it (dolphinRects). */
    bodyRect(): Rect {
        return dolphinRects(this.definition, this.phase).body
    }

    /** UpdateZombieWalking: riding, at its speed (mVelX), slower chilled (swimSpeed); otherwise as its clip's ground goes. */
    glide(): number | undefined {
        return this.phase === 'riding' ? swimSpeed(this) : undefined
    }

    /**
     * Zombie::UpdateAnimSpeed: in either jump, on a clip whose `_ground` stands still, it goes at the rate its jump started at,
     * chilled or not (ApplyAnimRate is not reached), as the snorkel zombie's jump in does.
     */
    chillSlows(): boolean {
        return this.phase !== 'diving' && this.phase !== 'jumping' && super.chillSlows()
    }

    /** DropArm: none with its dolphin (PHASE_DOLPHIN_WALKING to IN_JUMP). */
    keepsArm(): boolean {
        return this.phase !== 'swimming' && this.phase !== 'ashore'
    }

    /** PlayDeathAnim: but swimming it is gone at once (DieNoLoot). */
    dieOwnWay(_world: World, remover: EntityRemover): boolean {
        if (this.phase === 'swimming') return false
        remover.destroyEntity(this.id)
        return true
    }

    /** Zombie::MowDown: a mower takes it in a puff, wherever it is. */
    flattens(): boolean {
        return false
    }

    /** Plant::FindSquashTarget: a squash passes over it jumping in, riding and in its dolphin's jump. */
    evades(key: string, _plant: Plant): boolean {
        return key === SQUASH && (this.phase === 'diving' || this.phase === 'riding' || this.phase === 'jumping')
    }

    /** Plant::FindSquashTarget: its `squash.behind` only as it swims. */
    squashBehind(): number {
        return this.phase === 'swimming' ? super.squashBehind() : 0
    }

    /** Plant::Fire: riding, a thrower aims LOB_SHORT further short of it. */
    lobShort(): number {
        return this.phase === 'riding' ? LOB_SHORT : 0
    }

    /** GetDrawPos as its phase has it (dolphinSink); rising, as any zombie. Where nothing cuts it, its rects lose nothing. */
    sink(board: BoardDefinition): ZombieSink | undefined {
        if (this.riseTicks) return super.sink(board)
        const sink = dolphinSink(this.phase, this.part(), this)
        return sink && { sunk: sink.sunk, hidden: sink.hidden ?? 0 }
    }

    /** Its phase: DolphinRiderView draws it, cuts it off and blends its clips by it. */
    protected snapshotOwn(): JsonObject {
        return { phase: this.phase }
    }

    /**
     * In the air only in its jumps, each on its clip; riding, walking on its ride; in the water with its dolphin or without it, as
     * its phase has it; otherwise as any zombie.
     */
    validSaved(body: AnimationClip): boolean {
        const { clips } = this.definition.animation, { phase } = this, jumps = phase === 'diving' || phase === 'jumping'
        if ((this.state === 'airborne') !== jumps) return false
        if (jumps) return body === clips[phase === 'diving' ? DOLPHIN_CLIPS.dive : DOLPHIN_CLIPS.jump]
        if ((phase === 'riding' || phase === 'swimming') && this.sunk === undefined) return false
        if (phase === 'riding') return this.state === 'walking' && body === clips[DOLPHIN_CLIPS.ride]
        return super.validSaved(body)
    }
}
