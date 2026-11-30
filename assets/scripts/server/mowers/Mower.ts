import type { EntityId, Position, World } from '@/server/state/World'
import { animateCurveFloat } from '@/shared/content/animation'
import { type GameplayDefinitions, MOWER_READY_X } from '@/shared/content/gameplay'
import type { MowerSnapshot } from '@/shared/protocol'
import { nonEmptyString } from '@/shared/validate'
import { STRAIGHT } from '../projectiles/motions'
import type { MowingProjectile } from '../projectiles/MowingProjectile'
import { launchProjectile } from '../projectiles/Projectile'
import type { Zombie } from '../zombies/Zombie'
import { WaveResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'

/** What a row's mower is: the fields its save has. */
export interface MowerFields {
    /** The projectile it sets off as, which also draws it, of a kind that mows: its row's (rowMower), or `/mower`'s. */
    typeId: string
    /** LawnMower::mRollingInCounter: the ticks it has rolled in, while it does (MOWER_ROLLING_IN): it sets off only after. */
    rolling?: number
}

/** LawnMower::Update's MOWER_ROLLING_IN: a mower rolls in from here over 100 ticks, to where it waits. */
const ROLL = { from: -160, ticks: 100 } as const

/** Where a mower is that has rolled in for `ticks`. */
export function rollingX(ticks: number): number {
    return animateCurveFloat(0, ROLL.ticks, ticks, ROLL.from, MOWER_READY_X, 'ease-in-out')
}

export interface Mower extends MowerFields {
    /** Its entity, and where it waits (World.mowers). */
    id: EntityId
    position: Position
}

/**
 * A row's lawn mower (the original's LawnMower, MOWER_READY), an entity of the world's `mowers`: from the level's start it
 * waits at its row's house end (MOWER_READY_X) until a zombie reaches it, or the level is won and it turns into gold
 * (updateMowerCoins). Set off, it is gone from its row, running on as a mowing projectile (MowingProjectile). One that
 * `/mower` puts down rolls in first, as the original's bonus mowers (mBonusLawnMowersRemaining, which no level of it has).
 */
export class Mower {
    constructor(typeId: string) {
        this.typeId = typeId
    }

    /** Its fields from its save. */
    restore(saved: MowerFields, name: string): void {
        this.typeId = nonEmptyString(saved.typeId, `${name}.typeId`)
        if (saved.rolling !== undefined) this.rolling = saved.rolling
    }

    /** A tick of its rolling in: whether it rolled, in place as the last one ends. */
    roll(): boolean {
        if (this.rolling === undefined) return false
        this.position.x = rollingX(++this.rolling)
        if (this.rolling >= ROLL.ticks) delete this.rolling
        return true
    }

    /**
     * LawnMower::StartMower: it sets off from where it waits as its projectile, and is gone from its row: the projectile
     * crushes the zombie that reached it (`trigger`) first; `/mower trigger` sets one off with none
     * (Board::mWaveRowGotLawnMowered: its row's zombies are picked less for a while). The projectile, by its entity.
     */
    setOff(world: World, definitions: GameplayDefinitions, trigger?: Zombie): number {
        const { position } = this
        if (world.resources.has(WaveResource)) {
            const wave = world.resources.get(WaveResource)
            const picks = wave.rowPicks?.find(state => state.row === position.row)
            if (picks) picks.mowedAtWave = wave.index
        }
        world.destroyEntity(this.id)
        const running = launchProjectile(world, definitions, world, { typeId: this.typeId, position, motion: STRAIGHT })
        emitServerEvent(world.resources.get(EventQueueResource), 'mowerActivated', { entityId: running, typeId: this.typeId, row: position.row })
        if (trigger) (world.projectiles.get(running) as MowingProjectile).mowTrigger(world, definitions, trigger)
        return running
    }

    /** What the client is shown of it: where it waits. */
    snapshot(): MowerSnapshot {
        return { entityId: this.id, typeId: this.typeId, ...this.position }
    }
}
