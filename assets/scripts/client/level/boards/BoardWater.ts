import { type Node, Sprite } from 'cc'
import { modResources } from '@/client/content/ModResources'
import type { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { uiNode } from '@/client/view/uiNode'
import type { BoardDefinition } from '@/shared/content/gameplay'
import { isWaterCell } from '@/shared/content/levelHelpers'
import type { BoardWaterPresentation } from '@/shared/content/presentation'
import { renderOrder } from '@/shared/content/renderOrder'
import { levelStandsStill, type WorldSnapshot } from '@/shared/protocol/index'
import { boardToLayer, type LevelStage } from '../LevelStage'
import { PoolEffect } from './PoolEffect'

/** PlantDrawHeightOffset's floating: it goes round every 200 ticks. */
const FLOAT_PERIOD = 200

/**
 * PlantDrawHeightOffset's floating and GridItem::DrawCrater's sway: what lies in water bobs up to 2 px down and up as
 * `counter` goes (Board::mMainCounter on the board: the gameplay tick), each row against the one beside it and each
 * column an eighth of a turn on from the last; in the original's Y-down pixels.
 */
export function waterFloat(row: number, column: number, counter: number): number {
    return Math.sin(row * Math.PI + column * Math.PI / 4 + (counter % FLOAT_PERIOD) * (2 * Math.PI / FLOAT_PERIOD)) * 2
}

/** waterFloat in a cell of the board's water (Board::IsPoolSquare); nothing elsewhere. */
export function cellFloat(board: Pick<BoardDefinition, 'columns' | 'waterRows'>, row: number, column: number, counter: number): number {
    return isWaterCell(board, row, column) ? waterFloat(row, column, counter) : 0
}

/**
 * A board time's pool water (BoardTimePresentation.water): its animated water (PoolEffect), or its picture where it has
 * none. It lies on the background, so a change of time's blend copies the picture with the lawn. No save keeps its
 * sparkle, nor where its water's waves are: they start as the level shows, and again after a load.
 */
export class BoardWater {
    private node?: Node
    private effect?: PoolEffect
    private wanted?: BoardWaterPresentation
    private shown?: { water: BoardWaterPresentation, backgroundX: number, night: boolean }
    private sparkle?: ParticlePlayer

    constructor(private readonly background: Node, private readonly stage: Pick<LevelStage, 'spawnParticle'>) {}

    /**
     * Shows `water` on the background, whose centre is `backgroundX` right of the board's, at a time that is `night`
     * or not; none takes it off. The same again keeps it as it is, its waves going on.
     */
    async show(water: BoardWaterPresentation | undefined, backgroundX: number, night: boolean): Promise<void> {
        this.wanted = water
        const frame = water && !water.animated ? await modResources.sprite(water.image) : undefined
        // A later call shows its own.
        if (this.wanted !== water || !this.background.isValid) return
        const shown = this.shown
        if (shown && shown.water === water && shown.backgroundX === backgroundX && shown.night === night && this.node?.isValid) return
        this.shown = water && { water, backgroundX, night }
        if (this.node?.isValid) this.node.destroy()
        this.node = this.effect = undefined
        if (!water) return
        if (water.animated) {
            // Its meshes lie in board places, from the board's corner.
            const corner = boardToLayer(0, 0)
            this.effect = PoolEffect.attach(this.background, water, { night })
            this.node = this.effect.node
            this.node.setPosition(corner.x - backgroundX, corner.y)
            return
        }
        const at = boardToLayer(water.x, water.y)
        this.node = uiNode({
            name: 'Water', parent: this.background, position: { x: at.x - backgroundX, y: at.y }, anchor: { x: 0, y: 1 },
            sprite: { frame, sizeMode: Sprite.SizeMode.RAW, trim: false },
        }).node
    }

    /**
     * The sparkle plays while the water shows one, standing still while an ice-shroom's freeze is on (Board::UpdateIce);
     * the waves go on as Board::Update counts them, but while the level stands still, the freeze is on or the zombies won.
     */
    sync(snapshot: Pick<WorldSnapshot, 'iceTrap' | 'paused' | 'seedChooser' | 'result'>): void {
        const frozen = Object.values(snapshot.iceTrap ?? {}).some(ticks => ticks > 0)
        if (this.effect?.isValid) this.effect.still = frozen || levelStandsStill(snapshot) || snapshot.result === 'lost'
        const sparkle = this.shown?.water.sparkle
        if (!sparkle) {
            if (this.sparkle?.isValid) this.sparkle.node.destroy()
            this.sparkle = undefined
            return
        }
        if (!this.sparkle?.isValid) {
            const order = renderOrder('ground', sparkle.row)
            this.sparkle = this.stage.spawnParticle(order, { id: sparkle.particle, ...boardToLayer(sparkle.x, sparkle.y), unsaved: true }) ?? undefined
        }
        this.sparkle?.setPaused(frozen)
    }
}
