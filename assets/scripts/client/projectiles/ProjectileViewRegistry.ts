import { EntityViewRegistry } from '@/client/content/EntityViewRegistry'
import { FirePeaView } from './FirePeaView'
import { MowingProjectileView } from './MowingProjectileView'
import { PoolCleanerView } from './PoolCleanerView'
import { ProjectileView, type ProjectileViewContext } from './ProjectileView'

/**
 * The views of projectiles, by the `view` of their presentation (`projectile` when it names none), each kind of
 * projectile (ProjectileDefinition.kind, its server class) with the view of the same name.
 */
export class ProjectileViewRegistry extends EntityViewRegistry<ProjectileViewContext, ProjectileView> {
    constructor() {
        super((presentation, typeId) => presentation.projectiles[typeId] && (presentation.projectiles[typeId].view ?? 'projectile'),
            context => context.projectile.typeId)
        const views: Record<string, typeof ProjectileView> = {
            projectile: ProjectileView, firepea: FirePeaView, mowing: MowingProjectileView, poolcleaner: PoolCleanerView,
        }
        for (const [kind, View] of Object.entries(views)) this.registerView(kind, View)
    }
}
