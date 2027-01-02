import type { GridItemSnapshot } from '@/shared/protocol/index'
import { getAtlasFrame } from '@/client/render/atlasFrame'
import { createOffBoardGridItem } from '@/client/view/offBoard'
import { modResources } from '@/client/content/ModResources'
import type { PresentationDefinitions } from '@/shared/content/presentation'
import { SEED_PACKET_SIZE } from '@/shared/content/gameplay'
import { _decorator, Color, Component, isValid, Node, Rect, Size, Sprite, SpriteFrame, Vec2 } from 'cc'
import type { BitmapFontAssets } from '@/client/font/BitmapFontAssets'
import { FontMetricsUtil, FontRenderer } from '@/client/font'
import type { FontConfig, FontLayerConfig } from '@/client/font/FontRenderer.d'
import { uiNode } from '@/client/view/uiNode'
import { PlantPreview } from './PlantPreview'
import { ZombiePreview } from './ZombiePreview'
import { PacketGridItem } from './PacketGridItem'
import { SEED_PACKET_WIDTH } from './packetPicture'
import { supersampleSprites } from '@/client/render/KernelBatch'
import { ReanimPlayer } from '@/client/reanim/ReanimPlayer'
/** Mods take the atlas cells from here as they always have. */
export { getAtlasFrame } from '@/client/render/atlasFrame'

export { SEED_PACKET_WIDTH }
export const SEED_PACKET_HEIGHT = SEED_PACKET_SIZE.height
/** SEED_IMITATER: its packet has a background of its own and no mobile selection frame. */
export function isImitaterSeed(plant: string | undefined): boolean {
    return plant === 'pvz:imitater'
}

const SEED_PACKET_ATLAS_COLUMNS = 9
const BACKGROUND_IMITATER = 0
const BACKGROUND_UPGRADE = 1
const BACKGROUND_NORMAL = 2
const COST_BASELINE_X = 32
const COST_BASELINE_Y = 64

/**
 * One mobile selection bracket from its packet corner, in packet units, traced from the former 100x140
 * selected_packet_2 image: a black outline around a tinted stroke, each with a rounded outer corner.
 */
const SELECTION_BRACKET = [
    { inset: 0, radius: 2, points: [[16.5, 0], [16.5, 6.5], [6.5, 6.5], [6.5, 26], [0, 26]] },
    { inset: 2, radius: 1, points: [[15, 2], [15, 5], [5, 5], [5, 24], [2, 24]] },
] as const


export interface SeedPacketRenderArgs {
    definitions: PresentationDefinitions
    node?: Node
    name?: string
    parent: Node
    layer?: number
    x: number
    y: number
    scale?: number
    /** A plant seed's packet: the plant it shows (by its view), whether or not there is a plant behind it yet. */
    plant?: string
    /** A zombie seed's zombie type, drawn instead of a plant (SEED_ZOMBIE_*). */
    zombie?: string
    /** A grave or crater seed's packet: the type of the thing of a cell it draws instead of a plant. */
    gridItem?: GridItemSnapshot['typeId']
    cost?: number
    drawCost?: boolean
    upgrade?: boolean
    costFont?: BitmapFontAssets | null
}



/** SeedPacket DrawSeedPacket: drawn larger than 1x, any packet uses the 2x IMAGE_SEEDPACKET_LARGER instead of its IMAGE_SEEDS cel. */
@_decorator.ccclass('SeedPacketBackground')
class SeedPacketBackground extends Component {
    initialize(sprite: Sprite, args: SeedPacketRenderArgs, scale: number): void {
        const { plant, upgrade } = args
        const frame = scale > 1 ? modResources.sprite('seedpacket_larger') : modResources.sprite('seeds').then(frame => getAtlasFrame(frame,
            isImitaterSeed(plant) ? BACKGROUND_IMITATER : upgrade ? BACKGROUND_UPGRADE : BACKGROUND_NORMAL,
            SEED_PACKET_WIDTH, SEED_PACKET_HEIGHT, SEED_PACKET_ATLAS_COLUMNS))
        void frame.then(frame => {
            if (isValid(this.node, true)) sprite.spriteFrame = frame
        }).catch(error => {
            if (isValid(this.node, true)) console.error('[SeedPacket] Failed to load background', error)
        })
    }
}

