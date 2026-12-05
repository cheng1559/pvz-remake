import { Color, type Node, Mask, Sprite, type SpriteFrame, type UIOpacity, type UITransform } from 'cc'
import { modResources } from '@/client/content/ModResources'
import type { ParticlePlayer } from '@/client/particle/ParticlePlayer'
import { uiNode } from '@/client/view/uiNode'
import { cellPosition, type IceTrail, isWaterCell, pixelColumn, sideColumn, sideX } from '@/shared/content/gameplay'
import { renderOrder } from '@/shared/content/renderOrder'
import type { WorldSnapshot } from '@/shared/protocol'
import { boardToLayer, type LevelStage } from './LevelStage'

/**
 * Board::DrawIce: the ice lies 20 below the top of its row's cells, from 13 past its end, IMAGE_ICE_CAP at its end; it
 * fades over its last FADE ticks.
 */
const DOWN = 20, INSET = 13, FADE = 10
/**
 * Board::UpdateIce: PARTICLE_ICE_SPARKLE at its end, at the top of its row, its sparkles over the ice from there; its
 * alpha the ice's ticks left over SPARKLE_FADE, out of 255, so that it fades long before the ice does.
 */
const SPARKLE = 'pvz:icesparkle', SPARKLE_FADE = 10
const ICE = 'pvz:ice', CAP = 'pvz:ice_cap'

type Stage = Pick<LevelStage, 'layer' | 'content' | 'level' | 'terrain' | 'addScenery' | 'spawnParticle'>

/** A stretch of a trail over cells of land, cut off where the ice ends: its tiles keep their place on the board. */
interface Stretch { clip: Node, transform: UITransform, tiles: Node, left: number, right: number }

/**
 * One trail as it is drawn: in its side's own board x, the whole turned round for the plants'; where it was placed to end
 * (`edge`), whether that is on land (`dry`), and its sparkle's alpha, so that each is set again only as it changes.
 */
interface Drawn { root: Node, opacity: UIOpacity, cap: Node, stretches: Stretch[], sparkle?: ParticlePlayer, terrain: unknown, edge?: number, dry?: boolean, alpha?: number }

/**
 * The ice zombonis left (WorldSnapshot.iceTrails; Board::DrawIce and UpdateIce): each trail's ice tiled from its end to
 * the board's far side, its cap at its end and its sparkle there, fading as it melts, the sparkle from long before. Not
 * in the original: none over water, and the plants' side's is the mirror image of the zombies', its sparkle too.
 */
export class BoardIceTrails {
    private readonly drawn = new Map<string, Drawn>()
    private frames?: { ice: SpriteFrame, cap: SpriteFrame }
    private loading?: Promise<void>

    constructor(private readonly stage: Stage) {}

    /** The trails of a frame. */
    sync(trails: WorldSnapshot['iceTrails']): void {
        if (!trails?.length && !this.drawn.size) return
        if (trails?.length && !this.frames) {
            this.loading ??= Promise.all([modResources.sprite(ICE), modResources.sprite(CAP)]).then(([ice, cap]) => { this.frames = { ice, cap } })
            return
        }
        const seen = new Set<string>()
        for (const trail of trails ?? []) {
            const key = `${trail.row} ${trail.team}`
            seen.add(key)
            let drawn = this.drawn.get(key)
            if (drawn && drawn.terrain !== this.stage.terrain) {
                this.remove(key, drawn)
                drawn = undefined
            }
            if (!drawn) this.drawn.set(key, drawn = this.draw(trail))
            this.place(drawn, trail)
        }
        for (const [key, drawn] of this.drawn) if (!seen.has(key)) this.remove(key, drawn)
    }

    private remove(key: string, drawn: Drawn): void {
        drawn.sparkle?.stop()
        if (drawn.root.isValid) drawn.root.destroy()
        this.drawn.delete(key)
    }

