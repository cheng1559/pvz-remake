import type { CommandBuffer, EntityId, SystemContext, World } from '@/server/state/World'
import { animateCurve } from '@/shared/content/animation'
import { cellPosition, type GameplayDefinitions, pixelColumn, type PlantDefinition, type Rect, waterAt } from '@/shared/content/gameplay'
import { SQUASH_PHASES, type SquashPhase } from '@/shared/content/plantKinds'
import { PLANT_WIDTH, plantTeam, teamDirection, zombieTeam } from '@/shared/content/teams'
import type { JsonObject } from '@/shared/protocol'
import { finite, nonNegativeInteger, oneOf } from '@/shared/validate'
import { rectOverlap } from '../combat/collision'
import { hostilePlants, plantRect, topStacked, zombieRect } from '../combat/targets'
import { heldEntities } from '../level/lawn'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource, RandomResource } from '../state/resources'
import { damageZombie, isTargetableZombie } from '../zombies/damage'
import type { Zombie } from '../zombies/Zombie'
import { squishPlant } from './damage'
import { Plant, type PlantConfig } from './Plant'

/** Plant::UpdateSquash: how far over where it comes down it leaps, and how much lower than its cell it comes down. */
const LEAP = { height: 120, down: 8 }

/** Zombie::ZombieTargetLeadX's ticks ahead as it leaps, and the part of its speed a chilled zombie goes at (CHILLED_SPEED_FACTOR). */
const LEAD = { ticks: 30, chilled: 0.4 }

/** The phases of its leap, in which it is in the air (Plant::NotOnGround). */
const LEAPING: readonly SquashPhase[] = ['rising', 'falling', 'landed']

export interface Squash {
    /** Plant::mState of the squash. */
    phase: SquashPhase
    /** The ticks left of its phase. */
    phaseTicks: number
    /** Plant::mTargetZombieID: what it goes for once it has found something, which it keeps to as it looks again. */
    target?: EntityId
    /** Plant::mTargetX: where its corner comes down, once it has found something, in whole pixels. */
    targetX?: number
}

/** What a squash may go for: a zombie, or a hostile plant. */
interface Prey { id: EntityId, rect: { x: number, width: number }, zombie?: Zombie }

/**
 * The squash (the definition's `squash`, Plant::UpdateSquash): it looks the way of the first hostile thing in its reach
 * (`look-back`, `look-ahead`), crouches and leaps on where that will be, crushing all it comes down on, and is gone: at
 * once in water, on the ground after lying there a while. From its leap on it is in the air (`airborne`): nothing takes
 * it for a plant any more, and its cell is free.
 */
export class Squash extends Plant {
    static readonly config: readonly PlantConfig[] = ['squash']

    /** One comes waiting for something to come near. */
    constructor(typeId: string, definition: PlantDefinition, definitions: GameplayDefinitions) {
        super(typeId, definition, definitions)
        this.phase = 'waiting'
        this.phaseTicks = 0
    }

