import type { World } from '@/server/state/World'
import { EventQueueResource, emitServerEvent } from '../state/events'

/**
 * Zombie::DropHead, DropArm and DropFlag: a part falls off a zombie, which the client flies off from where it is on the
 * body, as the zombie's type draws it. `more`: how it fell (`mowered`). One in water (Zombie::mInPool: `sunk`, from
 * going in until it is all the way out) drops it `inWater`.
 */
export function zombiePartDropped(world: World, entity: number, part: 'head' | 'arm' | 'flag', more: { mowered?: true } = {}): void {
    const { typeId, sunk } = world.zombies.get(entity)!
    emitServerEvent(world.resources.get(EventQueueResource), 'zombiePartDropped', {
        entityId: entity, typeId, part, ...sunk === undefined ? {} : { inWater: true }, ...more,
    })
}
