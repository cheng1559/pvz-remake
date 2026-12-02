import type { Node } from 'cc'
import type { ClientAnimationClip } from '@/client/content/ClientAnimationRegistry'
import { clipFps, prepareClips, showClip } from '@/client/reanim/clips'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import type { EntityAttachments } from './EntityAttachments'
import { uiNode } from './uiNode'

/**
 * Zombie::AddAttachedReanim for what a plant holds an entity with (a tangle kelp's vines): `clip` in `parent`, a node of the
 * entity's, played once from `ticks` into it. The entity's view places it each frame (`placed` as it comes too).
 */
export class EntityHold {
    readonly player: ReanimPlayer

    constructor(parent: Node, attachments: EntityAttachments, readonly clip: ClientAnimationClip, ticks: number, placed: () => void) {
        const node = uiNode({ name: 'Held', parent }).node
        this.player = node.addComponent(ReanimPlayer)
        attachments.add(node, clip.reanimId)
        void prepareClips([clip]).then(() => {
            if (!node.isValid) return
            showClip(this.player, clip)
            this.player.seek(ticks / TICKS_PER_SECOND * clipFps(clip, this.player.fps) / this.player.fps)
            placed()
        }).catch(error => {
            if (node.isValid) node.destroy()
            console.error(`[Level] Failed to load ${clip.reanimId}`, error)
        })
    }

    /** It is there to place. */
    get ready(): boolean {
        return !!this.player.loadedId && this.player.node.isValid
    }
}
