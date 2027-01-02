import type { Position, SystemContext, World } from '@/server/state/World'
import { type AnimationClip, type GameplayDefinitions, overWater, ZOMBIE_CLIPS, type ZombieDefinition, zombieRowY } from '@/shared/content/gameplay'
import { type AnimationRandom, passedMark } from '@/shared/content/animation'
import type { JsonObject } from '@/shared/protocol'
import { boolean } from '@/shared/validate'
import { PLANT_WIDTH, plantTeam, teamDirection, ZOMBIE_WIDTH, zombieFacingRect, zombieTeam } from '@/shared/content/teams'
import { vaultAttack } from '@/shared/content/hitRects'
import { entityHeld } from '../level/lawn'
import type { Plant } from '../plants/Plant'
import { LevelStateResource, RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { TICKS_PER_SECOND, playZombie, stepZombie, zombieBody, zombiePace } from './animation'
import { diveSplash } from './swim'
import { type PlantFinder, Zombie, type ZombieConfig } from './Zombie'

const POLE_VAULT_STEP_TIME = 0.2

const POLE_VAULT_SOUND_TIME = 0.4

/** Zombie::UpdateZombiePolevaulter: how far through its jump a plant may stop it, and how much higher it then stands (stopVault). */
const BLOCKED = { from: 0.6, to: 0.7, up: 30 }

/** Zombie::PoolSplash's PARTICLE_PLANTING_POOL, 60 right of where a zombie stands: where its splash's droplets are as it lands in water. */
const SPLASH_DROPLETS = 60

/** The potato mine's targeting (PlantTargeting.insetKey), and how much shorter it reaches for a pole vaulter (Plant::FindTargetZombie). */
const MINE = 'pvz:mine', MINE_INSET = 40

/** The squash's targeting, and how near its back a pole vaulter holding its pole must be for it (Plant::FindSquashTarget). */
const SQUASH = 'pvz:squash', SQUASH_NEAR = 20

export interface PoleVaulter {
    /** PHASE_POLEVAULTER_PRE_VAULT: it still holds its pole, running to the first plant in its way. */
    hasPole: boolean
}

/**
 * The pole vaulter (the definition's `vault`, Zombie::UpdateZombiePolevaulter): it runs holding its pole, jumps over
 * the first plant in its way, in the air (`airborne`), and walks on without it. Holding its pole it runs at its own
 * speed, never eats, slips from a chomper's bite and is passed over by the potato mine's targeting; it lets its pole go
 * as it walks into the house. A plant that blocks vaults (Plant.blocksVault, the tall-nut) stops it in its jump.
 */
export class PoleVaulter extends Zombie {
    static readonly config: readonly ZombieConfig[] = ['vault']

    /** One comes on holding its pole. */
    constructor(typeId: string, definition: ZombieDefinition, definitions: GameplayDefinitions) {
        super(typeId, definition, definitions)
        this.hasPole = true
    }

    private get vault(): NonNullable<ZombieDefinition['vault']> { return this.definition.vault! }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { hasPole, ...rest } = fields
        this.hasPole = boolean(hasPole, `${name}.hasPole`)
        super.restoreOwn(rest, name)
    }

    protected speedRange(): { min: number, max: number } {
        return this.hasPole ? this.vault.runSpeedPerTick : super.speedRange()
    }

    setOffClip(): string {
        return this.hasPole ? ZOMBIE_CLIPS.run : super.setOffClip()
    }

    /**
     * In the air, a tick of its jump, landing it walking (StartWalkAnim(0)); holding its pole, with its head, it jumps
     * over the first plant its vault reaches, a rolling nut from much further and where it stands, neither going into
     * water nor coming out of it (HEIGHT_ZOMBIE_NORMAL). Not in the original, whose pole vaulter never goes into water:
     * in it, it jumps as the dolphin rider does (UpdateZombieDolphinRider), splashing where it comes down in it as the
     * dolphin does (diveSplash), and heard leaving it as it vaults (updateVault).
     */
    act(context: SystemContext, plants: PlantFinder): boolean {
        const { world } = context, random = world.resources.get(RandomResource), { position } = this
        // Zombie::UpdateZombiePosition: stopped by a plant in its jump, it comes down a pixel a tick.
        const ground = zombieRowY(world.resources.get(LevelStateResource).board, position.row)
        if (position.y < ground) position.y = Math.min(position.y + 1, ground)
        if (this.state === 'airborne') {
            if (this.blocked(world, plants) || this.updateVault(context)) this.walkAgain(random)
            return true
        }
        if (!this.hasPole || !this.hasHead || this.state !== 'walking' || this.poolHeight !== undefined) return false
        const team = zombieTeam(this), attack = this.attackRect()
        const target = plants(zombieFacingRect(attack, team), zombieFacingRect(this.vault.bowlingAttack ?? attack, team))
        // Zombie::UpdateZombieDolphinRider: nor does one a plant holds jump.
        if (!target || entityHeld(world, this.id)) return false
        this.startVault(target.plant.position, random, target.rolling)
        return true
    }

    /** CheckIfPreyCaught: running with its pole, it never stops to eat. */
    eats(): boolean {
        return !this.hasPole && super.eats()
    }

    /** Its vault's attack rect as it is now (vaultAttack): what it vaults with, then what it eats with once down. */
    attackRect(): ZombieDefinition['attack'] {
        return vaultAttack(this.vault, this.state, this.hasPole)
    }

    /** Zombie::WalkIntoHouse: one that comes to the house still holding its pole lets it go (PHASE_POLEVAULTER_POST_VAULT). */
    intoHouse(random: AnimationRandom): void {
        if (!this.hasPole) return
        this.hasPole = false
        this.walkAgain(random)
    }

    /**
     * Plant::UpdateChomper's doMiss: a chomper's bite misses it while it holds its pole, unless it stands frozen
     * (IsImmobilizied). In the air no bite finds it at all (`airborne`).
     */
    dodgesBite(): boolean {
        return this.hasPole && this.frozenTicks === undefined
    }

    /**
     * Plant::FindTargetZombie: a potato mine passes it over while it holds its pole. Plant::FindSquashTarget: so does a
     * squash, until it is within SQUASH_NEAR of the squash's back, or past it.
     */
    evades(key: string, plant: Plant): boolean {
        if (!this.hasPole) return false
        if (key !== SQUASH) return key === MINE
        const body = zombieFacingRect(this.definition.body, zombieTeam(this)), left = Math.trunc(this.position.x) + body.x, x = Math.trunc(plant.position.x)
        return teamDirection(plantTeam(plant)) > 0 ? left >= x + SQUASH_NEAR : left + body.width <= x + PLANT_WIDTH - SQUASH_NEAR
    }

    targetingInset(key: string): number {
        return key === MINE ? MINE_INSET : 0
    }

    /** Its pole: PoleVaulterView lands it on its walk at once. */
    protected snapshotOwn(): JsonObject {
        return { hasPole: this.hasPole }
    }

    /** In the air only in its jump, without its pole. */
    validSaved(body: AnimationClip): boolean {
        return this.state === 'airborne' ? !this.hasPole : super.validSaved(body)
    }

    private startVault(plantPosition: Position, random: AnimationRandom, inPlace: boolean): void {
        this.state = 'airborne'
        const jump = playZombie(this, this.definition.animation, ZOMBIE_CLIPS.jump, random)
        this.hasPole = false
        // Zombie::UpdateZombiePolevaulter spreads the jump over the animation; the landing adds the rest. The jump ends 80
        // past the plant's left edge (mX - aPlant->mX - 80); a zombie facing right mirrors that across both widths. One
        // put down on the plant's own cell does not jump back (the original's zombies never stand there). Over a
        // rolling nut it jumps where it stands.
        const durationTicks = this.definition.animation.clips[ZOMBIE_CLIPS.jump].frames / jump.rate * TICKS_PER_SECOND
        const x = Math.trunc(this.position.x)
        const distance = teamDirection(zombieTeam(this)) < 0 ? x - plantPosition.x - 80
            : plantPosition.x - x - (ZOMBIE_WIDTH - PLANT_WIDTH) - 80
        this.speedPerTick = inPlace ? 0 : Math.max(0, distance) / durationTicks
    }

    /**
     * Zombie::UpdateZombiePolevaulter: between BLOCKED.from and BLOCKED.to of its jump, the first plant its attack in the
     * air meets stops it if it blocks vaults, down before it (stopVault). Not in the original, which never goes into water:
     * in it, as the dolphin rider is stopped (UpdateZombieDolphinRider).
     */
    private blocked(world: World, plants: PlantFinder): boolean {
        const part = zombieBody(this).time / this.definition.animation.clips[ZOMBIE_CLIPS.jump].frames
        if (part <= BLOCKED.from || part > BLOCKED.to) return false
        const plant = plants(zombieFacingRect(this.attackRect(), zombieTeam(this)))?.plant
        if (!plant?.blocksVault()) return false
        stopVault(world, this, plant, 0)
        return true
    }

    /** A tick of its jump, true once it has landed (PHASE_POLEVAULTER_POST_VAULT), walking again. */
    private updateVault({ world }: SystemContext): boolean {
        const position = this.position, pace = zombiePace(this)
        const jump = zombieBody(this), clip = this.definition.animation.clips[ZOMBIE_CLIPS.jump], previous = jump.time
        stepZombie(this, this.definition.animation, world.resources.get(RandomResource))
        // A zombie facing right vaults right.
        const direction = teamDirection(zombieTeam(this))
        position.x += direction * this.speedPerTick * pace
        const inWater = this.sunk !== undefined, { water, landingOffset } = this.vault
        // In water no grass is stepped on.
        if (!inWater && passedMark(clip, previous, jump.time, POLE_VAULT_STEP_TIME)) this.vaultSound(world, 'grassstep')
        if (passedMark(clip, previous, jump.time, POLE_VAULT_SOUND_TIME)) this.vaultSound(world, 'polevault')
        if (inWater && water) {
            if (passedMark(clip, previous, jump.time, water.leaves)) this.vaultSound(world, 'water')
            // It splashes where it lands, if that is water too, its droplets where a zombie's splash has them (PARTICLE_PLANTING_POOL).
            const x = Math.trunc(position.x) + direction * landingOffset, { board, terrain } = world.resources.get(LevelStateResource)
            if (passedMark(clip, previous, jump.time, water.lands) && overWater(board, terrain, position.row, x)) diveSplash(world, this, x, SPLASH_DROPLETS)
        }
        if (jump.time < clip.frames) return false
        position.x += direction * landingOffset
        this.state = 'walking'
        return true
    }

    private vaultSound(world: World, sound: 'grassstep' | 'polevault' | 'water'): void {
        emitServerEvent(world.resources.get(EventQueueResource), 'zombieVaultSound', { entityId: this.id, sound })
    }
}

/**
 * Zombie::UpdateZombiePolevaulter and UpdateZombieDolphinRider: a plant that blocks vaults (Plant.blocksVault, the tall-nut)
 * stops `zombie` in its jump: at once down `back` px right of the plant's corner (mirrored across both widths for one facing
 * right), BLOCKED.up higher, walking, `zombieVaultBlocked` telling where. In water only its body is so much higher than its
 * depth (Zombie.poolDepth), and goes back down to it as one going in does (updatePool).
 */
export function stopVault(world: World, zombie: Zombie, plant: Plant, back: number): void {
    const team = zombieTeam(zombie), { position } = zombie, { x, y } = plant.position
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieVaultBlocked', { entityId: zombie.id, typeId: zombie.typeId, x, y, row: position.row,
        ...(team === 'plants' ? { team } : {}) })
    position.x = teamDirection(team) < 0 ? x + back : x + PLANT_WIDTH - ZOMBIE_WIDTH - back
    zombie.state = 'walking'
    if (zombie.sunk === undefined) position.y -= BLOCKED.up
    else {
        zombie.sunk = zombie.poolDepth() - BLOCKED.up
        zombie.poolHeight = 'in'
    }
}
