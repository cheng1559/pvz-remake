import type { EntityId, EntityRemover, SystemContext, World } from '@/server/state/World'
import { type AnimationClip, type BoardDefinition, BOBSLED_CLIPS, type Rect, type ZombieBobsled, type ZombieDefinition } from '@/shared/content/gameplay'
import { lifted, type ZombieSink } from '@/shared/content/hitRects'
import { teamDirection, zombieTeam } from '@/shared/content/teams'
import { bobsledAltitude } from '@/shared/content/zombieAnimation'
import { BOBSLED_PHASES, type BobsledPhase } from '@/shared/content/zombieStates'
import type { AnimationRandom } from '@/shared/content/animation'
import type { JsonObject } from '@/shared/protocol'
import { nonNegativeInteger, oneOf } from '@/shared/validate'
import { LevelStateResource, RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { iceEdge, keepIce } from '../level/iceTrails'
import { tryDropLevelAward } from '../level/levelAward'
import { dropZombieLoot } from '../level/loot'
import { burnInPlace, burnsAway } from '../combat/explosions'
import type { Plant } from '../plants/Plant'
import { playZombie, zombieBody } from './animation'
import { damageZombie, destroyZombie } from './damage'
import { spawnZombie } from './spawn'
import { type PlantFinder, Zombie, type ZombieConfig } from './Zombie'

/** The squash's targeting (PlantTargeting.insetKey), which passes over a team with its sled (Plant::FindSquashTarget). */
const SQUASH = 'pvz:squash'

export interface Bobsled {
    /**
     * Zombie::mZombiePhase of one of a team (ZombieBobsled): pushing the sled, jumping on it and riding it, or walking off
     * its wreck; none on its own.
     */
    phase?: BobsledPhase
    /** Zombie::mPhaseCounter: the ticks left of its push or of its crash; 0 otherwise. */
    phaseTicks: number
    /** Zombie::GetBobsledPosition: its place in its team, the leader's 0; let go, it is still drawn by it (mRenderOrder). */
    place: number
}

/**
 * A bobsled zombie (Zombie::UpdateZombieBobsled; ZombieBobsled). A team comes on together: the leader, which wears the
 * sled as its helm, and those riding behind it (its `followers`, each with it as its `leader`), pushing the sled over
 * the ice, then jumping on and riding it. Of the team only the leader is hit, through the sled; nothing chills it, it
 * bites nothing and a squash passes it over. Off its ice the leader wears the sled down; once it is broken, the team
 * walks off the wreck a while, then goes its ways, each a zombie like any. While its sled is whole the team goes as one
 * (companions); a mower takes all of it, and a burning blast burns each of it as it stands.
 *
 * Not in the original, whose bobsleds come only with the waves, down the zombies' ice: one of the plants' side is the
 * mirror image, on its side's ice; one put down rides its sled from the start (putDown); the team goes into water and
 * out of it as one while it has its sled, the leader taking the rest with it. Once it has crashed any other death is
 * one's own, where the original's team goes as one till it is let go (BobsledDie): one that falls or is gone leaves its
 * team (leave). Differs from the original: while its sled is whole, no hostile zombie's bite reaches a rider
 * (keptFromZombies).
 */
export class Bobsled extends Zombie {
    static readonly config: readonly ZombieConfig[] = ['bobsled']

    /** It falls as any zombie; its push has fps, and its jump fps and is held. */
    static validate(definition: ZombieDefinition, id: string): void {
        super.validate(definition, id)
        const { clips } = definition.animation
        if (!clips[BOBSLED_CLIPS.push]?.fps) throw new Error(`zombies.${id}.animation.clips.${BOBSLED_CLIPS.push} must be a clip that has fps`)
        if (!clips[BOBSLED_CLIPS.jump]?.fps || !clips[BOBSLED_CLIPS.jump].hold) throw new Error(`zombies.${id}.animation.clips.${BOBSLED_CLIPS.jump} must be a clip that is held and has fps`)
    }

    constructor(...args: ConstructorParameters<typeof Zombie>) {
        super(...args)
        this.phaseTicks = 0
        this.place = 0
    }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { phase, phaseTicks, place, ...rest } = fields
        if (phase !== undefined) this.phase = oneOf(phase, BOBSLED_PHASES, `${name}.phase`)
        this.phaseTicks = nonNegativeInteger(phaseTicks, `${name}.phaseTicks`)
        this.place = nonNegativeInteger(place, `${name}.place`)
        super.restoreOwn(rest, name)
    }

    private get bobsled(): ZombieBobsled { return this.definition.bobsled! }

    /** Zombie::IsBobsledTeamWithSled: it is of a team still, leading it or following, the sled whole or a wreck. */
    private get inTeam(): boolean {
        return this.leader !== undefined || this.followers !== undefined
    }

    /** The team's sled is whole: it pushes it or rides it. */
    private get onSled(): boolean {
        return this.phase === 'push' || this.phase === 'board'
    }

    /** A leader's riders, by place (mFollowerZombieID). */
    private riders(world: World): Bobsled[] {
        return this.following(world, Bobsled)
    }

    /**
     * Zombie::ZombieInitialize for a bobsled zombie coming on: it pushes the sled (PHASE_BOBSLED_SLIDING) at the team's
     * `speed` on its `push` for `pushTicks`. One coming on with no leader leads: it wears the sled and brings on a
     * rider for each of its other places, on its side, each `spacing` further back (Board::AddZombieInRow); a rider
     * has no sled.
     */
    start(world: World): void {
        const random = world.resources.get(RandomResource), bobsled = this.bobsled
        this.speedPerTick = bobsled.speed
        this.phase = 'push'
        this.phaseTicks = bobsled.pushTicks
        playZombie(this, this.definition.animation, BOBSLED_CLIPS.push, random)
        if (this.leader !== undefined) {
            this.helmHealth = 0
            return
        }
        const { position } = this, back = -bobsled.spacing * teamDirection(zombieTeam(this))
        this.followers = []
        for (let place = 1; place < bobsled.places.length; place++) {
            const id = spawnZombie(world, this.definitions, this.typeId, position.row, position.x + place * back, position.y, { team: this.team, leader: this.id })
            const rider = world.zombies.get(id) as Bobsled
            rider.place = place
            this.followers.push(id)
        }
    }

    /**
     * Not in the original, whose bobsled teams come only with the waves: put down from a seed, the team rides its sled
     * from the start, as the original's street shows one (ZOMBIE_WAVE_CUTSCENE): on its `jump`'s last frame, held; put
     * down in water, its riders in it with the leader.
     */
    putDown(world: World): void {
        const random = world.resources.get(RandomResource), jump = this.definition.animation.clips[BOBSLED_CLIPS.jump]
        for (const member of [this, ...this.riders(world)]) {
            member.phase = 'board'
            member.phaseTicks = 0
            playZombie(member, this.definition.animation, BOBSLED_CLIPS.jump, random).time = jump.frames
            if (member !== this) this.carry(member)
        }
    }

    /** Zombie::Update: the ticks of its push or its crash count down. */
    count(): void {
        if (this.phaseTicks > 0) this.phaseTicks--
    }

    /**
     * Zombie::UpdateZombieBobsled: its push over, it jumps on (PHASE_BOBSLED_BOARDING); with its sled it keeps its row's
     * ice of its side (keepIce), and the leader, past the ice's edge by more than its `inset`, takes its `damage` (no
     * flash), wearing the sled down; at its crash's end the leader lets the team go (letGo). Not in the original, whose
     * bobsleds never meet water: the leader takes its riders into it and out of it with it.
     */
    act({ world, commands }: SystemContext, _plants: PlantFinder): boolean {
        if (this.phase === 'crash' && this.phaseTicks === 0 && this.followers) this.letGo(world)
        if (!this.onSled) return false
        const bobsled = this.bobsled, { row } = this.position, team = zombieTeam(this)
        if (this.phase === 'push' && this.phaseTicks === 0) {
            this.phase = 'board'
            playZombie(this, this.definition.animation, BOBSLED_CLIPS.jump, world.resources.get(RandomResource))
        }
        keepIce(world, row, team, bobsled.ice.keepTicks)
        if (!this.followers) return false
        for (const rider of this.riders(world)) this.carry(rider)
        if (this.ownX(world.resources.get(LevelStateResource).board) + bobsled.ice.inset < iceEdge(world, row, team)) {
            damageZombie(world, this.definitions, this.id, bobsled.ice.damage, { flash: false }, commands)
        }
        return false
    }

    /**
     * Zombie::BobsledCrash: its sled broken, the team comes down off it (mAltitude 0) and walks off the wreck for
     * `crashTicks` (PHASE_BOBSLED_CRASHING): the leader at a speed picked anew, its riders at the same, each from a point
     * of its walk of its own, all at the rate of the leader's last clip (UpdateAnimSpeed keeps mOriginalAnimRate while
     * the team is together). A rider in water goes on in it as the leader does. Its wreck is the client's to show
     * (`bobsledCrashed`): a particle of its own, which differs from the original, whose leader draws it.
     */
    private crash(world: World): void {
        const random = world.resources.get(RandomResource), { crashTicks } = this.bobsled, rate = zombieBody(this).rate
        this.phase = 'crash'
        this.phaseTicks = crashTicks
        this.walkAgain(random)
        zombieBody(this).rate = rate
        for (const rider of this.riders(world)) {
            rider.phase = 'crash'
            rider.phaseTicks = crashTicks
            rider.walkAgain(random)
            rider.speedPerTick = this.speedPerTick
            const walk = zombieBody(rider)
            walk.time = random.nextFloat() * this.definition.animation.clips[walk.clip].frames
            walk.rate = rate
            this.carry(rider)
            if (this.poolHeight) rider.poolHeight = this.poolHeight
        }
        emitServerEvent(world.resources.get(EventQueueResource), 'bobsledCrashed', { entityId: this.id })
    }

    /** Not in the original: a rider sits as deep in water as its leader. */
    private carry(rider: Bobsled): void {
        if (this.sunk === undefined) delete rider.sunk
        else rider.sunk = this.sunk
    }

    /**
     * Zombie::UpdateZombieBobsled at its crash's end: the leader lets its team go, each on its own at a speed picked anew
     * (PickRandomSpeed).
     */
    private letGo(world: World): void {
        const random = world.resources.get(RandomResource)
        for (const rider of this.riders(world)) {
            delete rider.leader
            delete rider.phase
            rider.speedPerTick = rider.pickSpeed(random)
        }
        delete this.followers
        delete this.phase
        this.speedPerTick = this.pickSpeed(random)
    }

    /** Zombie::DropHelm: the sled broken, the leader crashes it, unless the hit leaves no body (DAMAGE_DOESNT_LEAVE_BODY). */
    helmLost(world: World, silent: boolean): void {
        if (!silent) this.crash(world)
    }

    /** Zombie::UpdateZombieWalking: with its team it goes at its own speed (mVelX), whatever its clip. */
    glide(): number | undefined {
        return this.inTeam ? this.speedPerTick : undefined
    }

    /** Zombie::CheckIfPreyCaught: with its team it bites nothing. */
    eats(): boolean {
        return !this.inTeam && super.eats()
    }

    /** With its sled, a rider goes into water and out of it with its leader, which goes by the sled's `poolProbe`. */
    checksPool(): boolean {
        return this.leader === undefined || !this.onSled
    }

    poolProbe(): ZombieDefinition['poolProbe'] {
        return this.followers && this.onSled ? this.bobsled.sled.poolProbe : super.poolProbe()
    }

    /** Into the water or out of it, the team goes on with its sled as it was. */
    walkAgainAtWater(random: AnimationRandom): void {
        if (!this.onSled) super.walkAgainAtWater(random)
    }

    /** Zombie::PoolSplash: the sled's splash is its `splashBack` nearer its back. */
    splashShift(): { x: number, y: number } {
        return this.sledSplash() ? { x: -this.bobsled.sled.splashBack * teamDirection(zombieTeam(this)), y: 0 } : super.splashShift()
    }

    /** The leader splashes as its sled while it has it. */
    sledSplash(): boolean {
        return !!this.followers && this.onSled
    }

    /** Zombie::mZombieRect: the leader's is the sled's until it crashes. */
    bodyRect(): Rect {
        return this.followers && this.phase !== 'crash' ? this.bobsled.sled.body : super.bodyRect()
    }

    /**
     * Zombie::GetDrawPos: one of a team sits as high as it rides (mAltitude: bobsledAltitude). Not in the original, whose
     * bobsleds never meet water: in water too, its line where it is (lifted).
     */
    sink(board: BoardDefinition): ZombieSink | undefined {
        const sink = super.sink(board)
        if (this.phase === undefined) return sink
        const body = zombieBody(this), clip = this.definition.animation.clips[body.clip]
        return lifted(sink, bobsledAltitude(this.bobsled, this.place, this.phase, Math.min(1, body.time / clip.frames)))
    }

    /** Zombie::CanLoseBodyParts: none of a team. */
    losesParts(): boolean {
        return !this.inTeam
    }

    /** Zombie::EffectedByDamage: a rider is out of reach; so is a crashing leader, but for what reaches off the ground. */
    outOfReach(offGround: boolean): boolean {
        return this.leader !== undefined || this.phase === 'crash' && !offGround
    }

    reachedOffBoard(): boolean {
        return true
    }

    /** Zombie::CanBeChilled: none of a team. */
    keptFromCold(): boolean {
        return this.inTeam
    }

    /** GridItem::RakeFindZombie: none of a team (Zombie::IsBobsledTeamWithSled). */
    keptFromRakes(): boolean {
        return this.inTeam
    }

    /** Zombie::MowDown: a team goes in a puff. */
    flattens(): boolean {
        return !this.inTeam
    }

    /** Plant::FindSquashTarget: a squash passes over a team. */
    evades(key: string, _plant: Plant): boolean {
        return this.inTeam && key === SQUASH
    }

    /**
     * Zombie::BobsledBurn: a leader burns each of its team as it stands (ApplyBurn), itself first, then its riders by
     * place: one in water is gone at once with its loot, alone (burnsAway); the rest burn where they stand, each dropping
     * its loot (DropLoot).
     */
    burnedOwnWay(world: World, remover: EntityRemover): boolean {
        if (!this.followers) return false
        for (const member of [this, ...this.riders(world)]) {
            if (burnsAway(member)) destroyZombie(world, this.definitions, member.id, remover)
            else {
                burnInPlace(world, member)
                dropZombieLoot(world, this.definitions, member.id, remover)
            }
        }
        return true
    }

    /** Zombie::MowDown and BobsledDie: a mower takes the rest of its team with it, the leader first, then its riders by place. */
    mowedWith(world: World): EntityId[] {
        const leader = this.leader === undefined ? this : world.zombies.get(this.leader)
        return leader instanceof Bobsled ? [leader, ...leader.riders(world)].filter(member => member !== this).map(({ id }) => id) : []
    }

    /**
     * Differs from the original, whose FindZombieTarget takes the first zombie it overlaps in the list's order, a rider
     * too: while the sled is whole, a hostile zombie's bite and a hostile zomboni reach the leader alone, on its sled.
     */
    keptFromZombies(): boolean {
        return this.leader !== undefined && this.onSled
    }

    /**
     * Zombie::BobsledDie: while its sled is whole, the rest of its team goes with it, the leader first, then its riders by
     * place; once it has crashed, none (not in the original, whose team goes as one till it is let go).
     */
    companions(world: World): EntityId[] {
        return this.onSled ? this.mowedWith(world) : []
    }

    /**
     * Zombie::BobsledDie: while its sled is whole, the rest go with it without loot (DieNoLoot), the last of them dropping
     * the level's award (TrySpawnLevelAward). Not in the original: once it has crashed, one gone alone, however it went,
     * leaves its team (leave).
     */
    removed(world: World): void {
        const companions = this.companions(world)
        if (companions.length) {
            tryDropLevelAward(world, world, ...companions)
            for (const id of companions) world.destroyEntity(id)
        } else if (this.inTeam) this.leave(world)
    }

    /**
     * Zombie::PlayDeathAnim. Not in the original, whose team goes as one till it is let go (BobsledDie): one of a crashed
     * team that falls leaves it first (leave) and drops its loot, as any zombie has by then (DropLoot); gone with the
     * level's award then, it falls no more.
     */
    dieOwnWay(world: World, remover: EntityRemover): boolean {
        if (!this.inTeam || this.onSled) return false
        this.leave(world)
        dropZombieLoot(world, this.definitions, this.id, remover)
        return !world.hasEntity(this.id)
    }

    /**
     * Not in the original, whose team goes as one till it is let go (BobsledDie): once it has crashed, one that falls or is
     * gone alone leaves its team. A leader lets its riders go at once (letGo); a rider leaves its place empty.
     */
    private leave(world: World): void {
        if (this.followers) {
            this.letGo(world)
            return
        }
        const leader = this.leader === undefined ? undefined : world.zombies.get(this.leader)
        const place = leader?.followers?.indexOf(this.id) ?? -1
        if (place >= 0) leader!.followers![place] = null
        delete this.leader
        delete this.phase
    }

    /**
     * Its place, which it is drawn by (BobsledView.drawnOffset), and with its team its phase, and a rider's leader:
     * BobsledView draws the sled and how high it rides by them; crashing, its speed, at which the team goes on
     * (BobsledView.glided).
     */
    protected snapshotOwn(): JsonObject {
        const own: JsonObject = { place: this.place }
        if (this.phase === undefined) return own
        own.phase = this.phase
        if (this.leader !== undefined) own.leader = this.leader
        if (this.phase === 'crash') own.speed = this.speedPerTick
        return own
    }

    /**
     * Its team as it was saved: a leader has a rider in each of its other places and is in the first, a rider in one of
     * the others, and one of a team has a phase; with its sled, one walking pushes it or is on its jump.
     */
    validSaved(body: AnimationClip): boolean {
        const { clips } = this.definition.animation, riders = this.bobsled.places.length - 1
        if (this.inTeam !== (this.phase !== undefined) || this.place > riders || this.followers && this.followers.length !== riders) return false
        if (this.inTeam && (this.place === 0) !== (this.leader === undefined)) return false
        if (this.state === 'walking' && this.onSled) return body === clips[this.phase === 'push' ? BOBSLED_CLIPS.push : BOBSLED_CLIPS.jump]
        return super.validSaved(body)
    }
}
