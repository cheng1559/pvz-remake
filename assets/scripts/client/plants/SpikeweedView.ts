import type { StageEvent } from '@/client/level/LevelStage'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { type BoardDefinition, isWaterCell, type TerrainTable } from '@/shared/content/gameplay'
import { PlantView } from './PlantView'

/** A spikeweed (Spikeweed): how low it lies goes by its cell, and its spikes are heard. Its own: nothing. */
export class SpikeweedView extends PlantView {
    /**
     * PlantDrawHeightOffset: it lies 15 low (its clips'), in water not at all; in the bottom row 12, in its last columns on a
     * board of six rows 1.
     */
    riseAt(board: Pick<BoardDefinition, 'rows'>, terrain: TerrainTable, row: number, column: number): number {
        if (isWaterCell(terrain, row, column)) return 15
        if (row !== board.rows - 1) return 0
        return column < 7 ? 3 : board.rows === 6 ? 14 : 0
    }

    /** Plant::SpikeweedAttack: a throw, at its own pitch. */
    static readonly raised: StageEvent = () => {
        void SoundSystem.play(SoundEffect.Throw)
    }
}
