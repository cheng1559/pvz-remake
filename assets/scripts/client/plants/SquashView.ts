import type { StageEvent } from '@/client/level/LevelStage'
import { playRemains } from '@/client/level/remains'
import { clipNamed } from '@/client/reanim/clips'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { cellPosition } from '@/shared/content/gameplay'
import type { RenderLayer } from '@/shared/content/renderOrder'
import type { PlantSnapshot } from '@/shared/protocol/index'
import { PlantView, type ShownPlant } from './PlantView'

/** What a squash in the air is drawn among (Plant::UpdateSquash: 305000 in its row's order). */
const LEAP_LAYER: RenderLayer = 'projectile'

/**
 * The squash (Squash): it looks, crouches and leaps on the server, which its animation plays
 * (PlantAnimationDefinition.phases); finding something and coming down are its events. Its own (Squash.snapshotOwn): `phase`.
 */
export class SquashView extends PlantView {
    /** On the board, its splash too: it comes at once as it lands in water. */
    protected playable(): string[] {
        const { stage, content } = this.context
        return [...super.playable(), ...(stage ? [clipNamed(content.presentation.clips, 'pvz:splash').reanimId] : [])]
    }

    /** From its leap on it is drawn among the row's projectiles. */
    drawnLayer(plant: PlantSnapshot): RenderLayer | undefined {
        return plant.state === 'airborne' ? LEAP_LAYER : undefined
    }

    /** Plant::DrawShadow: in the air its shadow stays on the ground, as high as in its cell. */
    protected shadowDrop(plant: ShownPlant): number {
        const { stage, content } = this.context, { state, y, row, column } = plant
        if (!stage || state !== 'airborne' || y === undefined || row === undefined || column === undefined) return 0
        return cellPosition(content.definitions.boards[stage.level.board], row, column).y - y
    }

    /** Plant::UpdateSquash: it has found something. */
    static readonly looked: StageEvent = () => { void SoundSystem.play(SoundEffect.SquashHmm, { foley: true }) }

    /** Plant::UpdateSquash: it comes down, in water with a splash, on the ground with a thump, its dust and a shake of the board. */
    static readonly landed: StageEvent = (stage, event) => {
        const { x, y, row, entityId, typeId, water } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number' || typeof typeId !== 'string') return
        const order = stage.plantOrder({ typeId, row, x }, LEAP_LAYER)
        if (water) {
            void SoundSystem.play(SoundEffect.Splat, { foley: true })
            void SoundSystem.play(SoundEffect.ZombieSplash)
            playRemains(stage, 'SquashSplash', 'pvz:splash', x - 11, y + 20, order + 1, entityId)
            return
        }
        stage.shake(1, 4, 'heavy')
        void SoundSystem.play(SoundEffect.Thump, { foley: true })
        stage.particle('pvz:dust_squash', x + 40, y + 80, order + 4)
    }
}
