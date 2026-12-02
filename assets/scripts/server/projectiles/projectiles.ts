import { getBoardBounds, rectOverlap } from '../combat/collision'
import { EventQueueResource, emitServerEvent } from '../state/events'
import type { GameSystem, SystemContext } from '@/server/state/World'
import type { GameplayDefinitions, Rect } from '@/shared/content/gameplay'
import { LevelStateResource } from '../state/resources'
import { plantInPlay, plantsInPlay } from '../level/lawn'
import { plantTeam, projectileTeam, type Team, teamDirection } from '@/shared/content/teams'
import { plantRect, topStacked, zombieRect } from '../combat/targets'
import { type MotionAim, ProjectileMotionsResource } from './motions'
import { MowingProjectile } from './MowingProjectile'
import type { Plant } from '../plants/Plant'
import { Torchwood } from '../plants/Torchwood'
import { bodyOf, Projectile, type ProjectileHit, type ProjectileTarget } from './Projectile'

/** How far above or below the screen a projectile is gone, as one that lost what it homed on. */
const OFF_BOARD_Y = 200

/** Projectile::PeaAboutToHitTorchwood: how far ahead of it a torchwood is for a projectile to pass over all before it, and how far in its flame it would be. */
const FLAME_AHEAD = 40, FLAME_OVERLAP = 10

const NONE: ProjectileTarget[] = []

export function createProjectileSystem(definitions: GameplayDefinitions): GameSystem { return new ProjectileSystem(definitions) }

export class ProjectileSystem implements GameSystem {
    readonly id = 'pvz:projectile'
    /** Zombies, then plants, by row, collected once per run; their objects are not replaced during it. */
    private rows: ProjectileTarget[][] = []
    /** The torchwoods' flames, collected with them. */
    private flames: { row: number, column: number, team: Team, rect: Rect }[] = []
    constructor(private readonly definitions: GameplayDefinitions) {}
    run(context: SystemContext): void {
        const { world } = context
        const definitions = this.definitions
        const level = world.resources.get(LevelStateResource)
        if (level.result === 'lost' || level.paused) return
        this.rows = []
        this.flames = []
        // Made for every zombie and plant every tick, and read by every projectile of the row: each written out whole.
        // One put together from another with a spread is many times as slow to make and to read on the native builds.
        const rows = this.rows
        for (const zombie of world.zombies) {
            const body = zombieRect(world, definitions, zombie)
            ;(rows[zombie.position.row] ??= []).push({ zombie, left: body.x, right: body.x + body.width })
        }
        for (const plant of plantsInPlay(world)) {
            const definition = definitions.plants[plant.typeId], body = plantRect(definitions, plant)
            ;(rows[plant.position.row] ??= []).push({ plant, low: definition.low === true, left: body.x, right: body.x + body.width })
            if (plant instanceof Torchwood) this.flames.push({ row: plant.position.row, column: plant.column, team: plantTeam(plant), rect: plant.flame() })
        }
        // Board::UpdateGameObjects: the projectiles, then the lawn mowers, which run as mowing projectiles once set off.
        const mowers: MowingProjectile[] = []
        for (const projectile of world.projectiles) {
            if (projectile instanceof MowingProjectile) mowers.push(projectile)
            else this.update(context, projectile)
        }
        for (const projectile of mowers) {
            this.update(context, projectile)
            // Once it has looked and moved on (LawnMower::Update).
            projectile.ride(world, context.commands)
        }
    }
    update({ world, commands }: SystemContext, projectile: Projectile): void {
        const definitions = this.definitions
        const { id: entity, position } = projectile
        // Projectile::Update counts its age first.
        projectile.age++
        const definition = projectile.definition
        const team = projectileTeam(projectile)
        // How it flies is its motion's (motions.ts), which also says what it may hit where it is; what it does to what
        // it meets is its kind's (Projectile.canHit, strike).
        const motions = world.resources.get(ProjectileMotionsResource)
        const motion = motions.of(projectile)
        // What it hits goes by where it stood as the tick began, in whole pixels: a projectile moves before it looks, by
        // the mX it sets after (Projectile::UpdateMotion); a mower looks before it moves (LawnMower::Update).
        const step: ProjectileHit = {
            world, definitions, commands, projectile, motion, rows: this.rows, speedScale: projectile.speedScale(), collisionX: Math.trunc(position.x),
        }
        const moved = motion.move(step, projectile.motionState), landed = moved === 'landed'
        const bounds = getBoardBounds(world)
        // Projectile::CheckForCollision: a spore reaching its age vanishes before it can hit.
        if (moved === 'gone' || position.x > bounds.right ||
            position.x + definition.hitbox.x + definition.hitbox.width < bounds.left || position.y < -OFF_BOARD_Y || position.y > 600 + OFF_BOARD_Y) {
            commands.destroyEntity(entity)
            return
        }

        // ponytail: current pea cannot cross a body in one tick; add swept collision for faster projectiles.
        const aim = motion.aim?.(step, projectile.motionState) ?? 'row'
        const met = aim === 'none' || this.aboutToBeLit(step) ? NONE : this.targets(step, aim)
        // A hit uses it up unless it pierces: then it hits all it meets, each once, and flies on.
        for (const target of definition.pierce ? met : met.slice(0, 1)) {
            projectile.strike(step, target)
            if (!definition.pierce) continue
            ;(projectile.hits ??= []).push(bodyOf(target).id)
            motion.afterHit?.(step, projectile.motionState)
        }
        if (met.length && !definition.pierce) {
            commands.destroyEntity(entity)
            return
        }
        if (!landed) return
        // It came down on the ground, which ends it whatever it is: its impact without a target.
        emitServerEvent(world.resources.get(EventQueueResource), 'projectileImpact', {
            projectileId: entity, typeId: projectile.typeId, ...(team === 'zombies' ? { team } : {}), x: position.x, y: position.y, row: position.row,
        })
        commands.destroyEntity(entity)
    }

