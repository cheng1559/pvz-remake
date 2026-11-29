import { _decorator, Component, type Node, Sprite, SpriteFrame, Texture2D } from 'cc'
import { modResources } from '@/client/content/ModResources'
import { KernelBatch, type KernelQuadSource, loadKernelMaterial } from '@/client/render/KernelBatch'
import { uiNode } from '@/client/view/uiNode'
import { gameClock } from '@/core/GameClock'
import { TICKS_PER_SECOND } from '@/shared/content/animation'
import type { BoardWaterPresentation } from '@/shared/content/presentation'
import { kernel } from '@/shared/kernel/index'

const { ccclass } = _decorator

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
export interface PoolLayer {
    readonly x: Float64Array
    readonly y: Float64Array
    readonly u: Float64Array
    readonly v: Float64Array
    readonly alpha: Uint8Array
}

/** A board rectangle: vertices outside it are drawn clear (PoolEffect::PoolEffectDraw's mClipRect). */
export interface PoolClip { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

const corner = (column: number, row: number) => column * (ROWS + 1) + row

function layer(): PoolLayer {
    return { x: new Float64Array(CORNERS), y: new Float64Array(CORNERS), u: new Float64Array(CORNERS), v: new Float64Array(CORNERS), alpha: new Uint8Array(CORNERS) }
}

/**
 * PoolEffect::PoolEffectDraw with 3D acceleration at `counter` (mPoolCounter): the water's base, its shading and its
 * caustics, each a mesh whose inner corners sway through their texture. `at`: the static picture's corner on the board,
 * `size` its size, which the water's cells divide. The base and the shading's places in their texture are the
 * picture's own, 0 to 1 across; the caustics' go across their picture twice.
 */
export function poolLayers(counter: number, night: boolean, at: { x: number, y: number }, size: { width: number, height: number },
    clip?: PoolClip, layers: [PoolLayer, PoolLayer, PoolLayer] = [layer(), layer(), layer()]): [PoolLayer, PoolLayer, PoolLayer] {
    // 1096 (0x47140A) turns the counter by 2 pi, as the decompiles have it; PvZ-Portable halves it.
    const phase = counter * 2 * Math.PI
    const t1 = phase / 800, t2 = phase / 150, t3 = phase / 900, t4 = phase / 800, t5 = phase / 110
    const inside = (x: number, y: number) => !clip || x >= clip.x && x < clip.x + clip.width && y >= clip.y && y < clip.y + clip.height
    const [base, shading, caustics] = layers
    for (let column = 0; column <= COLUMNS; column++) {
        const xPhase = column * 3 * 2 * Math.PI / COLUMNS
        for (let row = 0; row <= ROWS; row++) {
            const yPhase = row * 3 * 2 * Math.PI / ROWS, index = corner(column, row)
            // The edges stay where they are.
            const sways = column !== 0 && column !== COLUMNS && row !== 0 && row !== ROWS
            const u = column / COLUMNS, v = row / ROWS
            const x = at.x + MESH.x + column * size.width / COLUMNS, y = at.y + MESH.y + row * size.height / ROWS
            base.x[index] = shading.x[index] = x
            base.y[index] = shading.y[index] = y
            base.alpha[index] = shading.alpha[index] = inside(x, y) ? 255 : 0
            base.u[index] = u + (sways ? Math.sin(yPhase + t2) * 0.002 + Math.sin(yPhase + t1) * 0.005 : 0)
            base.v[index] = v + (sways ? Math.sin(xPhase + t5) * 0.01 + Math.sin(xPhase + t3) * 0.015 + Math.sin(xPhase + t4) * 0.005 : 0)
            shading.u[index] = u + (sways ? Math.sin(yPhase * 0.2 + t2) * 0.015 + Math.sin(yPhase * 0.2 + t1) * 0.012 : 0)
            shading.v[index] = v + (sways
                ? Math.sin(xPhase * 0.2 + t5) * 0.005 + Math.sin(xPhase * 0.2 + t3) * 0.015 + Math.sin(xPhase * 0.2 + t4) * 0.02 : 0)
            const causticX = at.x + CAUSTICS.x + CAUSTICS.width / COLUMNS * column, causticY = at.y + CAUSTICS.y + CAUSTICS.height / ROWS * row
            caustics.x[index] = causticX
            caustics.y[index] = causticY
            caustics.u[index] = 2 * u + (sways ? Math.sin(yPhase + t1 * 1.5) * 0.004 + Math.sin(yPhase + t2 * 1.5) * 0.005 : 0)
            caustics.v[index] = 2 * v + (sways
                ? Math.sin(xPhase * 4 + t5 * 2.5) * 0.005 + Math.sin(xPhase * 2 + t3 * 2.5) * 0.04 + Math.sin(xPhase * 3 + t4 * 2.5) * 0.02 : 0)
            // Faint along the top and the sides, fainter at night, and lighter right of the middle by day.
            caustics.alpha[index] = !inside(causticX, causticY) ? 0
                : column === 0 || column === COLUMNS || row === 0 ? 0x20 : night ? 0x30 : column <= 7 ? 0xC0 : 0x80
        }
    }
    return layers
}

/** PoolEffect::BilinearLookupFixedPoint: the grayscale at 16.16 fixed-point (u, v), wrapping, in unsigned 32-bit sums. */
function lookup(gray: Uint8Array, u: number, v: number): number {
    const timeU = (u & 0xFFFF0000) >>> 0, timeV = (v & 0xFFFF0000) >>> 0
    const factorU1 = (((u - timeU) & 0xFFFE) >>> 0) + 1, factorV1 = (((v - timeV) & 0xFFFE) >>> 0) + 1
    const factorU0 = 65536 - factorU1, factorV0 = 65536 - factorV1
    const u0 = (timeU >>> 16) % GRAY, u1 = ((timeU >>> 16) + 1) % GRAY, v0 = (timeV >>> 16) % GRAY, v1 = ((timeV >>> 16) + 1) % GRAY
    const part = (a: number, b: number, value: number) => Math.floor(Math.floor(a * b / 65536) * value / 65536)
    return part(factorU0, factorV1, gray[v1 * GRAY + u0]) + part(factorU1, factorV1, gray[v1 * GRAY + u1])
        + part(factorU0, factorV0, gray[v0 * GRAY + u0]) + part(factorU1, factorV0, gray[v0 * GRAY + u1])
}

/**
 * PoolEffect::UpdateWaterEffect at `counter`: the caustics' picture, white whose alpha is two scrolling looks into the
 * grayscale (256 by 256) averaged, light where they are 128 to 255, lightest at 160, at a third.
 */
export function causticPixels(gray: Uint8Array, counter: number,
    rgba: Uint8Array<ArrayBuffer> = new Uint8Array(CAUSTIC_WIDTH * CAUSTIC_HEIGHT * 4)): Uint8Array<ArrayBuffer> {
    const pool0 = (counter << 16) >>> 0, pool1 = (((counter & 65535) + 1) << 16) >>> 0
    const pool1Over6 = Math.floor(pool1 / 6), pool0Over8 = pool0 >>> 3, pool0Over10 = Math.floor(pool0 / 10)
    for (let y = 0, pixel = 0; y < CAUSTIC_HEIGHT; y++) {
        const timeV1 = ((256 - y) << 17) >>> 0, timeV0 = (y << 17) >>> 0
        for (let x = 0; x < CAUSTIC_WIDTH; x++, pixel += 4) {
            const timeU = (x << 17) >>> 0
            const a1 = lookup(gray, (timeU - pool1Over6) >>> 0, (timeV1 + pool0Over8) >>> 0) & 0xFF
            const a0 = lookup(gray, (timeU + pool0Over10) >>> 0, timeV0) & 0xFF
            const a = ((a0 + a1) >> 1) & 0xFF
            const alpha = a >= 160 ? (255 - 2 * (a - 160)) & 0xFF : a >= 128 ? (5 * (a - 128)) & 0xFF : 0
            rgba[pixel] = rgba[pixel + 1] = rgba[pixel + 2] = 255
            rgba[pixel + 3] = Math.floor(alpha / 3)
        }
    }
    return rgba
}

/** A layer's quads as a batch draws them, its corners' places in its texture taken there by `uv`. */
function layerSource(layer: PoolLayer, uv: (u: number, v: number) => [number, number]): KernelQuadSource {
    return {
        writeQuads(positions, vertices, opacity, stride, capacity, placement) {
            const quads = Math.min(QUADS, capacity)
            for (let quad = 0; quad < quads; quad++) {
                const column = Math.floor(quad / ROWS), row = quad % ROWS
                // The batch's corners: bottom left, bottom right, top left, top right.
                for (let at = 0; at < 4; at++) {
                    const index = corner(column + (at & 1), row + (at & 2 ? 0 : 1)), offset = (quad * 4 + at) * stride
                    const [u, v] = uv(layer.u[index], layer.v[index])
                    positions[offset] = layer.x[index]
                    positions[offset + 1] = -layer.y[index]
                    positions[offset + 2] = 0
                    vertices[offset + 3] = u
                    vertices[offset + 4] = v
                    vertices[offset + 5] = vertices[offset + 6] = vertices[offset + 7] = 1
                    vertices[offset + 8] = layer.alpha[index] * opacity
                }
            }
            if (placement && quads) kernel().placeQuads(positions, quads, stride, placement)
            return quads
        },
    }
}

/** A picture's place `u`, `v` (0 to 1 across the whole picture, trimmed or not) in its frame's texture. */
function frameUv(frame: SpriteFrame): (u: number, v: number) => [number, number] {
    const { rect, originalSize, uv } = frame
    // SpriteFrame.uv: bottom left, bottom right, top left, top right.
    const left = uv[0], bottom = uv[1], right = uv[2], top = uv[5]
    return (u, v) => [
        left + (u * originalSize.width - rect.x) / rect.width * (right - left),
        top + (v * originalSize.height - rect.y) / rect.height * (bottom - top),
    ]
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
        water: BoardWaterPresentation, night: boolean, clip?: PoolClip, size: { width: number, height: number }
        gray: Uint8Array, pixels: Uint8Array<ArrayBuffer>, texture: Texture2D, layers: [PoolLayer, PoolLayer, PoolLayer]
        batches: { batch: KernelBatch, source: KernelQuadSource, frame: SpriteFrame }[]
    }

