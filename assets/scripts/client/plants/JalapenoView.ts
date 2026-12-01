import { FLAME_CLIPS } from '@/client/level/BoardFires'
import type { StageEvent } from '@/client/level/LevelStage'
import { clipNamed } from '@/client/reanim/clips'
import type { FireStrip } from '@/shared/content/gameplay'
import { FusePlantView } from './FusePlantView'
import { PlantView } from './PlantView'

/** The jalapeno (Jalapeno): its blast is flames where it burns, its event. Its own: nothing. */
export class JalapenoView extends FusePlantView {
    /** On the board, the flames too: they stand at once as it goes off. */
    protected playable(): string[] {
        const { stage, content } = this.context
        return [...super.playable(), ...(stage ? Object.values(FLAME_CLIPS).map(clip => clipNamed(content.presentation.clips, clip).reanimId) : [])]
    }

    /** Plant::DoSpecial: as it goes off it is seen and heard as any blast, and Board::DoFwoosh's flames stand where it burns. */
    static readonly burned: StageEvent = (stage, event, world) => {
        PlantView.exploded(stage, event, world)
        const { strips, team } = event.data
        if (Array.isArray(strips)) stage.fires.light(strips as unknown as FireStrip[], team === 'zombies' ? 'zombies' : 'plants')
    }
}
