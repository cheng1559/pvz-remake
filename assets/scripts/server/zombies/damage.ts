import { TICKS_PER_SECOND, playZombie, zombiePace } from './animation'
import { LevelStateResource, RandomResource, TutorialResource } from '../state/resources'
import type { Zombie } from './Zombie'
import { EventQueueResource, emitServerEvent } from '../state/events'
import { damageIndex, type GameplayDefinitions, pastAdventureLevel, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import type { EntityRemover, World } from '@/server/state/World'
import { zombiePartDropped } from './parts'
import { tryDropLevelAward } from '../level/levelAward'
import { dropZombieLoot } from '../level/loot'
import { breakIce } from '../combat/ice'
import { zombieCanBeChilled } from '../combat/cold'
import { isHostile, type Team, zombieTeam } from '@/shared/content/teams'
import { isDeadOrDying, isZombieOnScreen } from '@/shared/content/zombieStates'

const ZOMBIE_DEATH_HOLD_TICKS = 100
/** Zombie::UpdateDeath's mZombieFade for one dead in water: it fades as its death ends. */
const ZOMBIE_WATER_DEATH_HOLD_TICKS = 10

export interface ZombieHit {
    /** Boundary cleanup damages the zombie without a hit flash. */
    flash?: boolean
    /** Slows the zombie, as DAMAGE_FREEZE does. */
    chillTicks?: number
    /** Potato mine kills leave no body, as DAMAGE_DOESNT_LEAVE_BODY does. */
    leaveBody?: boolean
    /** Fumes and blasts hit a shield (the newspaper) and still hit the body in full, as DAMAGE_HITS_SHIELD_AND_BODY does. */
    hitsShieldAndBody?: boolean
    /** Only the helm takes it, as Zombie::TakeHelmDamage does for the Whack-a-Zombie mallet and a bowled nut. */
    helmOnly?: boolean
    /** Only the shield takes it, the rest lost, as Zombie::TakeShieldDamage does for a bowled nut. */
    shieldOnly?: boolean
    /** A zombie's bite on another passes its shield (DAMAGE_BYPASSES_SHIELD, Zombie::EatZombie). */
    bypassShield?: boolean
    /** Spikes it stands on (DAMAGE_SPIKE), which pop a zomboni's tires. */
    spike?: boolean
}

/** Shield first, then helm, then body, following Zombie::TakeDamage. */
export function damageZombie(
    world: World,
    definitions: GameplayDefinitions,
    entity: number,
    damage: number,
    hit: ZombieHit = {},
    remover: EntityRemover = world,
): void {
    const zombie = world.zombies.get(entity)
    if (!zombie || isDeadOrDying(zombie) || damage <= 0) return
    const definition = definitions.zombies[zombie.typeId]
    const shield = !hit.helmOnly && !hit.bypassShield && zombie.shieldHealth > 0
    const events = world.resources.get(EventQueueResource)
    // The client flashes what the hit reaches, each part by its own counter as Zombie::TakeDamage's parts set them:
    // TakeShieldDamage the shield's (`shield`, mShieldJustGotShotCounter) and, unless the hit reaches the body as well
    // (DAMAGE_HITS_SHIELD_AND_BODY), its recoil (`recoil`, mShieldRecoilCounter); TakeHelmDamage and TakeBodyDamage the
    // body's (`body`, mJustGotShotCounter), which a hit the shield takes whole leaves as it is.
    if (hit.flash !== false) {
        const reachesBody = !hit.shieldOnly && (!shield || hit.hitsShieldAndBody || damage > zombie.shieldHealth)
        emitServerEvent(events, 'zombieHit', {
            entityId: entity,
            ...(shield ? { shield: true } : {}),
            ...(shield && !hit.hitsShieldAndBody ? { recoil: true } : {}),
            ...(reachesBody ? { body: true } : {}),
        })
    }
    // A shield absorbs hits without chill, even when they exactly break it. Zombie::CanBeChilled leaves out
    // mind-controlled zombies only because the original's chills are all the plants'; a chill reaches whatever a
    // hostile attack hits, so an enemy snow pea chills a zombie on the plants' side.
    if (hit.chillTicks !== undefined && (!shield || damage > zombie.shieldHealth)) chillZombie(world, definitions, zombie, hit.chillTicks)
    let remaining = damage
    if (shield) {
        const absorbed = Math.min(zombie.shieldHealth, remaining)
        zombie.shieldHealth -= absorbed
        remaining -= absorbed
        if (zombie.shieldHealth === 0) {
            // Its kind hears of it: a newspaper zombie that loses its paper is enraged.
            zombie.shieldDropped(world.resources.get(RandomResource))
            emitServerEvent(events, 'zombieShieldDropped', {
                entityId: entity, shield: definition.shield!.type, ...(hit.leaveBody === false ? { silent: true } : {}),
            })
        }
        if (hit.hitsShieldAndBody) remaining = damage
        if (hit.shieldOnly) return
    }
    if (remaining > 0 && zombie.helmHealth > 0) {
        const absorbed = Math.min(zombie.helmHealth, remaining)
        zombie.helmHealth -= absorbed
        remaining -= absorbed
        // Its kind hears of it: a bobsled team's leader crashes its sled.
        if (zombie.helmHealth === 0) zombie.helmLost(world, hit.leaveBody === false)
    }
    if (remaining <= 0 || hit.helmOnly) return
    zombie.health = Math.max(0, zombie.health - remaining)
    if (zombie.bodyHit(world, hit, remover)) return
    if (zombie.health === 0 && hit.leaveBody === false) {
        destroyZombie(world, definitions, entity, remover)
        return
    }
    // Zombie::UpdateDamageStates: the arm goes below two thirds, the head below a third, of one that loses them (CanLoseBodyParts).
    const index = zombie.losesParts() ? damageIndex(zombie.health, zombie.maxHealth) : 0
    if (zombie.hasArm && zombie.shieldHealth === 0 && zombie.health > 0 && index > 0 && !zombie.keepsArm()) {
        zombie.hasArm = false
        zombiePartDropped(world, entity, 'arm')
    }
    if (zombie.hasHead && index === 2) {
        zombie.dropCarried(world)
        zombie.hasHead = false
        zombiePartDropped(world, entity, 'head')
        // Zombie::UpdateDamageStates: losing the head is when the zombie drops its loot.
        dropZombieLoot(world, definitions, entity, remover)
        // One its kind takes with its head (a snorkel zombie under water).
        if (zombie.goesWithHead()) {
            remover.destroyEntity(entity)
            return
        }
    }
    // The award drop may already have removed this zombie.
    if (zombie.health === 0 && world.hasEntity(entity)) startZombieDeath(world, definitions, zombie, remover)
}

/**
 * Zombie::DieWithLoot: instant kills still drop loot at the zombie's position, before it is taken out. Its DieNoLoot comes
 * first, with those that go with it (Zombie.companions): the level's award drops from the last of them, its loot then not.
 */
export function destroyZombie(world: World, definitions: GameplayDefinitions, entity: number, remover: EntityRemover): void {
    const zombie = world.zombies.get(entity)
    if (!zombie) return
    tryDropLevelAward(world, remover, entity, ...zombie.companions(world))
    dropZombieLoot(world, definitions, entity, remover)
    remover.destroyEntity(entity)
}

/** Zombie::MowDown: flattened where it stands, it plays its mowered clip and is gone once that is through (squashed). */
export function flattenZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
    if (zombie.state === 'dying' || zombie.state === 'mowered') return
    zombie.health = 0
    zombie.state = 'mowered'
    // Zombie::MowDown's RemoveIceTrap, which breaks nothing off.
    delete zombie.frozenTicks
    playZombie(zombie, definitions.zombies[zombie.typeId].animation, ZOMBIE_CLIPS.mowered, world.resources.get(RandomResource))
    zombie.deathTicksRemaining = 0
}

