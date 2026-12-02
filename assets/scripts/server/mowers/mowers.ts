import { type GameplayDefinitions, isPoolRow, MOWER_READY_X, mowerY } from '@/shared/content/gameplay'
import { defineResource, type GameSystem, type World } from '@/server/state/World'
import { LevelStateResource, RandomResource } from '../state/resources'
import { stepLayers } from '@/shared/content/animation'
import { MOWERED_ANIMATION, squashed } from '@/shared/content/zombieAnimation'
import { zombieRect } from '../combat/targets'
import { entityHeld } from '../level/lawn'
import { mowsZombie } from '../projectiles/MowingProjectile'
import { Mower, rollingX } from './Mower'

/**
 * The store's items the player has bought (PlayerInfo::mPurchases), from the start packet and the purse. The profile owns
 * them, so a save does not keep them. Absent, every item counts as bought.
 */
export const OwnedItemsResource = defineResource<readonly string[]>('pvz:owned-items')

/**
 * LawnMower::LawnMowerInitialize: the mower a row has: in a pool row the settings' `poolMower`, once it is bought
 * (STORE_ITEM_POOL_CLEANER), and the level's `lawnMower` in any other.
 */
export function rowMower(world: World, definitions: GameplayDefinitions, row: number): string {
    const { definition, terrain } = world.resources.get(LevelStateResource), pool = definitions.poolMower
    const bought = !world.resources.has(OwnedItemsResource) || !!pool && world.resources.get(OwnedItemsResource).includes(pool.item)
    return pool && bought && isPoolRow(terrain, row) ? pool.id : definition.lawnMower
}

/**
 * Board::InitLawnMowers (from CutScene::PlaceLawnItems): a row's mower (rowMower), ready where it waits at the row's house
 * end. The intro rolls it in there on the client (LevelIntro.mowerArrival), which the server, not running the intro's
 * time, does not see. `/mower reset`'s is of the `typeId` it names, and rolls in itself (Mower.roll).
 */
export function createMower(world: World, definitions: GameplayDefinitions, row: number, { typeId = rowMower(world, definitions, row), rolls = false } = {}): number {
    const entity = world.createEntity(), { board } = world.resources.get(LevelStateResource)
    const mower = Object.assign(new Mower(typeId), { id: entity, position: { x: rolls ? rollingX(0) : MOWER_READY_X, y: mowerY(board, row), row } })
    if (rolls) mower.rolling = 0
    world.insert(world.mowers, mower)
    return entity
}

/** The waiting mowers are their rows' (rowMower) again, as what is bought changes before they come on. */
export function settleMowers(world: World, definitions: GameplayDefinitions): void {
    for (const { id, typeId, position: { row } } of [...world.mowers]) {
        if (typeId === rowMower(world, definitions, row)) continue
        world.destroyEntity(id)
        createMower(world, definitions, row)
    }
}

/**
 * The level's mowers. One waits at each active row's end (createMower) until a zombie with its head reaches it, and
 * then sets off as the level's mowing projectile (Mower.setOff), which the projectile system flies like any other
 * (MowingProjectile); a plant it mowed is squashed here.
 */
export function createMowerSystem(definitions: GameplayDefinitions): GameSystem {
    return {
        id: 'pvz:mower',
        run({ world, commands }) {
            const level = world.resources.get(LevelStateResource)
            if (level.result === 'lost' || level.paused) return
            // Each row's waiting mower and the span it sets off from (LawnMower::GetLawnMowerAttackRect, in whole pixels),
            // made once a run rather than for each zombie.
            const ready: ({ mower: Mower, left: number, right: number } | undefined)[] = []
            for (const mower of world.mowers) {
                if (mower.roll()) continue
                const hitbox = definitions.projectiles[mower.typeId].hitbox, left = Math.trunc(mower.position.x) + hitbox.x
                ready[mower.position.row] = { mower, left, right: left + hitbox.width }
            }
            // The list as it goes: a mower setting off takes only the zombie that set it off out of it.
            if (ready.length) for (const zombie of world.zombies) {
                const { position } = zombie
                const waiting = ready[position.row]
                // Dead zombies cannot set a mower off themselves, nor those a plant holds (LawnMower::Update).
                if (waiting === undefined || !zombie.hasHead || !mowsZombie(zombie, 'plants')) continue
                // Against Zombie::GetZombieRect, in whole pixels too.
                const body = zombieRect(world, definitions, zombie)
                if (Math.min(waiting.right, body.x + body.width) > Math.max(waiting.left, body.x) && !entityHeld(world, zombie.id)) {
                    ready[position.row] = undefined
                    waiting.mower.setOff(world, definitions, zombie)
                }
            }
            // A mowed plant is squashed as a mowed zombie is, by the driver it plays, then gone.
            const random = world.resources.get(RandomResource)
            for (const plant of world.plants) {
                if (!plant.mowered) continue
                const { squash } = plant.mowered
                stepLayers(MOWERED_ANIMATION, { animations: { squash } }, random)
                if (squashed(squash)) commands.destroyEntity(plant.id)
            }
        },
    }
}
