import type { EntityRemover, World } from '@/server/state/World'
import { type GameplayDefinitions, POOL_CLEANER_SUCK_TICKS } from '@/shared/content/gameplay'
import { projectileTeam } from '@/shared/content/teams'
import { POOL_HEIGHTS } from '@/shared/content/zombieStates'
import type { JsonObject } from '@/shared/protocol'
import { finite, oneOf, positiveInteger } from '@/shared/validate'
import type { Plant } from '../plants/Plant'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { destroyZombie } from '../zombies/damage'
import type { Zombie } from '../zombies/Zombie'
import { CHOMP_ACTIVE_TICKS, MowingProjectile } from './MowingProjectile'

/** LawnMower::UpdatePool: how far down it goes as it goes into water and comes out, and how far a tick. */
const DEPTH = 28
const SINK_SPEED = 2

/** How a pool cleaner is in water (MowerHeight): going in, in it, coming out of it. */
const WATER_HEIGHTS = [...POOL_HEIGHTS, 'swimming'] as const

export interface PoolCleaner {
    /** LawnMower::mMowerHeight in water, and how far down it is while it goes in or comes out (-mAltitude). Neither on land. */
    waterHeight?: typeof WATER_HEIGHTS[number]
    sunk?: number
    /** The ticks left of its suck, while it sucks something up. */
    suckTicks?: number
}

/**
 * A pool cleaner running (LAWNMOWER_POOL, the definition's kind `poolcleaner`): a mower that goes through water
 * (LawnMower::UpdatePool) and sucks up what it meets, on land too.
 */
export class PoolCleaner extends MowingProjectile {
    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { waterHeight, sunk, suckTicks, ...rest } = fields
        if (waterHeight !== undefined) this.waterHeight = oneOf(waterHeight, WATER_HEIGHTS, `${name}.waterHeight`)
        if (sunk !== undefined) this.sunk = finite(sunk, `${name}.sunk`)
        if (suckTicks !== undefined) this.suckTicks = positiveInteger(suckTicks, `${name}.suckTicks`)
        super.restoreOwn(rest, name)
    }

    /**
     * Moved on for this tick along its row, it goes into water, down 28 over 14 ticks, and comes up out of it as far: where
     * 14 and 100 from its corner are both over water, as the original's is from x 26 to 660 in a pool row. In or out, it
     * splashes.
     */
    ride(world: World, _remover: EntityRemover): void {
        if (this.suckTicks !== undefined && --this.suckTicks <= 0) delete this.suckTicks
        if (!this.ridesRow(world)) return
        const water = this.overWater(world, 14, 100)
        if (this.waterHeight === undefined) {
            if (!water) return
            this.waterHeight = 'in'
            this.sunk = 0
            this.splash(world, true)
        } else if (this.waterHeight === 'in') {
            this.sunk! += SINK_SPEED
            if (this.sunk! < DEPTH) return
            this.waterHeight = 'swimming'
            delete this.sunk
        } else if (this.waterHeight === 'swimming') {
            if (water) return
            this.waterHeight = 'out'
            this.sunk = DEPTH
            this.splash(world, false)
        } else {
            this.sunk! -= SINK_SPEED
            if (this.sunk! > 0) return
            delete this.waterHeight
            delete this.sunk
        }
    }

    private splash(world: World, into: boolean): void {
        const { id, typeId, position } = this
        emitServerEvent(world.resources.get(EventQueueResource), 'mowerSplashed', {
            entityId: id, typeId, x: position.x, y: position.y, row: position.row, into, ...(projectileTeam(this) === 'zombies' ? { team: 'zombies' } : {}),
        })
    }

    /** LawnMower::MowZombie: it is gone with its loot (DieWithLoot), whatever it is doing, and nothing of it drops. */
    protected mowZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
        this.suck(world)
        destroyZombie(world, definitions, zombie.id, world)
    }

    /** Not the original's, whose mowers meet no plant: sucked up with what else of its side stands on its cell. */
    protected mowPlant(world: World, definitions: GameplayDefinitions, plant: Plant): void {
        this.suck(world)
        this.takeStack(world, definitions, plant)
    }

    private suck(world: World): void {
        this.chompCounter = CHOMP_ACTIVE_TICKS
        this.suckTicks = POOL_CLEANER_SUCK_TICKS
        emitServerEvent(world.resources.get(EventQueueResource), 'mowerSucked', { entityId: this.id, typeId: this.typeId })
    }

    protected snapshotOwn(): JsonObject | undefined {
        const { waterHeight, sunk, suckTicks } = this
        if (waterHeight === undefined && suckTicks === undefined) return undefined
        return { ...(waterHeight === undefined ? {} : { waterHeight }), ...(sunk === undefined ? {} : { sunk }), ...(suckTicks === undefined ? {} : { suckTicks }) }
    }
}
