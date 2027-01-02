import type { SystemContext, World } from '@/server/state/World'
import type { AnimationRandom } from '@/shared/content/animation'
import type { GameplayDefinitions, PlantDefinition } from '@/shared/content/gameplay'
import { PLANT_WIDTH, plantFacingX, plantTeam, shooterFront, teamDirection } from '@/shared/content/teams'
import { exact, nonNegativeInteger, positiveInteger } from '@/shared/validate'
import { getBoardBounds } from '../combat/collision'
import { ProjectileMotionsResource, STRAIGHT } from '../projectiles/motions'
import { launchProjectile } from '../projectiles/Projectile'
import { hostilePlants, zombieRect } from '../combat/targets'
import type { DeterministicRng } from '../state/DeterministicRng'
import { RandomResource } from '../state/resources'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { damageZombie, isTargetableZombie } from '../zombies/damage'
import { firePlantAnimation, plantTrackPoint } from './animation'
import { damagePlant } from './damage'
import { Plant, type PlantConfig } from './Plant'

export interface Shooter {
    /** Plant::mLaunchCounter: the tick its next shot is due. */
    readyAtTick: number
    /**
     * A burst under way (Plant::mShootingCounter): the tick of its next shot and the shots left in it, of all its firings
     * (each as many as its `firesAt`).
     */
    burst?: { fireAtTick: number, shotsRemaining: number }
}

/** Plant::UpdateShooting: a firing's one shot, as its windup ends. */
const ONE_SHOT = [1]

/**
 * A plant that attacks on a rhythm (the definition's `shooter`): Plant::UpdateShooter. Every `cadenceTicks` it looks for
 * what to attack along its `rows`; with something, it winds up and fires its burst, a projectile along each of them
 * (Plant::Fire) or an area attack (the Fume-shroom's DoRowAreaDamage) each shot. A burst is `shotsPerBurst` firings, each
 * winding up anew, and each firing its shots as its windup counts down to its `firesAt` (Plant::UpdateShooting: the
 * Gatling Pea's four in one). It sleeps on a day board if it is a mushroom.
 */
export class Shooter extends Plant {
    static readonly config: readonly PlantConfig[] = ['shooter']

    /** Ready to shoot, until it is put down (start). */
    constructor(typeId: string, definition: PlantDefinition, definitions: GameplayDefinitions) {
        super(typeId, definition, definitions)
        this.readyAtTick = 0
    }

    private get shooter(): NonNullable<Plant['definition']['shooter']> { return this.definition.shooter! }

    protected restoreOwn(fields: Record<string, unknown>, name: string): void {
        const { readyAtTick, burst, ...rest } = fields
        this.readyAtTick = nonNegativeInteger(readyAtTick, `${name}.readyAtTick`)
        if (burst !== undefined) {
            const shots = exact(burst, ['fireAtTick', 'shotsRemaining'], `${name}.burst`)
            this.burst = {
                fireAtTick: nonNegativeInteger(shots.fireAtTick, `${name}.burst.fireAtTick`),
                shotsRemaining: positiveInteger(shots.shotsRemaining, `${name}.burst.shotsRemaining`),
            }
        }
        super.restoreOwn(rest, name)
    }

    /** Its first shot is its `initialDelayTicks` away. */
    start(random: DeterministicRng, tick: number): void {
        super.start(random, tick)
        const delay = this.shooter.initialDelayTicks
        this.readyAtTick = tick + random.integer(delay.min, delay.max)
    }

    /** Its next shot, and the next of its burst, wait the tick out. */
    sitOut(): void {
        this.readyAtTick++
        if (this.burst) this.burst.fireAtTick++
    }

    /** Falling asleep (the time turned to day), it drops the shot it winds up to: its burst is not fired. */
    setSleeping(asleep: boolean, random: AnimationRandom): void {
        if (asleep) delete this.burst
        super.setSleeping(asleep, random)
    }

    /** Plant::DoBlink: one winding up to shoot misses its blink (Plant::mShootingCounter), as its firing clip has it do after. */
    blinkMisses(): boolean {
        return !!this.burst || super.blinkMisses()
    }

