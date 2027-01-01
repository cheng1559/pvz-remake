import type { World } from '@/server/state/World'
import type { GameplayDefinitions, Rect } from '@/shared/content/gameplay'
import type { Plant } from '../plants/Plant'
import type { Zombie } from '../zombies/Zombie'
import { isHostile, plantTeam, type Team, zombieTeam } from '@/shared/content/teams'
import { liesOver, plantLayer } from '@/shared/content/planting'
import { isDeadOrDying } from '@/shared/content/zombieStates'
import { plantRectAt, zombieRectAt } from '@/shared/content/hitRects'
import { plantsInPlay } from '../level/lawn'
import { LevelStateResource } from '../state/resources'

/**
 * Zombie::GetZombieRect: a zombie's body (or `rect`, its attack: GetZombieAttackRect) as it faces, where it stands in
 * whole pixels (Zombie::mX and mY, which Zombie::Update leaves as it ends), down and cut short while it rises or is in
 * water (Zombie.sink): as plants find it, which act before the zombies, and projectiles meet it, after.
 */
export function zombieRect(world: World, definitions: GameplayDefinitions, zombie: Zombie, rect = definitions.zombies[zombie.typeId].body): Rect {
    const { position } = zombie, sink = zombie.sink(world.resources.get(LevelStateResource).board)
    return zombieRectAt(rect, zombieTeam(zombie), Math.trunc(position.x), Math.trunc(position.y), sink)
}

/**
 * Zombie::FindZombieTarget: the first enemy zombie on the row, standing, whose body the attack rect overlaps by 20, or
 * at all while it eats. `x` is where the zombie stood as its tick began, in whole pixels (Zombie::mX); each other's
 * body is where it stands (zombieRect: Zombie::GetZombieRect).
 */
export function findZombieTarget(
    world: World,
    definitions: GameplayDefinitions,
    zombie: Zombie,
    x: number,
    attack: { x: number, width: number },
): number | undefined {
    const left = x + attack.x, right = left + attack.width
    for (const other of world.zombies) if (caught(world, definitions, zombie, left, right, other)) return other.id
    return undefined
}

/** Every zombie FindZombieTarget would take, in its order: those a zomboni runs down at once. */
export function zombieTargets(
    world: World,
    definitions: GameplayDefinitions,
    zombie: Zombie,
    x: number,
    attack: { x: number, width: number },
): number[] {
    const left = x + attack.x, right = left + attack.width, targets: number[] = []
    for (const other of world.zombies) if (caught(world, definitions, zombie, left, right, other)) targets.push(other.id)
    return targets
}

/**
 * FindZombieTarget's test of `other`: an enemy of `zombie` on its row, standing, its body over `left` to `right` by 20,
 * or at all while it eats.
 */
function caught(world: World, definitions: GameplayDefinitions, zombie: Zombie, left: number, right: number, other: Zombie): boolean {
    if (other === zombie || other.position.row !== zombie.position.row || !isHostile(zombieTeam(zombie), zombieTeam(other))) return false
    if (other.health <= 0 || !world.hasEntity(other.id) || isDeadOrDying(other)) return false
    const body = zombieRect(world, definitions, other)
    const overlap = Math.min(right, body.x + body.width) - Math.max(left, body.x)
    return overlap >= 20 || overlap >= 0 && other.state === 'eating'
}

/** Plant::GetPlantRect: a plant's body (or `rect`, its attack) as it faces, where it stands in whole pixels (Plant::mX, mY). */
export function plantRect(definitions: GameplayDefinitions, plant: Plant, rect = definitions.plants[plant.typeId].body): Rect {
    return plantRectAt(rect, plantTeam(plant), Math.trunc(plant.position.x), Math.trunc(plant.position.y))
}

/** A plant an attack can hit, with its body on the board as it faces (Plant::GetPlantRect). */
export interface PlantTarget {
    plant: Plant
    rect: { x: number, y: number, width: number, height: number }
}

/**
 * The plants hostile to `team`, on `row` when given. Only plants on the zombies' side can be hostile to a plant's
 * attack; the original has none, so its plants' attacks never meet one.
 */
export function hostilePlants(world: World, definitions: GameplayDefinitions, team: Team, row?: number): PlantTarget[] {
    const targets: PlantTarget[] = []
    for (const plant of plantsInPlay(world)) {
        const { position } = plant
        if (row !== undefined && position.row !== row || !isHostile(plantTeam(plant), team)) continue
        if (plant.health <= 0) continue
        targets.push({ plant, rect: plantRect(definitions, plant) })
    }
    return targets
}

/** The plants stacked on a plant's cell, itself among them; one that holds no cell (a rolling nut) is stacked with none. */
export function stackOf(world: World, plants: GameplayDefinitions['plants'], plant: Plant): Plant[] {
    const holds = (other: Plant) => plants[other.typeId].occupiesCell !== false && other.position.row === plant.position.row && other.column === plant.column
    return holds(plant) ? [...plantsInPlay(world)].filter(holds) : [plant]
}

/**
 * Board::GetTopPlantAt: an attack that meets a plant on a row takes the top one (liesOver) of those stacked on its cell,
 * reached or not, of the row's `candidates` in slot order, that it `takes`. One that holds no cell (a rolling nut) is
 * stacked on none.
 */
export function topStacked<T extends { readonly plant: Plant }>(plants: GameplayDefinitions['plants'],
    candidates: ReadonlyArray<T | { readonly zombie: Zombie }>, met: T, takes: (other: T) => boolean = () => true): T {
    if (plants[met.plant.typeId].occupiesCell === false) return met
    let top = met, topIndex = candidates.indexOf(met)
    for (let i = 0; i < candidates.length; i++) {
        const other = candidates[i]
        if (i === topIndex || !('plant' in other) || other.plant.column !== met.plant.column
            || plants[other.plant.typeId].occupiesCell === false || !takes(other)) continue
        if (liesOver(plantLayer(plants[other.plant.typeId]), plantLayer(plants[top.plant.typeId]), i > topIndex)) {
            top = other
            topIndex = i
        }
    }
    return top
}
