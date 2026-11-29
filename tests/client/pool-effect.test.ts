import assert from 'node:assert/strict'
import test from 'node:test'
import { loadScript } from '../loadScript'

const { poolMesh, swayPool, causticPixels } = loadScript('assets/scripts/client/level/boards/PoolEffect.ts', id => id === 'cc'
    ? { _decorator: { ccclass: () => (value: unknown) => value }, Component: class {}, Sprite: {}, SpriteFrame: class {}, Texture2D: class {} }
    : {})
/** The day pool's static picture: IMAGE_POOL at (34, 278), 720 by 159. */
const POOL = { x: 34, y: 278 }, SIZE = { width: 720, height: 159 }
const corner = (column: number, row: number) => column * 6 + row

test('PoolEffect::PoolEffectDraw: the water over its picture, the caustics over 704 by 150, their edges still', () => {
    const [base, shading, caustics] = swayPool(poolMesh(false, POOL, SIZE), 123)
    assert.deepEqual([base.x[corner(15, 5)], base.y[corner(15, 5)], caustics.x[corner(15, 5)], caustics.y[corner(15, 5)]], [755, 438, 749, 438],
        'the mesh from 35, 279 and the caustics from 45, 288')
    for (const layer of [base, shading]) {
        assert.deepEqual([layer.u[corner(0, 3)], layer.v[corner(0, 3)], layer.u[corner(15, 5)], layer.v[corner(15, 5)]], [0, 0.6, 1, 1], 'the edges do not sway')
        assert.notEqual(layer.u[corner(4, 2)], 4 / 15, 'the corners within do')
    }
    assert.equal(caustics.u[corner(15, 0)], 2, 'the caustics go across their picture twice')
    assert.deepEqual([corner(0, 2), corner(9, 0), corner(7, 3), corner(8, 3), corner(8, 5)].map(index => caustics.alpha[index]), [0x20, 0x20, 0xC0, 0x80, 0x80],
        'faint at the top and the sides, lighter left of the middle; the bottom is not an edge')
    assert.equal(poolMesh(true, POOL, SIZE)[2].alpha[corner(8, 3)], 0x30, 'fainter at night')
    assert.deepEqual(Array.from(base.alpha).slice(0, 3), [255, 255, 255])
})

test('the almanac draws it 145 up, clear outside its clip', () => {
    const clip = { x: 475, y: 0, width: 397, height: 500 }
    const [base, , caustics] = poolMesh(false, { x: POOL.x, y: POOL.y - 145 }, SIZE, clip)
    assert.deepEqual([base.y[corner(0, 0)], base.alpha[corner(9, 0)], base.alpha[corner(10, 0)]], [134, 0, 255], 'from x 475 on')
    assert.equal(caustics.alpha[corner(9, 2)], 0)
})

test('PoolEffect::UpdateWaterEffect: the caustics\' alpha in fixed point, from two looks into the grayscale', () => {
    const uniform = (value: number) => new Uint8Array(256 * 256).fill(value)
    // The first pixel at count 0: 199 of a gray of 200 (the lookups' rounding down), 255 - 2 * 39 = 177, a third.
    const pixel = (gray: Uint8Array, counter: number) => Array.from(causticPixels(gray, counter).subarray(0, 4))
    assert.deepEqual([pixel(uniform(100), 0), pixel(uniform(140), 0), pixel(uniform(200), 0)], [[255, 255, 255, 0], [255, 255, 255, 18], [255, 255, 255, 59]])
    // A gradient scrolls with the count.
    const ramp = new Uint8Array(256 * 256).map((_, index) => 128 + (index % 256) / 8)
    assert.notDeepEqual(pixel(ramp, 0), pixel(ramp, 300))
})

test('a board without water shows none, again and again, and its frames read nothing of one (BoardWater)', async () => {
    const { BoardWater } = loadScript('assets/scripts/client/level/boards/BoardWater.ts', id => ({
        cc: { Sprite: { SizeMode: { RAW: 0 } } },
        '@/shared/protocol/index': { levelStandsStill: () => false },
        '../LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) },
    } as Record<string, unknown>)[id] ?? {})
    const water = new BoardWater({ isValid: true }, { spawnParticle: () => assert.fail('no sparkle') })
    await water.show(undefined, 80, false)
    await water.show(undefined, 80, false)
    water.sync({ paused: false, result: 'playing' })
})