    /** The rows it attacks along, in the order it shoots them: its own. */
    protected rows(_world: World): number[] {
        return [this.position.row]
    }

    /** The layers that play their firing clips as it starts a shot (PlantAnimationDefinition.fire): all that have one. */
    protected firingLayers(_world: World): string[] {
        return Object.keys(this.definition.animation?.fire ?? {})
    }

    attack(context: SystemContext): void {
        const { world, commands, tick } = context, definitions = this.definitions, shooter = this.shooter
        // A sleeping mushroom skips UpdateShooter, holding the launch counter.
        if (this.asleep(world)) { this.readyAtTick++; return }
        const random = world.resources.get(RandomResource), events = world.resources.get(EventQueueResource)
        if (this.burst) {
            if (tick < this.burst.fireAtTick) return
            if (shooter.area) {
                // Plant::Fire for the Fume-shroom: DoRowAreaDamage instead of a projectile.
                const hits = this.rows(world).map(row => targets(world, definitions, this, row))
                const zombies = hits.flatMap(hit => hit.zombies), plants = hits.flatMap(hit => hit.plants)
                for (const zombie of zombies) damageZombie(world, definitions, zombie, shooter.area.damage,
                    { hitsShieldAndBody: shooter.area.hitsShieldAndBody }, commands)
                for (const target of plants) damagePlant(world, definitions, target, shooter.area.damage, commands)
                emitServerEvent(events, 'plantAreaAttack', { plantId: this.id, typeId: this.typeId, hits: zombies.length + plants.length })
                delete this.burst
                return
            }
            for (const row of this.rows(world)) this.fire(context, row)
            const counts = shooter.firesAt ?? ONE_SHOT
            const inFiring = (shooter.shotsPerBurst * counts.length - --this.burst.shotsRemaining) % counts.length
            if (this.burst.shotsRemaining > 0 && inFiring) {
                // The firing's next shot, as its windup counts down to it.
                this.burst.fireAtTick = tick + counts[inFiring - 1] - counts[inFiring]
            } else if (this.burst.shotsRemaining > 0) {
                this.burst.fireAtTick = tick + shooter.burstIntervalTicks
                this.startShot(world)
            } else {
                delete this.burst
            }
            return
        }
        if (tick < this.readyAtTick) return
        this.readyAtTick = tick + random.integer(shooter.cadenceTicks.min, shooter.cadenceTicks.max)
        if (this.rows(world).every(row => targets(world, definitions, this, row).nearest === undefined)) return
        const counts = shooter.firesAt ?? ONE_SHOT
        this.burst = { fireAtTick: tick + shooter.windupTicks - counts[0], shotsRemaining: shooter.shotsPerBurst * counts.length }
        this.startShot(world)
    }

    /** Plant::FindTargetAndFire: it starts a shot. */
    private startShot(world: World): void {
        firePlantAnimation(this, this.definition, this.firingLayers(world), world.resources.get(RandomResource))
        emitServerEvent(world.resources.get(EventQueueResource), 'plantFiring', { plantId: this.id })
    }

    /** Plant::Fire: it sets its projectile off along `row`, its own or another its motion brings it to. */
    private fire({ world, commands }: SystemContext, row: number): void {
        const definitions = this.definitions, shooter = this.shooter, position = this.position
        // The middle of the projectile's hitbox leaves the mouth, which a plant facing left has mirrored.
        const hitbox = definitions.projectiles[shooter.projectile!].hitbox, team = plantTeam(this)
        // Plant::GetPeaHeadOffset: the mouth is where the part it is on is now.
        const anchor = shooter.anchor ? plantTrackPoint(this, this.definition, shooter.anchor.layer, shooter.anchor.track) : { x: 0, y: 0 }
        // What it aims at, for a motion that takes a target.
        const target = targets(world, definitions, this, row).nearest
        // Where it sets off: Plant::Fire's aOriginX and aOriginY, the projectile's corner.
        const origin = {
            x: position.x + plantFacingX(anchor.x + shooter.offset.x, team) - (hitbox.x + hitbox.width / 2),
            y: position.y + anchor.y + shooter.offset.y - (hitbox.y + hitbox.height / 2),
            row: position.row,
        }
        const projectile = launchProjectile(world, definitions, commands, {
            typeId: shooter.projectile!,
            position: { ...origin },
            row,
            motion: shooter.motion ?? STRAIGHT,
            ...(shooter.overrides ? { overrides: shooter.overrides } : {}),
            ...(this.team ? { team: this.team } : {}),
            ...(target === undefined ? {} : { target }),
        })
        // The client puts the plant's muzzle effect where it set off (PlantPresentationDefinition.muzzle).
        emitServerEvent(world.resources.get(EventQueueResource), 'projectileFired', {
            plantId: this.id, plantTypeId: this.typeId, projectileId: projectile, typeId: shooter.projectile!, ...origin,
            ...(team === 'zombies' ? { team } : {}),
        })
    }
}

