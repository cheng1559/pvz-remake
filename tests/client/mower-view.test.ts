import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadScript } from '../loadScript'
import * as animationModule from '@/shared/content/animation'
import * as gameplayModule from '@/shared/content/gameplay'
import * as protocolModule from '@/shared/protocol'
import * as renderOrderModule from '@/shared/content/renderOrder'
import * as teamsModule from '@/shared/content/teams'
import { MOWER_INTRO_X, MOWER_READY_X, streetZombies, type LevelDefinition } from '@/shared/content/gameplay'

/** A client module run with `modules` for its imports, the shared ones real and the rest empty. */
function load(path: string, modules: Record<string, unknown> = {}): Record<string, any> {
    const shared: Record<string, unknown> = {
        '@/shared/content/animation': animationModule, '@/shared/content/gameplay': gameplayModule,
        '@/shared/protocol': protocolModule, '@/shared/protocol/index': protocolModule,
        '@/shared/content/renderOrder': renderOrderModule, '@/shared/content/teams': teamsModule,
    }
    return loadScript(`assets/scripts/client/${path}.ts`, (id: string) => modules[id] ?? shared[id] ?? {})
}

const { animateCurve } = animationModule

class Node {
    isValid = true
    active = true
    angle = 0
    name = ''
    position = { x: 0, y: 0 }
    readonly children: Node[] = []
    component?: Player
    setPosition(x: number, y: number) { this.position = { x, y } }
    setScale() {}
    destroy() { this.isValid = false }
    addComponent(Type: new () => Player) { return this.component = Object.assign(new Type(), { node: this }) }
}
class Player {
    node!: Node
    playing = false
    fps = 0
    /** The animation last changed to and how long it blended in, where it started, and how it is cut off. */
    shown: unknown[] = []
    startedAt = 0
    clip: unknown = null
    setClip(clip: unknown) { this.clip = clip }
    /** Where it is in its animation: it has played a while by the time it is held. */
    timeSeconds = 0
    change(id: string, blend: number) { this.shown = [id, blend] }
    play(options: { fps: number, timeSeconds?: number }) { this.playing = true; this.fps = options.fps; this.startedAt = options.timeSeconds ?? 0; this.timeSeconds = 0.3 }
    seek(timeSeconds: number) { this.timeSeconds = timeSeconds }
    pause() { this.playing = false }
}

const MOWER = 'pvz:lawnmower', ROW = 2, Y = 303
const CLEANER = 'pvz:pool_cleaner', presentations = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/projectiles.json', 'utf8'))
const content = {
    definitions: { projectiles: { [MOWER]: { hitbox: { x: 0, y: 0, width: 50, height: 80 } }, [CLEANER]: { hitbox: { x: 0, y: 0, width: 50, height: 80 } } } },
    presentation: { projectiles: { [CLEANER]: presentations[CLEANER], [MOWER]: { view: 'mowing', clips: { fly: { reanimId: MOWER, x: 6, y: -19, scale: 0.85, fps: 70, loop: true } }, plantShadow: { x: 36, y: 65 }, layer: 'lawnMower' } } },
}

/** A view of `path` (MowerView, MowingProjectileView) on a board whose intro has brought a row's mower `arrival` of its way on. */
async function projectileView(path: string, name: string, mower: object) {
    const ProjectileViewModule = load('projectiles/ProjectileView', {
        cc: { Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/level/LevelStage': {
            boardToLayer: (x: number, y: number) => ({ x: x - 400, y: 300 - y }), plantShadow: async () => ({ originalSize: { width: 80, height: 30 } }),
        },
        '@/client/reanim/clips': load('reanim/clips', { './ReanimAssets': { prepareReanims: async () => {} } }),
        '@/client/reanim/ReanimPlayer': { ReanimPlayer: Player },
        '@/client/view/uiNode': { uiNode(options: any) {
            const node = options.node ?? new Node()
            node.name = options.name ?? node.name
            if (options.position) node.setPosition(options.position.x, options.position.y)
            options.parent?.children.push(node)
            return { node }
        } },
    })
    const MowingProjectileViewModule = load('projectiles/MowingProjectileView', { './ProjectileView': ProjectileViewModule })
    const View = load(path, { './ProjectileView': ProjectileViewModule, '../projectiles/ProjectileView': ProjectileViewModule,
        './MowingProjectileView': MowingProjectileViewModule, '@/client/reanim/clips': load('reanim/clips', { './ReanimAssets': { prepareReanims: async () => {} } }) })[name]
    const intro = { complete: false, arrival: 0, mowerArrival(row: number) { assert.equal(row, ROW); return this.arrival } }
    // The board holds its shadow, as any plant shadow, to change and fade it with the board's picture.
    const stage = { layer: new Node(), content, intro, shadows: { attach: () => ({ remove() {} }) } }
    const node = new Node(), view = new View({ node, content, projectile: mower, stage })
    await view.initialize()
    return { view, node, stage, intro }
}

