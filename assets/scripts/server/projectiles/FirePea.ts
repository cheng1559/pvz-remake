import type { GameplayDefinitions } from '@/shared/content/gameplay'
import { zombieFireproof } from '../combat/cold'
import { warm } from '../combat/ice'
import { bodyOf, Projectile, type ProjectileBody, type ProjectileHit, type ProjectileTarget } from './Projectile'

/**
 * A pea a torchwood lit (PROJECTILE_FIREBALL, the definition's kind `firepea`): what it hits is rid of its cold and burns,
 * and what else its splash reaches with it. One that is fireproof (Zombie::IsFireResistant) it only hits, as any pea does.
 */
export class FirePea extends Projectile {
    protected splashes(definitions: GameplayDefinitions, target: ProjectileBody): boolean {
        return super.splashes(definitions, target) && !('zombie' in target && zombieFireproof(target.zombie, definitions.zombies[target.zombie.typeId]))
    }

    /** It burns with a flame and a sound of its own (Projectile::DoImpact, PlayImpactSound). */
    protected impactEvent(splashes: boolean): string {
        return splashes ? 'firePeaBurst' : super.impactEvent(splashes)
    }

    strike(hit: ProjectileHit, target: ProjectileTarget): void {
        if (this.splashes(hit.definitions, target)) warm(bodyOf(target))
        super.strike(hit, target)
    }
}
