import type { EntityId, EntityRemover, SystemContext, World } from '@/server/state/World'
import { type GameplayDefinitions, isWaterCell, type PlantDefinition } from '@/shared/content/gameplay'
import { plantInWater } from '@/shared/content/planting'
import { TANGLE_KELP_PHASES, type TangleKelpPhase } from '@/shared/content/plantKinds'
import type { JsonObject } from '@/shared/protocol'
import { nonNegativeInteger, oneOf } from '@/shared/validate'
import { heldEntities, lawnPlants, plantInPlay } from '../level/lawn'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource, RandomResource } from '../state/resources'
import { destroyZombie } from '../zombies/damage'
import { dragUnder, poolSplash } from '../zombies/swim'
import { drownPlant } from './drowning'
import { Plant, type PlantConfig } from './Plant'
import { findAbilityTarget } from './targeting'

export interface TangleKelp {
    /** Plant::mState of the kelp. */
    phase: TangleKelpPhase
    /** The ticks left of its grab. */
    phaseTicks: number
    /** Plant::mTargetZombieID: the zombie, or hostile plant, it has grabbed. */
    target?: EntityId
}

/**
 * The tangle kelp (the definition's `kelp`, Plant::UpdateTanglekelp): it grabs the first zombie in water that touches it,
 * drags it under after a while and takes it along as it goes, which it does with it however it goes (removed). Zombies go
 * over it in water, neither biting nor vaulting it (Zombie::CanTargetPlant). Not in the original, which has no hostile plants: one in
 * water it grabs as well, and that goes under (drownPlant) where a zombie starts to.
 */
export class TangleKelp extends Plant {
    static readonly config: readonly PlantConfig[] = ['kelp']

    /** One comes waiting for something to grab. */
    constructor(typeId: string, definition: PlantDefinition, definitions: GameplayDefinitions) {
        super(typeId, definition, definitions)
        this.phase = 'waiting'
        this.phaseTicks = 0
    }

    private get kelp(): NonNullable<PlantDefinition['kelp']> { return this.definition.kelp! }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { phase, phaseTicks, target, ...rest } = fields
        this.phase = oneOf(phase, TANGLE_KELP_PHASES, `${name}.phase`)
        this.phaseTicks = nonNegativeInteger(phaseTicks, `${name}.phaseTicks`)
        if (target !== undefined) this.target = nonNegativeInteger(target, `${name}.target`)
        super.restoreOwn(rest, name)
    }

    animationPhase(): string {
        return this.phase
    }

    /**
     * Zombie::CanTargetPlant: zombies go over it. Not in the original, whose kelp is in water alone: on land they eat it, as
     * they do a spikeweed in water.
     */
    troddenOn(world: World): boolean {
        return isWaterCell(world.resources.get(LevelStateResource).terrain, this.position.row, this.column)
    }

    /** Having grabbed something, no ice holds it. */
    keptFromIce(): boolean {
        return super.keptFromIce() || this.phase === 'grabbing'
    }

    holding(): EntityId | undefined {
        return this.target
    }

    /** Plant::Die: what it has grabbed goes with it, a zombie with its loot (DieWithLoot). */
    removed(world: World): void {
        if (this.target === undefined) return
        if (world.zombies.has(this.target)) destroyZombie(world, this.definitions, this.target, world)
        else this.drown(world, world)
    }

    act({ world, commands }: SystemContext): void {
        if (this.phaseTicks > 0) this.phaseTicks--
        if (this.target === undefined) {
            this.look(world)
            return
        }
        const { ticks, dragTicks, splashTicks } = this.kelp, { id, typeId, position } = this
        const zombie = world.zombies.get(this.target), gone = ticks - this.phaseTicks
        if (gone === dragTicks) {
            if (zombie) dragUnder(world, zombie, world.resources.get(RandomResource))
            else this.drown(world, commands)
        }
        if (gone === splashTicks) {
            emitServerEvent(world.resources.get(EventQueueResource), 'kelpSplashed', { entityId: id, typeId, x: position.x, y: position.y, row: position.row })
        }
        if (this.phaseTicks === 0) commands.destroyEntity(id)
    }

    /** Plant::FindTargetZombie: only what is in water (mInPool), and no plant another holds. */
    private look(world: World): void {
        const { attack, targeting, ticks } = this.kelp, definitions = this.definitions
        // Made once a hostile plant is on its row.
        let lawn: ReturnType<typeof lawnPlants> | undefined, held: ReadonlySet<EntityId> | undefined
        const found = findAbilityTarget(world, definitions, this, {
            attack, targeting, takes: zombie => zombie.sunk !== undefined,
            spares: plant => !plantInWater(definitions.plants, world.resources.get(LevelStateResource).terrain, lawn ??= lawnPlants(world), { ...plant, row: plant.position.row })
                || (held ??= heldEntities(world)).has(plant.id),
        })
        if (found === undefined) return
        this.phase = 'grabbing'
        this.phaseTicks = ticks
        this.target = found
        this.playPhase('grabbing', world.resources.get(RandomResource))
        const zombie = world.zombies.get(found), plant = zombie ? undefined : plantInPlay(world, found)!
        emitServerEvent(world.resources.get(EventQueueResource), 'kelpGrabbed', {
            entityId: this.id, typeId: this.typeId,
            ...(plant ? { plantId: found, plantTypeId: plant.typeId, x: plant.position.x, y: plant.position.y, row: plant.position.row } : { zombieId: found }),
        })
        if (zombie) poolSplash(world, zombie, Math.trunc(zombie.position.x), false)
    }

    /** The plant it has grabbed is dragged under, if it is still there. */
    private drown(world: World, remover: EntityRemover): void {
        const plant = plantInPlay(world, this.target!)
        if (plant) drownPlant(world, plant, remover, true)
    }

    protected snapshotOwn(): JsonObject {
        return { phase: this.phase, ...this.target === undefined ? {} : { target: this.target, ticks: this.kelp.ticks - this.phaseTicks } }
    }

    /** Grabbing, it has something it has grabbed. */
    validSaved(): boolean {
        return super.validSaved() && (this.phase === 'grabbing') === (this.target !== undefined)
    }
}