test("a row's mower waiting is rolled in by the intro's time and held where it waits, on the board's plant shadow", async () => {
    const ready = { entityId: 1, typeId: MOWER, x: MOWER_READY_X, y: Y, row: ROW }
    const { view, node, stage, intro } = await projectileView('mowers/MowerView', 'MowerView', ready)
    // One shadow, the board's plant shadow on the ground layer, as a running projectile's.
    assert.deepEqual(stage.layer.children.map(child => child.name), ['ProjectileShadow'])
    const shadow = stage.layer.children[0], animation = node.children.find(child => child.name === 'ProjectileAnimation')!
    view.sync(ready)
    assert.deepEqual([node.active, shadow.active], [false, false], 'nothing shows before the intro brings it on')
    assert.deepEqual([animation.position, animation.component!.playing, animation.component!.timeSeconds], [{ x: -4, y: -19 }, false, 0],
        'held on its first frame where the cached frame is, however long it played while loading')
    // CutScene::UpdateIntro: CalcPosition(start, start + TimeLawnMowerDuration, -80, -21), at whole pixels.
    for (let tick = 0; tick <= 25; tick += 0.5) {
        intro.arrival = tick / 25
        view.sync(ready)
        const x = animateCurve(0, 25, tick, MOWER_INTRO_X, MOWER_READY_X, 'ease-in-out')
        assert.deepEqual([node.active, shadow.active, node.position.x], [tick > 0, tick > 0, x - 400], `tick ${tick}`)
        assert.equal(shadow.position.x, x + 36 - 400, 'its shadow under it')
    }
    assert.equal(node.position.y, 300 - Y)
    assert.deepEqual([animation.position, animation.component!.playing], [{ x: -4, y: -19 }, false], 'still held: set off, it is a projectile of its own')
    view.destroy()
    assert.equal(shadow.isValid, false)
})

test("a mowing projectile is drawn by its own view, running from the start where it runs", async () => {
    const fired = { entityId: 5, typeId: MOWER, x: 120, y: Y - 40, row: ROW, height: 40 }
    const { view, node, stage } = await projectileView('projectiles/MowingProjectileView', 'MowingProjectileView', fired)
    view.sync(fired)
    const animation = node.children.find(child => child.name === 'ProjectileAnimation')!
    assert.deepEqual([node.active, animation.position, animation.component!.playing, animation.component!.fps], [true, { x: 6, y: -19 }, true, 70])
    assert.equal(stage.layer.children[0].position.y, 300 - (Y - 40) - 65 - 40, 'its shadow on the ground under it')
})