/**
 * Zombie::ApplyChill: chilled for `ticks`, or what it has left if longer, unless it cannot be (zombieCanBeChilled); the
 * first chill sounds (`zombieChilled`).
 */
export function chillZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie, ticks: number): void {
    if (!zombieCanBeChilled(zombie, definitions.zombies[zombie.typeId])) return
    if (zombie.chilledTicks === 0) emitServerEvent(world.resources.get(EventQueueResource), 'zombieChilled', { entityId: zombie.id })
    zombie.chilledTicks = Math.max(zombie.chilledTicks, ticks)
}

/** Zombie::DropHelm: a helm still worn falls off. */
export function dropZombieHelm(world: World, definitions: GameplayDefinitions, zombie: Zombie): void {
    if (!definitions.zombies[zombie.typeId].helm || zombie.helmHealth <= 0) return
    zombie.helmHealth = 0
    zombie.helmLost(world, false)
}

/**
 * Zombie::DropShield: a shield still held falls off. `bypassed` (DAMAGE_BYPASSES_SHIELD) skips the newspaper's rip
 * and surprise.
 */
export function dropZombieShield(world: World, definitions: GameplayDefinitions, zombie: Zombie, bypassed = false): void {
    const shield = definitions.zombies[zombie.typeId].shield
    if (!shield || zombie.shieldHealth <= 0) return
    zombie.shieldHealth = 0
    emitServerEvent(world.resources.get(EventQueueResource), 'zombieShieldDropped', { entityId: zombie.id, shield: shield.type, ...(bypassed ? { bypassed: true } : {}) })
}

