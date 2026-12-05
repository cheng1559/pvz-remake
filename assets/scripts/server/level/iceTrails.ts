import type { GameSystem, World } from '@/server/state/World'
import type { ZombieDefinition } from '@/shared/content/gameplay'
import { isHostile, type Team } from '@/shared/content/teams'
import { LevelStateResource } from '../state/resources'

/**
 * The ice zombonis leave (LevelState.iceTrails): a row has one trail of each side, laid by the side's zombonis, which
 * keeps the other side's plants off its cells (shared/content/planting.ts) and melts a while after the last of them, or
 * at once when a jalapeno of the other side burns the row. Not in the original, which has the zombies' side's alone: the
 * plants' side's, the mirror image; a side's own plants go onto its ice, and its own jalapeno leaves it.
 */

/**
 * Zombie::UpdateZamboni: a zomboni of `team` whose corner is at `x`, in its side's own board x (sideX), leaves its row
 * iced up to its `ice.behind` behind it, never nearer the house than `ice.leastX`, and the ice has its `ice.ticks` again.
 */
export function layIce(world: World, row: number, team: Team, x: number, ice: NonNullable<ZombieDefinition['zomboni']>['ice']): void {
    const level = world.resources.get(LevelStateResource), { right } = level.board.bounds
    const edge = Math.max(Math.trunc(x + ice.behind), ice.leastX)
    // Past the board's end there is none yet (BOARD_ICE_START).
    if (edge >= right) return
    let trail = level.iceTrails?.find(other => other.row === row && other.team === team)
    if (!trail) (level.iceTrails ??= []).push(trail = { row, team, edge, ticks: ice.ticks })
    trail.edge = Math.min(trail.edge, edge)
    trail.ticks = ice.ticks
}

/** Plant::DoSpecial for the jalapeno: the ice of the other side than `by` in a row it burns has `ticks` left (its `fire.iceTicks`). */
export function meltIce(world: World, row: number, by: Team, ticks: number): void {
    for (const trail of world.resources.get(LevelStateResource).iceTrails ?? []) {
        if (trail.row === row && isHostile(trail.team, by)) trail.ticks = ticks
    }
}

/** Board::UpdateIce: each trail's time runs down, and it is gone at the end of it. */
export function createIceTrailSystem(): GameSystem {
    return {
        id: 'pvz:ice-trails',
        run({ world }) {
            const level = world.resources.get(LevelStateResource), trails = level.iceTrails
            if (!trails || level.result === 'lost' || level.paused) return
            let left = 0
            for (const trail of trails) if (--trail.ticks > 0) trails[left++] = trail
            trails.length = left
            if (!left) delete level.iceTrails
        },
    }
}