test("the board makes a waiting mower's view by the mowers' registry, syncs it while it waits and draws it at the mower's layer", async () => {
    const node = { isValid: true, active: true, setPosition() {}, destroy() { this.isValid = false } }
    const { LevelEntityRenderer } = load('level/LevelEntityRenderer', {
        '@/client/view/uiNode': { uiNode: () => ({ node }) },
        '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfPlantsVisible: true, perfZombiesVisible: true } },
        './EntityFlashes': load('level/EntityFlashes'),
        './BoardShadows': load('level/BoardShadows'),
        './BoardFires': load('level/BoardFires'),
        './BoardRemains': load('level/BoardRemains'),
        './BoardSquished': load('level/BoardSquished'),
        './BoardIceTrails': load('level/BoardIceTrails'),
        './LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) },
    })
    const made: any[] = [], synced: number[] = []
    let destroyed = 0
    const content = {
        levels: { levels: { 'test:level': { award: { id: 'pvz:sunflower' }, lawnMower: MOWER } } },
        presentation: { projectiles: { [MOWER]: { layer: 'lawnMower' } } },
        views: { events: { of: () => [] }, mowers: { async create(context: any) {
            made.push(context.projectile)
            return { sync(mower: { x: number }) { synced.push(mower.x) }, destroy() { destroyed++ } }
        } } },
    }
    const board = new LevelEntityRenderer(content, {}, {}, {}, { complete: true }, {})
    const orders: number[] = []
    board.syncLayerOrder = (snapshot: object) => { for (const entry of board.collectLayerEntries(snapshot)) orders.push(entry.order) }
    const mower = { entityId: 3, typeId: MOWER, x: MOWER_READY_X, y: Y, row: ROW }
    const frame = (mowers: object[]) => ({ levelId: 'test:level', plants: [], zombies: [], projectiles: [], items: [], mowers, cursor: { mode: 'none' } })
    board.sync(frame([mower]), { added: [3], removed: [] }, [])
    await board.creationTasks.get(3)
    board.sync(frame([mower]), { added: [], removed: [] }, [])
    assert.deepEqual([made, synced], [[mower], [MOWER_READY_X, MOWER_READY_X]], 'one view, made and synced as it waits')
    assert.ok(orders.includes(renderOrderModule.renderOrder('lawnMower', ROW)))
    board.sync(frame([]), { added: [], removed: [3] }, [])
    assert.deepEqual([destroyed, board.node(3)], [1, undefined], 'gone with its entity, as it sets off')
})

test('LawnMower::Draw for a pool cleaner: where it waits it runs, afloat in water, cut off at its line going in and out, sucking on either', async () => {
    const at = { entityId: 1, typeId: CLEANER, x: MOWER_READY_X, y: Y, row: ROW }
    const waiting = await projectileView('mowers/MowerView', 'MowerView', at)
    waiting.intro.arrival = 1
    waiting.view.sync(at)
    const held = waiting.node.children[0]
    assert.deepEqual([held.position, held.component!.playing, held.component!.shown[0]], [{ x: -4, y: -11 }, false, 'pvz:pool_cleaner_land'])
    assert.deepEqual(waiting.stage.layer.children[0].position, { x: MOWER_READY_X + 19 - 400, y: 300 - Y - 57 })

    const { view, node, stage } = await projectileView('projectiles/PoolCleanerView', 'PoolCleanerView', { ...at, entityId: 2 })
    const [animation] = node.children, player = animation.component!, shadow = stage.layer.children[0]
    const show = (own?: object) => {
        view.sync({ ...at, entityId: 2, x: 100, age: 1, ...(own ? { own } : {}) })
        return { clip: player.shown[0], blend: player.shown[1], at: animation.position.y, cut: player.clip && { ...player.clip as object }, shadow: shadow.active, from: player.startedAt }
    }
    const land = show()
    assert.deepEqual([land.clip, land.at, land.cut, land.shadow, player.fps], ['pvz:pool_cleaner_land', -11, null, true, 35])
    // Going in: lower by as far as it has sunk, its bottom at 75 below its corner all the way.
    for (const sunk of [0, 10, 26]) {
        const { clip, at, cut, shadow } = show({ waterHeight: 'in', sunk }) as { clip: unknown, at: number, cut: { x: number, y: number, width: number, height: number }, shadow: boolean }
        assert.deepEqual([clip, at, shadow], ['pvz:pool_cleaner_land', -11 - sunk, false])
        assert.ok(Math.abs(11 + sunk + (cut.y + cut.height) * 0.8 - 75) < 1e-9 && cut.x === -50 / 0.8 && cut.width === 150 / 0.8, JSON.stringify(cut))
    }
    const swims = show({ waterHeight: 'swimming' })
    assert.deepEqual([swims.clip, swims.blend, swims.at, swims.cut, swims.shadow], ['pvz:pool_cleaner_water', 0, -11, null, false])
    // Sucking from where the server has it, blended into and out of; another suck starts it anew.
    const suck = show({ waterHeight: 'swimming', suckTicks: 69 })
    assert.deepEqual([suck.clip, suck.blend, suck.from], ['pvz:pool_cleaner_suck', 0.1, 0])
    player.startedAt = 9
    assert.equal(show({ waterHeight: 'swimming', suckTicks: 68 }).from, 9, 'it plays on')
    assert.equal(show({ waterHeight: 'swimming', suckTicks: 69 }).from, 0, 'another')
    assert.deepEqual([show({ waterHeight: 'swimming' }).clip, player.shown[1]], ['pvz:pool_cleaner_water', 0.1])
    assert.deepEqual([show({ waterHeight: 'out', sunk: 28 }).clip, player.shown[1]], ['pvz:pool_cleaner_land', 0], 'coming out, at once')
    const landSuck = show({ suckTicks: 49 })
    assert.deepEqual([landSuck.clip, Math.round(landSuck.from * 100), landSuck.shadow], ['pvz:pool_cleaner_landsuck', 20, true], 'as a save left it')
    assert.deepEqual([show().clip, player.shown[1]], ['pvz:pool_cleaner_land', 0.1], 'its wheels go on after')
})

