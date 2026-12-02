import type { StageEvent } from '@/client/level/LevelStage'
import { playRemains } from '@/client/level/remains'
import { POOL_SPLASH, waterSplash } from '@/client/level/waterSplash'
import { clipNamed } from '@/client/reanim/clips'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { ZombieView } from '@/client/zombies/ZombieView'
import { isWaterCell } from '@/shared/content/gameplay'
import { renderOrder } from '@/shared/content/renderOrder'
import { PLANT_WIDTH } from '@/shared/content/teams'
import type { PlantSnapshot, WorldSnapshot } from '@/shared/protocol/index'
import { integer } from '@/shared/validate'
import { PlantView, type LayerShown, type ShownPlant } from './PlantView'

/** The presentation's clips of its vines (`anim_grab`), as they lie on a zombie and on a plant, and of the splash it goes with. */
const GRAB_CLIP = 'pvz:tanglekelp-grab', PLANT_GRAB_CLIP = 'pvz:tanglekelp-grab-plant', SPLASH_CLIP = 'pvz:splash'

/** Its clip without the water round it (anim_idle_aquarium, what its packet shows too), and the one it shows in its place. */
const DRY_CLIP = 'picture', WET_CLIP = 'body'

/** Plant::UpdateTanglekelp: how big the splash it goes with is. */
const SPLASH_SCALE = 1.3

/**
 * The tangle kelp (TangleKelp): its vines are on what it has grabbed, in that one's view (ZombieView.hold, PlantView.hold).
 * Its own (TangleKelp.snapshotOwn): `phase`, and, grabbing, the `target` and the `ticks` it has held it.
 */
export class TangleKelpView extends PlantView {
    /** On the board, its vines, on a zombie and on a plant, and its splash too: they come at once. */
    protected playable(): string[] {
        const { stage, content } = this.context
        return [...super.playable(), ...(stage ? [GRAB_CLIP, PLANT_GRAB_CLIP, SPLASH_CLIP].map(clip => clipNamed(content.presentation.clips, clip).reanimId) : [])]
    }

    /** Not in the original, whose kelp is in water alone: on land it is without the water round it. */
    protected shown(layer: string, plant: ShownPlant): LayerShown | undefined {
        const state = plant.animations?.[layer], stage = this.context.stage
        if (state?.clip !== WET_CLIP || !stage || plant.row === undefined || plant.column === undefined || isWaterCell(stage.terrain, plant.row, plant.column)) {
            return super.shown(layer, plant)
        }
        return super.shown(layer, { ...plant, animations: { ...plant.animations, [layer]: { ...state, clip: DRY_CLIP } } })
    }

    protected onBoard(plant: PlantSnapshot, world: WorldSnapshot): void {
        super.onBoard(plant, world)
        const stage = this.context.stage!, { clips } = this.context.content.presentation, target = this.own(plant, 'target', integer)
        if (target === undefined) return
        const ticks = this.own(plant, 'ticks', integer) ?? 0, zombie = stage.view(target, ZombieView)
        if (zombie) zombie.hold(clipNamed(clips, GRAB_CLIP), ticks)
        else stage.view(target, PlantView)?.hold(clipNamed(clips, PLANT_GRAB_CLIP), ticks)
    }

    /**
     * Plant::UpdateTanglekelp: it has grabbed something (FOLEY_FLOOP), with a splash there: a zombie's is its own
     * (zombieSplashed), a plant's about its middle, as a zombie's in its row.
     */
    static readonly grabbed: StageEvent = (stage, event) => {
        void SoundSystem.play(SoundEffect.Floop, { foley: true })
        const { plantId, plantTypeId: typeId, x, y, row } = event.data
        if (typeof plantId !== 'number' || typeof typeId !== 'string' || typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number') return
        waterSplash(stage, POOL_SPLASH, SoundEffect.PlantWater, x + PLANT_WIDTH / 2, y - 30, stage.plantOrder({ typeId, row, x }) + 1, plantId)
    }

    /** Plant::UpdateTanglekelp: the splash where it goes, with PARTICLE_PLANTING_POOL and FOLEY_ZOMBIE_ENTERING_WATER. */
    static readonly splashed: StageEvent = (stage, event) => {
        const { x, y, row, entityId } = event.data
        if (typeof x !== 'number' || typeof y !== 'number' || typeof row !== 'number' || typeof entityId !== 'number') return
        const order = renderOrder('particle', row)
        playRemains(stage, 'KelpSplash', SPLASH_CLIP, x - 23, y + 7, order, entityId, { scaleX: SPLASH_SCALE, scaleY: SPLASH_SCALE })
        stage.particle('pvz:plantingpool', x + 31, y + 64, order)
        void SoundSystem.play(SoundEffect.ZombieEnteringWater, { foley: true })
    }
}
