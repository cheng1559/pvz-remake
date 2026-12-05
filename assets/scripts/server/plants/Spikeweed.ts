import type { CommandBuffer, SystemContext, World } from '@/server/state/World'
import { isWaterCell, type PlantDefinition } from '@/shared/content/gameplay'
import { plantTeam } from '@/shared/content/teams'
import { positiveInteger } from '@/shared/validate'
import { rectOverlap } from '../combat/collision'
import { hostilePlants, plantRect, zombieRect } from '../combat/targets'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { LevelStateResource, RandomResource } from '../state/resources'
import { damageZombie, isTargetableZombie } from '../zombies/damage'
import { damagePlant } from './damage'
import { Plant, type PlantConfig } from './Plant'
import { findAbilityTarget, PLAIN_TARGETING } from './targeting'

export interface Spikeweed {
    /** Plant::mStateCountdown of its attack (STATE_SPIKEWEED_ATTACKING): the ticks left of it, while it makes one. */
    attackTicks?: number
}

/**
 * The spikeweed (the definition's `spikes`, Plant::UpdateSpikeweed): what of the other side treads on it sets off an
 * attack, which strikes whatever is on it then. Zombies walk over it, but for those in water, which eat one planted
 * there (Zombie::CanTargetPlant).
 */
export class Spikeweed extends Plant {
    static readonly config: readonly PlantConfig[] = ['spikes']

    private get spikes(): NonNullable<PlantDefinition['spikes']> { return this.definition.spikes! }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { attackTicks, ...rest } = fields
        if (attackTicks !== undefined) this.attackTicks = positiveInteger(attackTicks, `${name}.attackTicks`)
        super.restoreOwn(rest, name)
    }

    animationPhase(): string | undefined {
        return this.attackTicks === undefined ? undefined : 'attacking'
    }

    troddenOn(world: World): boolean {
        return !isWaterCell(world.resources.get(LevelStateResource).terrain, this.position.row, this.column)
    }

    /** Plant::IsSpiky. */
    spiky(): boolean {
        return true
    }

    act({ world, commands }: SystemContext): void {
        const spikes = this.spikes
        if (this.attackTicks !== undefined) {
            // Over, it looks for what treads on it again the tick after.
            if (--this.attackTicks === 0) delete this.attackTicks
            else if (this.attackTicks === spikes.ticks - spikes.hitTicks) this.strike(world, commands)
            return
        }
        if (findAbilityTarget(world, this.definitions, this, { attack: spikes.attack, targeting: PLAIN_TARGETING, headless: true }) === undefined) return
        // Plant::SpikeweedAttack.
        this.attackTicks = spikes.ticks
        this.playPhase('attacking', world.resources.get(RandomResource))
        emitServerEvent(world.resources.get(EventQueueResource), 'spikesRaised', { entityId: this.id, typeId: this.typeId })
    }

    /** Plant::DoRowAreaDamage: all that is on it, past a zombie's shield (DAMAGE_BYPASSES_SHIELD). */
    private strike(world: World, commands: Pick<CommandBuffer, 'destroyEntity'>): void {
        const definitions = this.definitions, { damage, attack } = this.spikes, { row } = this.position, team = plantTeam(this)
        const reach = plantRect(definitions, this, attack)
        const zombies = [...world.zombies].filter(zombie => zombie.position.row === row && isTargetableZombie(zombie, team)
            && rectOverlap(reach, zombieRect(world, definitions, zombie)) > 0)
        const plants = hostilePlants(world, definitions, team, row).filter(({ rect }) => rectOverlap(reach, rect) > 0)
        // Its spikes are spent on a zomboni's tires, which they pop (DAMAGE_SPIKE): it is gone with them (Plant::Die).
        let spent = false
        for (const zombie of zombies) {
            spent ||= zombie.popsOnSpikes()
            damageZombie(world, definitions, zombie.id, damage, { bypassShield: true, spike: true }, commands)
        }
        if (spent) commands.destroyEntity(this.id)
        for (const { plant } of plants) damagePlant(world, definitions, plant.id, damage, commands)
        emitServerEvent(world.resources.get(EventQueueResource), 'plantAreaAttack', { plantId: this.id, typeId: this.typeId, hits: zombies.length + plants.length })
    }
}
