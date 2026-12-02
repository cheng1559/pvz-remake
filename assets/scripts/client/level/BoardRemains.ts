import type { Node } from 'cc'
import { clipNamed, prepareClips, showClip } from '@/client/reanim/clips'
import type { ReanimPlaybackSnapshot } from '@/client/reanim/ReanimPlaybackSnapshot'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { uiNode } from '@/client/view/uiNode'
import { boardToLayer, type LevelStage } from './LevelStage'
import type { DrawnPlace, FlameMark, RemainsPlace, RemainsSnapshot } from './RemainsSnapshot'

type Stage = Pick<LevelStage, 'layer' | 'content' | 'addScenery'>

/** One of the board's remains: gone once the clip it plays has ended. */
export class Remains {
    private readonly place: DrawnPlace
    private readonly node: Node
    private readonly player: ReanimPlayer
    private clip = ''
    /** Its clip is in memory and shown, or it has gone for want of it. */
    ready: Promise<void> = Promise.resolve()
    flame?: FlameMark

    constructor(private readonly stage: Stage, private readonly played: Set<Remains>, { mirrored = false, scaleX = 1, scaleY = scaleX, ...place }: RemainsPlace) {
        this.place = { ...place, mirrored, scaleX, scaleY }
        this.node = uiNode({ name: place.name, parent: stage.layer, position: boardToLayer(place.x, place.y), anchor: { x: 0, y: 1 } }).node
        if (mirrored || scaleX !== 1 || scaleY !== 1) this.node.setScale(mirrored ? -scaleX : scaleX, scaleY, 1)
        stage.addScenery(this.node, place.order, place.entityId)
        this.player = uiNode({ name: 'Animation', parent: this.node }).node.addComponent(ReanimPlayer)
        played.add(this)
    }

    /** It plays the presentation's clip `id` from now on, faster or slower by a factor (`rateScale`), or from where a save had it. */
    show(id: string, { rateScale, playback }: { rateScale?: number, playback?: ReanimPlaybackSnapshot } = {}): void {
        const clip = clipNamed(this.stage.content.presentation.clips, id), onFinish = () => this.destroy()
        this.clip = id
        this.ready = prepareClips([clip]).then(() => {
            // It may have gone, or on to another, meanwhile.
            if (!this.node.isValid || this.clip !== id) return
            showClip(this.player, clip, { rateScale, onFinish })
            if (!playback) return
            this.player.restore(playback)
            this.player.setOnFinish(onFinish)
        }).catch(error => {
            this.destroy()
            console.error(`[Level] Failed to play ${clip.reanimId}`, error)
        })
    }

    destroy(): void {
        this.played.delete(this)
        if (this.node.isValid) this.node.destroy()
    }

    snapshot(): RemainsSnapshot {
        return { ...this.place, clip: this.clip, playback: this.player.snapshot(), ...this.flame ? { flame: { ...this.flame } } : {} }
    }
}

/**
 * What is played on the board for itself and is no entity's, as the original's reanimations of the board: a burned
 * zombie's remains, splashes, puffs, bursts, and the flames of the board's fires (BoardFires). A save keeps them.
 */
export class BoardRemains {
    /** Those there are, in the order they came. */
    readonly played = new Set<Remains>()

    constructor(private readonly stage: Stage) {}

    /** The presentation's clip `clip`, played at a place until it ends, by the factor the server picked (`rateScale`). */
    play(place: RemainsPlace, clip: string, rateScale?: number): Remains {
        const remains = new Remains(this.stage, this.played, place)
        remains.show(clip, { rateScale })
        return remains
    }

    async snapshot(): Promise<RemainsSnapshot[]> {
        await Promise.all([...this.played].map(remains => remains.ready))
        return [...this.played].map(remains => remains.snapshot())
    }

    /** Those of a save, in place of what there was. */
    async restore(snapshots: readonly RemainsSnapshot[]): Promise<void> {
        for (const remains of [...this.played]) remains.destroy()
        await Promise.all(snapshots.map(({ clip, playback, flame, ...place }) => {
            const remains = new Remains(this.stage, this.played, place)
            if (flame) remains.flame = flame
            remains.show(clip, { playback })
            return remains.ready
        }))
    }
}
