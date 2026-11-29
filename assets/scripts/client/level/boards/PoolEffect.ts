import { _decorator, Component, type Node, Sprite, SpriteFrame, Texture2D } from 'cc'
import { modResources } from '@/client/content/ModResources'
import { KernelBatch, type KernelQuadSource, loadKernelMaterial } from '@/client/render/KernelBatch'
import { uiNode } from '@/client/view/uiNode'
import { gameClock } from '@/core/GameClock'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import type { BoardWaterPresentation } from '@/shared/content/presentation'
import { kernel } from '@/shared/kernel/index'

const { ccclass } = _decorator

/** A pool's water with its animated look (BoardWaterPresentation.animated). */
type AnimatedWater = BoardWaterPresentation & { readonly animated: NonNullable<BoardWaterPresentation['animated']> }

/** The water's cells across and down (PoolEffect::PoolEffectDraw): 15 by 5, their corners 16 by 6. */
const COLUMNS = 15, ROWS = 5, CORNERS = (COLUMNS + 1) * (ROWS + 1), QUADS = COLUMNS * ROWS
/**
 * Where the mesh lies from the static picture's corner (IMAGE_POOL at 34, 278): the water's at 35, 279 over the
 * picture's size, the caustics' at 45, 288, 704 by 150.
 */
const MESH = { x: 1, y: 1 }, CAUSTICS = { x: 11, y: 10, width: 704, height: 150 }
/** The caustics' picture (CAUSTIC_IMAGE_WIDTH, _HEIGHT) and the grayscale (IMAGE_POOL_CAUSTIC_EFFECT) it is made of. */
const CAUSTIC_WIDTH = 128, CAUSTIC_HEIGHT = 64, GRAY = 256
/** At most this many ticks in one frame, as after a stall. */
const MAX_TICKS = 20

/** A layer's mesh corners, column by column down each: board place, place in its texture and alpha (0 to 255). */
interface PoolLayer {
    readonly x: Float64Array
    readonly y: Float64Array
    readonly u: Float64Array
    readonly v: Float64Array
    readonly alpha: Uint8Array
}

