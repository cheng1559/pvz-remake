import type { World } from '@/server/state/World'
import type { GameplayDefinitions, PlantTargeting } from '@/shared/content/gameplay'
import { plantFacingRect, plantTeam, teamDirection } from '@/shared/content/teams'
import { getBoardBounds, rectOverlap } from '../combat/collision'
import { hostilePlants, topStacked, zombieRect } from '../combat/targets'
import { isTargetableZombie } from '../zombies/damage'
import { heldEntities } from '../level/lawn'
import type { Zombie } from '../zombies/Zombie'
import type { Plant } from './Plant'

/** Plant::FindTargetZombie for most plants: it reaches no further for a zombie eating. */
export const PLAIN_TARGETING: PlantTargeting = { eatingExtraRange: 0 }

/**
 * Plant::FindTargetZombie for the chomper, the potato mine, the spikeweed and a bowled nut: the nearest hostile zombie or plant in
 * reach, the leftmost for a plant facing right, a zombie where it stands in whole pixels (zombieRect). A plant facing
 * left mirrors the attack rect, the zombie's inset on its far side. Of plants stacked on one cell it takes the top one
 * (topStacked).
 * `headless`: it takes a zombie that has lost its head too, and one a plant holds (entityHeld), as every plant but the
 * potato mine, the chomper and the tangle kelp does. `takes`: the zombies it takes of those; `spares`: the hostile plants
 * it passes over.
 * `biting`: a chomper biting reaches a little further for a zombie (its `eatingExtraRange`), which may walk on or stop
 * eating between the start of the bite and the bite. A plant does neither, so the bite reaches no further for one: a
 * plant dug up meanwhile makes it miss, not take the one beyond.
 */
export function findAbilityTarget(
    world: World,
    definitions: GameplayDefinitions,
    plant: Plant,
    { attack, targeting, headless = false, takes, spares }: {
        attack: { x: number, width: number }, targeting: PlantTargeting, headless?: boolean, takes?: (zombie: Zombie) => boolean, spares?: (plant: Plant) => boolean
    },
    biting = false,
): number | undefined {
    const plantPosition = plant.position, team = plantTeam(plant), forward = teamDirection(team) > 0
    let target: number | undefined
    let targetX = Infinity, held: ReadonlySet<number> | undefined
    const bounds = getBoardBounds(world)
    const consider = (entity: number, rect: { x: number, width: number }, inset: number, reach: number, ahead = 0) => {
        const reachRect = plantFacingRect({ x: attack.x + inset, width: attack.width - inset }, team)
        const x = plantPosition.x + reachRect.x + (forward ? ahead : -ahead)
        if (rectOverlap({ x, width: reachRect.width }, rect) < -reach) return
        // Of those as near, the first met (the zombies before the plants, each in slot order): its weight must beat the best.
        const order = forward ? rect.x : -(rect.x + rect.width)
        if (order < targetX) {
            target = entity
            targetX = order
        }
    }
    for (const zombie of world.zombies) {
        const { id: entity, position } = zombie
        if (position.row !== plantPosition.row || !isTargetableZombie(zombie, team, targeting.submerged) || takes && !takes(zombie)) continue
        if (!headless && (!zombie.hasHead || (held ??= heldEntities(world)).has(entity))) continue
        // Plant::FindTargetZombie passes over a zombie its kind keeps from this targeting, or reaches less far for it (a
        // potato mine's, a pole vaulter).
        const key = targeting.insetKey
        if (key !== undefined && zombie.evades(key, plant)) continue
        const inset = key === undefined ? 0 : zombie.targetingInset(key)
        // Zombie::EffectedByDamage: none past the board's end but one hit there too (Zombie.reachedOffBoard).
        const rect = zombieRect(world, zombie)
        if (rect.x > bounds.right && !zombie.reachedOffBoard()) continue
        consider(entity, rect, inset, zombie.state === 'eating' || biting ? targeting.eatingExtraRange : 0)
    }
    const plants = hostilePlants(world, definitions, team, plantPosition.row).filter(({ plant: other }) => !spares?.(other))
    for (const { plant: other, rect } of plants) consider(other.id, rect, 0, 0, targeting.plantReach)
    const met = plants.find(other => other.plant.id === target)
    return met ? topStacked(definitions.plants, plants, met).plant.id : target
}
