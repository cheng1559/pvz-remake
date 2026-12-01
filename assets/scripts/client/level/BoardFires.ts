import type { Node } from 'cc'
import { clipNamed, prepareClips, showClip } from '@/client/reanim/clips'
import type { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { animateCurve } from '@/shared/content/animation'
import { cellPosition, type FireStrip } from '@/shared/content/gameplay'
import { renderOrder } from '@/shared/content/renderOrder'
import type { Team } from '@/shared/content/teams'
import type { LevelStage } from './LevelStage'
import { boardPlayer } from './remains'

/** Board::DoFwoosh: a row's flames stand from 10 to 760, 12 of them. */
const FIRST_X = 10, LAST_X = 760, SPACING = (LAST_X - FIRST_X) / 11
/** Board::mFwooshCountDown, over whose last ticks the flames go out. */
const TICKS = 100, GOING_OUT_TICKS = 50

/** A flame's clips (the presentation's): as it burns, and as it goes out. */
export const FLAME_CLIPS = { burning: 'pvz:fire', done: 'pvz:fire-done' } as const

/** A flame of the `of` lit with it, the `index`th to go out. */
interface Flame { node: Node, player: ReanimPlayer, index: number, of: number, shown?: true, out?: true }

/** Where a strip's flames stand: a whole row's as the original's, a shorter one's about as close, in the middle of what each has. */
export function flamesIn({ left = FIRST_X - SPACING / 2, right = LAST_X + SPACING / 2 }: FireStrip): number[] {
    const count = Math.max(1, Math.round((right - left) / SPACING)), each = (right - left) / count
    return Array.from({ length: count }, (_, index) => left + each * (index + 0.5))
}

/**
 * The board's fires (Board::mFwooshID): the flames of what burned, which go out by one countdown for the whole board,
 * started over by each fire lit. They are not kept across a save, as remains are not.
 */
export class BoardFires {
    /** The flames alight, each by where it stands: one lit there takes its place. */
    private readonly flames = new Map<string, Flame>()
    private litTick = 0

    constructor(private readonly stage: Pick<LevelStage, 'layer' | 'content' | 'level' | 'gameplayTick' | 'addScenery'>) {}

    /**
     * Board::DoFwoosh, along each of the strips: they go out a strip after another, each the way the side that lit it
     * faces (`team`): the zombies' from the right, where the original's fires all go out from the left.
     */
    light(strips: readonly FireStrip[], team: Team = 'plants'): void {
        const { content, level } = this.stage, board = content.definitions.boards[level.board]
        const places = strips.flatMap(strip => {
            const flames = flamesIn(strip).map(x => ({ x, row: strip.row }))
            return team === 'zombies' ? flames.reverse() : flames
        })
        this.litTick = this.stage.gameplayTick
        const lit = places.map(({ x, row }, index): Flame => {
            const look = { mirrored: Math.random() < 0.5, scaleX: 0.9 + Math.random() * 0.2, scaleY: 1 }
            const player = boardPlayer(this.stage, 'Flame', x, cellPosition(board, row, 0).y - 10, renderOrder('particle', row, 1), undefined, look)
            const flame: Flame = { ...player, index, of: places.length }, place = `${row} ${Math.round(x)}`
            this.flames.get(place)?.node.destroy()
            this.flames.set(place, flame)
            return flame
        })
        void prepareClips(Object.values(FLAME_CLIPS).map(clip => clipNamed(content.presentation.clips, clip))).then(() => {
            for (const flame of lit) {
                flame.shown = true
                this.show(flame)
            }
        }).catch(error => {
            for (const { node } of lit) if (node.isValid) node.destroy()
            console.error('[Level] Failed to play the flames', error)
        })
    }

    /** Board::UpdateFwoosh, at the frame's gameplay tick. */
    sync(): void {
        if (!this.flames.size) return
        const left = TICKS - (this.stage.gameplayTick - this.litTick)
        for (const [place, flame] of this.flames) {
            if (flame.index >= flame.of - animateCurve(GOING_OUT_TICKS, 0, left, flame.of, 0)) continue
            this.flames.delete(place)
            flame.out = true
            this.show(flame)
        }
    }

    /** A flame burns, or goes out and is gone, once its pictures are in memory. */
    private show({ node, player, shown, out }: Flame): void {
        if (!shown || !node.isValid) return
        showClip(player, clipNamed(this.stage.content.presentation.clips, out ? FLAME_CLIPS.done : FLAME_CLIPS.burning), { onFinish: () => { if (node.isValid) node.destroy() } })
    }
}
