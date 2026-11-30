import type { World } from '@/server/state/World'
import { LevelStateResource } from '../state/resources'
import { Shooter } from './Shooter'

/** Its heads, by the layers of its animation they are and in the order they shoot: how many rows below the plant's each one's is. */
const HEADS: Readonly<Record<string, number>> = { head1: 1, head2: 0, head3: -1 }

/**
 * The threepeater (Plant::LaunchThreepeater): with something to attack in its row or in one beside it, each of its heads
 * shoots, along its own row and along those beside it that zombies come in (Board::RowCanHaveZombies), whichever of them
 * has something in it. A head without a row holds still.
 */
export class Threepeater extends Shooter {
    protected rows(world: World): number[] {
        const { activeRows } = world.resources.get(LevelStateResource).definition, { row } = this.position
        return Object.values(HEADS).map(below => row + below).filter(to => to === row || activeRows.includes(to))
    }

    protected firingLayers(world: World): string[] {
        const rows = this.rows(world)
        return super.firingLayers(world).filter(layer => HEADS[layer] === undefined || rows.includes(this.position.row + HEADS[layer]))
    }
}
