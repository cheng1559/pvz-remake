import { type Node, Sprite, type SpriteFrame } from 'cc'
import { modResources } from '@/client/content/ModResources'
import { getAtlasFrame } from '@/client/render/atlasFrame'
import { SpriteBlend } from '@/client/view/SpriteBlend'
import { uiNode } from '@/client/view/uiNode'
import { animateCurve } from '@/shared/content/animation'
import { CRATER_FADE_TICKS, CRATER_WORN_TICKS } from '@/shared/content/craters'
import { cellPosition, isWaterCell } from '@/shared/content/gameplay'
import { gridItemCell } from '@/shared/content/presentation'
import type { CraterSnapshot, WorldSnapshot } from '@/shared/protocol/index'
import type { GridItemView, GridItemViewContext } from './GridItemView'
import { worldTime } from '@/client/level/LevelStage'
import { cellFloat } from '@/client/level/boards/BoardWater'

/**
 * IMAGE_CRATER and IMAGE_CRATER_FADING: a day crater's picture and a night one's, side by side; IMAGE_CRATER_WATER_DAY
 * and IMAGE_CRATER_WATER_NIGHT: a fresh water crater's and a worn one's.
 */
const COLUMNS = 2

/**
 * A crater (GridItem::DrawCrater): IMAGE_CRATER, or IMAGE_CRATER_FADING once it has less than CRATER_WORN_TICKS left,
 * the day's picture or the night's, fading out over its last CRATER_FADE_TICKS; its corner its presentation's `cell`
 * from its cell's. In a pool's water it is IMAGE_CRATER_WATER_DAY or _NIGHT, fresh or worn, and floats as the plants
 * there do (cellFloat). One of the zombies' side is turned round within its width. As `/time`'s change of time of day
 * blends the day into the night or back, its picture blends with it (LevelStage.timeBlend). Off the board (a packet's
 * picture) it is a fresh day crater.
 */
export class CraterView implements GridItemView {
    private picture?: { node: Node, sprite: Sprite, blend: SpriteBlend }
    private frames?: { fresh: SpriteFrame, worn: SpriteFrame, waterDay: SpriteFrame, waterNight: SpriteFrame }
    private shown = ''

    constructor(private readonly context: GridItemViewContext) {}

    async initialize(): Promise<void> {
        const [fresh, worn, waterDay, waterNight] = await Promise.all(['pvz:crater', 'pvz:crater_fading', 'pvz:crater_water_day',
            'pvz:crater_water_night'].map(id => modResources.sprite(id)))
        if (!this.context.node.isValid) return
        this.frames = { fresh, worn, waterDay, waterNight }
        const node = uiNode({ name: 'Crater', parent: this.context.node, anchor: { x: 0, y: 1 }, sprite: { sizeMode: Sprite.SizeMode.RAW, trim: false } })
        // A crater covers the lawn under it: its new picture whole under the old one going out.
        this.picture = { node: node.node, sprite: node.sprite!, blend: new SpriteBlend(node.sprite!, true) }
        this.show(false, false, false)
    }

    sync(crater: CraterSnapshot, world: WorldSnapshot): void {
        const { node, content, stage } = this.context
        const board = content.definitions.boards[content.levels.levels[world.levelId].board]
        const cell = cellPosition(board, crater.row, crater.column), [cornerX, cornerY] = gridItemCell(content.presentation, crater.typeId)
        const water = isWaterCell(board, crater.row, crater.column), mirrored = crater.team === 'zombies'
        const width = this.frames ? this.atlas(false, false, water).originalSize.width / COLUMNS : 0
        const float = cellFloat(board, crater.row, crater.column, world.gameplayTick)
        node.setPosition(cell.x + cornerX - 400 + (mirrored ? width : 0), 300 - cell.y - cornerY - float)
        node.setScale(mirrored ? -1 : 1, 1, 1)
        const worn = crater.ticks < CRATER_WORN_TICKS, night = (time: string) => !!board.times[time].night
        this.show(worn, night(worldTime(content, world)), water)
        // As `/time` changes the time, from the time it comes from into the one it goes to, whichever the level is at
        // meanwhile (the new one from halfway on).
        const blending = stage?.timeBlend()
        if (blending && night(blending.from) !== night(blending.to) && this.picture) {
            this.picture.blend.show(this.frame(worn, night(blending.from), water)!, this.frame(worn, night(blending.to), water)!, blending.weight)
        } else this.picture?.blend.end()
        uiNode({ node, opacity: crater.ticks < CRATER_FADE_TICKS ? animateCurve(CRATER_FADE_TICKS, 0, crater.ticks, 255, 0) : 255 })
    }

    private show(worn: boolean, night: boolean, water: boolean): void {
        const key = `${worn}|${night}|${water}`
        if (!this.picture?.node.isValid || !this.frames || key === this.shown) return
        this.shown = key
        this.picture.sprite.spriteFrame = this.frame(worn, night, water)!
    }

    /** The picture its cel is of (frame), once they are loaded. */
    private atlas(worn: boolean, night: boolean, water: boolean): SpriteFrame {
        const frames = this.frames!
        return water ? night ? frames.waterNight : frames.waterDay : worn ? frames.worn : frames.fresh
    }

    /**
     * IMAGE_CRATER's or IMAGE_CRATER_FADING's cel of the day or the night, or in water IMAGE_CRATER_WATER_DAY's or
     * _NIGHT's fresh or worn cel; none before they are loaded.
     */
    private frame(worn: boolean, night: boolean, water: boolean): SpriteFrame | undefined {
        if (!this.frames) return undefined
        const atlas = this.atlas(worn, night, water), width = atlas.originalSize.width / COLUMNS
        return getAtlasFrame(atlas, water ? worn ? 1 : 0 : night ? 1 : 0, width, atlas.originalSize.height, COLUMNS)
    }

    /** All it draws is in its node. */
    destroy(): void {}
}
