import type { StageEvent } from '@/client/level/LevelStage'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { uiNode } from '@/client/view/uiNode'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import { cellPosition } from '@/shared/content/gameplay'
import { gridItemCell } from '@/shared/content/presentation'
import { RAKE_FPS } from '@/shared/content/rakes'
import type { RakeSnapshot, WorldSnapshot } from '@/shared/protocol/index'
import type { GridItemView, GridItemViewContext } from './GridItemView'

/** REANIM_RAKE (Board::CreateRakeReanim). */
const REANIM = 'pvz:rake'

/**
 * A rake (GridItem GRIDITEM_RAKE): REANIM_RAKE with its corner its presentation's `cell` from its cell's (20 right,
 * Board::CreateRakeReanim), still on its first frame, lying in the grass, until a zombie sets it off; then it swings up
 * at its 20 frames a second (GridItem::UpdateRake) and holds its last frame until it goes. One of the zombies' side is
 * turned round within its cell, its corner its presentation's `mirrorX` from the cell's. Off the board (a packet's
 * picture) it lies as laid.
 */
export class RakeView implements GridItemView {
    private player?: ReanimPlayer

    constructor(private readonly context: GridItemViewContext) {}

    async initialize(): Promise<void> {
        const player = uiNode({ name: 'Rake', parent: this.context.node, anchor: { x: 0, y: 1 } }).node.addComponent(ReanimPlayer)
        // Gone meanwhile (the board or the packet went), it has nothing to draw.
        await player.load(REANIM).catch(error => { if (player.isValid) throw error })
        if (!player.isValid) return
        // REANIM_PLAY_ONCE_AND_HOLD (Board::CreateRakeReanim): once through, then on its last frame, never round again;
        // where in it it is comes from the board's frames (sync), so it does not play on by itself.
        player.play({ loop: false, hideOnFinish: false, timeSeconds: 0 })
        player.pause()
        this.player = player
    }

    sync(rake: RakeSnapshot, world: WorldSnapshot): void {
        const { node, content } = this.context
        if (!node.isValid) return
        const board = content.definitions.boards[content.levels.levels[world.levelId].board]
        const cell = cellPosition(board, rake.row, rake.column), [cornerX, cornerY] = gridItemCell(content.presentation, rake.typeId)
        const mirrored = rake.team === 'zombies', presentation = content.presentation.gridItems[rake.typeId]
        node.setPosition(cell.x + (mirrored ? presentation?.mirrorX ?? 82 : cornerX) - 400, 300 - cell.y - cornerY)
        node.setScale(mirrored ? -1 : 1, 1, 1)
        // From the swing's start at its own pace, on to its last frame.
        const player = this.player
        if (player?.isValid) player.seek((rake.ticks ?? 0) / TICKS_PER_SECOND * RAKE_FPS / player.fps)
    }

    /** All it draws is in its node. */
    destroy(): void {}

    /** GridItem::UpdateRake: FOLEY_SWING as it is set off. */
    static readonly swung: StageEvent = () => { void SoundSystem.play(SoundEffect.Swing, { foley: true }) }

    /** GridItem::UpdateRake: FOLEY_BONK as it hits. */
    static readonly hit: StageEvent = () => { void SoundSystem.play(SoundEffect.Bonk, { foley: true }) }
}
