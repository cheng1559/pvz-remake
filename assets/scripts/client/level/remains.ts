import type { Node } from 'cc'
import { boardToLayer, type LevelStage, type StageEvent } from '@/client/level/LevelStage'
import { clipNamed, prepareClips, showClip } from '@/client/reanim/clips'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { uiNode } from '@/client/view/uiNode'

/**
 * What a mower takes without flattening it (Zombie::MowDown): REANIM_PUFF two above it and the mower's cloud one above,
 * with the splat, for a zombie at (`x`, `y`), among what is drawn with `entityId`.
 */
export function mowerPuff(stage: Parameters<StageEvent>[0], x: number, y: number, order: number, entityId: number): void {
    void SoundSystem.play(SoundEffect.Splat, { foley: true })
    stage.particle('pvz:mowercloud', x + 110, y, order + 1)
    playRemains(stage, 'MowerPuff', 'pvz:puff', x, y, order + 2, entityId)
}

/** How a boardPlayer is drawn: turned round, at its size or another. */
export interface BoardPlayerLook { mirrored?: boolean, scaleX?: number, scaleY?: number }

/** How a clip of playRemains is drawn, faster or slower by a factor too. */
export interface RemainsLook extends BoardPlayerLook { rateScale?: number }

/** A player of its own on the board at (`x`, `y`), with its node, at a draw order: among what is drawn with an entity, or after the rest. */
export function boardPlayer(stage: Pick<LevelStage, 'layer' | 'addScenery'>, name: string, x: number, y: number, order: number, entityId?: number,
    { mirrored = false, scaleX = 1, scaleY = scaleX }: BoardPlayerLook = {}): { node: Node, player: ReanimPlayer } {
    const node = uiNode({ name, parent: stage.layer, position: boardToLayer(x, y), anchor: { x: 0, y: 1 } }).node
    if (mirrored || scaleX !== 1 || scaleY !== 1) node.setScale(mirrored ? -scaleX : scaleX, scaleY, 1)
    stage.addScenery(node, order, entityId)
    return { node, player: uiNode({ name: 'Animation', parent: node }).node.addComponent(ReanimPlayer) }
}

/**
 * The presentation's clip `id` played once where an entity was (`x`, `y` on the board, the clip's own place from there),
 * at a draw order among what is drawn with that entity (`entityId`), by the factor the server picked (`rateScale`).
 */
export function playRemains(stage: Parameters<StageEvent>[0], name: string, id: string, x: number, y: number, order: number, entityId: number,
    { rateScale = 1, ...look }: RemainsLook = {}): void {
    const clip = clipNamed(stage.content.presentation.clips, id)
    const { node, player } = boardPlayer(stage, name, x, y, order, entityId, look)
    const end = () => { if (node.isValid) node.destroy() }
    void prepareClips([clip]).then(() => {
        if (node.isValid) showClip(player, clip, { rateScale, onFinish: end })
    }).catch(error => {
        end()
        console.error(`[Level] Failed to play ${clip.reanimId}`, error)
    })
}