    /**
     * Projectile::PeaAboutToHitTorchwood: one flying along its row that a torchwood of its side just ahead is to light
     * hits nothing before it has.
     */
    private aboutToBeLit({ projectile, motion, collisionX }: ProjectileHit): boolean {
        const { position, litColumn, definition: { lit, hitbox } } = projectile
        if (!lit || !this.flames.length || !motion.alongRow?.(projectile.motionState)) return false
        const flyer = projectileTeam(projectile), ahead = { x: collisionX + hitbox.x + teamDirection(flyer) * FLAME_AHEAD, width: hitbox.width }
        return this.flames.some(({ row, column, team, rect }) => row === position.row && team === flyer && column !== litColumn && rectOverlap(rect, ahead) > FLAME_OVERLAP)
    }

    /**
     * What the projectile hits where it stood as the tick began (MotionStep.collisionX), the nearest first (the leftmost
     * for one flying right; of those as near, the first met, as Projectile::FindCollisionTarget takes: the row's zombies
     * before its plants, each in slot order): on its row, the zombies or the plants of it, or only the one its motion
     * aims at. Not what a piercing one has hit already.
     */
    private targets(hit: ProjectileHit, aim: Exclude<MotionAim, 'none'>): ProjectileTarget[] {
        const { world, projectile } = hit, { position, definition } = projectile
        const left = hit.collisionX + definition.hitbox.x, right = left + definition.hitbox.width
        const candidates = typeof aim === 'number' ? this.rows.flat().filter(target => bodyOf(target).id === aim) : this.rows[position.row] ?? NONE
        const direction = teamDirection(projectileTeam(projectile))
        // Projectile::FindCollisionTarget goes by where each stands in whole pixels (Zombie::mX).
        const nearer = (a: ProjectileTarget, b: ProjectileTarget) => direction * (Math.trunc(bodyOf(a).position.x) - Math.trunc(bodyOf(b).position.x))
        let nearest: ProjectileTarget | undefined, all: ProjectileTarget[] | undefined
        // The base kinds' canHit hits nothing they do not overlap: one of them passes over a target clear of it before
        // anything else. A kind with a canHit of its own is asked of every target.
        const overlapping = projectile.canHit === Projectile.prototype.canHit || projectile.canHit === MowingProjectile.prototype.canHit
        // Runs for every projectile on every tick: the span overlap test comes before entity lookups, and a miss makes nothing.
        for (let i = 0; i < candidates.length; i++) {
            const target = candidates[i]
            if (overlapping && (right <= target.left || target.right <= left)) continue
            const overlap = Math.min(right, target.right) - Math.max(left, target.left)
            if (aim === ('zombie' in target ? 'plants' : 'zombies')) continue
            const body = bodyOf(target)
            if (projectile.fliesOver(hit, target) || !projectile.canHit(hit, target, overlap) || !projectile.downTo(target) || projectile.hits?.includes(body.id)) continue
            // An earlier projectile may have finished it during the same run.
            if (!world.hasEntity(body.id) || 'plant' in target && plantInPlay(world, body.id) !== target.plant) continue
            if (definition.pierce) (all ??= []).push(target)
            else if (!nearest || nearer(target, nearest) < 0) nearest = target
        }
        // Projectile::FindCollisionTargetPlant: of plants stacked on the cell of the one it meets, it hits the top one of
        // those it can hit (topStacked), as it meets that one; a low one it flies over lies under the rest.
        if (nearest && 'plant' in nearest) {
            const overlap = Math.min(right, nearest.right) - Math.max(left, nearest.left)
            nearest = topStacked<ProjectileTarget & { plant: Plant }>(this.definitions.plants, candidates, nearest, other =>
                !projectile.fliesOver(hit, other) && projectile.canHit(hit, other, overlap) && plantInPlay(world, other.plant.id) === other.plant)
        }
        return all ? all.sort(nearer) : nearest ? [nearest] : NONE
    }
}