test('a mower is heard setting off as its own, sucking something up and splashing; the sound of one that sinks ends with it', () => {
    const heard: unknown[] = [], drawn: unknown[] = []
    const { MowerView } = load('mowers/MowerView', {
        '../projectiles/ProjectileView': { ProjectileView: class {} }, '../level/waterSplash': { mowerSplash: (_stage: object, ...splash: unknown[]) => drawn.push(splash) },
        '@/client/sound/SoundSystem': { SoundEffect: { Lawnmower: 'pvz:lawnmower', ZombieEnteringWater: 'entering', ZombieSplash: 'splash', PlantWater: 'water' }, SoundSystem: {
            play: (audio: string, options?: { channel?: string, foley?: boolean }) => heard.push([audio, options?.channel, options?.foley]),
            playSounds: (sounds: Array<{ audio: string }>) => heard.push(sounds.map(({ audio }) => audio)), stopChannel: (channel: string) => heard.push(['stop', channel]),
        } },
    })
    const stage = { content: { presentation: { projectiles: { ...presentations, 'test:mower': {} } } }, projectileOrder: () => 70 }
    const event = (name: string, data: object) => {
        heard.length = drawn.length = 0
        MowerView[name](stage, { eventId: 1, type: name, data: { entityId: 7, x: 100, y: 303, row: 2, ...data } }, {})
        return JSON.parse(JSON.stringify([...heard, ...drawn]))
    }
    assert.deepEqual(event('activated', { typeId: MOWER }), [['pvz:lawnmower', 'mower 7', true]])
    assert.deepEqual(event('activated', { typeId: CLEANER }), [['pvz:pool_cleaner', 'mower 7', true]])
    assert.deepEqual(event('activated', { typeId: 'test:mower' }), [['pvz:lawnmower', 'mower 7', true]], 'one of a Mod without its own')
    assert.deepEqual(event('sunk', { typeId: MOWER }), [['stop', 'mower 7'], ['entering', null, null], [100, 303, 67, false, 71, 7]])
    assert.deepEqual(event('splashed', { typeId: CLEANER, into: true }), [['splash', null, true], [100, 303, 42, false, 71, 7]])
    assert.deepEqual(event('splashed', { typeId: CLEANER, into: false, team: 'zombies' }), [['water', null, true], [100, 303, 42, true, 71, 7]])
    assert.deepEqual(event('sucked', { typeId: CLEANER }), [['pvz:shoop']])
    // Where it is drawn: the original's REANIM_SPLASH at the mower's corner, 25 down, its particle 50 right of that; turned round, within its width.
    const splashes: unknown[] = []
    const { mowerSplash } = load('level/waterSplash', { './remains': { playRemains: (_stage: object, name: string, id: string, x: number, y: number, order: number, entity: number, look: object) => splashes.push([name, id, Math.round(x), y, order, entity, { ...look }]) } })
    const board = { particle: (...particle: unknown[]) => splashes.push(particle) }
    mowerSplash(board, 100, 303, 67, false, 71, 7)
    mowerSplash(board, 100, 303, 42, true, 71, 7)
    const look = { scaleX: 1.2, scaleY: 0.8 }
    assert.deepEqual(splashes, [['pvz:plantingpool', 150, 370, 71], ['MowerSplash', 'pvz:splash', 100, 328, 71, 7, look],
        ['pvz:plantingpool', 100, 345, 71], ['MowerSplash', 'pvz:splash', 39, 328, 71, 7, look]])
})