/**
 * What the plant attacks along `row`, `nearest` the one it aims at: the hostile zombies and plants in it overlapping the
 * attack rect, which an area attack hits; the rect runs from the body's front edge `range` ahead within the board,
 * mirrored for a plant facing left, and the first of them ahead is the nearest. With a motion that aims anywhere, the
 * hostile zombies and plants anywhere, the nearest by how far its middle is from the plant's (Plant::FindTargetZombie
 * for the cattail). None attacks a zombie in its vault (Plant::GetDamageRangeFlags).
 */
function targets(
    world: World,
    definitions: GameplayDefinitions,
    plant: Plant,
    row: number,
): { zombies: number[], plants: number[], nearest?: number } {
    const plantPosition = plant.position, { body: plantBody, shooter } = definitions.plants[plant.typeId]
    const team = plantTeam(plant), direction = teamDirection(team)
    const motion = shooter && !shooter.area ? world.resources.get(ProjectileMotionsResource).resolve(shooter.motion ?? STRAIGHT) : undefined
    const anywhere = motion?.anywhere
    // Plant::GetDamageRangeFlags: with a projectile that reaches under water, it aims there too.
    const submerged = shooter?.projectile === undefined ? undefined : shooter.overrides?.submerged ?? definitions.projectiles[shooter.projectile].submerged
    const bounds = getBoardBounds(world), reach = shooter?.range ?? Infinity
    const front = plantPosition.x + shooterFront(plantBody, team)
    // Zombie::EffectedByDamage: nothing past the board's end, but a zombie hit there too (`offBoard`: Zombie.reachedOffBoard).
    const ahead = (left: number, width: number, offBoard = false) => {
        const end = offBoard ? Infinity : bounds.right
        return direction > 0 ? left < Math.min(end, front + reach) && left + width >= front
            : left < end && left + width > Math.max(bounds.left, front - reach) && left <= front
    }
    // How near a body is: along the row for what is ahead, or from the plant's middle.
    const middle = { x: plantPosition.x + PLANT_WIDTH / 2, y: plantPosition.y + PLANT_WIDTH / 2 }
    const distance = (rect: { x: number, y: number, width: number, height: number }) => anywhere
        ? Math.hypot(rect.x + rect.width / 2 - middle.x, rect.y + rect.height / 2 - middle.y) : direction * rect.x
    let nearest: number | undefined, least = Infinity
    const near = (entity: number, rect: { x: number, y: number, width: number, height: number }) => {
        const far = distance(rect)
        if (far < least) { least = far; nearest = entity }
    }
    const zombies: number[] = []
    for (const zombie of world.zombies) {
        const { id: entity, position } = zombie
        if (!isTargetableZombie(zombie, team, submerged) || !anywhere && position.row !== row) continue
        const rect = zombieRect(world, zombie)
        if (!anywhere && !ahead(rect.x, rect.width, zombie.reachedOffBoard())) continue
        zombies.push(entity)
        near(entity, rect)
    }
    // What it fires along the lawn would fly over a low plant, so it does not aim at one; an area attack reaches it.
    const overLow = motion?.overLow
    const plants = hostilePlants(world, definitions, team, anywhere ? undefined : row)
        .filter(target => !(overLow && definitions.plants[target.plant.typeId].low) && (anywhere || ahead(target.rect.x, target.rect.width)))
    for (const target of plants) near(target.plant.id, target.rect)
    return { zombies, plants: plants.map(target => target.plant.id), nearest }
}