    /** A trail's nodes: its stretches of land, each tiled across from the board's far side, and its cap. */
    private draw({ row, team }: IceTrail): Drawn {
        const { layer, content, level, terrain } = this.stage, board = content.definitions.boards[level.board], { ice, cap } = this.frames!
        const { left, right } = board.bounds, top = cellPosition(board, row, 0).y + DOWN, mirrored = team === 'plants'
        // In the side's own x: the plants' is drawn from the board's right, turned round.
        const { node: root, opacity } = uiNode({ name: 'IceTrail', parent: layer, position: boardToLayer(mirrored ? right : left, top), opacity: 255 })
        if (mirrored) root.setScale(-1, 1, 1)
        this.stage.addScenery(root, renderOrder('ground', row, 2))
        const width = ice.originalSize.width, height = ice.originalSize.height
        const stretches: Stretch[] = []
        // The runs of land cells, in the side's own columns: none over water.
        for (let column = 0; column < board.columns; column++) {
            if (isWaterCell(terrain, row, sideColumn(board, column, team))) continue
            const from = column === 0 ? left : cellPosition(board, row, column).x
            const to = column === board.columns - 1 ? right : cellPosition(board, row, column + 1).x
            const last = stretches[stretches.length - 1]
            if (last && last.right === from) { last.right = to; continue }
            const { node: clip, transform } = uiNode({ name: 'Stretch', parent: root, anchor: { x: 0, y: 1 }, size: { width: 0, height }, mask: Mask.Type.GRAPHICS_RECT })
            const tiles = uiNode({ name: 'Tiles', parent: clip }).node
            // Board::DrawIce: whole tiles back from the board's far side, the first cut short.
            for (let x = right - width; x > left - width; x -= width) {
                uiNode({ name: 'Ice', parent: tiles, anchor: { x: 0, y: 1 }, position: { x: x - left, y: 0 }, sprite: { frame: ice, sizeMode: Sprite.SizeMode.RAW, trim: false } })
            }
            stretches.push({ clip, transform, tiles, left: from, right: to })
        }
        const capNode = uiNode({ name: 'Cap', parent: root, anchor: { x: 0, y: 1 }, sprite: { frame: cap, sizeMode: Sprite.SizeMode.RAW, trim: false } }).node
        return { root, opacity: opacity!, cap: capNode, stretches, terrain }
    }

    /** Where it ends this frame, and how far it has melted. */
    private place(drawn: Drawn, trail: IceTrail): void {
        const opacity = Math.max(0, Math.min(255, Math.trunc(255 * trail.ticks / FADE)))
        if (drawn.opacity.opacity !== opacity) drawn.opacity.opacity = opacity
        const { content, level, terrain } = this.stage, board = content.definitions.boards[level.board]
        const moved = drawn.edge !== trail.edge
        if (moved) {
            drawn.edge = trail.edge
            const { left } = board.bounds, from = trail.edge + INSET
            for (const stretch of drawn.stretches) {
                const start = Math.max(stretch.left, from), width = Math.max(0, stretch.right - start)
                stretch.clip.active = width > 0
                if (!width) continue
                stretch.clip.setPosition(start - left, 0)
                stretch.transform.setContentSize(width, stretch.transform.contentSize.height)
                stretch.tiles.setPosition(left - start, 0)
            }
            // Its cap and its sparkle are at its end, unless that is over water.
            drawn.dry = !isWaterCell(terrain, trail.row, sideColumn(board, Math.max(0, pixelColumn(board, trail.edge)), trail.team))
            drawn.cap.active = drawn.dry
            drawn.cap.setPosition(trail.edge - left, 0)
        }
        if (!drawn.dry) {
            drawn.sparkle?.stop()
            drawn.sparkle = undefined
            return
        }
        const spawns = !drawn.sparkle?.isValid
        if (spawns || moved) {
            const end = boardToLayer(sideX(board, trail.edge, trail.team), cellPosition(board, trail.row, 0).y)
            if (spawns) {
                // Its sparkles lie right of it: the plants' side's, turned round, over its ice to the left.
                drawn.sparkle = this.stage.spawnParticle(renderOrder('ground', trail.row, 3), { id: SPARKLE, ...end, unsaved: true, mirrored: trail.team === 'plants' }) ?? undefined
                drawn.alpha = undefined
            } else drawn.sparkle?.node.setPosition(end.x, end.y)
        }
        const alpha = Math.min(255, Math.trunc(trail.ticks / SPARKLE_FADE))
        if (drawn.sparkle && alpha !== drawn.alpha) {
            drawn.sparkle.overrideColor(new Color(255, 255, 255, alpha))
            drawn.alpha = alpha
        }
    }
}
