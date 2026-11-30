import { modResources } from '@/client/content/ModResources'
import { Mask, type Node, Sprite, type UITransform, Vec3 } from 'cc'
import { getAtlasFrame } from '@/client/render/atlasFrame'
import { SoundEffect, SoundSystem } from '@/client/sound/SoundSystem'
import { animateCurve } from '@/shared/content/animation'
import { uiNode } from '@/client/view/uiNode'
import { foamPlayer, seekFoam } from '@/client/view/waterFoam'
import { POOL_SPLASH, waterSplash } from '@/client/level/waterSplash'
import type { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
import type { GraveSnapshot, WorldSnapshot } from '@/shared/protocol/index'
import { graveRiseCounter } from '@/shared/content/graves'
import { cellPosition } from '@/shared/content/gameplay'
import { graveInWater, gridItemCell } from '@/shared/content/presentation'
import type { GridItemView, GridItemViewContext } from './GridItemView'
import { GraveBusterView } from '@/client/plants/GraveBusterView'

/** The atlases' looks a row. */
const COLUMNS = 5
const ROWS = 4

/**
 * A grave (GridItem::DrawGraveStone): its stone and its mound of dirt, each shown from the original atlases as far as
 * it has risen. On the board it rises with the level's intro, or from when it was put down, and a grave buster on it
 * eats it from the top; off the board (a packet's picture) it stands risen. In water it stands lower, cut off at the
 * water's line, with foam there and no mound (graves.water).
 */
export class GraveView implements GridItemView {
    /** How far the level's own graves had risen when last shown; undefined before the first time. */
    private ticks?: number
    /** It came with the level, as it started or was loaded, not put down during play: it shows none of its coming. */
    private readonly cameWithLevel: boolean

    private width = 0
    private height = 0
    private stone!: Node
    private dirt!: Node
    private stoneSize!: UITransform
    private dirtSize!: UITransform
    /** It stands in water. */
    private water = false
    /** Its stone shows, over the water's line in water; as it was drawn on the board before, none the first time. */
    private shows = false
    private showed?: boolean
    private foam?: ReanimPlayer

    constructor(private readonly context: GridItemViewContext) {
        this.cameWithLevel = context.stage?.quiet ?? true
    }

    async initialize(): Promise<void> {
        const { node, item } = this.context, grave = item as Partial<GraveSnapshot>
        const [stones, mounds] = await Promise.all(['pvz:tombstones', 'pvz:tombstone_mounds'].map(id => modResources.sprite(id)))
        const width = this.width = stones.originalSize.width / COLUMNS, height = this.height = stones.originalSize.height / ROWS
        // The first row of the lawn has its own stones, and one grave of a level the special ones.
        const cell = (grave.row === 0 ? 1 : grave.special ? 0 : 2 + (grave.variant ?? 0) % 2) * COLUMNS + (grave.variant ?? 0) % COLUMNS
        const part = (name: string, atlas: typeof stones) => {
            const clip = uiNode({ name, parent: node, anchor: { x: 0, y: 1 }, size: { width, height }, mask: Mask.Type.GRAPHICS_RECT })
            uiNode({ name: 'Image', parent: clip.node, anchor: { x: 0, y: 1 }, sprite: {
                frame: getAtlasFrame(atlas, cell, width, height, COLUMNS), sizeMode: Sprite.SizeMode.RAW, trim: false,
            } })
            return clip
        }
        const stone = part('Stone', stones), dirt = part('Dirt', mounds)
        this.stone = stone.node
        this.dirt = dirt.node
        this.stoneSize = stone.transform
        this.dirtSize = dirt.transform
        // Risen, as it stands off the board, until the board's frame (sync) says how far.
        this.layout(Infinity, 0)
    }

    /** All it draws is in its node. */
    destroy(): void {}

    sync(grave: GraveSnapshot, world: WorldSnapshot): void {
        const { stage, node, content } = this.context
        if (!stage || !node.isValid) return
        const board = content.definitions.boards[content.levels.levels[world.levelId].board]
        // Its corner is 4 left of and 9 above its cell (its presentation's `cell`), by the cell's own offset; one of the
        // plants' side is turned round within its own width, as that side's plants and zombies are.
        const mirrored = grave.team === 'plants', cell = cellPosition(board, grave.row, grave.column)
        const [cornerX, cornerY] = gridItemCell(content.presentation, grave.typeId)
        const off = graveInWater(content.presentation, stage.terrain, grave.row, grave.column)
        this.water = !!off
        node.setPosition(cell.x + grave.offsetX + cornerX - 400 + (mirrored ? this.width : 0) + (off?.x ?? 0), 300 - cell.y - grave.offsetY - cornerY - (off?.y ?? 0))
        node.setScale(mirrored ? -1 : 1, 1, 1)
        // The level's own graves rise from the intro's grave tick; a level in play has them risen.
        const ticks = world.phase === 'gameplay' || stage.intro.complete ? Infinity : stage.intro.elapsedTicks - (stage.intro.graveStartTick ?? 0)
        // CutScene::AddGraveStoneParticles, once, as the rise starts; and a grave put down in play, unless it is
        // already past its rise tick. A board shown quietly (a save put back) takes the state without them. In water there
        // is no dirt: it splashes as its stone comes out of it.
        const first = this.ticks === undefined
        if (!stage.quiet && !this.water && (grave.riseAtTick === undefined ? !first && this.ticks! < 0 && ticks >= 0
            : first && !this.cameWithLevel && world.gameplayTick <= grave.riseAtTick)) this.riseEffects(grave, world)
        this.ticks = ticks
        // mGridItemCounter starts at -delay and Board::UpdateGridItems counts it in the tick the rise starts; a grave
        // added in play starts counting the tick after (graveRiseCounter).
        const counter = graveRiseCounter(grave, world.gameplayTick) ?? ticks + 1 - grave.riseDelay
        // A grave buster on it eats it (GraveBusterView.eating).
        let eaten = 0
        for (const plant of world.plants) {
            if (plant.row !== grave.row || plant.column !== grave.column) continue
            const ticks = stage.view(plant.entityId, GraveBusterView)?.eating(plant), total = content.definitions.plants[plant.typeId]?.graveBuster?.eatTicks
            if (ticks !== undefined && total) eaten = this.eaten(ticks, total)
        }
        this.layout(counter, eaten)
        if (off && this.showed === false && this.shows && !stage.quiet) {
            // Where a zombie coming out of the pool there would (Zombie::PoolSplash(false)): one stands 30 higher in its row.
            waterSplash(stage, POOL_SPLASH, SoundEffect.PlantWater, cell.x + grave.offsetX + cornerX + this.width / 2 + off.x, cell.y + grave.offsetY - 30,
                stage.gridItemOrder(grave.typeId, grave.row) + 1, grave.entityId)
        }
        this.showed = this.shows
        this.syncFoam(grave, world.gameplayTick)
    }

    /** In water, the plain swimmer's foam over it at the water's line, while its stone shows there. */
    private syncFoam(grave: GraveSnapshot, tick: number): void {
        const { node, content } = this.context
        if (!this.water || !this.shows) {
            if (this.foam) this.foam.node.active = false
            return
        }
        const foam = this.foam ??= foamPlayer(node, content), { x, y, scale } = content.presentation.graves.water.foam
        foam.node.active = true
        foam.node.setScale(scale, scale, 1)
        if (!seekFoam(foam, tick, grave.entityId)) return
        // Its middle, wherever its frame has it.
        const middle = foam.getTrackWorldPosition(foam.trackIds[0]), at = middle && node.inverseTransformPoint(new Vec3(), middle)
        if (at) foam.node.setPosition(foam.node.position.x + this.width / 2 + x - at.x, foam.node.position.y - this.waterLine - y - at.y)
    }

    /** The water's line, below the top of the whole stone. */
    private get waterLine(): number {
        const { presentation } = this.context.content, { y, line } = presentation.graves.water
        return line - gridItemCell(presentation, this.context.item.typeId)[1] - y
    }

    /** GridItem::DrawGraveStone: pixels a grave buster has eaten off the stone's top, `ticks` left of the `total` it eats for. */
    protected eaten(ticks: number, total: number): number {
        return Math.trunc(10 + 30 * (1 - ticks / total))
    }

    /** GridItem::AddGraveStoneParticles. */
    private riseEffects(grave: GraveSnapshot, world: WorldSnapshot): void {
        const { stage, content } = this.context
        const cell = cellPosition(content.definitions.boards[content.levels.levels[world.levelId].board], grave.row, grave.column)
        stage!.particle('pvz:gravestonerise', cell.x + 14 + grave.offsetX, cell.y + 78 + grave.offsetY, stage!.gridItemOrder(grave.typeId, grave.row) + 1)
        void SoundSystem.play(SoundEffect.DirtRise, { foley: true })
    }

    /** `counter`: how far it has risen (mGridItemCounter); `eaten`: pixels a grave buster has eaten off the stone's top. */
    private layout(counter: number, eaten: number): void {
        if (!this.stone?.isValid) return
        // PvzpAnimateCurve rounds each step to whole units.
        const position = animateCurve(0, 100, counter, 1000, 0, 'ease-in-out')
        const stoneHeight = animateCurve(0, 1000, position, this.height, 0, 'ease-in-out')
        const bottomClip = animateCurve(0, 50, position, 0, 14, 'ease-in-out')
        const dirtHeight = animateCurve(500, 1000, position, this.height, 0, 'ease-in-out')
        // Its node is at the top left of the whole stone; what has risen stands on the stone's bottom.
        this.stone.setPosition(0, stoneHeight - eaten - this.height)
        const bottom = this.height - bottomClip, height = Math.max(0, (this.water ? Math.min(bottom, this.waterLine) : bottom) - this.height + stoneHeight - eaten)
        this.stoneSize.setContentSize(this.stoneSize.width, height)
        this.shows = height > 0
        // Keep the image in place while its clip loses the eaten top.
        this.stone.children[0].setPosition(0, eaten)
        this.dirt.setPosition(0, dirtHeight - this.height)
        this.dirtSize.setContentSize(this.dirtSize.width, this.water ? 0 : dirtHeight)
    }
}
