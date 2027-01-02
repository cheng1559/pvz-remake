import { defineResource, type EntityId, type EntityRemover, type Position, type SystemContext, type World } from '@/server/state/World'
import { type AnimationClip, type GameplayDefinitions, type ModField, type Rect, sideX, ZOMBIE_CLIPS, type ZombieDefinition } from '@/shared/content/gameplay'
import { type AnimationRandom, type LayerState, pacedLayers } from '@/shared/content/animation'
import type { BoardDefinition } from '@/shared/content/gameplayTypes'
import { type ZombieSink, zombieSink } from '@/shared/content/hitRects'
import { type PoolHeight, zombieSwims, type ZombieState } from '@/shared/content/zombieStates'
import { jsonRoundTrip, type JsonObject, type Team, type ZombieSnapshot } from '@/shared/protocol'
import { ZOMBIE_WIDTH, zombieTeam } from '@/shared/content/teams'
import { EventQueueResource, emitServerEvent } from '../state/events'
import type { Plant } from '../plants/Plant'
import { pickWalkClip, playZombie, startWalk, zombiePace } from './animation'
import type { ZombieHit } from './damage'

/** What any zombie is: the fields of every zombie, which its save and its snapshot have; its kind's own go beside them. */
export interface ZombieFields {
    typeId: string
    health: number
    maxHealth: number
    state: ZombieState
    /** Walking speed; while vaulting, the horizontal jump speed. */
    speedPerTick: number
    /**
     * Zombie::mZombieAge: the ticks it has been on the lawn, counted as each starts, whatever it does then. It looks for
     * prey on every `bite.cadenceTicks`-th (CheckIfPreyCaught); a leader's spotlight changes color by it.
     */
    age: number
    /** Also counts down a burned zombie. */
    deathTicksRemaining: number
    /** The clip it walks on, drawn as it comes (`walk` or `walk2`). */
    walkClip: string
    /**
     * What its body plays now (ZombieDefinition.animation), its one layer; see zombies/animation.ts. The rates are
     * those of an unchilled zombie: a chilled one's animation goes at half of them (zombiePace).
     */
    animations: Record<string, LayerState>
    hasHead: boolean
    hasTongue: boolean
    hasArm: boolean
    /** Zombie::mDroppedLoot: the one loot roll has happened. */
    droppedLoot?: true
    groanCounter: number
    /** Zombie::mHelmHealth and mShieldHealth; 0 once dropped or without one. */
    helmHealth: number
    shieldHealth: number
    chilledTicks: number
    /**
     * Zombie::mIceTrapCounter: ticks left frozen by a hostile ice-shroom (see combat/freeze.ts), standing still in its
     * block of ice; absent when not frozen.
     */
    frozenTicks?: number
    /** Grave emergence progress. */
    riseTicks: number
    /**
     * Zombie::mInPool and -mAltitude: in water (CheckForPool), how far below where it stands its body sits, from the
     * tick it goes in until it is all the way out (swim.ts); rising out of it (riseTicks), how far it will. Absent on the
     * ground.
     */
    sunk?: number
    /** Zombie::mZombieHeight's HEIGHT_IN_TO_POOL, HEIGHT_OUT_OF_POOL and HEIGHT_DRAGGED_UNDER: going down into the water, up out of it, or dragged under it. */
    poolHeight?: PoolHeight
    /** It wears a ducky tube (ZombieDefinition.tube), as it has from where it came on (spawnZombie). */
    tube?: true
    /** It came up out of water, with the seaweed on it (riseOutOfWater). */
    seaweed?: true
    /**
     * Zombie::IsMovingAtChilledSpeed without its own chill: it goes at a chilled one's pace (zombiePace), not tinted (a
     * dancer whose troupe has one chilled). Its kind sets it as the zombies' tick starts.
     */
    slowed?: true
    /** Its side when not the zombies': `plants` when mind-controlled or put down on that side (see teams.ts). */
    team?: Team
    /**
     * Zombie::mMindControlled: brought over to a plant's side by a plant that mind-controls (the hypno-shroom), which
     * tints it; one put down on the plants' side is not.
     */
    mindControlled?: true
    /**
     * Zombie::mRelatedZombieID: the zombie it follows, as long as it does (a dancer called up into a troupe, a bobsled
     * team's rider).
     */
    leader?: EntityId
    /** Zombie::mFollowerZombieID: those that follow it by place, none in an empty one (a dancer's troupe, a bobsled team's riders). */
    followers?: Array<EntityId | null>
}