test('rolling sod starts one board-paused loop and stops it when the lawn is unrolled', () => {
    const calls: unknown[] = []
    const { LevelAudioPresenter } = load('level/LevelAudioPresenter', {
        '@/client/sound/SoundSystem': { SoundEffect: { DiggerZombie: 'digger' }, SoundSystem: {
            play: (id: string, options: { channel: string, loop: boolean, pauseWithGame: boolean }) =>
                calls.push([id, options.channel, options.loop, options.pauseWithGame]),
            stopChannel: (channel: string) => calls.push(channel),
        } },
    })
    const { AdventureIntro } = load('level/adventure/AdventureIntro')
    const intro = new AdventureIntro({}, {}, [], { rolls: [{}, {}] }, null, [], new Map(), {}, {}, {}, new LevelAudioPresenter({}))
    intro.sync = intro.startSodRoll = () => {}
    intro.update(5.99)
    assert.deepEqual(calls, [])
    intro.update(0.01)
    intro.update(1.99)
    assert.deepEqual(calls, [['digger', 'sodRoll', true, true]])
    intro.update(0.01)
    assert.equal(calls[1], 'sodRoll')
})

test("the intro brings each row's mower on as CutScene::UpdateIntro does: the higher rows later, after the sod and the graves", () => {
    const { AdventureIntro } = load('level/adventure/AdventureIntro')
    const intro = (rolls: number, graves: boolean) => {
        const made = new AdventureIntro({}, {}, [], { rolls: Array(rolls).fill({}), width: 0 }, null, [], new Map(), {}, {}, {}, {})
        made.graveTicks = graves ? 100 : 0
        return made
    }
    const plain = intro(0, false)
    // TimeLawnMowerStart: 6300 down to 6100 in steps of 50 for rows 0 to 4, over TimeLawnMowerDuration 250.
    for (const [row, start] of [[0, 630], [2, 620], [4, 610]]) {
        for (const [ticks, arrival] of [[start - 1, 0], [start, 0], [start + 12.5, 0.5], [start + 25, 1], [start + 40, 1]]) {
            plain.ticks = ticks
            assert.equal(plain.mowerArrival(row), arrival, `row ${row} at ${ticks}`)
        }
    }
    const later = intro(1, true)
    later.ticks = 620 + 200 + 100 + 12.5
    assert.equal(later.mowerArrival(2), 0.5, 'mSodTime and mGraveStoneTime delay it')
    later.ticks = later.endTick
    assert.equal(later.mowerArrival(0), 1, 'a complete intro has every one in place')
})

