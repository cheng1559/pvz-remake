import type { StageEvent } from '@/client/level/LevelStage'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import type { RemainsLook } from './RemainsSnapshot'

/**
 * What a mower takes without flattening it (Zombie::MowDown): REANIM_PUFF two above it and the mower's cloud one above,
 * with the splat, for a zombie at (`x`, `y`), among what is drawn with `entityId`.
 */
export function mowerPuff(stage: Parameters<StageEvent>[0], x: number, y: number, order: number, entityId: number): void {
    void SoundSystem.play(SoundEffect.Splat, { foley: true })
    stage.particle('pvz:mowercloud', x + 110, y, order + 1)
    playRemains(stage, 'MowerPuff', 'pvz:puff', x, y, order + 2, entityId)
}

/**
 * The presentation's clip `id` played once where an entity was (`x`, `y` on the board, the clip's own place from there),
 * at a draw order among what is drawn with that entity (`entityId`), by the factor the server picked (`rateScale`).
 */
export function playRemains(stage: Parameters<StageEvent>[0], name: string, id: string, x: number, y: number, order: number, entityId: number,
    { rateScale, ...look }: RemainsLook & { rateScale?: number } = {}): void {
    stage.remains.play({ name, x, y, order, entityId, ...look }, id, rateScale)
}