const NO_SHIFT = { x: 0, y: 0 } as const

/** Zombie::UpdateZombiePool: how far a zombie of its full size goes down into the water (Zombie.poolDepth). */
export const POOL_DEPTH = 40

/** Every zombie's fields by name, those a zombie may be without last: what else its save has is its kind's own. */
export const ZOMBIE_FIELDS = [
    'typeId', 'health', 'maxHealth', 'state', 'speedPerTick', 'age', 'deathTicksRemaining', 'walkClip', 'animations', 'hasHead',
    'hasTongue', 'hasArm', 'groanCounter', 'helmHealth', 'shieldHealth', 'chilledTicks', 'riseTicks',
    'droppedLoot', 'frozenTicks', 'slowed', 'team', 'mindControlled', 'sunk', 'poolHeight', 'tube', 'seaweed', 'leader', 'followers',
] as const satisfies readonly (keyof ZombieFields)[]

/** A zombie as its save has it: every zombie's fields, and its kind's own beside them (Zombie.restore). */
export type SavedZombie = ZombieFields & { readonly [own: string]: unknown }

/**
 * The first plant a zombie's attack reaches on its row, a rolling nut by `rollingAttack`, from where it stood as its tick
 * began; with `drives`, the first it drives over, stacked or not (ZombieSystem's findPlantTarget).
 */
export type PlantFinder = (attack: { x: number, width: number }, rollingAttack?: { x: number, width: number }, drives?: boolean) =>
    { plant: Plant, rolling: boolean } | undefined

/**
 * A type's own definition fields, each taken by the kinds that say so (`config`): a pole vaulter's `vault`, ..., and a
 * Mod kind's, named by a qualified ID of its namespace (ModField).
 */
export type ZombieConfig = 'vault' | 'dance' | 'enrage' | 'zomboni' | 'bobsled' | 'dolphin' | ModField

/** Each zombie's type, which its save does not keep: it is its type's again as it is restored. */
const TYPES = new WeakMap<Zombie, { definition: ZombieDefinition, definitions: GameplayDefinitions }>()

export interface Zombie extends ZombieFields {
    /** Its entity, and where it is (World.zombies). */
    id: EntityId
    position: Position
}

/**
 * A zombie on the lawn, an entity of the world's `zombies`: its fields are all there is to it, which its save keeps as they
 * are and its snapshot shows. Its class is its kind (the gameplay definition's `kind`, `zombie` when it names none),
 * as its view's is on the client (the presentation's `view`): what any zombie does, which a kind that does something of
 * its own overrides (PoleVaulter, Dancer, Newspaper), keeping what only it has in fields of its own. The game asks it
 * what only its kind knows, knowing no kind: how it comes on and sets off walking, what it does each tick of its own,
 * whether it eats, what plants can do to it, how it walks into the house, what it saves and shows. A field is saved as
 * it is, so it holds plain data alone (another zombie by its entity ID). A Mod's kind extends one of these.
 */
export class Zombie {
    /** The definition fields its kind takes: a type of it has them all, and none another kind takes. */
    static readonly config: readonly ZombieConfig[] = []

    /**
     * What else its kind needs of a type's definition, checked as the content loads (the flag zombie's flag layer): any
     * zombie's a death to fall on, but for a kind that never falls on land.
     */
    static validate(definition: ZombieDefinition, id: string): void {
        if (!definition.animation.clips[ZOMBIE_CLIPS.death]) throw new Error(`zombies.${id}.animation.clips.${ZOMBIE_CLIPS.death} must be a clip that is held, has fps and marks its fall`)
    }

    /** A zombie of `typeId` as it comes on, whole and walking, before it is set off (spawnZombie) or restored (restore). */
    constructor(typeId: string, definition: ZombieDefinition, definitions: GameplayDefinitions) {
        TYPES.set(this, { definition, definitions })
        this.typeId = typeId
        this.health = this.maxHealth = definition.maxHealth
        this.state = 'walking'
        this.speedPerTick = 0
        this.age = 0
        this.deathTicksRemaining = 0
        this.walkClip = ZOMBIE_CLIPS.walk
        this.animations = {}
        this.hasHead = true
        this.hasTongue = false
        this.hasArm = true
        this.groanCounter = 0
        this.helmHealth = definition.helm?.health ?? 0
        this.shieldHealth = definition.shield?.health ?? 0
        this.chilledTicks = 0
        this.riseTicks = 0
    }

    /** Its type's gameplay definition. */
    protected get definition(): ZombieDefinition { return TYPES.get(this)!.definition }