/** A board rectangle: vertices outside it are drawn clear (PoolEffect::PoolEffectDraw's mClipRect). */
interface PoolClip { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

type PoolLayers = [base: PoolLayer, shading: PoolLayer, caustics: PoolLayer]

const corner = (column: number, row: number) => column * (ROWS + 1) + row

/**
 * PoolEffect::PoolEffectDraw's meshes with 3D acceleration, where they lie: the water's base and its shading (one
 * place and alpha for both) over the static picture, `at` its corner on the board and `size` its size, and the
 * caustics. Their places in their textures are swayPool's.
 */
export function poolMesh(night: boolean, at: { x: number, y: number }, size: { width: number, height: number }, clip?: PoolClip): PoolLayers {
    const inside = (x: number, y: number) => !clip || x >= clip.x && x < clip.x + clip.width && y >= clip.y && y < clip.y + clip.height
    const places = () => ({ x: new Float64Array(CORNERS), y: new Float64Array(CORNERS), alpha: new Uint8Array(CORNERS) })
    const textured = (place: ReturnType<typeof places>): PoolLayer => ({ ...place, u: new Float64Array(CORNERS), v: new Float64Array(CORNERS) })
    const water = places(), lights = places()
    for (let column = 0; column <= COLUMNS; column++) {
        for (let row = 0; row <= ROWS; row++) {
            const index = corner(column, row)
            const x = at.x + MESH.x + column * size.width / COLUMNS, y = at.y + MESH.y + row * size.height / ROWS
            water.x[index] = x
            water.y[index] = y
            water.alpha[index] = inside(x, y) ? 255 : 0
            const lightX = at.x + CAUSTICS.x + CAUSTICS.width / COLUMNS * column, lightY = at.y + CAUSTICS.y + CAUSTICS.height / ROWS * row
            lights.x[index] = lightX
            lights.y[index] = lightY
            // Faint along the top and the sides, fainter at night, and lighter right of the middle by day.
            lights.alpha[index] = !inside(lightX, lightY) ? 0
                : column === 0 || column === COLUMNS || row === 0 ? 0x20 : night ? 0x30 : column <= 7 ? 0xC0 : 0x80
        }
    }
    return [textured(water), textured(water), textured(lights)]
}

/** Each layer's sway by mesh row (its u) and by mesh column (its v), at the count being drawn. */
const rowSway = [new Float64Array(ROWS + 1), new Float64Array(ROWS + 1), new Float64Array(ROWS + 1)]
const columnSway = [new Float64Array(COLUMNS + 1), new Float64Array(COLUMNS + 1), new Float64Array(COLUMNS + 1)]

/**
 * The meshes' places in their textures at `counter` (mPoolCounter), their inner corners swaying, the edges still: the
 * base and the shading over their picture, 0 to 1 across, the caustics across theirs twice.
 */
export function swayPool(layers: PoolLayers, counter: number): PoolLayers {
    // 1096 (0x47140A) turns the counter by 2 pi, as the decompiles have it; PvZ-Portable halves it.
    const phase = counter * 2 * Math.PI
    const t1 = phase / 800, t2 = phase / 150, t3 = phase / 900, t4 = phase / 800, t5 = phase / 110
    const [base, shading, caustics] = layers, [baseU, shadingU, lightU] = rowSway, [baseV, shadingV, lightV] = columnSway
    for (let row = 1; row < ROWS; row++) {
        const yPhase = row * 3 * 2 * Math.PI / ROWS
        baseU[row] = Math.sin(yPhase + t2) * 0.002 + Math.sin(yPhase + t1) * 0.005
        shadingU[row] = Math.sin(yPhase * 0.2 + t2) * 0.015 + Math.sin(yPhase * 0.2 + t1) * 0.012
        lightU[row] = Math.sin(yPhase + t1 * 1.5) * 0.004 + Math.sin(yPhase + t2 * 1.5) * 0.005
    }
    for (let column = 1; column < COLUMNS; column++) {
        const xPhase = column * 3 * 2 * Math.PI / COLUMNS
        baseV[column] = Math.sin(xPhase + t5) * 0.01 + Math.sin(xPhase + t3) * 0.015 + Math.sin(xPhase + t4) * 0.005
        shadingV[column] = Math.sin(xPhase * 0.2 + t5) * 0.005 + Math.sin(xPhase * 0.2 + t3) * 0.015 + Math.sin(xPhase * 0.2 + t4) * 0.02
        lightV[column] = Math.sin(xPhase * 4 + t5 * 2.5) * 0.005 + Math.sin(xPhase * 2 + t3 * 2.5) * 0.04 + Math.sin(xPhase * 3 + t4 * 2.5) * 0.02
    }
    for (let column = 0; column <= COLUMNS; column++) {
        for (let row = 0; row <= ROWS; row++) {
            const index = corner(column, row), u = column / COLUMNS, v = row / ROWS
            const sways = column !== 0 && column !== COLUMNS && row !== 0 && row !== ROWS
            base.u[index] = u + (sways ? baseU[row] : 0)
            base.v[index] = v + (sways ? baseV[column] : 0)
            shading.u[index] = u + (sways ? shadingU[row] : 0)
            shading.v[index] = v + (sways ? shadingV[column] : 0)
            caustics.u[index] = 2 * u + (sways ? lightU[row] : 0)
            caustics.v[index] = 2 * v + (sways ? lightV[column] : 0)
        }
    }
    return layers
}

/** The caustics' alpha by the two looks' average (0 to 255): light from 128, lightest at 160, at a third. */
const CAUSTIC_ALPHA = Uint8Array.from({ length: 256 }, (_, a) => Math.floor((a >= 160 ? 255 - 2 * (a - 160) : a >= 128 ? 5 * (a - 128) : 0) / 3))
/** Each pixel column's place across the grayscale, for each of the two looks. */
const lookColumns = [new Int32Array(CAUSTIC_WIDTH), new Int32Array(CAUSTIC_WIDTH)]

/** A white picture of the caustics' size, whose alpha causticPixels writes. */
function whitePixels(): Uint8Array<ArrayBuffer> {
    return new Uint8Array(CAUSTIC_WIDTH * CAUSTIC_HEIGHT * 4).fill(255)
}

/**
 * PoolEffect::UpdateWaterEffect at `counter`: the caustics' picture, white (`rgba`'s colour is left as it is) whose
 * alpha is two scrolling looks into the grayscale (256 by 256) averaged. A look is BilinearLookupFixedPoint's, in
 * unsigned 32-bit 16.16 fixed point: the pixels' own places (x, y << 17) have no fraction, so each look's four weights
 * are the same at every pixel of a count, and only its places move by the pixel.
 */
export function causticPixels(gray: Uint8Array, counter: number, rgba = whitePixels()): Uint8Array<ArrayBuffer> {
    const pool0 = (counter << 16) >>> 0, pool1 = (((counter & 65535) + 1) << 16) >>> 0
    // The first look goes back across by pool1 / 6 and down by pool0 / 8, the second across by pool0 / 10.
    const back = Math.floor(pool1 / 6), down = pool0 >>> 3, across = Math.floor(pool0 / 10)
    const firstU1 = (-back & 0xFFFE) + 1, firstV1 = (down & 0xFFFE) + 1, secondU1 = (across & 0xFFFE) + 1
    const firstU0 = 65536 - firstU1, firstV0 = 65536 - firstV1, secondU0 = 65536 - secondU1
    // Their weights (u0 v1, u1 v1, u0 v0, u1 v0), rounded down as the original's sums are; the second look's v has no
    // fraction (v1 1, v0 65535).
    const f01 = (firstU0 * firstV1) >>> 16, f11 = (firstU1 * firstV1) >>> 16, f00 = (firstU0 * firstV0) >>> 16, f10 = (firstU1 * firstV0) >>> 16
    const s01 = secondU0 >>> 16, s11 = secondU1 >>> 16, s00 = (secondU0 * 65535) >>> 16, s10 = (secondU1 * 65535) >>> 16
    const [firstColumns, secondColumns] = lookColumns
    for (let x = 0; x < CAUSTIC_WIDTH; x++) {
        firstColumns[x] = (((x << 17) - back) >>> 16) & 255
        secondColumns[x] = (((x << 17) + across) >>> 16) & 255
    }
    for (let y = 0, alpha = 3; y < CAUSTIC_HEIGHT; y++) {
        const firstRow0 = (((((256 - y) << 17) + down) >>> 16) & 255) * GRAY, firstRow1 = (firstRow0 + GRAY) % (GRAY * GRAY)
        const secondRow0 = ((2 * y) & 255) * GRAY, secondRow1 = (secondRow0 + GRAY) % (GRAY * GRAY)
        for (let x = 0; x < CAUSTIC_WIDTH; x++, alpha += 4) {
            const firstU = firstColumns[x], firstNext = (firstU + 1) & 255, secondU = secondColumns[x], secondNext = (secondU + 1) & 255
            const first = (((f01 * gray[firstRow1 + firstU]) >>> 16) + ((f11 * gray[firstRow1 + firstNext]) >>> 16)
                + ((f00 * gray[firstRow0 + firstU]) >>> 16) + ((f10 * gray[firstRow0 + firstNext]) >>> 16)) & 0xFF
            const second = (((s01 * gray[secondRow1 + secondU]) >>> 16) + ((s11 * gray[secondRow1 + secondNext]) >>> 16)
                + ((s00 * gray[secondRow0 + secondU]) >>> 16) + ((s10 * gray[secondRow0 + secondNext]) >>> 16)) & 0xFF
            rgba[alpha] = CAUSTIC_ALPHA[(first + second) >> 1]
        }
    }
    return rgba
}

/** A layer's quads as a batch draws them: its corners' board places, their places in the texture and their alpha. */
function layerSource(layer: PoolLayer): KernelQuadSource {
    return {
        writeQuads(positions, vertices, opacity, stride, capacity, placement) {
            const quads = Math.min(QUADS, capacity)
            for (let quad = 0; quad < quads; quad++) {
                const column = Math.floor(quad / ROWS), row = quad % ROWS
                // The batch's corners: bottom left, bottom right, top left, top right.
                for (let at = 0; at < 4; at++) {
                    const index = corner(column + (at & 1), row + (at & 2 ? 0 : 1)), offset = (quad * 4 + at) * stride
                    positions[offset] = layer.x[index]
                    positions[offset + 1] = -layer.y[index]
                    positions[offset + 2] = 0
                    vertices[offset + 3] = layer.u[index]
                    vertices[offset + 4] = layer.v[index]
                    vertices[offset + 5] = vertices[offset + 6] = vertices[offset + 7] = 1
                    vertices[offset + 8] = layer.alpha[index] * opacity
                }
            }
            if (placement && quads) kernel().placeQuads(positions, quads, stride, placement)
            return quads
        },
    }
}

/**
 * The pool's water with 3D acceleration (PoolEffect, BoardWaterPresentation.animated): a node of three batches, the
 * base, the shading and the caustics, drawn in turn. Its counter goes on a tick at a time of the game's clock unless
 * it stands `still`; each new count sways the meshes and makes the caustics' picture anew.
 */
@ccclass('PoolEffect')
export class PoolEffect extends Component {
    /** Board::Update leaves mPoolCounter while the level stands still, an ice-shroom's freeze is on or the zombies won. */
    still = false
    private ticks = 0
    private shown = -1
    private setup?: {
        gray: Uint8Array, pixels: Uint8Array<ArrayBuffer>, texture: Texture2D, layers: PoolLayers
        batches: { batch: KernelBatch, source: KernelQuadSource, frame: SpriteFrame }[]
    }

