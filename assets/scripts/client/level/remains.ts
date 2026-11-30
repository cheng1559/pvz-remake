import type { StageEvent } from '@/client/level/LevelStage'
import { boardToLayer } from '@/client/level/LevelStage'
import { clipNamed, prepareClips, showClip } from '@/client/reanim/clips'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { uiNode } from '@/client/view/uiNode'

/** How a clip of playRemains is drawn: faster or slower by a factor, turned round, at its size or another. */
export interface RemainsLook { rateScale?: number, mirrored?: boolean, scaleX?: number, scaleY?: number }

/**
 * The presentation's clip `id` played once where an entity was (`x`, `y` on the board, the clip's own place from there),
 * at a draw order among what is drawn with that entity (`entityId`), by the factor the server picked (`rateScale`).
 */
export function playRemains(stage: Parameters<StageEvent>[0], name: string, id: string, x: number, y: number, order: number, entityId: number,
    { rateScale = 1, mirrored = false, scaleX = 1, scaleY = scaleX }: RemainsLook = {}): void {
    const clip = clipNamed(stage.content.presentation.clips, id)
    const node = uiNode({ name, parent: stage.layer, position: boardToLayer(x, y), anchor: { x: 0, y: 1 } }).node
    if (mirrored || scaleX !== 1 || scaleY !== 1) node.setScale(mirrored ? -scaleX : scaleX, scaleY, 1)
    stage.addScenery(node, order, entityId)
    const end = () => { if (node.isValid) node.destroy() }
    const player = uiNode({ name: 'Animation', parent: node }).node.addComponent(ReanimPlayer)
    void prepareClips([clip]).then(() => {
        if (node.isValid) showClip(player, clip, { rateScale, onFinish: end })
    }).catch(error => {
        end()
        console.error(`[Level] Failed to play ${clip.reanimId}`, error)
    })
}
