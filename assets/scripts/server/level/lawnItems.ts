import type { World } from '@/server/state/World'
import type { GameplayDefinitions } from '@/shared/content/gameplay'
import { placeLevelRake } from '../gridItems/rakes'

/**
 * CutScene::PlaceLawnItems: what goes onto the lawn as its intro pans back from the street: the player's rake
 * (placeLevelRake). A level with a seed chooser places them as its seeds are confirmed (applySeedChoice), not on a
 * repick's confirming (IsSurvivalRepick); one without, as it starts (startSession). The mowers come on at the start
 * instead, and the intro rolls them in.
 */
export function placeLawnItems(world: World, definitions: GameplayDefinitions): void {
    placeLevelRake(world, definitions)
}