    /**
     * Its node in `parent` at once, so it is drawn where it was put among what comes after; drawn once its pictures are
     * loaded. `water` places it on the board (its static `image`'s corner, `x`, `y`); `offsetY` moves it, as the
     * almanac draws it 145 up.
     */
    static attach(parent: Node, water: AnimatedWater, options: { night: boolean, clip?: PoolClip, offsetY?: number }): PoolEffect {
        const node = uiNode({ name: 'PoolEffect', parent, anchor: { x: 0, y: 1 } }).node
        const effect = node.addComponent(PoolEffect)
        void effect.load({ ...water, y: water.y + (options.offsetY ?? 0) }, options.night, options.clip)
            .catch(error => { if (node.isValid) console.error('[PoolEffect] Failed to load the pool water', error) })
        return effect
    }

    private async load(water: AnimatedWater, night: boolean, clip?: PoolClip): Promise<void> {
        const look = water.animated
        const [picture, base, shading, grayscale] = await Promise.all([modResources.sprite(water.image), modResources.sprite(look.base),
            modResources.sprite(look.shading), modResources.spritePixels(look.caustics), loadKernelMaterial()])
        if (!this.node?.isValid) return
        // The grayscale's blue (its pixels' low byte), every `scale`th of a denser picture's.
        const { scale } = grayscale, gray = new Uint8Array(GRAY * GRAY)
        for (let y = 0; y < GRAY; y++) for (let x = 0; x < GRAY; x++) gray[y * GRAY + x] = grayscale.rgba[(y * scale * grayscale.width + x * scale) * 4 + 2]
        const texture = new Texture2D()
        texture.reset({ width: CAUSTIC_WIDTH, height: CAUSTIC_HEIGHT, format: Texture2D.PixelFormat.RGBA8888 })
        texture.setWrapMode(Texture2D.WrapMode.REPEAT, Texture2D.WrapMode.REPEAT)
        const causticFrame = new SpriteFrame()
        causticFrame.texture = texture
        // ModResources' sprites are whole pictures in textures of their own: a place across one is its place in the texture.
        const layers = poolMesh(night, water, picture.originalSize, clip)
        const batches = [base, shading, causticFrame].map((frame, index) => {
            const batch = uiNode({ name: ['Base', 'Shading', 'Caustics'][index], parent: this.node, anchor: { x: 0, y: 1 } }).node.addComponent(KernelBatch)
            batch.sizeMode = Sprite.SizeMode.CUSTOM
            return { batch, source: layerSource(layers[index]), frame }
        })
        this.setup = { gray, pixels: whitePixels(), texture, layers, batches }
        this.show(Math.floor(this.ticks))
    }

    protected update(dt: number): void {
        if (!this.still) this.ticks += Math.min(MAX_TICKS, gameClock.delta(dt) * TICKS_PER_SECOND)
        const counter = Math.floor(this.ticks)
        if (counter !== this.shown) this.show(counter)
    }

    private show(counter: number): void {
        const setup = this.setup
        if (!setup) return
        this.shown = counter
        swayPool(setup.layers, counter)
        setup.texture.uploadData(causticPixels(setup.gray, counter, setup.pixels))
        for (const { batch, source, frame } of setup.batches) batch.setSource(source, frame, QUADS)
    }

    protected onDestroy(): void {
        this.setup?.texture.destroy()
    }
}
