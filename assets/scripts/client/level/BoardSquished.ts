import type { Node } from 'cc'
import { uiNode } from '@/client/view/uiNode'
import { createOffBoardPlant, holdStill } from '@/client/view/offBoard'
import { renderOrder } from '@/shared/content/renderOrder'
import { PLANT_WIDTH } from '@/shared/content/teams'
import { boardToLayer, type LevelStage } from './LevelStage'
import type { SquishedSnapshot } from './RemainsSnapshot'

/** Plant::Squish: it lies for mDisappearCountdown, a quarter as tall, 60 down from where it stood (Plant::Draw). */
const TICKS = 500, FLAT = 0.25, DOWN = 60

type Stage = Pick<LevelStage, 'layer' | 'addScenery' | 'gameplayTick'>

/**
 * The plants squished flat on the board (Plant::mSquished): what a squash, or a zomboni, crushed on land lies where it
 * stood, as its picture a quarter as tall, among the graves of its row, and is gone a while on. The original keeps it a
 * plant that is no plant of the lawn's any more; here it is the board's, and a save keeps it.
 */
export class BoardSquished {
    private readonly shown = new Map<SquishedSnapshot, Node>()

    constructor(private readonly stage: Stage) {}

    /** A plant squished now. */
    add(plant: Omit<SquishedSnapshot, 'goneTick'>): void {
        this.show({ ...plant, goneTick: this.stage.gameplayTick + TICKS })
    }

    private show(plant: SquishedSnapshot): void {
        const mirrored = plant.team === 'zombies'
        const node = uiNode({ name: 'SquishedPlant', parent: this.stage.layer, position: boardToLayer(plant.x + (mirrored ? PLANT_WIDTH : 0), plant.y + DOWN) }).node
        node.setScale(mirrored ? -1 : 1, FLAT, 1)
        this.stage.addScenery(node, renderOrder('graveStone', plant.row, 8))
        this.shown.set(plant, node)
        void createOffBoardPlant(node, plant.typeId, { packet: true, draw: { shadow: false } }).then(view => {
            if (view && node.isValid) holdStill(view.players, false)
        }).catch(error => console.error('[Level] Failed to draw a squished plant', plant.typeId, error))
    }

    /** Those whose time is over are gone, at the frame's gameplay tick. */
    sync(): void {
        for (const [plant, node] of this.shown) {
            if (plant.goneTick > this.stage.gameplayTick) continue
            if (node.isValid) node.destroy()
            this.shown.delete(plant)
        }
    }

    snapshot(): SquishedSnapshot[] {
        return [...this.shown.keys()].map(plant => ({ ...plant }))
    }

    /** Those of a save, in place of what there was. */
    restore(plants: readonly SquishedSnapshot[]): void {
        for (const node of this.shown.values()) if (node.isValid) node.destroy()
        this.shown.clear()
        for (const plant of plants) this.show({ ...plant })
    }
}