export class SeedPacketRenderer {
    static drawSelectionFrame(parent: Node, definitions: PresentationDefinitions): Node {
        const { node, graphics } = uiNode({ name: 'SelectedHighlight', parent, layer: parent.layer,
            anchor: { x: 0, y: 1 }, size: { width: SEED_PACKET_WIDTH, height: SEED_PACKET_HEIGHT }, graphics: true })
        const colors = [Color.BLACK, new Color(...definitions.seedPackets.selection.color)]
        SELECTION_BRACKET.forEach(({ inset, radius, points }, layer) => {
            // Mirror the bracket into each corner; y grows downward from the packet's top-left.
            for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
                const at = (x: number, y: number): [number, number] =>
                    [dx > 0 ? x : SEED_PACKET_WIDTH - x, -(dy > 0 ? y : SEED_PACKET_HEIGHT - y)]
                graphics!.moveTo(...at(inset + radius, inset))
                for (const [x, y] of points) graphics!.lineTo(...at(x, y))
                graphics!.lineTo(...at(inset, inset + radius))
                graphics!.quadraticCurveTo(...at(inset, inset), ...at(inset + radius, inset))
                graphics!.close()
            }
            graphics!.fillColor = colors[layer]
            graphics!.fill()
        })
        return node
    }

    static drawSeedPacket(args: SeedPacketRenderArgs): Node {
        const scale = args.scale ?? 1
        const rootScale = scale > 1 ? 1 : scale
        const root = uiNode({
            node: args.node,
            name: args.name ?? 'SeedPacket',
            parent: args.parent,
            layer: args.layer,
            anchor: { x: 0, y: 1 },
            size: { width: SEED_PACKET_WIDTH * scale, height: SEED_PACKET_HEIGHT * scale },
            position: { x: args.x, y: args.y },
        }).node
        root.setScale(rootScale, rootScale, 1)

        this._drawBackground(root, args, scale)
        if (args.zombie) this._drawZombieIcon(root, args, scale)
        else if (args.gridItem !== undefined) this._drawGridItemIcon(root, args, args.gridItem, scale)
        else this._drawPlantIcon(root, args, scale)
        if (args.drawCost !== false && args.cost != null) {
            this._drawCost(root, args.cost, args.costFont ?? null, args.layer, scale)
        }

        return root
    }

    private static _drawBackground(root: Node, args: SeedPacketRenderArgs, scale: number) {
        const node = uiNode({
            name: 'Background',
            parent: root,
            layer: args.layer,
            position: { x: 0, y: 0 },
            size: { width: SEED_PACKET_WIDTH * Math.max(1, scale), height: SEED_PACKET_HEIGHT * Math.max(1, scale) },
            anchor: { x: 0, y: 1 },
            sprite: {
                sizeMode: Sprite.SizeMode.CUSTOM,
                trim: false,
            },
        }).node
        node.addComponent(SeedPacketBackground).initialize(node.getComponent(Sprite)!, args, scale)
    }

    private static _drawPlantIcon(root: Node, args: SeedPacketRenderArgs, scale: number) {
        if (args.plant === undefined) return
        // A seed with no plant behind it yet keeps the default place, its picture left to whatever draws one.
        const icon = uiNode({ name: 'PacketPlant', parent: root, layer: args.layer }).node
        const placement = args.definitions.plants[args.plant]?.packet?.placement ?? args.definitions.seedPackets.defaultPlacement
        const iconScale = scale > 1 ? scale : 1
        icon.addComponent(PlantPreview).initialize(args.definitions, args.plant, {
            x: placement.offsetX * iconScale, y: -(placement.offsetY + 1) * iconScale,
            scale: placement.scale * iconScale,
        }, iconScale)
    }

    /**
     * Plant::DrawSeedType for SEED_ZOMBIE_*: the cached zombie frame, with the zombie posed at (40, 40), drawn at the
     * zombie's packet offset and scale (SeedPacket::DrawSeedPacket).
     */
    private static _drawZombieIcon(root: Node, args: SeedPacketRenderArgs, scale: number) {
        const packet = args.definitions.zombies[args.zombie!]?.packet
        if (!packet) return
        const iconScale = scale > 1 ? scale : 1
        uiNode({ name: 'PacketZombie', parent: root, layer: args.layer }).node.addComponent(ZombiePreview).initialize({
            x: (packet.x + 40 * packet.scale) * iconScale, y: -(packet.y + 40 * packet.scale) * iconScale, scale: packet.scale * iconScale, from: 'reanim',
            packetScale: iconScale,
        }).setZombie(args.zombie)
    }

    /**
     * A thing of a cell off the board (a grave as it stands once risen, a fresh crater), drawn by its view, its picture's
     * corner at (x, y) at `scale`. On the lawn that corner is its presentation's `cell` from its cell's.
     */
    static drawGridItem(parent: Node, layer: number | undefined, typeId: GridItemSnapshot['typeId'], x: number, y: number, scale: number, drawn?: () => void): Node {
        const node = uiNode({ name: 'GridItem', parent, layer, anchor: { x: 0, y: 1 }, position: { x, y: -y } }).node
        node.setScale(scale, scale, 1)
        // `drawn`: its pictures are there, for what colors them.
        void createOffBoardGridItem(node, typeId).then(() => { if (isValid(node, true)) drawn?.() })
            .catch(error => console.error(`[SeedPacket] Failed to draw ${typeId}`, error))
        return node
    }

    /**
     * A grid item seed's packet: what it puts down in the picture's place (its grid item presentation's `packet`), drawn
     * by its view in a holder the packet's width, which a packet of the other side turns round. Much smaller than its
     * art, it is supersampled as a plant's picture is, its pictures and its animation (a rake's) alike.
     */
    private static _drawGridItemIcon(root: Node, args: SeedPacketRenderArgs, typeId: GridItemSnapshot['typeId'], scale: number) {
        const size = scale > 1 ? scale : 1
        const holder = uiNode({ name: 'PacketGridItem', parent: root, layer: args.layer, anchor: { x: 0, y: 1 },
            size: { width: SEED_PACKET_WIDTH * size, height: SEED_PACKET_HEIGHT * size } }).node
        const { offsetX, offsetY, scale: pictureScale } = args.definitions.gridItems[typeId]?.packet ?? args.definitions.seedPackets.defaultPlacement
        holder.addComponent(PacketGridItem).initialize(size, drawn =>
            this.drawGridItem(holder, args.layer, typeId, offsetX * size, offsetY * size, pictureScale * size, () => {
                supersampleSprites(holder)
                for (const player of holder.getComponentsInChildren(ReanimPlayer)) player.setSupersampled()
                drawn()
            }))
    }

    private static _drawCost(
        root: Node,
        cost: number,
        fontAssets: BitmapFontAssets | null,
        layer: number | undefined,
        scale: number,
    ) {
        if (scale > 1 && fontAssets) {
            this._drawScaledCostMatrix(root, cost, fontAssets, layer, scale)
            return
        }

        const node = uiNode({ name: 'Cost', parent: root, layer, anchor: { x: 0, y: 1 } }).node
        const renderer = node.addComponent(FontRenderer)
        if (fontAssets) {
            renderer.setFontAssets(fontAssets)
        }
        renderer.fontColor = Color.BLACK
        renderer.string = String(cost)
        renderer.forceRebuild()

        const metrics = FontMetricsUtil.getMetrics(fontAssets?.config ?? null)
        const width =
            FontMetricsUtil.measureTextWidth(fontAssets?.config ?? null, renderer.string) ||
            renderer.contentWidth
        node.setPosition(COST_BASELINE_X - width, -(COST_BASELINE_Y - metrics.ascent), 30)
    }

    private static _drawScaledCostMatrix(
        root: Node,
        cost: number,
        fontAssets: BitmapFontAssets,
        layer: number | undefined,
        scale: number,
    ) {
        const text = String(cost)
        const config = fontAssets.config.json as FontConfig | null
        if (!config?.layers?.length) return

        const chars = this._resolveFontChars(config, text)
        const textWidth = this._measureMatrixStringWidth(config, chars)
        const originX = COST_BASELINE_X - textWidth
        const originY = COST_BASELINE_Y
        const costRoot = uiNode({ name: 'Cost', parent: root, layer, anchor: { x: 0, y: 1 } }).node

        let cursorX = 0
        for (let charIndex = 0; charIndex < chars.length; charIndex++) {
            const charCode = chars[charIndex]
            const nextCode = charIndex + 1 < chars.length ? chars[charIndex + 1] : 0
            let maxX = cursorX

            for (let layerIndex = 0; layerIndex < config.layers.length; layerIndex++) {
                const fontLayer = config.layers[layerIndex]
                const texture = fontAssets.textures[layerIndex]
                const charInfo = fontLayer.chars[String(charCode)]
                if (!charInfo) continue
                const advance = charInfo.width + this._getMatrixSpacing(fontLayer, charInfo.kerning, nextCode)
                if (maxX < cursorX + advance) maxX = cursorX + advance
                // Paged HD fonts leave a glyph's rect empty on every page but its own.
                if (!texture || charInfo.rect[2] <= 0 || charInfo.rect[3] <= 0) continue

                const imageX = charInfo.offset[0] + fontLayer.offset[0] + cursorX
                const imageY = charInfo.offset[1] + fontLayer.offset[1] - fontLayer.ascent
                // Rects are logical pixels; HD atlases hold textureScale texture pixels per logical pixel, as FontRenderer reads them.
                const textureScale = fontLayer.textureScale ?? 1
                const [rx, ry, rw, rh] = charInfo.rect
                const spriteFrame = new SpriteFrame()
                spriteFrame.reset({
                    texture,
                    rect: new Rect(rx * textureScale, ry * textureScale, rw * textureScale, rh * textureScale),
                    originalSize: new Size(rw * textureScale, rh * textureScale),
                    offset: new Vec2(0, 0),
                    isRotate: false,
                })

                const charNode = uiNode({
                    name: `char_${charCode}_L${layerIndex}`,
                    parent: costRoot,
                    layer,
                    position: {
                        x: (originX + imageX) * scale,
                        y: -(originY + imageY) * scale,
                        z: 30 + Math.max(0, Math.min(255, fontLayer.baseOrder + charInfo.order + 128)) / 1000,
                    },
                    size: { width: charInfo.rect[2] * scale, height: charInfo.rect[3] * scale },
                    anchor: { x: 0, y: 1 },
                    sprite: { frame: spriteFrame, sizeMode: Sprite.SizeMode.CUSTOM, trim: false },
                }).node
                const sprite = charNode.getComponent(Sprite)
                if (sprite) {
                    sprite.color = this._resolveFontLayerColor(fontLayer, Color.BLACK)
                }
            }

            cursorX = maxX
        }
    }

    private static _resolveFontChars(config: FontConfig, text: string) {
        const chars: number[] = []
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i)
            chars.push(config.charMap[String(code)] ?? code)
        }
        return chars
    }

    private static _measureMatrixStringWidth(config: FontConfig, chars: number[]) {
        let cursorX = 0
        for (let charIndex = 0; charIndex < chars.length; charIndex++) {
            const charCode = chars[charIndex]
            const nextCode = charIndex + 1 < chars.length ? chars[charIndex + 1] : 0
            let maxX = cursorX

            for (const fontLayer of config.layers) {
                const charInfo = fontLayer.chars[String(charCode)]
                if (!charInfo) continue
                const advance = charInfo.width + this._getMatrixSpacing(fontLayer, charInfo.kerning, nextCode)
                if (maxX < cursorX + advance) maxX = cursorX + advance
            }

            cursorX = maxX
        }
        return cursorX
    }

    private static _getMatrixSpacing(
        fontLayer: FontLayerConfig,
        kerning: Record<string, number>,
        nextCode: number,
    ) {
        return nextCode === 0 ? 0 : fontLayer.spacing + (kerning[String(nextCode)] ?? 0)
    }

    private static _resolveFontLayerColor(fontLayer: FontLayerConfig, inputColor: Color) {
        const colorMult = fontLayer.colorMult
        const colorAdd = fontLayer.colorAdd
        return new Color(
            Math.min(255, Math.floor(inputColor.r * colorMult[0] / 255) + colorAdd[0]),
            Math.min(255, Math.floor(inputColor.g * colorMult[1] / 255) + colorAdd[1]),
            Math.min(255, Math.floor(inputColor.b * colorMult[2] / 255) + colorAdd[2]),
            Math.min(255, Math.floor(inputColor.a * colorMult[3] / 255) + colorAdd[3]),
        )
    }
}