    private get squash(): NonNullable<PlantDefinition['squash']> { return this.definition.squash! }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { phase, phaseTicks, target, targetX, ...rest } = fields
        this.phase = oneOf(phase, SQUASH_PHASES, `${name}.phase`)
        this.phaseTicks = nonNegativeInteger(phaseTicks, `${name}.phaseTicks`)
        if (target !== undefined) this.target = nonNegativeInteger(target, `${name}.target`)
        if (targetX !== undefined) this.targetX = finite(targetX, `${name}.targetX`)
        super.restoreOwn(rest, name)
    }

    animationPhase(): string {
        return this.phase
    }

    /** Plant::DoBlink: none in the air. */
    blinkMisses(): boolean {
        return this.state === 'airborne'
    }

    /** Having found something, zombies chew it without hurting it. */
    inedible(world: World): boolean {
        return super.inedible(world) || this.phase !== 'waiting'
    }

    /** Having found something, no ice holds it. */
    keptFromIce(): boolean {
        return super.keptFromIce() || this.phase !== 'waiting'
    }

    /** Zombie::CanTargetPlant: nothing drives over it. */
    drivenOver(): boolean {
        return false
    }

    /** Plant::Squish: having found something, it is not squished. */
    squished(): boolean {
        return this.phase !== 'waiting'
    }

    act({ world, commands }: SystemContext): void {
        if (this.phaseTicks > 0) this.phaseTicks--
        const { lookTicks, crouchTicks, riseTicks, hoverTicks, fallTicks, hitTicks, restTicks } = this.squash
        const { position, typeId, id } = this, { board, terrain } = world.resources.get(LevelStateResource)
        const next = (phase: SquashPhase, ticks: number) => {
            this.phase = phase
            this.phaseTicks = ticks
            this.playPhase(phase, world.resources.get(RandomResource))
        }
        switch (this.phase) {
            case 'waiting': {
                const prey = this.findPrey(world)
                if (!prey) break
                this.target = prey.id
                this.targetX = this.aim(world, prey, 0)
                next(teamDirection(plantTeam(this)) * (this.targetX - position.x) < 0 ? 'look-back' : 'look-ahead', lookTicks)
                emitServerEvent(world.resources.get(EventQueueResource), 'squashLooked', { entityId: id, typeId })
                break
            }
            case 'look-back':
            case 'look-ahead':
                if (this.phaseTicks === 0) next('crouching', crouchTicks)
                break
            case 'crouching': {
                if (this.phaseTicks > 0) break
                // With nothing in its reach any more, it leaps where it looked.
                const prey = this.findPrey(world)
                if (prey) this.targetX = this.aim(world, prey, LEAD.ticks)
                next('rising', riseTicks)
                this.state = 'airborne'
                break
            }
            case 'rising': {
                // Up over where it comes down, it stays there for the last of its rise.
                const from = cellPosition(board, position.row, this.column), over = this.landingY(world) - LEAP.height
                position.x = animateCurve(riseTicks, hoverTicks, this.phaseTicks, from.x, this.targetX!, 'ease-in-out')
                position.y = animateCurve(riseTicks, hoverTicks, this.phaseTicks, from.y, over, 'ease-in-out')
                if (this.phaseTicks === 0) next('falling', fallTicks)
                break
            }
            case 'falling': {
                const down = this.landingY(world)
                position.y = animateCurve(fallTicks, 0, this.phaseTicks, down - LEAP.height, down)
                if (this.phaseTicks === fallTicks - hitTicks) this.strike(world, commands)
                if (this.phaseTicks > 0) break
                // Differs from the original, which goes by the cell its corner is over, the last column's past it: the
                // water is where its middle comes down.
                const water = waterAt(board, terrain, position.row, position.x + PLANT_WIDTH / 2)
                emitServerEvent(world.resources.get(EventQueueResource), 'squashLanded', {
                    entityId: id, typeId, x: position.x, y: position.y, row: position.row, ...(water ? { water } : {}),
                })
                if (water) commands.destroyEntity(id)
                else next('landed', restTicks)
                break
            }
            case 'landed':
                if (this.phaseTicks === 0) commands.destroyEntity(id)
                break
        }
    }

    /** How low its corner comes down: LEAP.down below the cell its corner is over (Board::PixelToGridXKeepOnBoard). */
    private landingY(world: World): number {
        const { board } = world.resources.get(LevelStateResource)
        return cellPosition(board, this.position.row, Math.max(0, pixelColumn(board, this.targetX!))).y + LEAP.down
    }

    /**
     * Plant::FindSquashTarget: what it went for already, while it is still in reach; or the nearest hostile zombie with its
     * head that no plant holds (entityHeld), or hostile plant, on its row: within `reach` of its attack rect, further for a zombie eating, and behind it
     * no further than its type lets it (ZombieDefinition.squash). Of plants stacked on one cell it takes the top one.
     */
    private findPrey(world: World): Prey | undefined {
        const { attack, reach, targeting } = this.squash, definitions = this.definitions
        const team = plantTeam(this), forward = teamDirection(team) > 0, { row } = this.position, key = targeting.insetKey
        const held = heldEntities(world)
        let nearest: Prey | undefined, least = Infinity
        /** Whether it can go for it and did already. */
        const consider = (prey: Prey, own: Rect, within: number, behind: number): boolean => {
            const { rect } = prey, range = -rectOverlap(own, rect)
            if (range > within || (forward ? rect.x + rect.width < own.x - behind : rect.x > own.x + own.width + behind)) return false
            if (range < least) {
                nearest = prey
                least = range
            }
            return prey.id === this.target
        }
        const own = plantRect(definitions, this, attack)
        for (const zombie of world.zombies) {
            if (zombie.position.row !== row || !zombie.hasHead || !isTargetableZombie(zombie, team, targeting.submerged) || held.has(zombie.id)) continue
            if (key !== undefined && zombie.evades(key, this)) continue
            const inset = key === undefined ? 0 : zombie.targetingInset(key)
            const from = inset ? plantRect(definitions, this, { ...attack, x: attack.x + inset, width: attack.width - inset }) : own
            const prey: Prey = { id: zombie.id, rect: zombieRect(world, definitions, zombie), zombie }
            const within = reach + (zombie.state === 'eating' ? targeting.eatingExtraRange : 0)
            if (consider(prey, from, within, definitions.zombies[zombie.typeId].squash?.behind ?? 0)) return prey
        }
        const plants = hostilePlants(world, definitions, team, row)
        for (const { plant, rect } of plants) {
            const prey: Prey = { id: plant.id, rect }
            if (consider(prey, own, reach + (targeting.plantReach ?? 0), 0)) return prey
        }
        const met = plants.find(({ plant }) => plant.id === nearest?.id)
        if (!met) return nearest
        const { plant, rect } = topStacked(definitions.plants, plants, met)
        return { id: plant.id, rect }
    }

    /** Zombie::ZombieTargetLeadX, for its corner: where the middle of what it goes for will be `ticks` on, a zombie that walks. */
    private aim(world: World, { rect, zombie }: Prey, ticks: number): number {
        const walks = zombie && zombie.state !== 'eating' && zombie.frozenTicks === undefined && zombie.walks(world)
        const speed = walks ? teamDirection(zombieTeam(zombie)) * zombie.speedPerTick * (zombie.chilledTicks > 0 ? LEAD.chilled : 1) : 0
        return Math.trunc(rect.x + Math.trunc(rect.width / 2) + speed * ticks) - PLANT_WIDTH / 2
    }

    /**
     * Plant::DoSquashDamage: every hostile zombie under it takes its damage, on a shield and behind it, leaving no body
     * (DAMAGE_HITS_SHIELD_AND_BODY, DAMAGE_DOESNT_LEAVE_BODY), one whose type says so from a little further
     * (ZombieDefinition.squash). Not the original's: the hostile plants under it are squished.
     */
    private strike(world: World, commands: CommandBuffer): void {
        const { attack, damage } = this.squash, definitions = this.definitions, team = plantTeam(this), { row } = this.position
        const own = plantRect(definitions, this, attack)
        const zombies = [...world.zombies].filter(zombie => zombie.position.row === row && isTargetableZombie(zombie, team, this.squash.targeting.submerged)
            && rectOverlap(own, zombieRect(world, definitions, zombie)) > -(definitions.zombies[zombie.typeId].squash?.margin ?? 0))
        const plants = hostilePlants(world, definitions, team, row).filter(({ rect }) => rectOverlap(own, rect) > 0)
        for (const { id } of zombies) damageZombie(world, definitions, id, damage, { hitsShieldAndBody: true, leaveBody: false }, commands)
        for (const { plant } of plants) squishPlant(world, definitions, plant, commands)
    }

    protected snapshotOwn(): JsonObject {
        return { phase: this.phase }
    }

    /** In the air in its leap alone, with somewhere to come down once it has found something. */
    validSaved(): boolean {
        const leaping = LEAPING.includes(this.phase)
        return (this.state === 'airborne') === leaping && (this.phase === 'waiting') === (this.targetX === undefined)
    }
}
