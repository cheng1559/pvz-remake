import type { SystemContext } from '@/server/state/World'
import type { Rect } from '@/shared/content/gameplay'
import { plantTeam, projectileTeam } from '@/shared/content/teams'
import { rectOverlap } from '../combat/collision'
import { plantRect } from '../combat/targets'
import { ProjectileMotionsResource } from '../projectiles/motions'
import { lightProjectile } from '../projectiles/Projectile'
import { Plant, type PlantConfig } from './Plant'

/** Plant::UpdateTorchwood: how far a projectile must be in its flame to be lit. */
const LIT_OVERLAP = 10

/**
 * The torchwood (the definition's `torch`, Plant::UpdateTorchwood): a projectile of its side that flies along the lawn
 * through its flame becomes what it is lit as (ProjectileDefinition.lit: a pea a fire pea, a snow pea a pea), once by
 * each column's torchwood. Not the original's, whose projectiles are all the plants': one of the other side, and one
 * thrown or homing over it, it does not light.
 */
export class Torchwood extends Plant {
    static readonly config: readonly PlantConfig[] = ['torch']

    /** Where its flame is (Plant::GetPlantAttackRect). */
    flame(): Rect {
        return plantRect(this.definitions, this, this.definition.torch!.attack)
    }

    act({ world }: SystemContext): void {
        const flame = this.flame(), motions = world.resources.get(ProjectileMotionsResource)
        for (const projectile of world.projectiles) {
            const { position, definition: { lit, hitbox } } = projectile
            if (!lit || position.row !== this.position.row || projectile.litColumn === this.column || projectileTeam(projectile) !== plantTeam(this)) continue
            if (!motions.of(projectile).overLow) continue
            if (rectOverlap(flame, { x: Math.trunc(position.x) + hitbox.x, width: hitbox.width }) >= LIT_OVERLAP) lightProjectile(world, this.definitions, projectile, lit, this.column)
        }
    }
}
