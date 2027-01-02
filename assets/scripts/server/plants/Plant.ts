import { defineResource, type EntityId, type EntityRemover, type Position, type SystemContext, type World } from '@/server/state/World'
import { PLANT_WAKE_TICKS, type PlantState } from '@/shared/content/plantKinds'
import type { GameplayDefinitions, ModField, PlantDefinition } from '@/shared/content/gameplay'
import { type AnimationRandom, type LayerState, pacedLayers } from '@/shared/content/animation'
import { jsonRoundTrip, type JsonObject, type PlantSnapshot, type Team } from '@/shared/protocol'
import type { DeterministicRng } from '../state/DeterministicRng'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource, RandomResource } from '../state/resources'
import { plantPhaseAnimation, sleepingPlantAnimation } from './animation'
import { plantPace } from './chill'
import { isPlantAsleep } from './sleep'

/** What any plant is: the fields of every plant, which its save and its snapshot have; its kind's own go beside them. */
export interface PlantFields {
    typeId: string
    /** What it is in, whatever its kind (PLANT_STATES): in play, in the air (`airborne`), or mowed down and being squashed (`mowered`). */
    state: PlantState
    /** Mowed down (state `mowered`): how far its squashing is (the mower's driver, MOWERED_CLIP), tipped left for a mower running left. */
    mowered?: { squash: LayerState, left?: true }
    /** The seed it came from. */
    seedId: string
    column: number
    health: number
    maxHealth: number
    /** Ticks since the last bite, from Plant::mRecentlyEatenCountdown; wall-nuts freeze while it runs. */
    recentlyEatenCounter: number
    /** Its side when not the plants' (see teams.ts). */
    team?: Team
    /** Brought over to the other side by swallowing a plant that mind-controls (see zombies/mindControl.ts), which tints it. */
    mindControlled?: true
    /** Ticks left slowed by a hostile snow pea (see plants/chill.ts); 0 when not chilled. */
    chilledTicks: number
    /** Ticks left frozen by a hostile ice-shroom, doing nothing (see combat/freeze.ts); absent when not frozen. */
    frozenTicks?: number
    /** What each layer of its animation plays now (PlantDefinition.animation); see plants/animation.ts. */
    animations?: Record<string, LayerState>
    /** Ticks to its next blink (Plant::mBlinkCountdown). */
    blinkTicks?: number
    /**
     * Waking (Plant::mWakeUpCounter, its own PLANT_WAKE_TICKS): the ticks left until it wakes, asleep until then.
     * Absent when it is not waking.
     */
    wakeTicks?: number
    /** Ticks left of its first in play that zombies chew it without hurting it (its definition's `inedibleTicks`). */
    inedibleTicks?: number
}

/** Every plant's fields by name, those a plant may be without last: what else its save has is its kind's own. */
export const PLANT_FIELDS = [
    'typeId', 'state', 'seedId', 'column', 'health', 'maxHealth', 'recentlyEatenCounter', 'chilledTicks',
    'mowered', 'team', 'mindControlled', 'frozenTicks', 'animations', 'blinkTicks', 'wakeTicks', 'inedibleTicks',
] as const satisfies readonly (keyof PlantFields)[]

/** A plant as its save has it: every plant's fields, and its kind's own beside them (Plant.restore). */
export type SavedPlant = PlantFields & { readonly [own: string]: unknown }

/**
 * A type's own definition fields, each taken by the kinds that say so (`config`): a shooter's `shooter`, ..., and a Mod
 * kind's, named by a qualified ID of its namespace (ModField).
 */
export type PlantConfig = 'shooter' | 'fright' | 'producer' | 'fuse' | 'fire' | 'mine' | 'chomper' | 'squash' | 'kelp' | 'spikes' | 'torch' | 'graveBuster' | 'mindControl' | 'bowling' | ModField

/** Each plant's type, which its save does not keep: it is its type's again as it is restored. */
const TYPES = new WeakMap<Plant, { definition: PlantDefinition, definitions: GameplayDefinitions }>()

export interface Plant extends PlantFields {
    /** Its entity, and where it stands (World.plants). */
    id: EntityId
    position: Position
}