/** LawnApp::HasFinishedAdventure || mLevel > 5. */
function canDoSuperLongDeath(world: World): boolean {
    if (!world.resources.has(TutorialResource) || !world.resources.has(LevelStateResource)) return false
    return !world.resources.get(TutorialResource).firstAdventure || pastAdventureLevel(world.resources.get(LevelStateResource).definition, 5)
}

/** Board::CountZombiesOnScreen: the zombies' side (not mind-controlled) with their heads, not dying, other than `except`. */
export function countZombiesOnScreen(world: World, except?: number): number {
    let count = 0
    for (const zombie of world.zombies) if (zombie.id !== except && isZombieOnScreen(zombie)) count++
    return count
}

export function startZombieDeath(world: World, definitions: GameplayDefinitions, zombie: Zombie, remover: EntityRemover = world): void {
    if (zombie.state === 'dying') return
    // Zombie::PlayDeathAnim: one that does not fall where it is, dies its kind's way.
    if (zombie.dieOwnWay(world, remover)) return
    // Zombie::PlayDeathAnim: the ice it dies in breaks off, and it falls at its pace.
    breakIce(world, zombie)
    zombie.dropCarried(world)
    // Zombie::PlayDeathAnim drops a shield still held with DropShield(1U).
    dropZombieShield(world, definitions, zombie, true)
    const random = world.resources.get(RandomResource)
    const animation = definitions.zombies[zombie.typeId].animation, { superLongDeath, death2, waterDeath } = ZOMBIE_CLIPS
    const roll = random.integer(0, 99), inWater = zombie.sunk !== undefined
    // Zombie::PlayDeathAnim: in water one whose animation has it goes down into it, the roll taken all the same;
    // otherwise a 99 plays the super long death from level 6 (or after the adventure), unchilled, with at most five
    // zombies on screen, and above 50 is anim_death2. Each for a zombie whose animation has it.
    const clip = inWater && zombie.swimsOn(waterDeath) ? waterDeath
        : roll === 99 && animation.clips[superLongDeath] && canDoSuperLongDeath(world) && zombie.chilledTicks === 0 && countZombiesOnScreen(world, zombie.id) <= 5
            ? superLongDeath : roll > 50 && animation.clips[death2] ? death2 : ZOMBIE_CLIPS.death
    zombie.state = 'dying'
    // The clip's pace is drawn for it; a chilled zombie stays chilled, and so slowed, while it falls. Zombie::UpdateDeath
    // then has one in water fade at once (mZombieFade 10), one on the ground lie a while first (100).
    const body = playZombie(zombie, animation, clip, random)
    zombie.deathTicksRemaining = Math.ceil(animation.clips[clip].frames / (body.rate * zombiePace(zombie)) * TICKS_PER_SECOND)
        + (inWater ? ZOMBIE_WATER_DEATH_HOLD_TICKS : ZOMBIE_DEATH_HOLD_TICKS)
}

export function updateHeadlessZombie(world: World, definitions: GameplayDefinitions, zombie: Zombie, remover: EntityRemover = world): void {
    if (world.resources.get(RandomResource).integer(0, 4) !== 0) return
    // Zombie::UpdatePlaying decays sturdier bodies faster.
    zombie.health = Math.max(0, zombie.health - (zombie.maxHealth >= 500 ? 3 : 1))
    if (zombie.health === 0) startZombieDeath(world, definitions, zombie, remover)
}

/**
 * Zombie::MowDown: a mower flattens a zombie standing on the lawn; one dying, burned, in the air (`airborne`), still
 * rising from a grave, in water (mInPool) or kept from it by its kind (Zombie.flattens: a bobsled team)
 * cannot be flattened as it stands, and goes in a puff instead.
 */
export function isFlattenableZombie(zombie: Zombie): boolean {
    return zombie.state !== 'dying' && zombie.state !== 'burned' && zombie.state !== 'airborne' && !zombie.riseTicks && zombie.sunk === undefined && zombie.flattens()
}

/**
 * Standing zombies that ground weapons can hit; `airborne` ones are in the air. Only an `attacker` on the other side
 * hits it (Zombie::EffectedByDamage); plants' weapons by default. One under water (Zombie.submerged) only what reaches
 * there (`submerged`) hits, and nothing one out of its reach (Zombie.outOfReach: a bobsled team's riders).
 */
export function isTargetableZombie(zombie: Zombie, attacker: Team = 'plants', submerged = false): boolean {
    return zombie.health > 0 && !zombie.riseTicks && (zombie.state === 'walking' || zombie.state === 'eating') && isHostile(zombieTeam(zombie), attacker)
        && (submerged || !zombie.submerged()) && !zombie.outOfReach(false)
}
