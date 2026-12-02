import { animateCurve } from '@/shared/content/animation'
import { cellPosition, type FireStrip } from '@/shared/content/gameplay'
import { renderOrder } from '@/shared/content/renderOrder'
import type { Team } from '@/shared/content/teams'
import type { LevelStage } from './LevelStage'

/** Board::DoFwoosh: a row's flames stand from 10 to 760, 12 of them. */
const FIRST_X = 10, LAST_X = 760, SPACING = (LAST_X - FIRST_X) / 11
/** Board::mFwooshCountDown, over whose last ticks the flames go out. */
const TICKS = 100, GOING_OUT_TICKS = 50

/** A flame's clips (the presentation's): as it burns, and as it goes out. */
export const FLAME_CLIPS = { burning: 'pvz:fire', done: 'pvz:fire-done' } as const

/** Where a strip's flames stand: a whole row's as the original's, a shorter one's about as close, in the middle of what each has. */
export function flamesIn({ left = FIRST_X - SPACING / 2, right = LAST_X + SPACING / 2 }: FireStrip): number[] {
    const count = Math.max(1, Math.round((right - left) / SPACING)), each = (right - left) / count
    return Array.from({ length: count }, (_, index) => left + each * (index + 0.5))
}

/**
 * The board's fires (Board::mFwooshID): of the board's remains (BoardRemains) the flames that burn (`flame`), which go out
 * by one countdown for the whole board, started over by each fire lit.
 */
export class BoardFires {
    /** Board::mFwooshCountDown: the gameplay tick a fire was last lit at; a save keeps it. */
    litTick = 0

    constructor(private readonly stage: Pick<LevelStage, 'remains' | 'content' | 'level' | 'gameplayTick'>) {}

    /**
     * Board::DoFwoosh, along each of the strips: they go out a strip after another, each the way the side that lit it
     * faces (`team`): the zombies' from the right, where the original's fires all go out from the left. One lit where
     * another burns takes its place.
     */
    light(strips: readonly FireStrip[], team: Team = 'plants'): void {
        const { content, level, remains } = this.stage, board = content.definitions.boards[level.board]
        const places = strips.flatMap(strip => {
            const flames = flamesIn(strip).map(x => ({ x, row: strip.row }))
            return team === 'zombies' ? flames.reverse() : flames
        })
        this.litTick = this.stage.gameplayTick
        places.forEach(({ x, row }, index) => {
            const place = `${row} ${Math.round(x)}`
            for (const other of [...remains.played]) if (other.flame?.place === place) other.destroy()
            remains.play({
                name: 'Flame', x, y: cellPosition(board, row, 0).y - 10, order: renderOrder('particle', row, 1),
                mirrored: Math.random() < 0.5, scaleX: 0.9 + Math.random() * 0.2, scaleY: 1,
            }, FLAME_CLIPS.burning).flame = { place, index, of: places.length }
        })
    }

    /** Board::UpdateFwoosh, at the frame's gameplay tick. */
    sync(): void {
        const left = TICKS - (this.stage.gameplayTick - this.litTick)
        for (const remains of this.stage.remains.played) {
            const { flame } = remains
            if (!flame || flame.index >= flame.of - animateCurve(GOING_OUT_TICKS, 0, left, flame.of, 0)) continue
            delete remains.flame
            remains.show(FLAME_CLIPS.done)
        }
    }
}
