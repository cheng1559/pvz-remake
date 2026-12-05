import type { EntityRemover, World } from '@/server/state/World'
import type { FireStrip } from '@/shared/content/gameplay'
import { plantTeam } from '@/shared/content/teams'
import { burnStrips } from '../combat/explosions'
import { meltIce } from '../level/iceTrails'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { FusePlant } from './FusePlant'
import type { PlantConfig } from './Plant'

/**
 * The jalapeno (the definition's `fire`): its fuse burned down, its row burns (Plant::DoSpecial, BurnRow), with flames
 * along it (the `plantBurned` event, Board::DoFwoosh), and it is gone. A kind that burns elsewhere says where (`burns`).
 */
export class Jalapeno extends FusePlant {
    static readonly config: readonly PlantConfig[] = ['fuse', 'fire']

    /** What it burns: what is hostile there, and where the flames stand, in their order. */
    protected burns(_world: World): FireStrip[] {
        return [{ row: this.position.row }]
    }

    protected goOff(world: World, remover: EntityRemover): void {
        const strips = this.burns(world), team = plantTeam(this)
        // Spent, as any plant that blows up (detonatePlant).
        this.health = 0
        emitServerEvent(world.resources.get(EventQueueResource), 'plantBurned', {
            entityId: this.id, typeId: this.typeId, strips, ...(team === 'zombies' ? { team } : {}),
        })
        burnStrips(world, this.definitions, strips, this.definition.fire!.damage, team, remover)
        // Plant::DoSpecial: the other side's ice in a row it burns melts (Board::mIceTimer 20).
        for (const { row } of strips) meltIce(world, row, team, this.definition.fire!.iceTicks)
        remover.destroyEntity(this.id)
    }
}