/**
 * A plant on the lawn, an entity of the world's `plants`: its fields are all there is to it, which its save keeps as they are
 * and its snapshot shows. Its class is its kind (the gameplay definition's `kind`, `plant` when it names none), as its
 * view's is on the client (the presentation's `view`, the same): what any plant does, which a kind that does something
 * of its own overrides (Shooter, Producer, FusePlant, PotatoMine, Chomper, GraveBuster, ...), keeping what only it has in
 * fields of its own. The plant systems ask it what only its kind knows, knowing no kind, each at its time in the tick:
 * whether it shoots or produces, what it does of its own, how it rolls; and so do the zombies and the other plants:
 * whether it can be eaten or chilled, whether it mind-controls. A field is saved as it is, so it holds plain data alone.
 */
export class Plant {
    /** The definition fields its kind takes: a type of it has them all, and none another kind takes. */
    static readonly config: readonly PlantConfig[] = []

    /** What else its kind needs of a type's definition, checked as the content loads. */
    static validate(_definition: PlantDefinition, _id: string): void {}

    /** A plant of `typeId`, whole, before it is put down (planting.createPlant) or restored (restore). */
    constructor(typeId: string, definition: PlantDefinition, definitions: GameplayDefinitions) {
        TYPES.set(this, { definition, definitions })
        this.typeId = typeId
        this.state = 'idle'
        this.seedId = typeId
        this.column = 0
        this.health = this.maxHealth = definition.maxHealth
        this.recentlyEatenCounter = 0
        this.chilledTicks = 0
    }

    /** Its type's gameplay definition. */
    protected get definition(): PlantDefinition { return TYPES.get(this)!.definition }

    /** Every type's. */
    protected get definitions(): GameplayDefinitions { return TYPES.get(this)!.definitions }

