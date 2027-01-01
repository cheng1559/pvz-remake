import type { EntityRemover, SystemContext, World } from '@/server/state/World'
import { type AnimationClip, sideX, ZOMBONI_CLIPS, type ZombieDefinition } from '@/shared/content/gameplay'
import type { BoardDefinition } from '@/shared/content/gameplayTypes'
import type { AnimationRandom } from '@/shared/content/animation'
import { zomboniSpeed } from '@/shared/content/zombieAnimation'
import { boolean, nonNegativeInteger } from '@/shared/validate'
import { isHostile, plantTeam, type Team, teamDirection, ZOMBIE_WIDTH, zombieFacingRect, zombieTeam } from '@/shared/content/teams'
import { LevelStateResource, RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { layIce } from '../level/iceTrails'
import { plantsInPlay } from '../level/lawn'
import { zombieTargets } from '../combat/targets'
import { squishPlant } from '../plants/damage'
import { playZombie, zombieBody } from './animation'
import { damageZombie, destroyZombie, type ZombieHit } from './damage'
import { type PlantFinder, Zombie, type ZombieConfig } from './Zombie'

/** Not in the original, whose zomboni never goes into water: how much nearer its back than a zombie's its splash is. */
const SPLASH_BACK = 20

export interface Zomboni {
    /** Not in the original: it has a zombie it runs down, as its last bite tick found (runDown), and goes slower (glide). */
    runningDown: boolean
    /**
     * Not in the original: the ticks left before it is heard chewing the zombie it runs down again (runDown); none while
     * it has none, so that it is heard as it first bites the next.
     */
    chewCountdown: number
}

/**
 * The zomboni (Zombie::UpdateZamboni): it drives on at a speed that goes by where it is, slower nearer the house, bites
 * nothing and crushes the cell of what it drives over (CheckSquish, squishPlant), leaving its row iced behind it
 * (layIce). No part of it drops; low on health it runs down of itself, and at the end of it it blows up, gone with its
 * loot (ZamboniDeath), as it does under a mower. Spikes pop its tires: it stops, and blows up a while on.
 *
 * Not in the original, whose zomboni is the zombies' and never in water: one of the plants' side is the mirror image, its
 * ice its side's own; it goes into water and comes out of it about its middle (its `poolProbe`, zombieOverWater), with
 * its splash nearer its back (splashShift), and in water it lays no ice. It runs a hostile zombie down as a zombie
 * bites another, slower while it does (runDown).
 */
export class Zomboni extends Zombie {
    static readonly config: readonly ZombieConfig[] = ['zomboni']

    /** Its drive is checked with the rest of its clips (parseGameplay); its two ways with its tires popped are held. */
    static validate(definition: ZombieDefinition, id: string): void {
        for (const name of Object.values(ZOMBONI_CLIPS)) {
            const clip = definition.animation.clips[name]
            if (!clip?.fps || !clip.hold) throw new Error(`zombies.${id}.animation.clips.${name} must be a clip that is held and has fps`)
        }
    }

    constructor(...args: ConstructorParameters<typeof Zombie>) {
        super(...args)
        this.runningDown = false
        this.chewCountdown = 0
    }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { runningDown, chewCountdown, ...rest } = fields
        this.runningDown = boolean(runningDown, `${name}.runningDown`)
        this.chewCountdown = nonNegativeInteger(chewCountdown, `${name}.chewCountdown`)
        super.restoreOwn(rest, name)
    }

    private get zomboni(): NonNullable<ZombieDefinition['zomboni']> { return this.definition.zomboni! }

    /** Its corner as a side going left has it (sideX): its own for the zombies', the mirror image for the plants'. */
    private ownX(board: BoardDefinition, team: Team): number {
        return team === 'zombies' ? this.position.x : sideX(board, this.position.x + ZOMBIE_WIDTH, team)
    }

    /** Zombie::CheckIfPreyCaught: it bites nothing. */
    eats(): boolean {
        return false
    }

    /**
     * Zombie::UpdateZombieWalking: it goes at its own speed (mVelX), whatever its clip. Not in the original: running a
     * zombie down, at `runDown.speedScale` of it, slowing and speeding up at once.
     */
    glide(): number {
        return this.runningDown ? this.speedPerTick * this.zomboni.runDown.speedScale : this.speedPerTick
    }

    /** Into the water or out of it, it drives on as it was: its speed is not picked again. */
    walkAgainAtWater(_random: AnimationRandom): void {}

    /** Zombie::PoolSplash: its splash is SPLASH_BACK nearer its back, about its middle at the water's line. */
    splashShift(): { x: number, y: number } {
        return { x: -SPLASH_BACK * teamDirection(zombieTeam(this)), y: 0 }
    }

    /** Zombie::UpdatePlaying: low on health it runs down of itself. */
    failing(): boolean {
        return this.health < this.zomboni.failingHealth
    }

    popsOnSpikes(): boolean {
        return true
    }

    /**
     * Zombie::UpdateZamboni, and CheckSquish from where it stood as the tick began: its speed, its ice, what it crushes;
     * and the zombie it runs down.
     */
    act(context: SystemContext, plants: PlantFinder): boolean {
        const { world, commands } = context, level = world.resources.get(LevelStateResource), team = zombieTeam(this)
        const { speed } = this.zomboni, x = this.ownX(level.board, team)
        if (x > speed.untilX) this.speedPerTick = zomboniSpeed(speed, x)
        // Not in the original, whose zomboni never goes into water: in it, it leaves no ice.
        if (this.sunk === undefined) layIce(world, this.position.row, team, x, this.zomboni.ice)
        this.crush(world, commands, team, plants)
        this.runDown(context, team)
        return false
    }

    /**
     * Zombie::CheckSquish (ATTACKTYPE_DRIVE_OVER): the first hostile plant its attack rect is over by 20 that it drives
     * over (`plants`, Plant.drivenOver), none in water from the land (CanTargetPlant); with it, all of its side on its
     * cell but the spiky (SquishAllInSquare, Plant.spiky).
     */
    private crush(world: World, remover: EntityRemover, team: Team, plants: PlantFinder): void {
        const crushed = plants(zombieFacingRect(this.definition.attack, team), undefined, true)?.plant
        if (!crushed) return
        const { row } = this.position, { column } = crushed
        for (const other of plantsInPlay(world)) {
            if (other.position.row === row && other.column === column && isHostile(plantTeam(other), team) && !other.spiky()) {
                squishPlant(world, this.definitions, other, remover)
            }
        }
    }

    /**
     * Not in the original, whose zomboni meets no zombie of another side: it runs them down as a zombie bites another
     * (Zombie::EatZombie), on every `bite.cadenceTicks`-th tick of its age, by its `bite.damage`, through their shields and
     * with no flash, every one FindZombieTarget would take from where it stood as the tick began, all at once
     * (zombieTargets). It drives on, heard chewing as it first bites one and again at its first bite `chewTicks` ticks on
     * while it has any (zombieChewedZombie, chewCountdown), with no gulp as one is gone; with none, it is heard as it
     * first bites the next. From the bite tick that finds one to the first that finds none it goes slower (runningDown,
     * glide).
     */
    private runDown({ world, commands }: SystemContext, team: Team): void {
        if (this.chewCountdown > 0) this.chewCountdown--
        const { bite, attack } = this.definition
        if (this.age % bite.cadenceTicks !== 0) return
        const prey = zombieTargets(world, this.definitions, this, Math.trunc(this.position.x), zombieFacingRect(attack, team))
        this.runningDown = prey.length > 0
        if (!this.runningDown) {
            this.chewCountdown = 0
            return
        }
        if (this.chewCountdown === 0) {
            emitServerEvent(world.resources.get(EventQueueResource), 'zombieChewedZombie', { zombieId: this.id, targetId: prey[0] })
            this.chewCountdown = this.zomboni.runDown.chewTicks
        }
        for (const entity of prey) damageZombie(world, this.definitions, entity, bite.damage, { flash: false, bypassShield: true }, commands)
    }

    /**
     * Zombie::TakeBodyDamage: no part of it drops. Spikes pop its tires (ZamboniDeath with DAMAGE_SPIKE), whatever
     * health it has left; with none left it blows up.
     */
    bodyHit(world: World, hit: ZombieHit, remover: EntityRemover): boolean {
        if (hit.spike) this.pop(world)
        else if (this.health === 0) this.explode(world, remover)
        return true
    }

    /** Its tires popped: it stops where it is, dying, and blows up `popped.ticks` on (deathOver). */
    private pop(world: World): void {
        const random = world.resources.get(RandomResource), { popped } = this.zomboni
        // Rand(4) == 0 && mPosX < 600: the roll is taken wherever it is.
        const high = random.integer(0, popped.highOneIn - 1) === 0 && this.ownX(world.resources.get(LevelStateResource).board, zombieTeam(this)) < popped.highWithinX
        this.state = 'dying'
        playZombie(this, this.definition.animation, high ? ZOMBONI_CLIPS.poppedHigh : ZOMBONI_CLIPS.popped, random)
        this.deathTicksRemaining = popped.ticks
        this.burst(world, 'zomboniPopped', high)
    }

    /** ZamboniDeath: it blows up and is gone, with its loot (DieWithLoot); `high`, as after its other way with popped tires. */
    private explode(world: World, remover: EntityRemover, high = false): void {
        this.health = 0
        this.burst(world, 'zomboniExploded', high)
        destroyZombie(world, this.definitions, this.id, remover)
    }

    /** Its popped tire or its blowing up, where it is, for the client to show: `high` after its other way with popped tires. */
    private burst(world: World, type: 'zomboniPopped' | 'zomboniExploded', high: boolean): void {
        const { position } = this
        emitServerEvent(world.resources.get(EventQueueResource), type, {
            entityId: this.id, typeId: this.typeId, x: position.x, y: position.y, row: position.row, ...(high ? { high: true } : {}),
            ...(zombieTeam(this) === 'plants' ? { team: 'plants' } : {}),
        })
    }

    /** Zombie::UpdateDeath: its time with popped tires over, it blows up. */
    deathOver(world: World, remover: EntityRemover): void {
        this.explode(world, remover, zombieBody(this).clip === ZOMBONI_CLIPS.poppedHigh)
    }

    /** Run down to nothing, it blows up. */
    dieOwnWay(world: World, remover: EntityRemover): boolean {
        this.explode(world, remover)
        return true
    }

    /** Zombie::MowDown: it blows up under the mower. */
    mowedOwnWay(world: World, remover: EntityRemover): boolean {
        this.explode(world, remover)
        return true
    }

    /** It drives on its `walk`, and dies only with its tires popped. */
    validSaved(body: AnimationClip): boolean {
        const { clips } = this.definition.animation
        return this.state === 'walking' ? !body.ground : this.state === 'dying' && Object.values(ZOMBONI_CLIPS).some(name => body === clips[name])
    }
}
