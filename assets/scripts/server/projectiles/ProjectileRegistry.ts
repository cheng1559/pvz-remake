import { BASE_MOD_ID, NameRegistry } from '@/shared/mod'
import type { GameplayDefinitions, GameplayLevels, ProjectileDefinition } from '@/shared/content/gameplay'
import { checkKindFields } from '../registry/kindFields'
import { FirePea } from './FirePea'
import { MowingProjectile } from './MowingProjectile'
import { PoolCleaner } from './PoolCleaner'
import { Projectile, type ProjectileConfig, ProjectileFactory } from './Projectile'

/** A kind of projectile: Projectile or a class that extends it. */
export type ProjectileClass = (new (typeId: string, definition: ProjectileDefinition, motion: string) => Projectile)
    & { readonly config: readonly ProjectileConfig[], validate(definition: ProjectileDefinition, id: string): void }

/** A kind as it is kept: how a projectile of it is made, the definition fields it takes, what else it checks, whether it mows. Its class is not frozen. */
interface ProjectileKind {
    create(typeId: string, definition: ProjectileDefinition, motion: string): Projectile
    config: readonly ProjectileConfig[]
    validate(definition: ProjectileDefinition, id: string): void
    /** A MowingProjectile, which a level's mowers may set off as. */
    mows: boolean
}

/**
 * The kinds of projectiles, by the gameplay definition's `kind` (`projectile` when it names none), as the client's views
 * are by the presentation's `view` (ProjectileViewRegistry), one class to each view class: the base's, and a Mod's,
 * which extends one of them.
 */
export class ProjectileRegistry {
    private readonly kinds = new NameRegistry<ProjectileKind>('projectile kind')

    constructor() {
        const kinds: Record<string, ProjectileClass> = { projectile: Projectile, firepea: FirePea, mowing: MowingProjectile, poolcleaner: PoolCleaner }
        for (const [kind, Type] of Object.entries(kinds)) this.register(BASE_MOD_ID, kind, Type)
    }

    register(ownerId: string, kind: string, Type: ProjectileClass): void {
        if (typeof Type !== 'function' || Type !== Projectile && !(Type.prototype instanceof Projectile)) throw new Error(`Invalid projectile kind: ${kind}`)
        this.kinds.register(kind, {
            create: (typeId, definition, motion) => new Type(typeId, definition, motion),
            config: [...Type.config],
            validate: (definition, id) => Type.validate(definition, id),
            mows: Type === MowingProjectile || Type.prototype instanceof MowingProjectile,
        }, ownerId)
    }

    has(kind: string): boolean { return this.kinds.has(kind) }

    /**
     * Every type's kind is installed and takes its type's own fields: a type has those its kind takes (`config`: a
     * projectile's `damage`), and none another kind takes, nor does a plant that fires it have its own of them; what
     * else its kind checks (validate); and each level's mowers are of a kind that mows.
     */
    validate(definitions: GameplayDefinitions, levels: GameplayLevels): void {
        const taken = new Set([...this.kinds.entries()].flatMap(([, kind]) => kind.config))
        for (const [id, definition] of Object.entries(definitions.projectiles)) {
            const kind = this.kindOf(id, definition)
            checkKindFields(id, definition, definition.kind ?? 'projectile', kind.config, taken)
            kind.validate(definition, id)
        }
        for (const [id, plant] of Object.entries(definitions.plants)) {
            const fired = plant.shooter?.projectile, overrides = plant.shooter?.overrides
            if (fired === undefined || !overrides) continue
            const kind = this.kindOf(fired, definitions.projectiles[fired])
            for (const field of taken) {
                if (overrides[field] !== undefined && !kind.config.includes(field)) {
                    throw new Error(`plants.${id}.shooter.projectile.${field} is not supported: ${fired} is of kind ${definitions.projectiles[fired].kind}`)
                }
            }
        }
        // A row's mower sets off as the level's `lawnMower`, or a pool row's as the settings' `poolMower` (Mower.setOff).
        if (definitions.poolMower && !this.mows(definitions, definitions.poolMower.id)) throw new Error('poolMower.id must be a projectile that mows')
        for (const [id, level] of Object.entries(levels.levels)) {
            if (!this.mows(definitions, level.lawnMower)) throw new Error(`levels.${id}.lawnMower must be a projectile that mows`)
        }
    }

    /** Whether a type of the definitions mows (MowingProjectile), as a row's mower does. */
    mows(definitions: Pick<GameplayDefinitions, 'projectiles'>, typeId: string): boolean {
        const definition = definitions.projectiles[typeId]
        return !!definition && this.kindOf(typeId, definition).mows
    }

    /** How a level's world makes its projectiles, each of its type's kind (ProjectileFactoryResource). */
    factory(definitions: GameplayDefinitions): ProjectileFactory {
        return new ProjectileFactory((typeId, definition, motion) => {
            const type = definitions.projectiles[typeId]
            if (!type) throw new Error(`Unknown projectile: ${typeId}`)
            return this.kindOf(typeId, type).create(typeId, definition, motion)
        })
    }

    freeze(): void { this.kinds.freeze() }

    checkpoint(): () => void { return this.kinds.checkpoint() }

    private kindOf(typeId: string, definition: ProjectileDefinition): ProjectileKind {
        const kind = this.kinds.get(definition.kind ?? 'projectile')
        if (!kind) throw new Error(`Projectile kind is not installed: ${typeId}`)
        return kind
    }
}