test('the intro slides the seed bank right as the camera pans back, unrounded, for its place to move smoothly', () => {
    const { AdventureIntro } = load('level/adventure/AdventureIntro')
    const intro = (layout: object) => new AdventureIntro({}, {}, [], { rolls: [], width: 0, ...layout }, null, [], new Map(), {}, {}, {}, {})
    const plain = intro({})
    // Its place comes from the UI area's edge with the pan back, TimePanLeftStart 4500 to 6000; its own 10 from
    // CutScene's TimeSeedBankRightStart 4750 to the pan's end. Both eased in and out.
    for (const [ticks, place, own] of [[400, 0, 0], [450, 0, 0], [475, 0.0156, 0], [525, 0.5, 0.2845], [537.5, 0.682, 0.5], [600, 1, 1], [700, 1, 1]]) {
        plain.ticks = ticks
        assert.equal(Number(plain.bankSettled().toFixed(4)), place, `place at ${ticks}`)
        assert.equal(Number(plain.bankSlid(475).toFixed(4)), own, `own slide at ${ticks}`)
    }
    plain.ticks = 480
    assert.ok(plain.bankSlid(475) > 0 && plain.bankSlid(475) * 10 % 1 !== 0, 'between whole pixels of its 10')
    assert.equal(intro({ entrance: false }).bankSettled(), 1, 'without the entrance it is in its own place')
})

test("the street before an adventure level leaves out the zombie that leads the flag waves (CutScene::PlaceStreetZombies)", () => {
    const counts = { 'pvz:normal': 6, 'pvz:flag': 2, 'pvz:conehead': 2 }, level = { previewCapacity: 4, board: 'lawn' } as LevelDefinition
    const land = Array.from({ length: 5 }, () => Array<'land' | 'water'>(9).fill('land')), water = land.map((row, index) => index === 2 ? row.map(() => 'water' as const) : row)
    const settings = (flag: string, poolPreview?: string) => ({ flagWave: { zombie: flag, plain: 'pvz:normal', maxPlain: 8 }, poolPreview, zombies: {},
        boards: { lawn: { terrain: land }, pool: { terrain: water } } }) as unknown as Parameters<typeof streetZombies>[2]
    assert.deepEqual(streetZombies(level, counts, settings('pvz:flag')), ['pvz:normal', 'pvz:normal', 'pvz:normal', 'pvz:conehead'])
    assert.ok(streetZombies(level, counts, settings('pvz:conehead')).includes('pvz:flag'), 'whichever zombie the settings name')
    assert.equal(streetZombies({ board: 'lawn' } as LevelDefinition, { 'pvz:normal': 20 }, settings('pvz:flag')).length, 10, 'ten slots unless the level gives its own')
    // StageHasPool: one Ducky Tube Zombie besides, in no share of the slots, whatever the waves bring.
    const pool = { ...level, board: 'pool' }
    assert.deepEqual(streetZombies(pool, counts, settings('pvz:flag', 'pvz:ducky_tube')), ['pvz:normal', 'pvz:normal', 'pvz:normal', 'pvz:conehead', 'pvz:ducky_tube'])
    assert.deepEqual(streetZombies(pool, { ...counts, 'pvz:ducky_tube': 5 }, settings('pvz:flag', 'pvz:ducky_tube')).filter(id => id === 'pvz:ducky_tube'), ['pvz:ducky_tube'])
    assert.deepEqual(streetZombies(pool, {}, settings('pvz:flag', 'pvz:ducky_tube')), ['pvz:ducky_tube'])
    assert.deepEqual(streetZombies(level, counts, settings('pvz:flag', 'pvz:ducky_tube')).includes('pvz:ducky_tube'), false, 'none without water')
    assert.deepEqual(streetZombies(pool, counts, settings('pvz:flag')).includes('pvz:ducky_tube'), false, 'none unless the settings name one')
    // One of each that stands there whatever its share comes first (the Zomboni), counted in the others' shares.
    const first = { ...settings('pvz:flag'), zombies: { 'pvz:zomboni': { streetFirst: true } } } as unknown as Parameters<typeof streetZombies>[2]
    assert.deepEqual(streetZombies(level, { 'pvz:normal': 2, 'pvz:zomboni': 6 }, first), ['pvz:zomboni', 'pvz:normal'])
    assert.deepEqual(streetZombies(level, { 'pvz:normal': 2, 'pvz:zomboni': 6 }, settings('pvz:flag')), ['pvz:normal', 'pvz:zomboni', 'pvz:zomboni', 'pvz:zomboni'], 'by its share otherwise')
})