    /**
     * Its node in `parent` at once, so it is drawn where it was put among what comes after; drawn once its pictures are
     * loaded. `water` places it on the board (its static `image`'s corner, `x`, `y`); `offsetY` moves it, as the
     * almanac draws it 145 up.
     */
    static attach(parent: Node, water: BoardWaterPresentation, options: { night: boolean, clip?: PoolClip, offsetY?: number }): PoolEffect {
        const node = uiNode({ name: 'PoolEffect', parent, anchor: { x: 0, y: 1 } }).node
        const effect = node.addComponent(PoolEffect)
        void effect.load({ ...water, y: water.y + (options.offsetY ?? 0) }, options.night, options.clip)
            .catch(error => { if (node.isValid) console.error('[PoolEffect] Failed to load the pool water', error) })
        return effect
    }

    private async load(water: BoardWaterPresentation, night: boolean, clip?: PoolClip): Promise<void> {
        const look = water.animated
        if (!look) throw new Error('the pool water has no animated look')
        const [picture, base, shading, grayscale] = await Promise.all([modResources.sprite(water.image), modResources.sprite(look.base),
            modResources.sprite(look.shading), modResources.spritePixels(look.caustics), loadKernelMaterial()])
        if (!this.node?.isValid) return
        // The grayscale's blue (its pixels' low byte), every `density`th of a denser picture's.
        const density = Math.max(1, Math.round(grayscale.width / GRAY)), gray = new Uint8Array(GRAY * GRAY)
        for (let y = 0; y < GRAY; y++) for (let x = 0; x < GRAY; x++) gray[y * GRAY + x] = grayscale.rgba[((y * density) * grayscale.width + x * density) * 4 + 2]
        const texture = new Texture2D()
        texture.reset({ width: CAUSTIC_WIDTH, height: CAUSTIC_HEIGHT, format: Texture2D.PixelFormat.RGBA8888 })
        texture.setWrapMode(Texture2D.WrapMode.REPEAT, Texture2D.WrapMode.REPEAT)
        const causticFrame = new SpriteFrame()
        causticFrame.texture = texture
        const layers: [PoolLayer, PoolLayer, PoolLayer] = [layer(), layer(), layer()]
        const whole = (u: number, v: number): [number, number] => [u, v]
        const batches = ([[base, frameUv(base)], [shading, frameUv(shading)], [causticFrame, whole]] as const).map(([frame, uv], index) => {
            const batch = uiNode({ name: ['Base', 'Shading', 'Caustics'][index], parent: this.node, anchor: { x: 0, y: 1 } }).node.addComponent(KernelBatch)
            batch.sizeMode = Sprite.SizeMode.CUSTOM
            return { batch, source: layerSource(layers[index], uv), frame }
        })
        this.setup = {
            water, night, clip, size: picture.originalSize, gray, pixels: new Uint8Array(CAUSTIC_WIDTH * CAUSTIC_HEIGHT * 4),
            texture, layers, batches,
        }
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
        poolLayers(counter, setup.night, setup.water, setup.size, setup.clip, setup.layers)
        setup.texture.uploadData(causticPixels(setup.gray, counter, setup.pixels))
        for (const { batch, source, frame } of setup.batches) batch.setSource(source, frame, QUADS)
    }

    protected onDestroy(): void {
        this.setup?.texture.destroy()
    }
}
