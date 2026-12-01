import type { EntityId, World } from '@/server/state/World'
import { plantTeam, zombieTeam } from '@/shared/content/teams'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { plantInPlay } from '../level/lawn'

/** A plant or a zombie that may be frozen (see freeze.ts). */
interface Freezable { id: EntityId, frozenTicks?: number }

/** Zombie::RemoveColdEffects: neither frozen, its ice gone without breaking off, nor chilled any more. */
export function warm(cold: { frozenTicks?: number, chilledTicks: number }): void {
    delete cold.frozenTicks
    cold.chilledTicks = 0
}

/**
 * Zombie::RemoveIceTrap with PARTICLE_ICE_TRAP_RELEASE: the ice it is in breaks off, as it does when it runs out, when
 * the zombie dies in it (Zombie::PlayDeathAnim) or when the plant in it is destroyed. A zombie mowed or burned loses
 * its ice without (Zombie::MowDown, ApplyBurn), which only clears `frozenTicks`. The event says where the entity
 * stands, for one gone by the time it is heard of.
 */
export function breakIce(world: World, frozen: Freezable): void {
    if (frozen.frozenTicks === undefined) return
    delete frozen.frozenTicks
    const entity = frozen.id
    // A zombie or a plant.
    const zombie = world.zombies.get(entity), plant = zombie ? undefined : plantInPlay(world, entity)
    const position = (zombie ?? plant)?.position
    if (!position) return
    // One turned round has its ice turned with it.
    const mirrored = zombie ? zombieTeam(zombie) === 'plants' : !!plant && plantTeam(plant) === 'zombies'
    emitServerEvent(world.resources.get(EventQueueResource), 'iceReleased', {
        entityId: entity, kind: zombie ? 'zombie' : 'plant', typeId: (zombie ?? plant)?.typeId ?? '', x: position.x, y: position.y, row: position.row,
        ...(mirrored ? { mirrored } : {}),
    })
}

/** Zombie::UpdatePlaying: a tick of the ice, which breaks off as it runs out. */
export function meltIce(world: World, frozen: Freezable): void {
    if (frozen.frozenTicks !== undefined && --frozen.frozenTicks <= 0) breakIce(world, frozen)
}