    /** Its fields from its save: every plant's, then its kind's own (restoreOwn), each kind taking those it has. */
    restore(saved: SavedPlant, name: string): void {
        const fields: readonly string[] = PLANT_FIELDS, own: Record<string, unknown> = {}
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

    /**
     * Plant::PlantInitialize, as it is put down at `tick`, before its animation starts: what its kind starts it on, and
     * its first ticks zombies cannot hurt it (STATE_LILYPAD_INVULNERABLE).
     */
    start(_random: DeterministicRng, _tick: number): void {
        const ticks = this.definition.inedibleTicks
        if (ticks) this.inedibleTicks = ticks
    }

    /** In play: what is on the lawn takes it for a plant, as it does not one in the air or mowed down (Plant::NotOnGround; lawn.plantsInPlay). */
    get inPlay(): boolean {
        return this.state === 'idle'
    }

    /**
     * Plant::MakesSun: it produces sun, its producer's item being sun (the Sunflower, the Twin Sunflower, the Sun-shroom;
     * not one that produces money).
     */
    makesSun(): boolean {
        const item = this.definition.producer?.item
        return item !== undefined && (this.definitions.items[item].kind ?? 'sun') === 'sun'
    }

    /** Asleep (Plant::mIsAsleep), doing nothing: one the board sends to sleep (sleeps), or one still waking (`wakeTicks`). */
    asleep(world: World): boolean {
        return this.wakeTicks !== undefined || this.sleeps(world)
    }

    /**
     * The board sends it to sleep: at a time of day its kind sleeps at (sleepTime), unless its kind keeps it awake
     * (keepsAwake). The original has no awake plant fall asleep; at a time turned to day (`/time`) the others do.
     */
    sleeps(world: World): boolean {
        return !this.keepsAwake() && this.sleepTime(world)
    }

    /** The level is at a time of day its kind sleeps at: a nocturnal plant at one that is not night, unless `/nosleep` keeps it awake. */
    protected sleepTime(world: World): boolean {
        const level = world.resources.get(LevelStateResource)
        return !level.noSleep && isPlantAsleep(this.definition, level.board.times[level.time])
    }

    /** Its own waking starts (Plant::mWakeUpCounter): asleep meanwhile, it wakes PLANT_WAKE_TICKS on (updateWaking). */
    startWaking(): void {
        this.wakeTicks = PLANT_WAKE_TICKS
    }

    /**
     * Plant::UpdateAbilities: its waking counts down, and as it runs out the plant wakes (Plant::SetSleeping), which is
     * heard (`plantAwoke`).
     */
    updateWaking(context: SystemContext): void {
        if (this.wakeTicks === undefined || --this.wakeTicks > 0) return
        delete this.wakeTicks
        const { world } = context
        this.setSleeping(false, world.resources.get(RandomResource))
        emitServerEvent(world.resources.get(EventQueueResource), 'plantAwoke', { entityId: this.id, typeId: this.typeId })
    }

    /** Plant::UpdateAbilities' mStateCountdown, awake: its first ticks zombies cannot hurt it run out (Plant::UpdateLilypad). */
    updateInedible(): void {
        if (this.inedibleTicks !== undefined && --this.inedibleTicks <= 0) delete this.inedibleTicks
    }

    /** Its kind keeps it awake now, whatever the board (a lit fuse burns on): none of every plant's. */
    protected keepsAwake(): boolean {
        return false
    }

    /** Plant::SetSleeping in play: it falls asleep or wakes, its animation playing so (sleepingPlantAnimation). */
    setSleeping(asleep: boolean, random: AnimationRandom): void {
        sleepingPlantAnimation(this, this.definition, asleep, random)
    }

    /** A tick it sits out, chilled or frozen (plants/chill.ts): what it counts to waits a tick (a shooter's next shot). */
    sitOut(): void {}

    /** Plant::UpdateShooter, in the plants' attacks (plants/shooter.ts): it shoots. */
    attack(_context: SystemContext): void {}

    /** Plant::UpdateProductionPlant (plants/production.ts): it produces; `stopped` while none does (the award dropped). */
    produce(_context: SystemContext, _stopped: boolean): void {}

    /** Plant::UpdateAbilities (plants/abilities.ts), awake and neither chilled nor frozen this tick: what it does of its own. */
    act(_context: SystemContext): void {}

    /** Plant::UpdateBowling (plants/rolls.ts): it rolls, also once the level is won. */
    roll(_context: SystemContext): void {}

    /** The phase of its kind its animation goes by (its definition's `animation.phases`, `blink.phases`; PLANT_KIND_PHASES), if any. */
    animationPhase(): string | undefined {
        return undefined
    }

    /**
     * Plant::DoBlink: its kind misses a blink now, besides what its animation has it miss (a clip it fires with, a phase
     * it does not blink in: stepPlantAnimation): none of every plant's.
     */
    blinkMisses(): boolean {
        return false
    }

    /** Plant::PlantInitialize, once its layers have started (startPlantAnimations), `asleep` or not. */
    animationStarted(_asleep: boolean, _random: AnimationRandom): void {}

    /** It came to a phase of its kind: its layers play that phase's clips (Plant::PlayBodyReanim as mState changes). */
    protected playPhase(phase: string, random: AnimationRandom): void {
        plantPhaseAnimation(this, this.definition, phase, random)
    }

    /**
     * Zombie::EatPlant: zombies chew it without hurting it now (a lit cherry bomb, a risen potato mine), as they do every
     * plant awake in its first ticks in play (`inedibleTicks`).
     */
    inedible(world: World): boolean {
        return this.inedibleTicks !== undefined && !this.asleep(world)
    }

    /** Zombie::UpdateZombiePolevaulter: a zombie vaulting over it is stopped by it, and comes down before it (a tall-nut). */
    blocksVault(): boolean {
        return false
    }

    /**
     * Zombie::CanTargetPlant: zombies walk over it, neither biting it nor vaulting over it (a spikeweed on land); a hostile
     * chomper passes it over as well.
     */
    troddenOn(_world: World): boolean {
        return false
    }

    /**
     * Zombie::CanTargetPlant for what drives (ATTACKTYPE_DRIVE_OVER): reaching it, a zomboni crushes its cell. Not one
     * zombies go over nor one spiky, nor an awake plant with a fuse or a squash.
     */
    drivenOver(world: World): boolean {
        return !this.troddenOn(world) && !this.spiky()
    }

    /** Plant::IsSpiky (a spikeweed): what drives neither crushes its cell for it nor crushes it with its cell (SquishAllInSquare). */
    spiky(): boolean {
        return false
    }

    /**
     * Plant::Squish: something comes down on it (squishPlant). What its kind does then, in place of being crushed, true if
     * it does: a lit cherry bomb or a risen potato mine goes off, and a squash that has found something takes no harm.
     */
    squished(_world: World, _remover: EntityRemover): boolean {
        return false
    }

    /**
     * Zombie::IsTangleKelpTarget: the zombie, or plant, it holds, if any (a tangle kelp's). A zombie bites nothing new, and
     * mowers, potato mines, chompers, squashes and the others of its kind leave it alone; a plant only those of its kind do
     * (lawn.entityHeld).
     */
    holding(): EntityId | undefined {
        return undefined
    }

    /** Plant::Die: it has been taken out of the world, however: what goes with it (what a tangle kelp holds). */
    removed(_world: World): void {}

    /** It mind-controls what eats it now (the hypno-shroom awake): its eater comes over to its side (mindControl). */
    mindControls(_world: World): boolean {
        return false
    }

    /** Kept from the cold now (its definition's `unchillable`): no chill reaches it, so no ice either (combat/cold.ts). */
    keptFromCold(): boolean {
        return this.definition.unchillable === true
    }

    /** Kept from an ice-shroom's ice now (its definition's `unfreezable`): it is only chilled (combat/cold.ts). */
    keptFromIce(): boolean {
        return this.definition.unfreezable === true
    }

    /**
     * What the client is shown of it, with what only its kind shows (snapshotOwn) at the gameplay `tick`; one mowed down
     * shows how far it is squashed instead, as it stood (not asleep, nothing counting down). Made for every plant every
     * tick, so it is built field by field, without spreads.
     */
    snapshot(world: World, tick: number): PlantSnapshot {
        const { position, mowered } = this, inPlay = this.inPlay, own = this.snapshotOwn(inPlay ? tick : undefined)
        const snapshot: PlantSnapshot = {
            entityId: this.id,
            slot: world.plants.slot(this.id)!,
            typeId: this.typeId,
            state: this.state,
            x: position.x, y: position.y, row: position.row,
            column: this.column,
            health: this.health,
            maxHealth: this.maxHealth,
        }
        if (inPlay && this.asleep(world)) snapshot.asleep = true
        if (inPlay && this.wakeTicks !== undefined) snapshot.waking = this.wakeTicks
        if (this.team !== undefined) snapshot.team = this.team
        if (this.mindControlled) snapshot.mindControlled = true
        if (this.chilledTicks) snapshot.chilledTicks = this.chilledTicks
        if (this.frozenTicks !== undefined) snapshot.frozen = true
        if (this.animations) snapshot.animations = pacedLayers(this.animations, () => plantPace(this))
        if (own) snapshot.own = own
        if (mowered) snapshot.mowered = mowered.left ? { time: mowered.squash.time, left: true } : { time: mowered.squash.time }
        return snapshot
    }

    /** What only its kind shows its view (PlantSnapshot.own), none when nothing. */
    protected snapshotOwn(_tick?: number): JsonObject | undefined {
        return undefined
    }

    /** Whether the level can run it as it was saved: none is in the air. */
    validSaved(): boolean {
        return this.state !== 'airborne'
    }
}

/** How a level's world makes its plants (PlantRegistry.factory): each of its type's kind. */
export class PlantFactory {
    constructor(private readonly make: (typeId: string) => Plant) {}

    /** A plant of `typeId`, before it is put down (planting.createPlant). */
    create(typeId: string): Plant {
        return this.make(typeId)
    }

    /** A plant as it was saved, of its kind (`name` names it in errors). */
    restore(saved: SavedPlant, name: string): Plant {
        const plant = this.make(saved.typeId)
        plant.restore(saved, name)
        return plant
    }
}

export const PlantFactoryResource = defineResource<PlantFactory>('pvz:plant-factory')