    /** Every type's, for one it calls up (a leader's troupe). */
    protected get definitions(): GameplayDefinitions { return TYPES.get(this)!.definitions }

    /** Its corner as a side going left has it (sideX): its own for the zombies', the mirror image for the plants'. */
    protected ownX(board: BoardDefinition): number {
        const team = zombieTeam(this)
        return team === 'zombies' ? this.position.x : sideX(board, this.position.x + ZOMBIE_WIDTH, team)
    }

    /**
     * Its fields from its save: every zombie's, then its kind's own (restoreOwn), each kind taking those it has and
     * leaving none it does not.
     */
    restore(saved: SavedZombie, name: string): void {
        const fields: readonly string[] = ZOMBIE_FIELDS, own: Record<string, unknown> = {}
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) continue
            if (fields.includes(key)) Object.assign(this, { [key]: jsonRoundTrip(value as JsonObject) })
            else own[key] = value
        }
        this.restoreOwn(own, name)
    }

    /** Its kind's own fields from its save: a kind takes its own and leaves the rest to the kind it extends. */
    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const [unknown] = Object.keys(fields)
        if (unknown !== undefined) throw new TypeError(`${name}.${unknown} is not supported`)
    }

    /** Zombie::ZombieInitialize, once it has set off walking as it comes on: a dancer's dance, a bobsled team's riders. */
    start(_world: World): void {}

    /** Challenge::IZombiePlaceZombie: put down from a seed, as its kind stands then (a bobsled team riding its sled). */
    putDown(_world: World): void {}

    /** Zombie::PickRandomSpeed's range as it sets off walking: its own walk's. */
    protected speedRange(): { min: number, max: number } {
        return this.definition.speedPerTick
    }

    /** Zombie::PickRandomSpeed, which StartWalkAnim calls each time it sets off walking. */
    pickSpeed(random: AnimationRandom): number {
        const speed = this.speedRange()
        return speed.min + random.nextFloat() * (speed.max - speed.min)
    }

    /** Zombie::StartWalkAnim's `Rand(2)`: it takes which of its walks it goes on anew as it sets off. */
    protected picksWalk(): boolean {
        return true
    }

    /** The clip it sets off on: the walk it took (`walkClip`). */
    setOffClip(): string {
        return this.walkClip
    }

    /**
     * Zombie::StartWalkAnim, as it sets off walking again (after eating, after a vault, out of a gasp, all the way into
     * the water or out of it): its speed picked again, then which of its walks it takes (picksWalk), then off on its
     * clip (setOffClip). In water, not going in or out, one whose body has a `swim` swims, taking neither walk, unless it
     * could wear a ducky tube and has none (zombieSwims).
     */
    walkAgain(random: AnimationRandom): void {
        this.speedPerTick = this.pickSpeed(random)
        if (this.sunk !== undefined && this.poolHeight !== 'in' && this.poolHeight !== 'out' && this.swimsOn(ZOMBIE_CLIPS.swim)) {
            startWalk(this, this.definition, ZOMBIE_CLIPS.swim, random)
            return
        }
        if (this.picksWalk()) this.walkClip = pickWalkClip(this.definition, random)
        startWalk(this, this.definition, this.setOffClip(), random)
    }

    /** In water it plays `clip`: its animation has it, and it swims (zombieSwims). */
    swimsOn(clip: string): boolean {
        return this.definition.animation.clips[clip] !== undefined && zombieSwims(this.definition, this)
    }

    /**
     * Walking all the way into the water, or out of it (swim.ts' StartWalkAnim): it sets off again (walkAgain), unless
     * its kind goes on as it was (a dancer, whose dance is not the original's to break: it never goes into water).
     */
    walkAgainAtWater(random: AnimationRandom): void {
        this.walkAgain(random)
    }

    /** As the zombies' tick starts, before any of them acts (a dancer's troupe's pace). */
    beforeTick(_world: World): void {}

    /** Zombie::Update's counters of its kind, each tick it is on the lawn whatever it does, once its age is counted (a dancer's phase). */
    count(): void {}

    /** A tick it spends on its own before it would act, true if it did (the newspaper zombie's gasp). */
    pauses(_context: SystemContext): boolean {
        return false
    }

    /**
     * Zombie::UpdateActions: what it does of its own each tick it acts, true if it took the tick so, neither walking nor
     * eating (a pole vaulter's vault); `plants` finds the plant an attack reaches on its row.
     */
    act(_context: SystemContext, _plants: PlantFinder): boolean {
        return false
    }

    /**
     * Zombie::CheckIfPreyCaught: it looks for something to eat, as its head is on: one without goes on as it was, eating
     * or walking.
     */
    eats(): boolean {
        return this.hasHead
    }

    /** Zombie::GetZombieAttackRect: what it eats with, facing left. */
    attackRect(): ZombieDefinition['attack'] {
        return this.definition.attack
    }

    /** Zombie::mZombieRect: its body, facing left (zombieRect). */
    bodyRect(): Rect {
        return this.definition.body
    }

    /** While it rises, whether it was called up into a troupe (PHASE_DANCER_RISING) rather than out of a grave (zombieRise). */
    calledUp(): boolean {
        return false
    }

    /** Zombie::EatPlant: a plant in its way it does not bite, true if so (a leader's moonwalk ends there). */
    passesPlant(): boolean {
        return false
    }

    /** Zombie::StartEating: it stops to eat, on its eat. */
    startEating(random: AnimationRandom): void {
        this.state = 'eating'
        playZombie(this, this.definition.animation, ZOMBIE_CLIPS.eat, random)
    }

    /** Zombie::StopEating: it walks on (StartWalkAnim). */
    stopEating(random: AnimationRandom): void {
        this.walkAgain(random)
    }

    /**
     * Zombie::UpdateZombieWalking: how far a tick it goes at a speed of its own, where it does not go by its clip's
     * ground; none for a zombie that walks (a snorkel zombie under water).
     */
    glide(): number | undefined {
        return undefined
    }

    /** Zombie::CheckForPool: it goes into water and out of it as any zombie; one that does so itself says not. */
    checksPool(): boolean {
        return true
    }

    /** Zombie::CheckForPool: where it goes into water and comes out of it (zombieOverWater): its type's `poolProbe`. */
    poolProbe(): ZombieDefinition['poolProbe'] {
        return this.definition.poolProbe
    }

    /** Zombie::UpdateZombiePool: how far a tick it comes up out of the water. */
    poolRise(): number {
        return 1
    }

    /**
     * Zombie::UpdateZombiePool: how far below where it stands it goes down into the water, where it swims (swim.ts): POOL_DEPTH
     * at its size (ZombieDefinition.scale); none for a dolphin rider, whose swim sits where it stands.
     */
    poolDepth(): number {
        return Math.trunc(POOL_DEPTH * (this.definition.scale ?? 1))
    }

    /** Zombie::PoolSplash: how much further right and down than where it stands its splash is. */
    splashShift(): { x: number, y: number } {
        return NO_SHIFT
    }

    /** Not in the original: its splash is its sled's (`zombieSplashed`'s `sled`), not its own. */
    sledSplash(): boolean {
        return false
    }

    /** Zombie::GetDrawPos: how far its body sits below where it stands and how much of it is hidden (zombieSink). */
    sink(board: BoardDefinition): ZombieSink | undefined {
        return zombieSink(this, this.definition, board, this.calledUp())
    }

    /**
     * Zombie::EffectedByDamage's `submerged`: it is under water, where only what reaches there finds it (a targeting's, a
     * blast's, a projectile's `submerged`).
     */
    submerged(): boolean {
        return false
    }

    /** Projectile::FindCollisionTarget: how far down (its `z`) what comes down on it must be to reach it; none for a zombie it reaches anyway. */
    lobDepth(): number | undefined {
        return undefined
    }

    /** Plant::Fire: how much short of it a thrower aims. */
    lobShort(): number {
        return 0
    }

    /**
     * Zombie::PlayDeathAnim: its kind's own way to die where it does not fall, true if it took it: gone at once without
     * loot (DieNoLoot: a snorkel zombie on land), or blown up with it (a zomboni); one of a bobsled team leaves it first.
     */
    dieOwnWay(_world: World, _remover: EntityRemover): boolean {
        return false
    }

    /**
     * Zombie::TakeBodyDamage: what its kind does with a hit that reached its body, its health already less by it, true
     * if that is all there is to it: no part of it drops, and it does not fall (a zomboni, whose tires pop on spikes).
     */
    bodyHit(_world: World, _hit: ZombieHit, _remover: EntityRemover): boolean {
        return false
    }

    /** Zombie::UpdatePlaying: it runs down of itself (updateHeadlessZombie): one without its head. */
    failing(): boolean {
        return !this.hasHead
    }

    /** Zombie::UpdateDeath: its death is through, and it is gone. */
    deathOver(_world: World, remover: EntityRemover): void {
        remover.destroyEntity(this.id)
    }

    /** Zombie::MowDown: its kind's own way under a mower, true if it took it (a zomboni blows up). */
    mowedOwnWay(_world: World, _remover: EntityRemover): boolean {
        return false
    }

    /**
     * LawnMower::MowZombie: those a mower or a pool cleaner takes with it, without their loot, in the order they go (a
     * bobsled team's rest: BobsledDie).
     */
    mowedWith(_world: World): EntityId[] {
        return []
    }

    /** Plant::DoRowAreaDamage: the spikes that hit it are spent on it (a zomboni's tires). */
    popsOnSpikes(): boolean {
        return false
    }

    /** Zombie::UpdateDamageStates: as it loses its head it is gone, its loot dropped (DieNoLoot). */
    goesWithHead(): boolean {
        return false
    }

    /** Zombie::DropArm: it keeps its arm now, whatever its health. */
    keepsArm(): boolean {
        return false
    }

    /** Zombie::CanLoseBodyParts: its arm and head drop as it is hurt (UpdateDamageStates), and under a mower in a puff. */
    losesParts(): boolean {
        return true
    }

    /** Zombie::ZombieNotWalking: it walks this tick; otherwise it stands, its body going on. */
    walks(_world: World): boolean {
        return true
    }

    /**
     * Zombie::ApplyAnimRate: its body goes at a chilled one's pace (zombiePace) while it is chilled, or `slowed` by its
     * kind; a kind whose clip UpdateAnimSpeed sets no rate for goes on at its own (a dancer's moonwalk).
     */
    chillSlows(): boolean {
        return this.chilledTicks > 0 || this.slowed === true
    }

    /** Zombie::DropFlag and the like: it lets go of what it carries, as it loses its head, falls or is mowed (a flag). */
    dropCarried(_world: World): void {}

    /** Zombie::WalkIntoHouse: as it wins, how it walks into the house. */
    intoHouse(_random: AnimationRandom): void {}

    /** Its shield is gone (Zombie::UpdateZombieNewspaper's paper). */
    shieldDropped(_random: AnimationRandom): void {}

    /**
     * Zombie::DropHelm: its helm is gone, falling off (`zombieHelmDropped`), `silent` with no sound of it
     * (DAMAGE_DOESNT_LEAVE_BODY); a bobsled team's leader crashes its sled.
     */
    helmLost(world: World, silent: boolean): void {
        emitServerEvent(world.resources.get(EventQueueResource), 'zombieHelmDropped', { entityId: this.id, helm: this.definition.helm!.type, ...(silent ? { silent: true } : {}) })
    }

    /** Zombie::StartMindControlled: it has come over to a plant's side (mindControl). */
    changedSides(_world: World): void {}

    /** Those of `Kind` that follow it and are still there, by place (its followers). */
    protected following<T extends Zombie>(world: World, Kind: abstract new (...args: never[]) => T): T[] {
        return (this.followers ?? []).flatMap(id => {
            const follower = id === null ? undefined : world.zombies.get(id)
            return follower instanceof Kind ? [follower] : []
        })
    }

    /** Zombie::DieNoLoot: those that go with it once it is gone, in the order they go. */
    companions(_world: World): EntityId[] {
        return []
    }

    /**
     * Zombie::DieNoLoot: it has been taken out of the world, however: what goes with it or what its going does (one of a
     * bobsled team leaves it), nothing of every zombie's.
     */
    removed(_world: World): void {}

    /** Plant::UpdateChomper's doMiss: a chomper's bite misses it now. */
    dodgesBite(): boolean {
        return false
    }

    /**
     * Zombie::FindZombieTarget: no hostile zombie's bite reaches it now, nor a zomboni running it down (a bobsled team's
     * rider on its sled).
     */
    keptFromZombies(): boolean {
        return false
    }

    /**
     * Zombie::EffectedByDamage: nothing reaches it now, or (`offGround`: DAMAGES_OFF_GROUND) only what reaches what is off
     * the ground, a burning blast or a mower (a bobsled team's riders, a crashing one).
     */
    outOfReach(_offGround: boolean): boolean {
        return false
    }

    /** Zombie::EffectedByDamage: it is hit past the board's right end too, where no other zombie is (a bobsled team). */
    reachedOffBoard(): boolean {
        return false
    }

    /** Zombie::CanBeChilled: its kind keeps it from the cold now, and so from the ice (a bobsled team). */
    keptFromCold(): boolean {
        return false
    }

    /** GridItem::RakeFindZombie: its kind keeps it from a rake now (a bobsled team, Zombie::IsBobsledTeamWithSled). */
    keptFromRakes(): boolean {
        return false
    }

    /** Zombie::MowDown: a mower flattens it as it stands (isFlattenableZombie); otherwise it goes in a puff. */
    flattens(): boolean {
        return true
    }

    /** Zombie::ApplyBurn: its kind's own way to burn, true if it took it (a bobsled team, each of it as it stands). */
    burnedOwnWay(_world: World, _remover: EntityRemover): boolean {
        return false
    }

    /** Plant::FindTargetZombie: the targeting of a `plant`, known as `key` (PlantTargeting.insetKey), passes it over now. */
    evades(_key: string, _plant: Plant): boolean {
        return false
    }

    /** Plant::FindTargetZombie: how much shorter, from the plant's side, a targeting known as `key` reaches for it. */
    targetingInset(_key: string): number {
        return 0
    }

    /**
     * Plant::FindSquashTarget: how far behind a squash's attack rect it may be for the squash to leap on it: its type's
     * `squash.behind`, or none (a dolphin rider has it only as it swims).
     */
    squashBehind(): number {
        return this.definition.squash?.behind ?? 0
    }

    /**
     * What the client is shown of it, with what only its kind shows (snapshotOwn). Made for every zombie every tick, so
     * it is built field by field, without spreads.
     */
    snapshot(world: World): ZombieSnapshot {
        const { position } = this, own = this.snapshotOwn()
        const snapshot: ZombieSnapshot = {
            entityId: this.id,
            slot: world.zombies.slot(this.id)!,
            typeId: this.typeId,
            state: this.state,
            x: position.x, y: position.y, row: position.row,
            health: this.health,
            maxHealth: this.maxHealth,
            // The rates a view plays them at: a chilled zombie's body's is halved, a frozen one's stopped.
            animations: pacedLayers(this.animations, layer => zombiePace(this, layer)),
            alpha: this.state === 'dying' ? Math.min(255, Math.trunc(255 * this.deathTicksRemaining / 10)) : 255,
            hasHead: this.hasHead,
            hasTongue: this.hasTongue,
            hasArm: this.hasArm,
            helmHealth: this.helmHealth,
            shieldHealth: this.shieldHealth,
            chilled: this.chilledTicks > 0,
        }
        if (this.frozenTicks !== undefined) snapshot.frozen = true
        if (this.team === 'plants') snapshot.team = 'plants'
        if (this.mindControlled) snapshot.mindControlled = true
        if (this.riseTicks) snapshot.riseTicks = this.riseTicks
        if (this.sunk !== undefined) snapshot.sunk = this.sunk
        if (this.poolHeight) snapshot.poolHeight = this.poolHeight
        if (this.tube) snapshot.tube = true
        if (this.seaweed) snapshot.seaweed = true
        if (own) snapshot.own = own
        return snapshot
    }

    /** What only its kind shows its view (ZombieSnapshot.own), none when nothing: a pole vaulter's pole, ... */
    protected snapshotOwn(): JsonObject | undefined {
        return undefined
    }

    /**
     * Whether the level can run it as it was saved, `body` the clip its body is on: none is in the air, and one walking
     * walks on a clip with ground.
     */
    validSaved(body: AnimationClip): boolean {
        const { clips } = this.definition.animation
        // Its walk is one with ground; it dies on a clip that marks its fall, or on its water death, which has none to mark.
        return this.state !== 'airborne' && (this.state !== 'walking' || body.ground !== undefined) && clips[this.walkClip]?.ground !== undefined
            && (this.state !== 'dying' || body.marks !== undefined || body === clips[ZOMBIE_CLIPS.waterDeath])
    }
}

/** How a level's world makes its zombies (ZombieRegistry.factory): each of its type's kind. */
export class ZombieFactory {
    constructor(private readonly make: (typeId: string) => Zombie) {}

    /** A zombie of `typeId` as it comes on, before it is set off (spawnZombie). */
    create(typeId: string): Zombie {
        return this.make(typeId)
    }

    /** A zombie as it was saved, of its kind (`name` names it in errors). */
    restore(saved: SavedZombie, name: string): Zombie {
        const zombie = this.make(saved.typeId)
        zombie.restore(saved, name)
        return zombie
    }
}

export const ZombieFactoryResource = defineResource<ZombieFactory>('pvz:zombie-factory')
