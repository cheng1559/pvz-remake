import { type Node, Sprite } from 'cc'
import { modResources } from '@/client/content/ModResources'
import type { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { uiNode } from '@/client/view/uiNode'
import type { BoardWaterPresentation } from '@/shared/content/presentation'
import { renderOrder } from '@/shared/content/renderOrder'
import { levelStandsStill, type WorldSnapshot } from '@/shared/protocol/index'
import { boardToLayer, type LevelStage } from '../LevelStage'
import { PoolEffect } from './PoolEffect'

/**
 * A board time's pool water (BoardTimePresentation.water): its animated water (PoolEffect), or its picture where it has
 * none. It lies on the background, so a change of time's blend copies the picture with the lawn. No save keeps its
 * sparkle, nor where its water's waves are: they start as the level shows, and again after a load.
 */
export class BoardWater {
    private node?: Node
    private effect?: PoolEffect
    private wanted?: BoardWaterPresentation
    /** The water shown: a board time's own, so the same one is shown about the same place at the same time. */
    private shown?: BoardWaterPresentation
    private sparkle?: ParticlePlayer

    constructor(private readonly background: Node, private readonly stage: Pick<LevelStage, 'spawnParticle'>) {}

    /**
     * Shows `water` on the background, whose centre is `backgroundX` right of the board's, at a time that is `night`
     * or not (both its time's); none takes it off. The same again keeps it as it is, its waves going on.
     */
    async show(water: BoardWaterPresentation | undefined, backgroundX: number, night: boolean): Promise<void> {
        this.wanted = water
        const frame = water && !water.animated ? await modResources.sprite(water.image) : undefined
        // A later call shows its own.
        if (this.wanted !== water || !this.background.isValid) return
        if (water && water === this.shown && this.node?.isValid) return
        this.shown = water
        if (this.node?.isValid) this.node.destroy()
        // Another water's sparkle starts anew (sync).
        if (this.sparkle?.isValid) this.sparkle.node.destroy()
        this.node = this.effect = this.sparkle = undefined
        if (!water) return
        if (water.animated) {
            // Its meshes lie in board places, from the board's corner.
            const corner = boardToLayer(0, 0)
            this.effect = PoolEffect.attach(this.background, { ...water, animated: water.animated }, { night })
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
        const sparkle = this.shown?.sparkle
        if (!this.effect && !sparkle) return
        const trap = snapshot.iceTrap, frozen = !!trap && ((trap.plants ?? 0) > 0 || (trap.zombies ?? 0) > 0)
        if (this.effect?.isValid) this.effect.still = frozen || levelStandsStill(snapshot) || snapshot.result === 'lost'
        if (!sparkle) return
        if (!this.sparkle?.isValid) {
            const order = renderOrder('ground', sparkle.row)
            this.sparkle = this.stage.spawnParticle(order, { id: sparkle.particle, ...boardToLayer(sparkle.x, sparkle.y), unsaved: true }) ?? undefined
        }
        this.sparkle?.setPaused(frozen)
    }
}
