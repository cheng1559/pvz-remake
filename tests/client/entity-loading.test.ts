import { EntityViewRegistry } from '@/client/content/EntityViewRegistry'
import * as plantDefinitions from '@/client/plants/definitions'
import * as zombieDefinitions from '@/client/zombies/definitions'
import { buildPresentationDefinitions } from '@/shared/content/DefinitionRegistry'
import * as modContent from '@/shared/mod/content'
import { contentJson } from '@/shared/mod/content'
import * as modApi from '@/shared/mod'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadScript } from '../loadScript'
import { presentationFixture } from './presentationFixture'
import * as kernelModule from '@/shared/kernel/index'
import * as protocolModule from '@/shared/protocol'
import * as gravesModule from '@/shared/content/graves'
import * as animationModule from '@/shared/content/animation'
import * as gameplayModule from '@/shared/content/gameplay'
import * as renderOrderModule from '@/shared/content/renderOrder'
import * as zombieAnimationModule from '@/shared/content/zombieAnimation'
import * as teamsModule from '@/shared/content/teams'
import * as hitRectsModule from '@/shared/content/hitRects'
import * as plantingModule from '@/shared/content/planting'
import * as zombieStatesModule from '@/shared/content/zombieStates'
import * as presentationModule from '@/shared/content/presentation'
import * as validateModule from '@/shared/validate'
import { readBaseContent, readGameplaySource } from '../../tools/mod/content'

// Rendering helpers that need the engine; animation frames pass through unchanged.
const clientStubs: Record<string, unknown> = {
    '@/shared/mod': modApi,
    '@/client/render/AnimationAtlas': { animationFrame: (frame: unknown) => frame, animationFrames: (frames: unknown[]) => frames },
    '@/shared/kernel/index': kernelModule,
    '@/shared/protocol': protocolModule,
    '@/shared/protocol/index': protocolModule,
    '@/shared/content/graves': gravesModule,
    // The renderer tells plants and zombies by their views' classes.
    '@/client/plants/PlantView': { PlantView: class PlantView {} },
    '@/client/zombies/ZombieView': { ZombieView: class ZombieView {} },
    '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfPlantsVisible: true, perfZombiesVisible: true } },
    '@/shared/content/renderOrder': renderOrderModule,
    // What a view reads of the animation it shows.
    '@/shared/content/animation': animationModule,
    '@/shared/content/gameplay': gameplayModule,
    '@/shared/content/zombieAnimation': zombieAnimationModule,
    '@/shared/content/presentation': presentationModule,
}

test('failed entity creation rejects after removing its unfinished view', async () => {
    const error = new Error('missing grave art')
    const node = { isValid: true, active: true, destroy() { this.isValid = false } }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', { '@/client/view/uiNode': { uiNode: () => ({ node }) } })
    const board = renderer(LevelEntityRenderer, { gridItems: { create: async () => { throw error } } })
    board.syncLayerOrder = () => {}
    const item = { entityId: 1, typeId: 'pvz:grave', row: 0, column: 1 }
    board.sync({ levelId: 'test:level', gameplayTick: 0, plants: [], zombies: [], projectiles: [], items: [], mowers: [], gridItems: [item], cursor: { mode: 'none' } },
        { added: [1], removed: [] }, [])
    await assert.rejects(board.creationTasks.get(1), (reason: unknown) => reason === error)
    assert.equal(node.isValid, false)
    assert.equal(board.node(1), undefined)
})

function loadClientModule(path: string, modules: Record<string, unknown>) {
    return loadScript(`assets/scripts/client/${path}.ts`, (id: string) => modules[id] ?? clientStubs[id] ?? {})
}
clientStubs['@/client/view/EntityAttachments'] = loadClientModule('view/EntityAttachments', {})
clientStubs['@/client/reanim/clips'] = loadClientModule('reanim/clips', {})
clientStubs['@/client/view/waterFoam'] = loadClientModule('view/waterFoam', {})
clientStubs['./EntityFlashes'] = loadClientModule('level/EntityFlashes', {})
clientStubs['./BoardShadows'] = clientStubs['@/client/level/BoardShadows'] = loadClientModule('level/BoardShadows', {})
clientStubs['./BoardFires'] = clientStubs['@/client/level/BoardFires'] = loadClientModule('level/BoardFires', {})
clientStubs['./BoardRemains'] = loadClientModule('level/BoardRemains', {})
clientStubs['./BoardSquished'] = loadClientModule('level/BoardSquished', {})
clientStubs['./BoardIceTrails'] = loadClientModule('level/BoardIceTrails', {})
clientStubs['./LevelStage'] = clientStubs['@/client/level/LevelStage'] = loadClientModule('level/LevelStage', {})
clientStubs['./zombieParts'] = loadClientModule('zombies/zombieParts', { '@/shared/content/teams': teamsModule })

/** A board's terrain, of six rows of nine cells, those of the rows `rows` water. */
const waterRows = (...rows: number[]) => [0, 1, 2, 3, 4, 5].map(row => Array(9).fill(rows.includes(row) ? 'water' : 'land'))

/** The board of a test: a level whose award is the sunflower, and the views it is given, with no event handled. */
function renderer(LevelEntityRenderer: any, views: object, intro: object = { complete: true }) {
    const content = { levels: { levels: { 'test:level': { award: { id: 'pvz:sunflower' } } } }, views: { events: { of: () => [] }, ...views } }
    return new LevelEntityRenderer(content, {}, {}, {}, intro, {})
}

test('a thing of a cell is drawn by its view like any entity: made when it comes, synced, and gone with it', async () => {
    const node = { isValid: true, setPosition() {}, destroy() { this.isValid = false } }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', { '@/client/view/uiNode': { uiNode: () => ({ node }) } })
    const made: any[] = [], synced: unknown[] = []
    let destroyed = 0
    const board = renderer(LevelEntityRenderer, { gridItems: { async create(context: any) {
        made.push({ ...context, quiet: context.stage.quiet })
        return { sync(item: unknown) { synced.push(item) }, destroy() { destroyed++ } }
    } } })
    board.syncLayerOrder = () => {}
    const grave = { entityId: 4, typeId: 'pvz:grave', row: 2, column: 1 }
    const snapshot = { levelId: 'test:level', gameplayTick: 0, plants: [], zombies: [], projectiles: [], items: [], mowers: [], gridItems: [grave], cursor: { mode: 'none' } }
    board.sync(snapshot, { added: [4], removed: [] }, [])
    await board.creationTasks.get(4)
    assert.equal(made.length, 1)
    assert.equal(made[0].item, grave)
    assert.equal(made[0].quiet, true, 'what the level starts with comes without what goes with coming')
    assert.deepEqual(synced, [grave], 'shown as soon as it is made')
    board.sync(snapshot, { added: [], removed: [] }, [])
    assert.equal(synced.length, 2)
    board.sync({ ...snapshot, gridItems: [] }, { added: [], removed: [4] }, [])
    assert.equal(destroyed, 1)
    assert.equal(board.node(4), undefined)
    board.sync({ ...snapshot, gridItems: [{ ...grave, entityId: 5 }] }, { added: [5], removed: [] }, [])
    await board.creationTasks.get(5)
    assert.equal(made[1].quiet, false, 'one that comes during play')
})

test('graves rise as GridItem::DrawGraveStone draws them: whole pixels, one counted tick early, the special stone from row 0', async () => {
    class Node {
        isValid = true
        name = ''
        children: Node[] = []
        position = { x: 0, y: 0 }
        setPosition(x: number, y: number) { this.position = { x, y } }
        setScale() {}
        destroy() { this.isValid = false }
    }
    const cells: number[] = [], heights = new Map<Node, number>()
    const { GraveView } = loadClientModule('gridItems/GraveView', {
        cc: { Mask: { Type: { GRAPHICS_RECT: 0 } }, Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/content/ModResources': { modResources: { async sprite() { return { originalSize: { width: 500, height: 400 } } } } },
        '@/client/render/atlasFrame': { getAtlasFrame(_atlas: unknown, cell: number) { cells.push(cell) } },
        '@/client/sound/SoundSystem': { SoundEffect: { DirtRise: 'dirt_rise' }, SoundSystem: { play: async () => {} } },
        '@/client/view/uiNode': { uiNode(options: any) {
            const node = new Node()
            node.name = options.name ?? ''
            options.parent?.children.push(node)
            return { node, transform: { width: options.size?.width, setContentSize(_width: number, height: number) { heights.set(node, height) } } }
        } },
    })
    const makeGrave = async (context: object) => {
        const view = new GraveView(context)
        await view.initialize()
        return view
    }
    const content = {
        definitions: { boards: { 'test:board': { origin: { x: 40, y: 80 }, cell: { width: 80, height: 100 } } }, plants: {} },
        levels: { levels: { 'test:level': { board: 'test:board' } } },
        presentation: { gridItems: { 'pvz:grave': { view: 'grave', layer: 'graveStone', offset: 3, cell: [-4, -9] } } },
    }
    const world = (gameplayTick = 0, phase = 'intro') => ({ levelId: 'test:level', phase, gameplayTick, plants: [] })
    let particles = 0
    const orders: number[] = []
    const intro = { complete: false, elapsedTicks: 0, graveStartTick: 0 }
    // The board's order of a grave, by its type and row.
    const gridItemOrder = (typeId: string, row: number) => row * 10 + (typeId === 'pvz:grave' ? 1 : 0)
    const stage = { terrain: [], intro, quiet: false, gridItemOrder, particle(_effect: string, _x: number, _y: number, order: number) { particles++; orders.push(order) } }
    const graves = [
        { row: 2, column: 1, variant: 7, riseDelay: 0, offsetX: 0, offsetY: 0, special: true },
        { row: 3, column: 1, variant: 7, riseDelay: 30, offsetX: 0, offsetY: 0 },
        { row: 0, column: 2, variant: 7, riseDelay: 0, offsetX: 0, offsetY: 0, special: true },
    ].map((grave, index) => ({ entityId: index + 1, typeId: 'pvz:grave', ...grave }))
    const roots = graves.map(() => new Node()), views: any[] = []
    for (const [index, grave] of graves.entries()) views.push(await makeGrave({ node: roots[index], content, item: grave, stage }))
    // Stone and dirt per grave: the special stone uses row 0, the others row 2 + look % 2, and the first lawn row row 1.
    assert.deepEqual(cells, [2, 2, 17, 17, 7, 7])
    const stone = (root: Node) => heights.get(root.children.find(child => child.name === 'Stone')!)!
    assert.equal(stone(roots[0]), 100, 'made risen, as it stands off the board')
    // The level's own graves rise by the intro's time, from its grave tick.
    const sync = (ticks: number) => {
        intro.elapsedTicks = ticks
        graves.forEach((grave, index) => views[index].sync(grave, world()))
    }
    for (let tick = -2; tick < 140; tick += 0.37) {
        sync(tick)
        for (const index of [0, 1]) assert.ok(Number.isInteger(stone(roots[index])), `whole pixels at tick ${tick}`)
    }
    assert.equal(particles, 3, 'the dirt of each as the rise starts')
    assert.deepEqual([...orders].sort((left, right) => left - right), [2, 22, 32], 'one over its grave, as the board draws it')
    // GridItem::DrawGraveStone at whole ticks, with mGridItemCounter = ticks + 1 - delay.
    const easeInOut = (start: number, end: number, age: number, from: number, to: number) => animationModule.animateCurve(start, end, age, from, to, 'ease-in-out')
    const round = (value: number) => Math.trunc(value + 0.5)
    const expected = (counter: number) => {
        const position = round(easeInOut(0, 100, counter, 1000, 0))
        // A negative source height draws nothing, as an empty clip does.
        return Math.max(0, round(easeInOut(0, 1000, position, 100, 0)) - round(easeInOut(0, 50, position, 0, 14)))
    }
    for (let tick = -1; tick <= 100; tick++) {
        sync(tick)
        assert.equal(stone(roots[0]), expected(tick + 1), `the first grave at tick ${tick}`)
        assert.equal(stone(roots[1]), expected(tick + 1 - 30), `the delayed grave at tick ${tick}`)
    }
    sync(-1)
    assert.equal(stone(roots[0]), 0, 'nothing shows before the rise')
    particles = 0
    intro.elapsedTicks = 99
    stage.quiet = true
    graves.forEach((grave, index) => views[index].sync(grave, world()))
    stage.quiet = false
    assert.equal(stone(roots[0]), 100, 'counter 100 shows the whole cel')
    assert.equal(particles, 0, 'a restored game takes the state without the dirt')
    views[0].sync(graves[0], world(0, 'gameplay'))
    assert.equal(stone(roots[0]), 100, 'a level in play has them risen')

    // /griditem grave: a grave added in play rises from its gameplay tick, with the intro's dirt, once.
    const added = { entityId: 9, typeId: 'pvz:grave', row: 1, column: 3, variant: 4, riseDelay: 0, offsetX: 0, offsetY: 0, riseAtTick: 500 }
    const root = new Node(), board = { terrain: [], intro: { complete: true }, quiet: false, gridItemOrder, particle() { particles++ } }
    const playing = await makeGrave({ node: root, content, item: added, stage: board })
    playing.sync(added, world(500, 'gameplay'))
    assert.equal(particles, 1)
    assert.deepEqual(root.position, { x: 40 + 3 * 80 - 4 - 400, y: 300 - 80 - 100 + 9 }, 'its corner 4 left of and 9 above its cell')
    assert.equal(root.children.find(child => child.name === 'Stone')!.position.y, -100, 'before it rises, its top is at the bottom of the whole stone')
    for (let tick = 500; tick <= 600; tick++) {
        playing.sync(added, world(tick, 'gameplay'))
        assert.equal(stone(root), expected(tick - 500), `the added grave at tick ${tick}, counting from the tick after`)
    }
    assert.equal(particles, 1, 'the dirt shows once')
    const late = { ...added, entityId: 10, riseAtTick: 100 }
    const shown = await makeGrave({ node: new Node(), content, item: late, stage: board })
    shown.sync(late, world(900, 'gameplay'))
    assert.equal(particles, 1, 'a grave that shows up past its rise tick spawns no dirt')
})

test('plant and zombie Mod view factories share registration, conflict and freeze rules', async () => {
    for (const [kind, definitions, className] of [
        ['plant', plantDefinitions, 'PlantViewRegistry'], ['zombie', zombieDefinitions, 'ZombieViewRegistry'],
    ] as const) {
        const module = loadClientModule(`${kind}s/${className}`, {
            '@/client/content/EntityViewRegistry': { EntityViewRegistry }, './definitions': definitions,
        })
        const registry = new module[className]()
        const view = { sync() {}, snapshot() {}, restore() {} }
        registry.register('example:custom', () => view)
        assert.throws(() => registry.register('example:custom', () => view), /duplicate/)
        registry.freeze()
        assert.equal(await registry.create({
            [kind]: { typeId: 'example:entity' }, content: { presentation: { [`${kind}s`]: { 'example:entity': { view: 'example:custom' } } } },
        }), view)
        assert.throws(() => registry.register('example:late', () => view), /frozen/)
    }
    assert.throws(() => zombieDefinitions.zombieDefinition(presentationFixture, 'example:missing'), /not installed/)
})

test('every particle of the board is drawn at its order among the entities, one node per order, and a save puts it back there', async () => {
    class Node {
        isValid = true
        name = ''
        parent?: Node
        readonly children: Node[] = []
        setParent(parent: Node) {
            if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
            parent.children.push(this)
            this.parent = parent
        }
    }
    const spawned: any[] = [], restored: any[] = []
    const player = (args: any) => {
        const node = new Node()
        node.setParent(args.parent)
        return { node, renderOrder: args.renderOrder, args, whenReady: async () => {} }
    }
    const ParticlePlayer = {
        spawn(args: any) { const made = player(args); spawned.push(made); return made },
        restore(args: any) { const made = player({ ...args, renderOrder: args.snapshot.renderOrder }); restored.push(made); return made },
    }
    const uiNode = (options: any) => {
        const node = new Node()
        node.name = options.name ?? ''
        if (options.parent) node.setParent(options.parent)
        return { node }
    }
    const modules = { '@/client/view/uiNode': { uiNode }, '@/client/particle/ParticlePlayer': { ParticlePlayer } }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', modules)
    const content = {
        levels: { levels: { 'test:level': { award: { id: 'pvz:sunflower' }, lawnMower: 'test:mower' } } },
        presentation: { projectiles: { 'test:pea': {}, 'test:mower': { layer: 'lawnMower' } } },
        views: { events: { of: () => [] } },
    }
    const layer = new Node(), board = new LevelEntityRenderer(content, layer, {}, {}, { complete: true }, {})
    const holder = (order: number) => layer.children.find(child => child.name === `BoardParticles-${order}`)
    board.particle('test:dirt', 100, 50, 500, undefined, true)
    assert.deepEqual([spawned[0].node.parent, spawned[0].renderOrder, spawned[0].args.x, spawned[0].args.y, spawned[0].args.recycle, spawned[0].args.mirrored],
        [holder(500), 500, 100 - 400, 300 - 50, true, true], 'in board coordinates, kept for the next once through')
    const armor = board.spawnParticle(500, { id: 'test:armor', x: 1, y: 2 })
    assert.deepEqual([armor.node.parent, armor.args.recycle], [holder(500), undefined], 'played as asked, after the other of its order')
    assert.deepEqual(holder(500)!.children, [spawned[0].node, armor.node])
    // A trail goes with its projectile's order.
    const order = board.projectileOrder('test:pea', 2), trail = board.spawnParticle(order, { id: 'test:trail', x: 0, y: 0, unsaved: true })
    assert.equal(order, renderOrderModule.renderOrder('projectile', 2))
    board.reorderParticle(trail, board.projectileOrder('test:pea', 3))
    assert.deepEqual([trail.node.parent, trail.renderOrder], [holder(renderOrderModule.renderOrder('projectile', 3)), renderOrderModule.renderOrder('projectile', 3)])
    assert.equal(holder(order)!.children.length, 0)
    const snapshot = { levelId: 'test:level', plants: [], zombies: [], projectiles: [], items: [], mowers: [] }
    assert.deepEqual([...board.collectLayerEntries(snapshot)].map((entry: any) => [entry.node.name, entry.order]),
        [500, order, renderOrderModule.renderOrder('projectile', 3)].map(value => [`BoardParticles-${value}`, value]), 'each order once, at its order')
    // A save's particle of the board's layer goes back into the node of its order.
    const { LevelParticlePresenter } = loadClientModule('level/LevelParticlePresenter', {
        cc: { Vec3: class {} }, '@/client/particle/ParticlePlayer': { ParticlePlayer }, './LevelEntityRenderer': {},
    })
    const root = { getComponentsInChildren: () => [] }, presenter = new LevelParticlePresenter(root, new Map([['entity-layer', layer]]), board, {})
    await presenter.restore([{ instanceId: 1, owner: { kind: 'screen', slot: 'entity-layer', x: 3, y: 4, z: 0 }, playback: { renderOrder: 500 } }])
    assert.deepEqual([restored[0].node.parent, restored[0].args.x, restored[0].args.y], [holder(500), 3, 4])
    assert.equal(board.projectileOrder('test:mower', 1), renderOrderModule.renderOrder('lawnMower', 1), "a mower's by its type's layer")
})

test("an equal draw order goes as the original's: a list's entities in slot order, then the remains of those gone, then the particles", () => {
    class Node {
        isValid = true
        parent?: Node
        readonly children: Node[] = []
        constructor(readonly name = '') {}
        setParent(parent: Node) {
            if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1)
            parent.children.push(this)
            this.parent = parent
        }
        setSiblingIndex(index: number) {
            const siblings = this.parent!.children
            siblings.splice(siblings.indexOf(this), 1)
            siblings.splice(index, 0, this)
        }
    }
    const layer = new Node('layer'), on = (name: string) => { const node = new Node(name); node.setParent(layer); return node }
    const uiNode = (options: { name: string, parent: Node }) => ({ node: on(options.name) })
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', { '@/client/view/uiNode': { uiNode } })
    const content = { levels: { levels: { 'test:level': {} } }, presentation: { plants: {}, zombies: {} }, views: { events: { of: () => [] } } }
    const board = new LevelEntityRenderer(content, layer, {}, {}, { complete: true }, {})
    // Sunflower 7 and zombie 9 took slots freed under those of sunflower 2 and zombie 5, so the snapshot lists them first.
    const plants = [7, 2].map(entityId => ({ entityId, typeId: 'test:sunflower', row: 1, column: 2, x: 200, y: 0 }))
    const zombies = [9, 5].map(entityId => ({ entityId, typeId: 'test:zombie', row: 2, x: 400, y: 0 }))
    const order = board.zombieOrder(2), particles = board.particleLayer(order)
    board.addScenery(on('remains'), order, 4)
    board.addScenery(on('held'), order, 5)
    for (const [kind, list] of [['zombie', zombies], ['plant', plants]] as const) {
        for (const { entityId } of [...list].reverse()) board.entities.set(entityId, { kind, node: on(`${kind}-${entityId}`) })
    }
    board.syncLayerOrder({ levelId: 'test:level', plants, zombies, projectiles: [], items: [], mowers: [] })
    assert.deepEqual(layer.children.map(node => node.name),
        ['plant-7', 'plant-2', 'zombie-9', 'held', 'zombie-5', 'remains', particles.name])
})

test('removing an entity while its custom view loads disposes the completed plant or zombie view', async () => {
    for (const kind of ['plant', 'zombie']) {
        const node = { isValid: true, destroy() { this.isValid = false } }
        const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', {
            '@/client/view/uiNode': { uiNode: () => ({ node }) },
        })
        let finish!: (view: unknown) => void
        let context: any
        const factory = { create(value: unknown) { context = value; return new Promise(resolve => { finish = resolve }) } }
        const board = renderer(LevelEntityRenderer, { plants: factory, zombies: factory })
        const entity = { entityId: 1, typeId: 'test:entity' }
        const pending = board.create(kind, entity)
        assert.equal(context[kind], entity)
        board.remove(1)
        let disposed = 0
        finish({ destroy() { disposed++ } })
        await pending
        assert.equal(disposed, 1)
        assert.equal(board.node(1), undefined)
    }
})

test('only attachments a zombie view registers keep playing while it walks into the house', async () => {
    const node = { isValid: true, active: true, setPosition() {}, destroy() {} }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', {
        '@/client/view/uiNode': { uiNode: () => ({ node }) },
    })
    const flag = { isValid: true, isChildOf: () => false }
    const cloth = { isValid: true, isChildOf: (parent: unknown) => parent === flag }
    const body = { isValid: true, isChildOf: () => false }
    const { EntityAttachments } = clientStubs['@/client/view/EntityAttachments'] as any
    const { ZombieView } = clientStubs['@/client/zombies/ZombieView'] as any
    const board = renderer(LevelEntityRenderer, { zombies: { create() {
        const view = Object.assign(new ZombieView(), { attachments: new EntityAttachments(), sync() {}, destroy() {} })
        view.attachments.add(flag)
        return view
    } } })
    await board.create('zombie', { entityId: 1, typeId: 'test:zombie' })
    assert.equal(board.runsDuringGameOver(1, { node: flag }), true)
    assert.equal(board.runsDuringGameOver(1, { node: cloth }), true, 'parts of an attachment follow it')
    assert.equal(board.runsDuringGameOver(1, { node: body }), false, 'the body follows the scripted walk instead')
    flag.isValid = false
    assert.equal(board.runsDuringGameOver(1, { node: flag }), false, 'a destroyed attachment leaves the slot')
})

test('plant and zombie factories stay hidden while loading and paused restore reveals the current state', async () => {
    for (const kind of ['plant', 'zombie'] as const) await factoryLoads(kind)
})

/** A factory of `kind` loading its view while the board syncs, then a paused restore. */
async function factoryLoads(kind: 'plant' | 'zombie') {
    const node = { isValid: true, active: true, setPosition() {}, setScale() {}, destroy() { this.isValid = false } }
    const settings = { perfPlantsVisible: true, perfZombiesVisible: true }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', {
        '@/client/view/uiNode': { uiNode: (options: any) => { node.active = options.active; return { node } } },
        '@/platform/debug/GameDebugSettings': { GameDebugSettings: settings },
    })
    let finish!: () => void
    const loading = new Promise<void>(resolve => { finish = resolve })
    const synced: unknown[] = []
    let restored = false
    const show = (plant: unknown) => {
        if (synced.length === 0) assert.equal(node.active, false, 'the initial pose must be applied before showing the entity')
        synced.push(plant)
    }
    const view = { sync: show, restore() { restored = true } }
    const board = renderer(LevelEntityRenderer, { [kind + 's']: { async create() {
        assert.equal(node.active, false, 'raw animation tracks must stay hidden while the factory loads')
        await loading
        return view
    } } })
    board.syncLayerOrder = () => {}
    const plant = { entityId: 1, typeId: 'test:plant', x: 40, y: 280, health: 300 }
    const snapshot = { levelId: 'test:level', gameplayTick: 0, paused: true, plants: [], zombies: [], [kind + 's']: [plant], projectiles: [],
        items: [], mowers: [], cursor: { mode: 'none' } }
    const changes = { added: [1], removed: [] }
    board.sync(snapshot, changes, [])
    const creation = board.creationTasks.get(1)
    board.sync(snapshot, changes, [])
    assert.equal(node.active, false, 'normal visibility updates must not reveal a pending plant')
    const current = { ...plant, health: 200 }
    board.sync({ ...snapshot, [kind + 's']: [current] }, { added: [], removed: [] }, [])
    finish()
    await creation
    assert.equal(node.active, false, 'factory completion alone does not show it')
    assert.deepEqual(synced, [current], 'a view made is shown as its entity is now, not as it was when it was asked for')
    await board.restore({ entities: [{ kind, entityId: 1 }], flashes: [{ entityId: 1, tick: 0, ticks: 25 }], remains: [], fireTick: 40, squished: [] })
    assert.equal(restored, true)
    assert.equal(board.flashes.zombie(1, 5).body, 20, 'the board takes back its flashes with what its views kept')
    assert.equal(board.fires.litTick, 40, 'and when its fires were lit')
    assert.deepEqual(synced, [current, current])
    assert.equal(node.active, true, 'paused restore must reveal entities without waiting for another tick')
    settings.perfPlantsVisible = settings.perfZombiesVisible = false
    board.sync(snapshot, { added: [], removed: [] }, [])
    assert.equal(node.active, false, 'the performance visibility switch still applies')
}

test('a finished or cancelled shield drop cannot leave a component with a null node in zombie sync', async () => {
    let loading = Promise.resolve(), playCount = 0
    class Node {
        isValid = true
        position = { x: 0, y: 0 }
        player?: Player
        setPosition() {}
        setScale() {}
        destroy() { this.isValid = false; if (this.player) this.player.node = null }
        addComponent(Type: any) { return this.player = Object.assign(new Type(), { node: this }) }
    }
    class Player {
        node: Node | null = null
        onFinish?: () => void
        change() {}
        play(options: { onFinish: () => void }) { playCount++; this.onFinish = options.onFinish }
    }
    const drops: Node[] = []
    const { ZombieView } = loadClientModule('zombies/ZombieView', {
        '@/client/reanim/clips': loadClientModule('reanim/clips', { './ReanimAssets': { prepareReanims: () => loading } }),
        '@/client/reanim/ReanimPlayer': { ReanimPlayer: Player },
        '@/client/view/uiNode': { uiNode(options: any) {
            if (options.node) return { node: options.node }
            const node = new Node(); drops.push(node); return { node }
        } },
    })
    const { EntityAttachments } = clientStubs['@/client/view/EntityAttachments'] as any
    const view = Object.assign(Object.create(ZombieView.prototype), {
        context: { content: {} }, node: new Node(), shadowNode: new Node(), layers: { player: () => ({ loadedId: null }), shown: [], show() {} }, animation: 'walk',
        attachments: new EntityAttachments(), mirrored: false, turned: false, scale: 1, shadowSize: { width: 0, height: 0 },
        presentation: presentationFixture.zombies['pvz:newspaper'], gameplay: {}, applyHitFlash() {}, applyColor() {}, applyParts() {},
    })
    view.armorDropped('shield')
    await new Promise(resolve => setImmediate(resolve))
    const finished = drops[0].player!
    finished.onFinish!()
    assert.equal(finished.node, null, 'Cocos clears a destroyed component node')
    assert.doesNotThrow(() => view.sync({ state: 'walking', animations: { body: { clip: 'walk', time: 0, rate: 12 } }, hasHead: true }, { result: 'playing' }))

    let finishLoad!: () => void
    loading = new Promise(resolve => { finishLoad = resolve })
    view.armorDropped('shield')
    view.sync({ state: 'dying', animations: { body: { clip: 'walk', time: 0, rate: 12 } }, hasHead: true }, { result: 'playing' })
    assert.equal(drops[1].isValid, false, 'death removes a drop even while its animation is loading')
    finishLoad()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(playCount, 1, 'a drop destroyed during loading must not start playing')
    assert.doesNotThrow(() => view.sync({ state: 'walking', animations: { body: { clip: 'walk', time: 0, rate: 12 } }, hasHead: true }, { result: 'playing' }))
})

test('a mowed zombie keeps its shadow; one falling, vaulting, coming up or burned has none, as charred remains have none', () => {
    class Node { active = false; position = { x: 0, y: 0 }; setPosition() {} setScale() {} }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { '@/client/view/uiNode': { uiNode: (options: any) => ({ node: options.node }) } })
    const { EntityAttachments } = clientStubs['@/client/view/EntityAttachments'] as any
    const view = Object.assign(Object.create(ZombieView.prototype), {
        context: { content: {} }, node: new Node(), shadowNode: new Node(), attachments: new EntityAttachments(), mirrored: false,
        turned: false, scale: 1, shadowSize: { width: 0, height: 0 }, presentation: presentationFixture.zombies['pvz:normal'],
        applyHitFlash() {}, applyColor() {}, syncMowered() {}, step() {}, onBoard() {},
        syncFoam: ({ state }: { state: string }) => foamed.push(state),
    })
    const foamed: string[] = []
    const iced: boolean[] = []
    const ice = (zombie: object) => {
        view.sync({ state: 'walking', x: 100, y: 200, animations: { body: { clip: 'walk', time: 0, rate: 12 } }, hasHead: true, ...zombie }, { result: 'playing' })
        return iced.pop()
    }
    const shadow = (state: string, riseTicks?: number) => {
        view.sync({ state, riseTicks, x: 100, y: 200, animations: { body: { clip: 'walk', time: 0, rate: 12 } }, hasHead: true }, { result: 'playing' })
        return view.shadowNode.active
    }
    assert.deepEqual([shadow('walking'), shadow('mowered'), shadow('dying'), shadow('airborne'), shadow('walking', 50), shadow('burned')],
        [true, true, false, false, false, false])
    assert.deepEqual(foamed, ['walking', 'mowered', 'dying', 'airborne', 'walking', 'burned'], 'the foam of each is kept up, a mowed one put away too')
    // Zombie::DrawIceTrap: the ice of a frozen one, but none in water.
    Object.assign(view, { ice: { sync: (frozen: boolean) => iced.push(frozen) } })
    assert.deepEqual([ice({}), ice({ frozen: true }), ice({ frozen: true, sunk: 40 }), ice({ frozen: true, sunk: 3, poolHeight: 'out' })], [false, true, false, false])
})

test('the presentation is built once from the base archive and the running Mods, its foley goes to the sound system and its particle limits to the particle players', async () => {
    const base = { content: { presentation: 'presentation.json' },
        files: { 'presentation.json': new TextEncoder().encode(JSON.stringify(presentationFixture)) } }
    let builds = 0, foley = 0
    const limits: unknown[] = []
    const load = (archive: object) => loadClientModule('content/loadPresentationDefinitions', {
        './ModResources': { modResources: { baseContent: async () => archive } },
        './installedMods': { installedMods: async () => ({ presentationDefinitions: [] }) },
        '@/client/sound/SoundSystem': { SoundSystem: { useFoley() { foley++ } } },
        '@/client/particle/ParticlePlayer': { ParticlePlayer: { useLimits(value: unknown) { limits.push(value) } } },
        '@/shared/content/DefinitionRegistry': { buildPresentationDefinitions: (...args: Parameters<typeof buildPresentationDefinitions>) => {
            builds++
            return buildPresentationDefinitions(...args)
        } },
        '@/shared/mod/content': { contentJson },
    }).loadPresentationDefinitions
    const loadPresentation = load(base)
    const presentation = await loadPresentation()
    assert.deepEqual(presentation, presentationFixture)
    assert.equal(await loadPresentation(), presentation, 'the UI and the game draw with the same one')
    assert.deepEqual([builds, foley], [1, 1])
    assert.deepEqual(limits, [{ systems: 1024, emitters: 1024, particles: 1024 }], 'TodParticleHolder::InitializeHolder')
    await assert.rejects(load({ ...base, content: {} })(), /does not define presentation/)
})

test('the base Mod prefab keeps its compiled engine bindings after moving into assets', async () => {
    class Prefab {}
    const prefab = new Prefab()
    const source = readBaseContent().resources.prefabs['pvz:level']
    const requests: string[] = []
    const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
    const files = {
        'manifest.json': encode({ schemaVersion: 1, id: 'pvz', version: '1.0.0', apiVersion: 1, contentHash: 'base' }),
        'content.json': encode({ resources: { prefabs: { 'pvz:level': source } } }),
        [source]: new Uint8Array(readFileSync(`mods/pvz-base/${source}`)),
    }
    const { ModResources } = loadClientModule('content/ModResources', {
        cc: { Prefab, macro: {}, dynamicAtlasManager: {}, sys: { isNative: false }, resources: {
            load(path: string, type: unknown, complete: (error: null, value: Prefab) => void) {
                requests.push(path)
                assert.equal(type, Prefab)
                assert.deepEqual(readFileSync(`assets/resources/${path}.prefab`), readFileSync(`mods/pvz-base/${source}`))
                complete(null, prefab)
            },
        } },
        './InstalledArchives': { unpackArchive: () => files },
        '@/shared/mod/content': modContent,
    })
    const resources = new ModResources(async () => new Uint8Array(), { ready: async () => [], failures: new Map() })
    assert.equal(await resources.prefab('pvz:level'), prefab)
    assert.deepEqual(requests, ['ui/level'])
})

test('body colors reach players attached to its tracks, including nested ones, but no longer reach detached players', () => {
    class Color {
        static WHITE = new Color(255, 255, 255)
        static BLACK = new Color(0, 0, 0)
        constructor(readonly r: number, readonly g: number, readonly b: number, readonly a = 255) {}
        clone() { return new Color(this.r, this.g, this.b, this.a) }
    }
    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, Color, _decorator: { ccclass: () => (value: unknown) => value } },
        '@/shared/content/reanim': { sampleReanimTrack: () => ({}) },
    })
    const player = () => Object.assign(Object.create(ReanimPlayer.prototype), {
        isValid: true, attachment: null, trackAttachments: new Set(), colorOverride: Color.WHITE, extraAdditive: false,
        extraAdditiveColor: Color.BLACK, applyPose() {}, requireData: () => ({ tracks: [{ id: 'anim_stem' }] }),
    })
    const body = player(), head = player(), blink = player(), dropped = player()
    head.attachToTrack(body, 'anim_stem')
    blink.attachToTrack(head, 'anim_stem')
    dropped.attachToTrack(body, 'anim_stem')
    dropped.attachToTrack(head, 'anim_stem')
    const blue = new Color(75, 75, 255), gray = new Color(30, 30, 30)
    body.setColorOverride(blue)
    body.setExtraAdditiveDraw(true, gray)
    for (const attached of [head, blink, dropped]) {
        assert.deepEqual([attached.colorOverride, attached.extraAdditive, attached.extraAdditiveColor], [blue, true, gray])
    }
    dropped.attachToTrack(player(), 'anim_stem')
    body.setColorOverride(Color.WHITE)
    assert.deepEqual([head.colorOverride, blink.colorOverride, dropped.colorOverride], [Color.WHITE, Color.WHITE, blue],
        'a player moved to another parent keeps that parent\'s colors')
})

test("every zombie in water is cut at one line over the board, however high its image is drawn (mImageOffsetY)", () => {
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule, '@/shared/content/zombieStates': zombieStatesModule }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared) })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const graves = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/graves.json', 'utf8'))
    const definitions = gameplayModule.parseGameplayDefinitions(readGameplaySource('definitions'))
    // Where its body is drawn and where its cut ends in its body, swimming 40 down, with its tube on or not, walking or
    // eating, and what the cut leaves whole; on its own presentation or another.
    const drawn = (typeId: string, state = 'walking', tube = false, presentation = zombies[typeId], poolHeight?: string, riseTicks?: number, sunk = 40) => {
        let rect: { y: number, height: number, ignore?: string[] } | undefined
        const node = { position: { x: 0, y: 0 }, setPosition(x: number, y: number) { this.position = { x, y } }, setScale() {} }
        const view = Object.assign(Object.create(ZombieView.prototype), {
            typeId, presentation, gameplay: definitions.zombies[typeId], scale: 1, turned: false, layers: { player: () => ({ loadedId: 'pvz:walk', node, setClip(value: typeof rect) { rect = value } }) },
            context: { stage: { level: { board: 'pvz:pool' } }, content: { definitions, presentation: { graves }, animations: { resolve: () => presentation.clips } } },
        })
        const zombie = { typeId, state, row: 2, sunk, poolHeight, riseTicks, ...(tube ? { tube } : {}), animations: { body: { clip: state === 'eating' ? 'eat' : 'walk', time: 0, rate: 12 } } }
        view.syncSink(zombie)
        const cut = rect!.y + rect!.height
        return { cut, line: cut - node.position.y, imageUp: view.imageUp, y: node.position.y - presentation.clips.walk.y, shows: view.bodyShows(zombie), whole: rect!.ignore }
    }
    const normal = drawn('pvz:normal')
    // 120 below where it stands, 88 down the plain zombie's Reanim and further down one's drawn higher; its body as far down.
    const others = ['pvz:newspaper', 'pvz:dancer', 'pvz:pole_vaulter', 'pvz:football'].map(id => drawn(id))
    assert.deepEqual([normal, ...others].map(({ line, cut, imageUp }) => [line, cut, imageUp]),
        [[120, 88, 0], [120, 88, 0], [120, 88, 0], [120, 99, 11], [120, 104, 16]])
    assert.deepEqual(others.map(({ y }) => y), Array(4).fill(normal.y))
    // The same all the way in and out, and up out of it: none is cut short as it meets the water.
    for (const typeId of ['pvz:normal', 'pvz:pole_vaulter', 'pvz:football']) {
        const lines = [0, 20, 40].flatMap(sunk => ['in', 'out'].map(height => drawn(typeId, 'walking', false, zombies[typeId], height, undefined, sunk).line))
        assert.deepEqual([...lines, drawn(typeId, 'walking', false, zombies[typeId], undefined, 25).line], Array(7).fill(120), typeId)
    }
    // Coming up out of water, from 150 down: all of it under the line it swims at, its tube too, without the 7 the
    // original's line jumps by as it gets there.
    const rises = (ticks: number) => drawn('pvz:normal', 'walking', true, zombies['pvz:normal'], undefined, ticks)
    for (const [ticks, sunk] of [[50, 150], [25, 95], [1, 42]]) {
        const up = rises(ticks)
        assert.deepEqual([normal.y - up.y, up.cut - normal.cut, up.whole], [sunk - 40, 40 - sunk, undefined], `${ticks} ticks left`)
    }
    const football = drawn('pvz:football')
    // GetDrawPos' 7 while it eats: the tube's swimmers' line goes 7 up, unless it eats as it swims (`swimEat`, without
    // the legs the 7 hides); one without a tube keeps its line.
    const swimmer = drawn('pvz:normal', 'walking', true).cut, eating = drawn('pvz:normal', 'eating', true)
    assert.deepEqual([eating.cut, eating.shows], [swimmer, 'swimEat'])
    assert.deepEqual([...eating.whole!], ['Zombie_duckytube', 'Zombie_outerarm_hand', 'Zombie_whitewater', 'Zombie_whitewater2'], 'its tube and what is on it and round it are whole')
    // One that can wear a tube and has none eats in water on its eat, as any without: its line where it was, all of it cut.
    const bare = drawn('pvz:normal', 'eating')
    assert.deepEqual([bare.cut, bare.shows, bare.whole], [normal.cut, 'eat', undefined])
    // One that began to eat as it went in, or as it came out, eats on its legs until it is all the way in or out.
    for (const height of ['in', 'out']) {
        const { cut, shows } = drawn('pvz:normal', 'eating', true, zombies['pvz:normal'], height)
        assert.deepEqual([cut, shows], [swimmer - 7, 'eat'], height)
    }
    // Dragged under (Zombie::ReanimReenableClipping), its line stays, and its tube and what is on it and round it are cut as well.
    for (const sunk of [41, 90]) {
        const { line, whole } = drawn('pvz:normal', 'walking', true, zombies['pvz:normal'], 'under', undefined, sunk)
        assert.deepEqual([line, whole], [120, undefined], `${sunk} down`)
    }
    const { swimEat: _, ...clips } = zombies['pvz:normal'].clips
    assert.equal(drawn('pvz:normal', 'eating', true, { ...zombies['pvz:normal'], clips }).cut, swimmer - 7)
    assert.equal(drawn('pvz:football', 'eating').cut, football.cut)
})

test('a shield goes into water with foam of its own under its middle, while it is worn and the body foams; none going in or out, nor in the air', () => {
    class Vec3 { constructor(public x = 0, public y = 0, public z = 0) {} }
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule, cc: { Vec3 } }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared) })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const node = (x = 0, y = 0) => ({ active: false, position: { x, y }, scale: { x: 1, y: 1 },
        setPosition(x: number, y: number) { this.position = { x, y } }, setScale(scale: { x: number, y: number }) { this.scale = scale }, setSiblingIndex() {} })
    // Where its foams are drawn, of a body at (10, -40) whose clip has `tracks`, its shield's middle at 80 on the board's
    // own layer, and a foam's middle 50 right of where it is put.
    const foams = (typeId: string, tracks: string[], zombie: object = {}) => {
        const shield = zombies[typeId].shield.track
        const body = { loadedId: 'body', node: node(10, -40), trackIds: tracks, getTrackWorldPosition: (track: string) => track === shield ? new Vec3(80, 0) : null }
        const view = Object.assign(Object.create(ZombieView.prototype), {
            typeId, imageUp: 0, presentation: zombies[typeId], layers: { player: () => body },
            root: { children: [], inverseTransformPoint: (out: Vec3, point: Vec3) => Object.assign(out, point) },
            foamPlayer: () => ({ node: node(), loadedId: 'foam', durationSeconds: 3.5, trackIds: ['Zombie_whitewater'], seek() {},
                getTrackWorldPosition() { return new Vec3(this.node.position.x + 50, 0) } }),
        })
        view.syncFoam({ entityId: 1, state: 'walking', shieldHealth: 1100, sunk: 40, ...zombie }, 0)
        return [view.foam, view.shieldFoam].map(foam => foam?.node.active ? foam.node.position : undefined)
    }
    // The screen door zombie on its tube: its swim has the body's foam, so its door has its own; its eat on land has none.
    const tube = true
    assert.deepEqual(foams('pvz:screendoor', ['anim_screendoor', 'Zombie_whitewater'], { tube }), [undefined, { x: 30, y: -40 }])
    assert.deepEqual(foams('pvz:screendoor', ['anim_screendoor'], { tube }), [undefined, undefined])
    assert.deepEqual(foams('pvz:screendoor', ['anim_screendoor', 'Zombie_whitewater'], { tube, shieldHealth: 0 }), [undefined, undefined], 'its door dropped')
    // Without its tube, as any without: foam round its body, and under its door.
    assert.deepEqual(foams('pvz:screendoor', ['anim_screendoor']), [{ x: 10, y: -40 }, { x: 30, y: -40 }])
    // The newspaper zombie without a tube: the plain swimmer's foam round its body, and another under its paper.
    assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper']), [{ x: 10, y: -40 }, { x: 30, y: -40 }])
    assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper'], { sunk: undefined }), [undefined, undefined], 'out of the water')
    assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper'], { sunk: 20, poolHeight: 'in' }), [undefined, undefined], 'going in')
    assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper'], { poolHeight: 'out' }), [undefined, undefined], 'coming out')
    assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper'], { state: 'airborne' }), [undefined, undefined], 'in the air')
    for (const state of ['dying', 'mowered']) assert.deepEqual(foams('pvz:newspaper', ['Zombie_paper_paper'], { state }), [undefined, undefined], state)
})

test("the foam of a zombie without a tube goes with its body, as far on as its presentation has it (water.foamX), turned with it", () => {
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared) })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    // Where its foam is put, of a body at (10, -40), facing left or turned round.
    const foam = (typeId: string, turned = false, imageUp = 0) => {
        const body = { loadedId: 'body', node: { position: { x: 10, y: -40 }, scale: { x: turned ? -1 : 1, y: 1 } }, trackIds: [] }
        const node = { active: false, at: {}, setPosition(x: number, y: number) { this.at = { x, y } }, setScale() {}, setSiblingIndex() {} }
        const view = Object.assign(Object.create(ZombieView.prototype), {
            typeId, imageUp, presentation: zombies[typeId], layers: { player: () => body }, root: { children: [] }, foamPlayer: () => ({ node, loadedId: null }),
        })
        view.syncFoam({ entityId: 1, state: 'walking', shieldHealth: 0, sunk: 40 }, 0)
        return node.at
    }
    assert.deepEqual(['pvz:newspaper', 'pvz:dancer', 'pvz:backup_dancer'].map(id => foam(id)), Array(3).fill({ x: 10, y: -40 }))
    assert.deepEqual([foam('pvz:pole_vaulter'), foam('pvz:football')], [{ x: 16, y: -40 }, { x: 30, y: -40 }])
    assert.deepEqual([foam('pvz:pole_vaulter', true), foam('pvz:football', true)], [{ x: 4, y: -40 }, { x: -10, y: -40 }])
    assert.deepEqual(foam('pvz:football', false, 16), { x: 30, y: -56 }, "at the water's line, below where it is in a body drawn higher")
})

test('the foam of a zombie without a tube is water.foamWidth times as wide, as tall, walking or eating', () => {
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared) })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    // How many times as wide and as tall its foam is drawn, of a body at its own size, walking or eating.
    const grown = (typeId: string, state: string) => {
        const body = { loadedId: 'body', node: { position: { x: 10, y: -40 }, scale: { x: 1, y: 1 } }, trackIds: [] }
        const node = { active: false, times: [0, 0], setPosition() {}, setScale(x: number, y: number) { this.times = [x, y] }, setSiblingIndex() {} }
        const view = Object.assign(Object.create(ZombieView.prototype), {
            typeId, imageUp: 0, presentation: zombies[typeId], layers: { player: () => body }, root: { children: [] }, foamPlayer: () => ({ node, loadedId: null }),
        })
        view.syncFoam({ entityId: 1, state, shieldHealth: 0, sunk: 40 }, 0)
        return node.times
    }
    const both = (typeId: string) => ['walking', 'eating'].map(state => grown(typeId, state))
    assert.deepEqual([both('pvz:football'), both('pvz:zomboni')], [[[2, 1], [2, 1]], [[3.5, 1], [3.5, 1]]])
    assert.deepEqual(both('pvz:newspaper'), [[1, 1], [1, 1]], 'without it, its own size')
})

test('the foam of a zombie frozen in water stands still with it, its shield\'s too, and goes on from there as it thaws', () => {
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule }
    const at: number[] = []
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared),
        '@/client/view/waterFoam': { seekFoam: (_foam: object, tick: number) => { at.push(tick); return false } } })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const body = { loadedId: 'body', node: { position: { x: 10, y: -40 }, scale: { x: 1, y: 1 } }, trackIds: ['Zombie_paper_paper'] }
    const view = Object.assign(Object.create(ZombieView.prototype), {
        typeId: 'pvz:newspaper', imageUp: 0, foamStill: 0, presentation: zombies['pvz:newspaper'], layers: { player: () => body }, root: { children: [] },
        foamPlayer: () => ({ node: { active: false, setPosition() {}, setScale() {}, setSiblingIndex() {} } }),
    })
    const foam = (tick: number, frozen?: true) => {
        view.syncFoam({ entityId: 1, state: 'walking', shieldHealth: 100, sunk: 40, frozen }, tick)
        const [own, shield] = at.splice(0)
        assert.equal(shield - own, shieldPhase ??= shield - own)
        return own
    }
    let shieldPhase: number | undefined
    assert.deepEqual([foam(100), foam(101), foam(102, true), foam(350, true), foam(351), foam(360)], [100, 101, 101, 101, 102, 111])
})

test("a pole vaulter's foam as it jumps in water goes with its leg until it leaves it, and again once it comes down into it", () => {
    const base = loadClientModule('zombies/ZombieView', {})
    const { PoleVaulterView } = loadClientModule('zombies/PoleVaulterView', { './ZombieView': base, '@/shared/content/teams': teamsModule })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const definitions = gameplayModule.parseGameplayDefinitions(readGameplaySource('definitions'))
    const jump = JSON.parse(readFileSync('mods/pvz-base/assets/reanim/pole_vaulter_jump.json', 'utf8'))
    const { vaultTrack } = zombies['pvz:pole_vaulter'].water, keys = jump.tracks.find(({ id }: { id: string }) => id === vaultTrack).keyframes
    // Where its leg is `part` of the way through its jump, its pictures spread over it (Reanimation::GetFrameTime).
    const leg = (part: number) => {
        const at = Math.min(1, part) * (keys.length - 1), index = Math.min(keys.length - 2, Math.floor(at))
        return keys[index].x + (keys[index + 1].x - keys[index].x) * (at - index)
    }
    const shift = (part: number, x = 439, zombie: object = {}) => {
        const player = { loadedId: 'pvz:pole_vaulter_jump', lastFrameTimeSeconds: 1, sampleTrack: (track: string, seconds?: number) => track === vaultTrack ? { x: leg(seconds ?? part) } : null }
        const view = Object.assign(Object.create(PoleVaulterView.prototype), {
            presentation: zombies['pvz:pole_vaulter'], scale: 1, layers: { player: () => player }, clip: () => ({ reanimId: 'pvz:pole_vaulter_jump' }),
            context: { content: { definitions }, stage: { level: { board: 'pvz:pool' }, terrain: definitions.boards['pvz:pool'].terrain } },
        })
        return view.foamShift({ typeId: 'pvz:pole_vaulter', state: 'airborne', row: 2, x, animations: { body: { clip: 'jump', time: part * 43, rate: 24 } }, ...zombie })
    }
    assert.equal(shift(0), 0, 'where it was as it ran')
    assert.ok(Math.abs(shift(0.35)! - (leg(0.35) - leg(0))) < 1e-9)
    assert.deepEqual([shift(0.36), shift(0.6), shift(0.73)], [undefined, undefined, undefined], 'in the air')
    assert.ok(Math.abs(shift(0.74)! - (leg(0.74) - leg(0))) < 1e-9)
    assert.ok(Math.abs(shift(1)! - -150) < 1e-9, 'where it is as it walks on')
    assert.equal(shift(0.8, 119), undefined, 'none where it comes down off the water')
    assert.equal(shift(0.2, 119), leg(0.2) - leg(0))
    assert.equal(shift(0.6, 439, { state: 'walking' }), 0)
    assert.equal(base.ZombieView.prototype.foamShift.call({}, { state: 'airborne' }), undefined, 'any other has none in the air')
})

test('a zombie that swims has in its swim what it wears and holds: its helm, its shield, the arms that hold them, its tube', () => {
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const content = readBaseContent()
    const trackIds = (reanimId: string): string[] => JSON.parse(readFileSync(`mods/pvz-base/${content.resources.reanim[reanimId]}`, 'utf8'))
        .tracks.map((track: { id: string }) => track.id)
    const swimmers = Object.entries<any>(zombies).filter(([, zombie]) => zombie.clips.swim)
    // The plain zombie's five; the screen door zombie's door is made for its swim from its walk (anim-defs' madeTracks).
    // The almanac's Ducky Tube Zombie has the plain zombie's clips. The dolphin rider swims on its own.
    assert.deepEqual(swimmers.map(([id]) => id).sort(),
        ['pvz:buckethead', 'pvz:conehead', 'pvz:dolphin_rider', 'pvz:ducky_tube', 'pvz:flag', 'pvz:normal', 'pvz:screendoor'])
    for (const [id, zombie] of swimmers) {
        const tracks = new Set(trackIds(zombie.clips.swim.reanimId))
        const { shieldArms, flagArm, pool } = zombie.parts
        for (const track of [zombie.helm?.track, zombie.shield?.track, ...shieldArms?.holding ?? [], ...flagArm?.holding ?? [], ...pool?.tube ?? []]) {
            if (track) assert.ok(tracks.has(track), `${id} swims without ${track}`)
        }
    }
})

test("a tube's swimmer eats in water as it swims: its eat without legs, its tube's wet picture and the swim's foam", () => {
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const content = readBaseContent()
    const reanim = (reanimId: string): { tracks: { id: string, keyframes: { sprite: string | null }[] }[] } =>
        JSON.parse(readFileSync(`mods/pvz-base/${content.resources.reanim[reanimId]}`, 'utf8'))
    const eaters = Object.entries<any>(zombies).filter(([, zombie]) => zombie.clips.swimEat)
    assert.deepEqual(eaters.map(([id]) => id).sort(), Object.keys(zombies).filter(id => zombies[id].parts.pool?.tube.length).sort(), 'those with a tube')
    for (const [id, zombie] of eaters) {
        const eat = reanim(zombie.clips.eat.reanimId).tracks.map(track => track.id), made = reanim(zombie.clips.swimEat.reanimId).tracks
        const legs = eat.filter(track => /^Zombie_(inner|outer)leg/.test(track))
        assert.ok(legs.length, `${id}'s eat has legs`)
        assert.deepEqual(made.map(track => track.id).sort(), [...eat.filter(track => !legs.includes(track)), 'Zombie_whitewater'].sort(), id)
        const sprites = (track: string) => new Set(made.find(candidate => candidate.id === track)!.keyframes.map(key => key.sprite))
        assert.deepEqual([...sprites(zombie.parts.pool.tube[0])], ['pvz:zombie_duckytube_inwater'], id)
        assert.deepEqual([...sprites('Zombie_whitewater')].sort(), ['pvz:zombie_whitewater1', 'pvz:zombie_whitewater2', 'pvz:zombie_whitewater3'], id)
    }
})

test("the football zombie's swim has the run's arms and time, its body part of the run's motion, its hips and each leg on their joints", () => {
    const content = readBaseContent()
    const reanim = (id: string): { tracks: { id: string, keyframes: any[] }[] } => JSON.parse(readFileSync(`mods/pvz-base/${content.resources.reanim[id]}`, 'utf8'))
    const [swim, run, idle] = ['swim', 'walk', 'idle'].map(clip => reanim(`pvz:football_${clip}`).tracks)
    const part = (name: string) => `zombie_football_${name}`, body = part('upperbody')
    const track = (tracks: typeof swim, id: string) => tracks.find(candidate => candidate.id === id)!.keyframes
    const matrix = (key: any) => {
        const kx = -key.skewX * Math.PI / 180, ky = -key.skewY * Math.PI / 180
        return [Math.cos(kx) * key.scaleX, -Math.sin(kx) * key.scaleX, Math.sin(ky) * key.scaleY, Math.cos(ky) * key.scaleY, key.x, key.y]
    }
    // A point of the board's, on `base`; where `key` is against it, and a point of `key`'s picture.
    const on = (base: any, x: number, y: number) => {
        const [a, b, c, d, e, f] = matrix(base), det = a * d - b * c
        return [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det]
    }
    const point = (key: any, u: number, v: number) => { const [a, b, c, d, e, f] = matrix(key); return [a * u + c * v + e, b * u + d * v + f] }
    const against = (base: any, key: any) => [[0, 0], [50, 0], [0, 50]].flatMap(([u, v]) => { const [x, y] = point(key, u, v); return on(base, x, y) })
    const turn = (base: any, key: any) => { const [a, b] = [point(key, 0, 0), point(key, 50, 0)].map(([x, y]) => on(base, x, y)); return Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI }
    const near = (left: number[], right: number[], what: string, by = 0.01) => left.forEach((value, index) => assert.ok(Math.abs(value - right[index]) < by, `${what}: ${left} and ${right}`))
    const span = (values: number[]) => Math.max(...values) - Math.min(...values)

    assert.deepEqual(swim.map(({ id }) => id).sort(), run.map(({ id }) => id).sort())
    assert.deepEqual(track(swim, '_ground'), track(run, '_ground'), "its steps are its run's")
    const frames = Array.from({ length: 30 }, (_, frame) => frame)
    for (const frame of frames) {
        const base = track(swim, body)[frame]
        for (const { id } of swim.filter(({ id }) => /^zombie_football_(left|right)arm/.test(id))) {
            near(against(base, track(swim, id)[frame]), against(track(run, body)[frame], track(run, id)[frame]), `${id} ${frame}`)
        }
        for (const id of ['upperbody2', 'upperbody3'].map(part)) near(against(base, track(swim, id)[frame]), against(track(idle, body)[5], track(idle, id)[5]), `${id} ${frame}`)
        // Its hips are on its body as the run has them, squashed and sheared as they are there.
        near(against(base, track(swim, part('lowerbody'))[frame]), against(track(run, body)[frame], track(run, part('lowerbody'))[frame]), `hips ${frame}`)
        // The head is one piece; each thigh is on the body and every part of a leg on the one before, where the run has it.
        for (const id of ['anim_head2', 'anim_hair', part('helmet')]) {
            near(against(track(swim, 'anim_head1')[frame], track(swim, id)[frame]), against(track(idle, 'anim_head1')[5], track(idle, id)[5]), `${id} ${frame}`)
        }
        for (const [id, to, u, v] of [['leftleg_upper', 'upperbody', 31.945, -3.593], ['leftleg_lower', 'leftleg_upper', 2.981, 0.707], ['leftleg_foot', 'leftleg_lower', 27.823, 10.499],
            ['rightleg_upper', 'upperbody', 24.144, 5.412], ['rightleg_lower', 'rightleg_upper', 4.332, -0.779], ['rightleg_foot', 'rightleg_lower', 35.772, 2.938]] as [string, string, number, number][]) {
            const joint = (tracks: typeof swim) => { const [x, y] = point(track(tracks, part(id))[frame], u, v); return on(track(tracks, part(to))[frame], x, y) }
            near(joint(swim), joint(run), `${id} on ${to} ${frame}`, 0.05)
        }
    }
    // Its feet do not turn on its shins, which keep how they stand.
    for (const side of ['left', 'right']) {
        const [foot, shin] = ['foot', 'lower'].map(name => part(`${side}leg_${name}`)), stands = turn(track(idle, shin)[5], track(idle, foot)[5])
        for (const frame of frames) assert.ok(Math.abs((turn(track(swim, shin)[frame], track(swim, foot)[frame]) - stands + 540) % 360 - 180) < 0.01, `${foot} ${frame}`)
    }
    const turns = (tracks: typeof swim, id: string, base?: string) => frames.map(frame => base ? turn(track(tracks, base)[frame], track(tracks, id)[frame]) : Math.atan2(matrix(track(tracks, id)[frame])[1], matrix(track(tracks, id)[frame])[0]) * 180 / Math.PI)
    near([span(turns(swim, body))], [span(turns(run, body)) * 0.7], 'its lean')
    near([span(turns(swim, 'anim_head1', body))], [span(turns(run, 'anim_head1', body)) * 0.5], 'its head against its body')
    // The legs go each their own way: one forward while the other is back, and the other way round.
    const [left, right] = ['leftleg_upper', 'rightleg_upper'].map(id => turns(swim, part(id)))
    assert.ok(frames.some(frame => left[frame] - right[frame] > 20) && frames.some(frame => right[frame] - left[frame] > 20), `${left} and ${right}`)
})

test('presentation track lists name exact tracks that exist in their clips; losing the newspaper arm keeps the other hand', () => {
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const content = readBaseContent()
    const trackIds = (reanimId: string): string[] => JSON.parse(readFileSync(`mods/pvz-base/${content.resources.reanim[reanimId]}`, 'utf8'))
        .tracks.map((track: { id: string }) => track.id)
    for (const [id, zombie] of Object.entries<any>(zombies)) {
        const tracks = new Set(Object.values<any>(zombie.clips).flatMap(clip => trackIds(clip.reanimId)))
        const { flagArm, shieldArms, pool, upperArm, ...lists } = zombie.parts
        const flag = [...flagArm ? [...flagArm.holding, ...flagArm.free, flagArm.front] : [], ...shieldArms ? [...shieldArms.holding, ...shieldArms.free] : [],
            ...pool ? [...pool.tube, ...pool.unclipped, ...pool.water] : []]
        for (const track of [upperArm, ...Object.values<string[]>(lists).flat(), ...flag, ...zombie.enragedHead ? [zombie.enragedHead.track] : [],
            ...zombie.water?.vaultTrack ? [zombie.water.vaultTrack] : []]) {
            assert.ok(tracks.has(track), `${id} lists ${track}, which none of its clips has`)
        }
    }
    const plants = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/plants.json', 'utf8'))
    for (const [id, plant] of Object.entries<any>(plants)) {
        // A plant whose clips are another's (the explode-o-nut) draws those.
        const clips = plant.clips?.from ? plants[plant.clips.from].clips : plant.clips ?? {}
        const tracks = new Set(Object.values<any>(clips).flatMap(clip => trackIds(clip.reanimId)))
        const { eyes = [], glow = [], face } = plant.parts ?? {}
        for (const track of [...eyes, ...glow, ...face ? [face] : []]) assert.ok(tracks.has(track), `${id} lists ${track}`)
    }
    const dave = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/dave.json', 'utf8'))
    const daveTracks = new Set(Object.entries<{ reanimId: string }>(dave.clips).filter(([name]) => !['blink', 'hand', 'hammer'].includes(name)).flatMap(([, clip]) => trackIds(clip.reanimId)))
    for (const track of [dave.parts.mouth, dave.parts.head, ...dave.parts.eyes, dave.clips.hand.attachmentTrackId]) assert.ok(daveTracks.has(track), `Dave lists ${track}`)
    const menu = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/main-menu.json', 'utf8'))
    const selector = new Set([menu.clips.open.reanimId, menu.clips.sign.reanimId].flatMap(trackIds))
    const { tracks: menuTracks, startAdventure } = menu
    for (const track of [...menu.buttons.map((button: { track: string }) => button.track), menuTracks.sky, menuTracks.anchor, menuTracks.profileSign,
        ...menuTracks.replaced, startAdventure.track, startAdventure.shadow, startAdventure.adventureShadow, menu.keyShadow.track, menu.trophy.track]) {
        assert.ok(selector.has(track), `the main menu lists ${track}`)
    }
    const hand = new Set(trackIds(menu.clips.zombie_hand.reanimId))
    for (const track of menu.hand.rocks) assert.ok(hand.has(track), `the zombie hand lists ${track}`)
    const screens = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/screens.json', 'utf8'))
    const layers = (value: unknown): any[] => Array.isArray(value) ? value.flatMap(layers)
        : value && typeof value === 'object' ? 'onlyTracks' in value ? [value] : Object.values(value).flatMap(layers) : []
    for (const layer of layers(screens)) {
        const tracks = new Set(trackIds(layer.reanimId))
        for (const track of layer.onlyTracks) assert.ok(tracks.has(track), `${layer.reanimId} lists ${track}`)
    }
    // The no-paper clips add Zombie_paper_hands2, the other hand, which the old prefix also hid.
    assert.deepEqual(zombies['pvz:newspaper'].parts.arm, ['Zombie_paper_leftarm_lower', 'Zombie_paper_hands'])
    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, _decorator: { ccclass: () => (value: unknown) => value } },
    })
    const views = new Map(['Zombie_paper_hands', 'Zombie_paper_hands2', 'Zombie_paper_leftarm_lower'].map(id => [id, { visible: true }]))
    const player = Object.assign(Object.create(ReanimPlayer.prototype), { views, applyPose() {} })
    player.setTracksVisible(zombies['pvz:newspaper'].parts.arm, false)
    assert.deepEqual([...views.values()].map(view => view.visible), [false, true, false])
})

test('Dave shows the held mallet on line 405 and puts it away on line 406', () => {
    const config = presentationFixture.dave
    const strings = JSON.parse(readFileSync('mods/pvz-base/assets/json/strings.json', 'utf8'))
    const track = {}, root = {}
    const body = { getTrackNode: () => track, setTrackSpriteOverride() {}, setTracksVisible() {} }
    let animation: string | undefined
    const { CrazyDaveView } = loadClientModule('characters/CrazyDaveView', {
        '@/client/sound/SoundSystem': { SoundEffect: {}, SoundSystem: { play: async () => {} } },
        '@/client/reanim/clips': { showClip(_player: unknown, clip: { reanimId: string }) { animation = clip.reanimId } },
    })
    const item = () => ({ node: { active: false, parent: root, setParent(parent: object) { this.parent = parent } } })
    const items = { hammer: item(), hand: item() }
    const view = Object.assign(Object.create(CrazyDaveView.prototype), {
        node: root, body, blink: { node: { active: false } }, items, config,
        bubble: {}, label: { renderer: { contentHeight: 0 }, setPosition() {} },
    })
    view.show(strings.CRAZY_DAVE_405)
    assert.equal(animation, config.clips.talk_handing.reanimId)
    assert.equal(items.hammer.node.active, true)
    assert.equal(items.hammer.node.parent, track)
    assert.equal(items.hand.node.active, false)
    assert.deepEqual([config.clips.hammer.reanimId, config.clips.hammer.start, config.clips.hammer.hold], ['pvz:hammer', 'end', true])
    view.show(strings.CRAZY_DAVE_406)
    assert.equal(items.hammer.node.active, false)
    assert.equal(items.hammer.node.parent, root)
})

test('Grave Buster chewing follows board pause and a late load cannot outlive the level', async () => {
    const effect = 'pvz:gravebusterchomp'
    for (const native of [false, true]) {
        const heard: string[] = []
        const engine = {
            play2d() { heard.push('play'); return 1 },
            pause() { heard.push('pause') }, resume() { heard.push('resume') },
            stop() { heard.push('stop') }, setVolume() {}, setFinishCallback() {},
        }
        const { SoundSystem } = loadScript('assets/scripts/client/sound/SoundSystem.ts', id => ({
            cc: { sys: { isNative: native }, AudioSource: { EventType: { ENDED: 'ended' } } },
            '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfSfxEnabled: true } },
        }[id]), { jsb: { AudioEngine: engine } })
        const clip = { nativeUrl: 'gravebusterchomp' }
        SoundSystem.useFoley(presentationFixture.foley)
        SoundSystem.load = async () => clip
        SoundSystem._createPersistentAudioNode = () => ({
            addComponent: () => ({ play: () => heard.push('play'), pause: engine.pause, stop: engine.stop }),
            once() {}, destroy() {},
        })
        await SoundSystem.play(effect, { foley: true })
        SoundSystem.pauseGameSounds(true)
        SoundSystem.pauseGameSounds(false)
        SoundSystem.stopGameSounds()
        assert.deepEqual(heard, ['play', 'pause', native ? 'resume' : 'play', 'stop'])
        SoundSystem._foleyLastPlayedAt.clear()
        let finish!: (value: typeof clip) => void
        SoundSystem.load = () => new Promise(resolve => { finish = resolve })
        const pending = SoundSystem.play(effect, { foley: true })
        SoundSystem.stopGameSounds()
        finish(clip)
        await pending
        assert.equal(heard.length, 4)
    }
})

test('focus mute affects active and late sounds and restores the current volume without unpausing the board', async () => {
    const volumes: number[] = [], changes: number[] = [], resumed: number[] = []
    const loops: boolean[] = [], paused: number[] = []
    const engine = {
        play2d(_url: string, loop: boolean, value: number) { loops.push(loop); volumes.push(value); return volumes.length },
        setVolume(_id: number, value: number) { changes.push(value) }, stop() {}, setFinishCallback() {},
        pause(id: number) { paused.push(id) }, resume(id: number) { resumed.push(id) },
    }
    const { SoundSystem } = loadScript('assets/scripts/client/sound/SoundSystem.ts', id => ({
        cc: { sys: { isNative: true }, director: { getTotalFrames: () => 0 } }, '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfSfxEnabled: true } },
    }[id]), { jsb: { AudioEngine: engine } })
    SoundSystem.load = async () => ({ nativeUrl: 'sample' })
    SoundSystem.setSfxVolume(0.6)
    await SoundSystem.play('hit')
    const late = SoundSystem.play('pvz:digger_zombie', { channel: 'sodRoll', loop: true, pauseWithGame: true })
    SoundSystem.setFocusMuted(true)
    SoundSystem.pauseGameSounds(true)
    await late
    assert.deepEqual(loops, [false, true])
    assert.deepEqual(paused, [2])
    assert.deepEqual(volumes, [0.6, 0])
    assert.deepEqual(changes, [0])
    SoundSystem.setMusicVolume(0.5)
    SoundSystem.setSfxVolume(0.3)
    assert.deepEqual([SoundSystem.getSfxVolume(), SoundSystem.getMusicVolume(), SoundSystem.getMusicOutputVolume()], [0.3, 0.5, 0])
    SoundSystem.setFocusMuted(false)
    assert.deepEqual(changes.slice(-2), [0.3, 0.3])
    assert.equal(SoundSystem.getMusicOutputVolume(), 0.5)
    assert.deepEqual(resumed, [])
    SoundSystem.pauseGameSounds(false)
    assert.deepEqual(resumed, [2])
})

test('a hidden window stops the sounds that play once and not with the game, and keeps looping ones and the game\'s', async () => {
    const urls: string[] = [], stopped: string[] = []
    const engine = {
        play2d(url: string) { urls.push(url); return urls.length },
        stop(id: number) { stopped.push(urls[id - 1]) }, pause() {}, resume() {}, setVolume() {}, setFinishCallback() {},
    }
    const { SoundSystem } = loadScript('assets/scripts/client/sound/SoundSystem.ts', id => ({
        cc: { sys: { isNative: true }, director: { getTotalFrames: () => 0 } }, '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfSfxEnabled: true } },
    }[id]), { jsb: { AudioEngine: engine } })
    SoundSystem.load = async (id: string) => ({ nativeUrl: id })
    await SoundSystem.play('awooga')
    await SoundSystem.play('dave', { channel: 'crazyDave' })
    await SoundSystem.play('chomp', { channel: 'chewing', pauseWithGame: true })
    await SoundSystem.play('sod', { channel: 'sodRoll', loop: true })
    SoundSystem.windowHidden()
    assert.deepEqual(stopped, ['awooga', 'dave'])
    assert.deepEqual(['crazyDave', 'chewing', 'sodRoll'].map(channel => SoundSystem.isChannelActive(channel)), [false, true, true])
})

test('sound channels reserve during loading, keep or replace requests, and release on completion', async () => {
    const played: string[] = [], stopped: number[] = [], paused: number[] = [], resumed: number[] = []
    const ended = new Map<number, () => void>()
    const engine = {
        play2d(url: string) { played.push(url); return played.length },
        pause(id: number) { paused.push(id) }, resume(id: number) { resumed.push(id) },
        stop(id: number) { stopped.push(id) }, setPitch() { return true }, setVolume() {},
        setFinishCallback(id: number, callback: () => void) { ended.set(id, callback) },
    }
    const { SoundSystem } = loadScript('assets/scripts/client/sound/SoundSystem.ts', id => ({
        cc: { sys: { isNative: true } },
        '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfSfxEnabled: true } },
    }[id]), { jsb: { AudioEngine: engine } })
    const loads: string[] = []
    let ready!: (clip: { nativeUrl: string }) => void
    SoundSystem.load = (id: string) => {
        loads.push(id)
        return id === 'slow' ? new Promise(resolve => { ready = resolve }) : Promise.resolve({ nativeUrl: id })
    }

    const dance = { channel: 'dancer', ifBusy: 'keep', pauseWithGame: true }
    const first = SoundSystem.play('slow', dance)
    assert.equal(SoundSystem.isChannelActive('dancer'), true)
    await SoundSystem.play('duplicate', dance)
    assert.deepEqual(loads, ['slow'])
    SoundSystem.pauseGameSounds(true)
    ready({ nativeUrl: 'dance' })
    await first
    assert.deepEqual(paused, [1])
    SoundSystem.pauseGameSounds(false)
    assert.deepEqual(resumed, [1])

    const speech = { foley: true, pitch: 2, channel: 'crazyDave' }
    const late = SoundSystem.play('slow', speech)
    await SoundSystem.play('line two', speech)
    ready({ nativeUrl: 'stale' })
    await late
    await SoundSystem.play('line three', speech)
    assert.deepEqual(played, ['dance', 'line two', 'line three'])
    assert.deepEqual(stopped, [2])
    ended.get(2)!()
    assert.equal(SoundSystem.isChannelActive('crazyDave'), true)
    SoundSystem.stopGameSounds()
    assert.deepEqual(stopped, [2, 1])
    assert.equal(SoundSystem.isChannelActive('dancer'), false)
    ended.get(3)!()
    assert.equal(SoundSystem.isChannelActive('crazyDave'), false)
})

test('a screen door zombie holds its door with the door arms, lowers them to eat, and keeps a lost arm hidden', () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', {})
    const presentation = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))['pvz:screendoor']
    const shown = new Map<string, boolean>()
    const player = { loadedId: 'pvz:door_zombie_walk', setTracksVisible(tracks: string[], visible: boolean) { for (const track of tracks) shown.set(track, visible) }, setTrackSpriteOverride() {} }
    // Off the board: no pool row, so no ducky tube.
    const view = Object.assign(Object.create(ZombieView.prototype), {
        layers: { player: () => player }, presentation, parts: '', gameplay: { shield: { type: 'door', health: 1100 } }, sprites: {}, context: {},
    })
    const zombie = { hasHead: true, hasTongue: false, hasArm: true, helmHealth: 0, shieldHealth: 1100, state: 'walking', animations: { body: { clip: 'walk', time: 0, rate: 12 } } }
    const visible = (...tracks: string[]) => tracks.map(track => shown.get(track))
    view.applyParts(zombie)
    assert.deepEqual(visible('anim_screendoor', 'Zombie_outerarm_screendoor', 'Zombie_innerarm_screendoor_hand', 'Zombie_outerarm_hand', 'anim_innerarm1', 'Zombie_outerarm_upper'),
        [true, true, true, false, false, false], 'Zombie::SetupDoorArms(true)')
    view.applyParts({ ...zombie, state: 'eating', animations: { body: { clip: 'eat', time: 0, rate: 36 } } })
    assert.deepEqual(visible('anim_screendoor', 'Zombie_outerarm_screendoor', 'Zombie_outerarm_hand', 'anim_innerarm1'), [true, false, true, true],
        'StartEating shows the free arms behind the door')
    view.applyParts({ ...zombie, shieldHealth: 0, hasArm: false })
    assert.deepEqual(visible('anim_screendoor', 'Zombie_innerarm_screendoor', 'Zombie_outerarm_hand', 'Zombie_outerarm_lower', 'Zombie_outerarm_upper', 'anim_innerarm2'),
        [false, false, false, false, true, true], 'DetachShield restores the arms, except the lost lower arm and hand')
})

test('a screen door zombie sets its shield\'s colors once for a flash, and again when its body changes to another Reanim', () => {
    class Color {
        static WHITE = new Color(255, 255, 255)
        static BLACK = new Color(0, 0, 0)
        constructor(readonly r: number, readonly g: number, readonly b: number, readonly a = 255) {}
    }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { cc: { Color } })
    const presentation = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))['pvz:screendoor']
    const overrides: string[] = []
    const player = { loadedId: 'pvz:door_zombie_eat', trackIds: ['anim_screendoor'], setExtraAdditiveDraw() {}, setTrackRenderOverride(track: string) { overrides.push(track) } }
    const view = Object.assign(Object.create(ZombieView.prototype), { layers: { player: () => player }, presentation, flash: { body: 0, shield: 0, recoil: 0 } })
    const zombie = { shieldHealth: 1100, state: 'eating' }
    view.applyHitFlash(zombie)
    view.applyHitFlash(zombie)
    assert.deepEqual(overrides, ['anim_screendoor'], 'the same flash is not set again')
    // The body's new Reanim has its tracks anew, without the override (ZombieView.pose).
    view.applyHitFlash(zombie, true)
    assert.deepEqual(overrides, ['anim_screendoor', 'anim_screendoor'])
    // A clip without the shield's track (a Mod's) leaves it be.
    player.trackIds = []
    view.applyHitFlash(zombie, true)
    assert.deepEqual(overrides, ['anim_screendoor', 'anim_screendoor'])
})

test('a player changes to another clip of its body in place: its batches stay, and it blends from the pose it showed', async () => {
    const track = (id: string, zIndex: number) => ({ id, zIndex, keyframes: [{ sprite: `pvz:${id}` }] })
    const clips: Record<string, unknown> = {
        'pvz:walk': { id: 'pvz:walk', tracks: [track('leg', 2), track('arm', 1)] },
        'pvz:death': { id: 'pvz:death', tracks: [track('head', 3), track('arm', 1)] },
    }
    const reanims = loadClientModule('reanim/ReanimAssets', {
        '@/client/content/ModResources': { modResources: {
            async json(_kind: string, id: string, parse: (json: unknown) => unknown) { return parse(clips[id]) },
            async sprite(id: string) { return { id } },
        } },
        '@/shared/content/reanim': { parseReanim: (json: unknown) => json },
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, isValid: (node?: { isValid: boolean }) => node?.isValid === true,
            _decorator: { ccclass: () => (value: unknown) => value } },
        '@/shared/content/reanim': { parseReanim: (json: unknown) => json, sampleReanimTrack: (item: { id: string }) => ({ sprite: `pvz:${item.id}`, x: 7 }) },
        './ReanimAssets': reanims,
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    const batches = [{}]
    const player = Object.assign(Object.create(ReanimPlayer.prototype), {
        data: null, views: new Map(), frames: new Map(), frameOverrides: new Map(), followers: new Map(),
        blendFromPoses: new Map(), batches, blendDuration: 0, blendElapsed: 0, timeSeconds: 5, drawingStale: false, applyPose() {},
    })
    assert.throws(() => player.change('pvz:walk'), /reanim is not loaded: pvz:walk/, 'a clip is in memory before it is played')
    await reanims.prepareReanims(['pvz:walk', 'pvz:death'])
    player.change('pvz:walk', 0.2)
    assert.deepEqual([[...player.views.keys()], player.blendDuration, player.blendFromPoses.size], [['arm', 'leg'], 0.2, 0], 'nothing to blend from before the first clip')

    // What was set on single tracks starts over; a track both clips have keeps its own node, the others' go.
    const node = () => ({ isValid: true, active: false, destroy() { this.isValid = false } })
    const arm = node(), leg = node()
    Object.assign(player.views.get('arm'), { node: arm, visible: false })
    Object.assign(player.views.get('leg'), { node: leg })
    player.followers.set('arm', [{}]).set('leg', [{}])
    player.timeSeconds = 3
    player.change('pvz:death', 0.2)
    assert.equal(player.loadedId, 'pvz:death')
    assert.deepEqual([...player.views.keys()], ['arm', 'head'])
    assert.deepEqual([player.views.get('arm').node, player.views.get('arm').visible, arm.active, arm.isValid, leg.isValid], [arm, true, true, true, false])
    assert.deepEqual([[...player.followers.keys()], [...player.frames.keys()].sort()], [['arm'], ['pvz:arm', 'pvz:head']])
    assert.equal(player.batches, batches, 'what draws it is not rebuilt')
    assert.deepEqual([[...player.blendFromPoses.keys()], player.blendDuration, player.blendElapsed, player.timeSeconds, player.drawingStale], [['arm'], 0.2, 0, 0, true],
        'it blends the tracks both clips have, from the start of the new one')

    // A Mod's local replacement survives replay. Two slots can show different tracks of that same resource.
    const extended = { ...player.getAnimation(), durationSeconds: 3 }
    player.replaceAnimation(extended)
    player.change('pvz:death', 0, ['head'])
    assert.equal(arm.active, false)
    player.change('pvz:death', 0, ['arm'])
    assert.equal(arm.active, true)
    assert.equal(player.durationSeconds, 3)

    // The same clip again (a repeated shot) only starts a blend from where it was.
    const views = [...player.views.values()]
    player.blendFromPoses.clear()
    player.change('pvz:death', 0.1)
    assert.deepEqual([[...player.views.values()], [...player.blendFromPoses.keys()].sort(), player.blendDuration], [views, ['arm', 'head'], 0.1])
})

test('a replaced animation keeps a finished player at its end, and a running one where it was', () => {
    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, isValid: () => true, _decorator: { ccclass: () => (value: unknown) => value } },
        '@/shared/content/reanim': { parseReanim: (json: unknown) => json, sampleReanimTrack: () => null },
        './ReanimAssets': {},
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    const poses = (durationSeconds: number) => ({ id: 'pvz:cloud', durationSeconds, tracks: [{ id: 'cloud', keyframes: [] }] })
    const player = Object.assign(Object.create(ReanimPlayer.prototype), {
        data: poses(10), views: new Map([['cloud', { track: null, visible: true }]]), frames: new Map(),
        timeSeconds: 10, drawingStale: false, applyPose() {},
    })
    // A widescreen cloud that finished its flight across a narrow window, holding its blank last pose: widened, it
    // stays finished instead of reappearing mid-sky, still.
    player.replaceAnimation(poses(14))
    assert.equal(player.timeSeconds, 14)
    player.timeSeconds = 6
    player.replaceAnimation(poses(8))
    assert.equal(player.timeSeconds, 6, 'one still flying keeps its time')
    player.timeSeconds = 7.5
    player.replaceAnimation(poses(5))
    assert.equal(player.timeSeconds, 5, 'past the end of shorter poses, it is at their end')
})

test('a stopped player driven by seek takes its blend on by itself, staying where it is in its clip', () => {
    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, isValid: () => true, _decorator: { ccclass: () => (value: unknown) => value } },
        '@/shared/content/reanim': { parseReanim: (json: unknown) => json, sampleReanimTrack: () => null },
        './ReanimAssets': {},
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    let poses = 0
    const player = Object.assign(Object.create(ReanimPlayer.prototype), {
        blendFromPoses: new Map([['arm', { sprite: 'pvz:arm' }]]), blendDuration: 0.2, blendElapsed: 0, timeSeconds: 3,
        playing: false, drawingStale: false, applyPose() { poses++ },
    })
    player.advanceBlend(0.1)
    assert.deepEqual([player.blendElapsed, player.blendDuration, player.blendFromPoses.size, player.timeSeconds, poses], [0.1, 0.2, 1, 3, 1])
    player.advanceBlend(0.15)
    assert.deepEqual([player.blendElapsed, player.blendDuration, player.blendFromPoses.size, player.drawingStale, player.timeSeconds, poses], [0, 0, 0, true, 3, 2],
        'its blend done, it shows its clip alone')
    player.advanceBlend(0.1)
    assert.equal(poses, 2, 'without a blend there is nothing to draw again')
    assert.throws(() => player.advanceBlend(-1), /finite and non-negative/)
})

test('BlendTransform: a skew more than 180 degrees from its new one is drawn new at once, the rest blended', () => {
    const drawing = kernelModule.kernel()
    // x, y, scaleX, scaleY, skewX, skewY, alpha: the hypno-shroom's eye from its idle into its sleep.
    const from = drawing.f64(7), pose = drawing.f64(7)
    from.set([0, 0, 0.618, 0.618, 0, 0, 1])
    pose.set([10, 0, 0.493, 0.521, -200.1, -170, 1])
    drawing.blend(from, 0.25, pose)
    assert.deepEqual([...pose].map(value => Math.round(value * 1000) / 1000), [2.5, 0, 0.587, 0.594, -200.1, -42.5, 1])
})

test('an animation loads once for every player with the pictures its packs have for it, and a failed load can retry', async () => {
    let reads = 0, parses = 0
    const sprites: string[] = []
    let fail = true
    const { loadReanim } = loadClientModule('reanim/ReanimAssets', {
        '@/client/content/ModResources': { modResources: {
            async json(kind: string, id: string, parse: (json: unknown) => unknown) { reads++; return parse({ kind, id }) },
            async sprite(id: string, animation: string) {
                sprites.push(`${animation}:${id}`)
                if (fail) throw new Error('sprite unavailable')
                return {}
            },
        } },
        '@/shared/content/reanim': { parseReanim: (json: { kind: string, id: string }) => {
            parses++
            assert.equal(json.kind, 'reanim')
            return { id: json.id, tracks: [{ keyframes: [{ sprite: 'pvz:leaf' }, { sprite: 'pvz:leaf' }] }] }
        } },
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    await assert.rejects(loadReanim('pvz:demo'), /sprite unavailable/)
    fail = false
    const preparing = loadReanim('pvz:demo')
    assert.equal(loadReanim('pvz:demo'), preparing)
    const prepared = await preparing
    assert.equal(await loadReanim('pvz:demo'), prepared)
    assert.deepEqual([reads, parses], [2, 2], 'only the failed load is read again')
    assert.deepEqual(sprites, ['pvz:demo:pvz:leaf', 'pvz:demo:pvz:leaf'], 'each picture once, as the pack has it for this animation')
})

test('sound playback loads overridden base effects and namespaced Mod effects through shared resources', async () => {
    const click = {}, modEffect = {}
    const assets = new Map<string, unknown>([['pvz:buttonclick', click], ['example:effect', modEffect]])
    const reads: string[] = []
    const { SoundSystem, SoundEffect } = loadClientModule('sound/SoundSystem', {
        cc: { AudioClip: class {} },
        '@/client/content/ModResources': { modResources: { async audio(id: string) {
            reads.push(id)
            return assets.get(id)
        } } },
    })
    assert.equal(await SoundSystem.load(SoundEffect.ButtonClick), click)
    assert.equal(await SoundSystem.load('example:effect'), modEffect)
    assert.deepEqual(reads, ['pvz:buttonclick', 'example:effect'])
    assert.equal(await SoundSystem.load('example:late'), null)
    assets.set('example:late', modEffect)
    assert.equal(await SoundSystem.load('example:late'), modEffect, 'a missing effect must not poison future loads')
})

/** The board's remains of a test: each with what it has shown, and gone as it is told to. */
function testRemains() {
    const made: any[] = [], played = new Set<any>()
    const play = (place: any, clip: string) => {
        const remains = { ...place, shown: [clip], show(next: string) { this.shown.push(next) }, destroy() { played.delete(this) } }
        made.push(remains)
        played.add(remains)
        return remains
    }
    return { made, played, play }
}
const dayBoard = { origin: { x: 40, y: 80 }, cell: { width: 80, height: 100 } }

test("Board::DoFwoosh: a row's 12 flames stand from 10 to 760 over it, and go out from the left over the last 50 of 100 ticks, one countdown for all", () => {
    const { BoardFires, flamesIn } = loadClientModule('level/BoardFires', {})
    const remains = testRemains(), { made, played } = remains
    const stage = { remains, content: { definitions: { boards: { day: dayBoard } } }, level: { board: 'day' }, gameplayTick: 500 }
    const fires = new BoardFires(stage)
    fires.light([{ row: 2 }])
    assert.deepEqual([...flamesIn({ row: 2 })].map(x => Math.round(x * 100) / 100), Array.from({ length: 12 }, (_, i) => Math.round((750 * i / 11 + 10) * 100) / 100))
    assert.deepEqual(made.map(({ name, y, order, shown }) => [name, y, order, shown]), Array(12).fill(['Flame', 270, renderOrderModule.renderOrder('particle', 2, 1), ['pvz:fire']]))
    assert.ok(made.every(({ mirrored, scaleX, scaleY }) => scaleX >= 0.9 && scaleX <= 1.1 && scaleY === 1 && typeof mirrored === 'boolean'))
    const out = () => made.filter(({ shown }) => shown.length === 2).length
    let before = 0
    const at = (tick: number) => { stage.gameplayTick = tick; fires.sync(); const now = out(), count = now - before; before = now; return count }
    // The flames left are 12 times what is left of the last 50 ticks, rounded.
    assert.deepEqual([at(501), at(550), at(552), at(553), at(560)], [0, 0, 0, 1, 1])
    // One going out burns no more, whatever else does, and stays until its clip has ended.
    assert.deepEqual([made[0].flame, made[0].shown, played.has(made[0])], [undefined, ['pvz:fire', 'pvz:fire-done'], true])
    // Another lit: those still alight wait for it, and one standing where it is lit goes at once.
    fires.light([{ row: 3 }, { row: 2, left: 720, right: 800 }])
    assert.deepEqual([made.length, fires.litTick, played.has(made[11])], [25, 560, false])
    assert.equal(at(610), 0)
    assert.equal(at(660), 9 + 13, 'one of the 10 left gave way')
    assert.equal(at(700), 0, 'all out')
    fires.light([{ row: 2 }])
    fires.light([{ row: 2 }])
    assert.deepEqual(made.slice(25).map(each => played.has(each)), [...Array(12).fill(false), ...Array(12).fill(true)], 'the same places')
})

test("the zombies' side's flames go out from the right, a strip after another as any", () => {
    const order = (team?: string) => {
        const { BoardFires } = loadClientModule('level/BoardFires', {}), remains = testRemains(), out: number[][] = []
        const stage = { remains, content: { definitions: { boards: { day: dayBoard } } }, level: { board: 'day' }, gameplayTick: 0 }
        const fires = new BoardFires(stage)
        fires.light([{ row: 0, left: 0, right: 140 }, { row: 1, left: 0, right: 140 }], team)
        for (const flame of remains.made) flame.show = () => out.push([Math.round(flame.x), flame.y])
        for (stage.gameplayTick = 0; stage.gameplayTick <= 100; stage.gameplayTick++) fires.sync()
        return out
    }
    const [left, right] = [35, 105]
    assert.deepEqual(order(), [[left, 70], [right, 70], [left, 170], [right, 170]])
    assert.deepEqual(order('plants'), order())
    assert.deepEqual(order('zombies'), [[right, 70], [left, 70], [right, 170], [left, 170]])
})

test("a shorter stretch's flames stand about as close, each in the middle of what it has", () => {
    const { flamesIn } = loadClientModule('level/BoardFires', {})
    assert.deepEqual([...flamesIn({ row: 0, left: 280, right: 360 })], [320])
    assert.deepEqual([...flamesIn({ row: 0, left: 280, right: 290 })], [285])
    assert.equal(flamesIn({ row: 0, left: 400 }).length, 6)
    assert.equal(flamesIn({ row: 0, right: 400 }).length, 6)
})

/** The board's remains themselves, on nodes and players of a test: `ready` has their pictures in memory, as they are asked for. */
function boardRemains() {
    const nodes: any[] = [], players: any[] = [], scenery: unknown[][] = [], pending: Array<() => void> = []
    const { BoardRemains } = loadClientModule('level/BoardRemains', {
        '@/client/level/LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) }, './LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) },
        '@/client/reanim/clips': {
            clipNamed: (clips: Record<string, unknown>, id: string) => clips[id] ?? assert.fail(id),
            prepareClips: () => new Promise<void>(resolve => { pending.push(resolve) }),
            showClip: (player: any, { reanimId }: { reanimId: string }, { rateScale = 1, onFinish }: any) => Object.assign(player, { id: reanimId, rate: rateScale, time: 0, onFinish }),
        },
        '@/client/view/uiNode': { uiNode: ({ name, position }: any) => {
            const node = { name, position, isValid: true, scale: [1, 1], setScale(x: number, y: number) { this.scale = [x, y] }, destroy() { this.isValid = false },
                addComponent: () => {
                    const player = { id: '', rate: 1, time: 0, snapshot() { return { id: this.id, rate: this.rate, time: this.time } },
                        restore(saved: object) { Object.assign(this, saved, { onFinish: null }) }, setOnFinish(finish: unknown) { Object.assign(this, { onFinish: finish }) } }
                    players.push(player)
                    return player
                } }
            if (position) nodes.push(node)
            return { node }
        } },
    })
    const clips = Object.fromEntries(['pvz:charred', 'pvz:puff', 'pvz:fire', 'pvz:fire-done'].map(id => [id, { reanimId: `${id}-reanim` }]))
    const stage = { layer: {}, content: { presentation: { clips } }, addScenery: (...args: unknown[]) => scenery.push(args) }
    const ready = async () => {
        for (const resolve of pending.splice(0)) resolve()
        for (let each = 0; each < 5; each++) await Promise.resolve()
    }
    return { board: new BoardRemains(stage), nodes, players, scenery, ready }
}

test('one of the board\'s remains plays its clip where it was put, and is gone as it ends', async () => {
    const { board, nodes, players, scenery, ready } = boardRemains()
    board.play({ name: 'CharredZombie', x: 100, y: 200, order: 50, entityId: 7, mirrored: true }, 'pvz:charred', 1.2)
    board.play({ name: 'PoolSplash', x: 10, y: 20, order: 60, entityId: 8, scaleX: 0.8 }, 'pvz:puff')
    assert.deepEqual(nodes.map(({ name, position, scale }) => [name, { ...position }, scale]), [['CharredZombie', { x: 100, y: 200 }, [-1, 1]], ['PoolSplash', { x: 10, y: 20 }, [0.8, 0.8]]])
    assert.deepEqual(scenery.map(([, ...rest]) => rest), [[50, 7], [60, 8]])
    await ready()
    assert.deepEqual(players.map(({ id, rate }) => [id, rate]), [['pvz:charred-reanim', 1.2], ['pvz:puff-reanim', 1]])
    players[0].onFinish()
    assert.deepEqual([nodes.map(node => node.isValid), board.played.size], [[false, true], 1])
})

test('a flame that goes out before its pictures are in memory is shown going out, and is gone as it has', async () => {
    const { board, nodes, players, ready } = boardRemains()
    const flame = board.play({ name: 'Flame', x: 0, y: 0, order: 1 }, 'pvz:fire')
    flame.show('pvz:fire-done')
    assert.equal(players[0].id, '')
    await ready()
    assert.deepEqual([players[0].id, nodes[0].isValid], ['pvz:fire-done-reanim', true])
    players[0].onFinish()
    assert.deepEqual([nodes[0].isValid, board.played.size], [false, 0])
})

test('a save keeps what is played on the board for itself, once its pictures are in memory, and it goes on from there', async () => {
    const before = boardRemains()
    before.board.play({ name: 'CharredZombie', x: 100, y: 200, order: 50, entityId: 7, mirrored: true }, 'pvz:charred', 1.2)
    before.board.play({ name: 'Flame', x: 10, y: 20, order: 60, scaleX: 0.95, scaleY: 1 }, 'pvz:fire').flame = { place: '2 10', index: 3, of: 12 }
    const going = before.board.play({ name: 'Puff', x: 0, y: 0, order: 1, entityId: 9 }, 'pvz:puff'), saving = before.board.snapshot()
    await before.ready()
    assert.equal((await saving).length, 3)
    before.players[0].time = 0.5
    going.destroy()
    const saved = JSON.parse(JSON.stringify(await before.board.snapshot()))
    assert.equal(saved.length, 2, 'not one that has gone')
    assert.deepEqual(saved[1], { name: 'Flame', x: 10, y: 20, order: 60, mirrored: false, scaleX: 0.95, scaleY: 1, clip: 'pvz:fire',
        playback: { id: 'pvz:fire-reanim', rate: 1, time: 0 }, flame: { place: '2 10', index: 3, of: 12 } })
    const after = boardRemains()
    after.board.play({ name: 'Puff', x: 1, y: 1, order: 1, entityId: 9 }, 'pvz:puff')
    const restoring = after.board.restore(saved)
    await after.ready()
    await restoring
    assert.deepEqual(after.nodes.map(({ name, isValid, scale }) => [name, isValid, scale]), [['Puff', false, [1, 1]], ['CharredZombie', true, [-1, 1]], ['Flame', true, [0.95, 1]]])
    assert.deepEqual(after.players.slice(1).map(({ id, rate, time }) => [id, rate, time]), [['pvz:charred-reanim', 1.2, 0.5], ['pvz:fire-reanim', 1, 0]])
    assert.deepEqual([...after.board.played].map(({ flame }: any) => flame && { ...flame }), [undefined, { place: '2 10', index: 3, of: 12 }])
    after.players[1].onFinish()
    assert.deepEqual([after.nodes[1].isValid, after.board.played.size], [false, 1], 'gone as it ends')
})

test('Plant::Animate jitters a cherry bomb and a jalapeno a tick at a time on the board, not while frozen, and in the almanac', () => {
    const moved: number[][] = [], advanced: number[] = []
    class PlantView { onBoard() {} advance(ticks: number) { advanced.push(ticks) } }
    const { FusePlantView } = loadClientModule('plants/FusePlantView', { './PlantView': { PlantView } })
    const root = { setPosition: (...at: number[]) => moved.push(at) }
    const view = (presentation: object) => Object.defineProperty(Object.assign(Object.create(FusePlantView.prototype), { root }), 'presentation', { value: presentation })
    const bomb = view({ jitter: 1 }), shroom = view({})
    for (const [tick, frozen] of [[1, false], [1, false], [2, true], [2, false]] as const) bomb.onBoard({ frozen }, { gameplayTick: tick })
    assert.equal(moved.length, 2)
    for (const ticks of [0, 1, 3]) bomb.advance(ticks)
    assert.deepEqual([moved.length, advanced], [4, [0, 1, 3]])
    assert.ok(moved.every(at => at.every(value => Math.abs(value) <= 1)))
    shroom.onBoard({}, { gameplayTick: 1 })
    shroom.advance(1)
    assert.equal(moved.length, 4)
})

test('what became another type is drawn by its view, the one before staying until that is made', async () => {
    const made: any[] = []
    let ready = () => {}
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', { '@/client/view/uiNode': { uiNode: () => ({ node: {
        isValid: true, active: true, setPosition() {}, destroy() { this.isValid = false } } }) } })
    const board = renderer(LevelEntityRenderer, { projectiles: { async create({ node, projectile }: any) {
        const view = { typeId: projectile.typeId, node, synced: [] as string[], destroyed: 0, sync(entity: any) { this.synced.push(entity.typeId) }, destroy() { this.destroyed++ } }
        made.push(view)
        if (projectile.typeId === 'test:fire') await new Promise<void>(resolve => { ready = resolve })
        return view
    } } })
    board.syncLayerOrder = () => {}
    const frame = (typeId?: string) => ({ levelId: 'test:level', gameplayTick: 0, plants: [], zombies: [], items: [], mowers: [], gridItems: [], cursor: { mode: 'none' },
        projectiles: typeId ? [{ entityId: 4, typeId, row: 2, x: 0, y: 0 }] : [] })
    board.sync(frame('test:pea'), { added: [4], removed: [] }, [])
    await board.creationTasks.get(4)
    const [pea] = made
    board.sync(frame('test:fire'), { added: [], removed: [] }, [])
    board.sync(frame('test:fire'), { added: [], removed: [] }, [])
    const fire = made[1]
    assert.deepEqual([made.length, pea.destroyed, pea.node.isValid, pea.synced], [2, 0, true, ['test:pea']], 'asked for once')
    assert.equal(board.node(4), fire.node)
    const task = board.creationTasks.get(4)
    ready()
    await task
    assert.deepEqual([pea.destroyed, pea.node.isValid, fire.synced, board.creationTasks.size], [1, false, ['test:fire'], 0])
    // Gone before it is made, nothing of either stays.
    board.sync(frame('test:pea'), { added: [], removed: [] }, [])
    await board.creationTasks.get(4)
    board.sync(frame('test:fire'), { added: [], removed: [] }, [])
    const last = board.creationTasks.get(4)
    board.sync(frame(), { added: [], removed: [4] }, [])
    ready()
    await last
    assert.deepEqual(made.slice(2).map(view => [view.typeId, view.destroyed, view.node.isValid]), [['test:pea', 1, false], ['test:fire', 1, false]])
    assert.equal(board.node(4), undefined)
})

test('a fire pea burning what it hits is heard as that alone, with a flame over it, where it would be were it flying left', () => {
    const heard: unknown[] = [], drawn: unknown[] = []
    const sounds = { '@/client/sound/SoundSystem': { SoundSystem: { playSounds: (list: unknown) => heard.push(list) } } }
    class ProjectileView {}
    const { FirePeaView } = loadClientModule('projectiles/FirePeaView', { ...sounds, './ProjectileView': { ProjectileView }, '@/shared/content/teams': teamsModule,
        '@/client/level/remains': { playRemains: (_stage: object, ...remains: unknown[]) => drawn.push(remains) } })
    const burst = { clip: 'test:burst', x: 38, y: -20, scaleX: 0.7, scaleY: 0.4, sounds: 'ignite' }
    const stage = { content: { presentation: { projectiles: { 'test:fire': { burst } } }, definitions: { projectiles: { 'test:fire': { hitbox: { x: 0, y: 0, width: 30, height: 40 } } } } },
        projectileOrder: () => 50 }
    const data = { projectileId: 6, typeId: 'test:fire', x: 400, y: 200, row: 2, targetId: 3, helm: 'bucket' }
    FirePeaView.burst(stage, { eventId: 1, type: 'firePeaBurst', data }, {})
    FirePeaView.burst(stage, { eventId: 2, type: 'firePeaBurst', data: { ...data, team: 'zombies' } }, {})
    assert.deepEqual(heard, ['ignite', 'ignite'])
    assert.deepEqual(JSON.parse(JSON.stringify(drawn)), [['FireBurst', 'test:burst', 438, 180, 51, 6, { scaleX: 0.7, scaleY: 0.4 }], ['FireBurst', 'test:burst', 392, 180, 51, 6, { scaleX: 0.7, scaleY: 0.4 }]])
    const view = loadClientModule('projectiles/ProjectileView', { ...sounds, cc: { Sprite: { SizeMode: { RAW: 0 } } } }).ProjectileView
    view.lit({ content: { presentation: { projectiles: { 'test:fire': { litSounds: 'lit' } } } } }, { eventId: 3, type: 'projectileLit', data: { typeId: 'test:fire' } }, {})
    assert.equal(heard[2], 'lit')
})

test("a jalapeno going off is seen and heard as any blast, with flames where it burns, which it has in memory by then", () => {
    const exploded: unknown[] = [], lit: unknown[] = []
    class PlantView { static exploded(...args: unknown[]) { exploded.push(args) } playable() { return ['body'] } }
    const { JalapenoView } = loadClientModule('plants/JalapenoView', { './PlantView': { PlantView }, './FusePlantView': { FusePlantView: PlantView } })
    const stage = { fires: { light: (...fire: unknown[]) => lit.push(fire) } }, world = {}
    const event = { eventId: 1, type: 'plantBurned', data: { entityId: 1, typeId: 'pvz:jalapeno', strips: [{ row: 2 }] } }
    JalapenoView.burned(stage, event, world)
    assert.deepEqual([exploded, lit], [[[stage, event, world]], [[[{ row: 2 }], 'plants']]])
    JalapenoView.burned(stage, { ...event, data: { ...event.data, team: 'zombies' } }, world)
    assert.deepEqual(lit[1], [[{ row: 2 }], 'zombies'])
    const clips = { 'pvz:fire': { reanimId: 'fire' }, 'pvz:fire-done': { reanimId: 'done' } }
    const playable = (context: object) => [...Object.assign(Object.create(JalapenoView.prototype), { context }).playable()]
    const content = { presentation: { clips } }
    assert.deepEqual([playable({ content, stage }), playable({ content })], [['body', 'fire', 'done'], ['body']])
})

test('a plain sound asked for again in a frame is heard once; another pitch, a channel and a foley sound go their own ways', async () => {
    let frame = 1
    const played: string[] = []
    const { SoundSystem } = loadClientModule('sound/SoundSystem', {
        cc: { AudioClip: class {}, director: { getTotalFrames: () => frame } },
        '@/client/content/ModResources': { modResources: { audio: async () => ({}) } },
        '@/platform/debug/GameDebugSettings': { GameDebugSettings: { perfSfxEnabled: true } },
    })
    SoundSystem._playClip = async (effect: string, _clip: object, pitch: number) => { played.push(pitch ? `${effect} ${pitch}` : effect) }
    const heard = async (...plays: [string, object?][]) => {
        for (const [effect, options] of plays) await SoundSystem.play(effect, options)
        return played.splice(0)
    }
    assert.deepEqual(await heard(['throw'], ['throw'], ['throw'], ['gulp']), ['throw', 'gulp'])
    assert.deepEqual(await heard(['throw']), [], 'the same frame still')
    frame++
    assert.deepEqual(await heard(['throw'], ['points', { pitch: 1 }], ['points', { pitch: 2 }], ['points', { pitch: 2 }]), ['throw', 'points 1', 'points 2'])
    assert.deepEqual(await heard(['roll', { channel: 'a' }], ['roll', { channel: 'b' }], ['hum', { loop: true }], ['hum', { loop: true }]), ['roll', 'roll', 'hum', 'hum'])
    assert.deepEqual(await heard(['splat', { foley: true }], ['splat', { foley: true }]), ['splat'], 'within its 100 ms')
})

test("a grave buster's dirt is 4 over the buster, at the board's order of the plant it was", () => {
    const { GraveBusterView } = loadClientModule('plants/GraveBusterView', { './PlantView': { PlantView: class {} } })
    const asked: unknown[] = [], particles: unknown[][] = []
    const stage = {
        plantOrder(plant: unknown) { asked.push(plant); return 1000 },
        particle(...args: unknown[]) { particles.push(args) },
    }
    GraveBusterView.busted(stage, { type: 'graveBusted', data: { typeId: 'pvz:gravebuster', row: 2, x: 120, y: 280, team: 'zombies' } })
    assert.deepEqual(JSON.parse(JSON.stringify(asked)), [{ typeId: 'pvz:gravebuster', row: 2, x: 120 }])
    assert.deepEqual(JSON.parse(JSON.stringify(particles)), [['pvz:gravebusterdie', 160, 360, 1004, null, true]])
})

test('a collected item says how far it is on its way to its counter, which the sun is eased toward the pinned counter by', () => {
    const { ItemView } = loadClientModule('items/ItemView', {
        '@/client/view/uiNode': { uiNode: () => ({}) },
        '@/client/particle/ParticlePlayer': { ParticlePlayer: {} },
    })
    const node = { position: { x: 0, y: 0 }, setPosition(x: number, y: number) { this.position = { x, y } }, setScale() {} }
    const content = { definitions: { items: { 'test:sun': { kind: 'sun' }, 'test:coin': { kind: 'money' } } }, presentation: { items: { 'test:sun': {}, 'test:coin': {} } } }
    // The lawn shown at half size, its top left 20 right of and 10 below the screen's: a point of the screen UI is on
    // the lawn twice as far from there.
    const uiOnLawn = (x: number, y: number) => ({ x: (x - 20) * 2, y: (y - 10) * 2 })
    const shown = (typeId: string, stage: object = { sunBankOffset: () => 100, coinBankOffset: () => 0, uiOnLawn: (x: number, y: number) => ({ x, y }) }) => {
        const view = new ItemView({ node, content, item: { typeId }, stage })
        view.animation = {}
        return view
    }
    const sun = shown('test:sun'), at = (x: number, y: number, state = 'collecting') => ({ typeId: 'test:sun', x, y, scale: 1, alpha: 255, state })
    sun.sync(at(315, 400, 'available'))
    assert.equal(sun.collectProgress, 0, 'not on its way before it is collected')
    sun.sync(at(315, 400))
    assert.equal(sun.collectProgress, 0)
    sun.sync(at(165, 200))
    assert.equal(sun.collectProgress, 0.5, 'half way to the sun counter at (15, 0)')
    assert.equal(node.position.x, 165 + 30 + 100 * 0.5, 'half the way to the pinned counter as well')
    const coin = shown('test:coin')
    coin.sync({ ...at(39 + 300, 558), typeId: 'test:coin' })
    coin.sync({ ...at(39 + 100, 558), typeId: 'test:coin' })
    assert.ok(Math.abs(coin.collectProgress - 2 / 3) < 1e-9, 'money, to the coin bank')
    assert.equal(node.position.x, 39 + 100 + 30, 'where the 800 layout has it')
    const edged = shown('test:coin', { sunBankOffset: () => 100, coinBankOffset: () => -40, uiOnLawn: (x: number, y: number) => ({ x, y }) })
    edged.sync({ ...at(39 + 300, 558), typeId: 'test:coin' })
    edged.sync({ ...at(39 + 100, 558), typeId: 'test:coin' })
    assert.ok(Math.abs(node.position.x - (39 + 100 + 30 - 40 * 2 / 3)) < 1e-9, "or where the UI area's left edge has it")
    // With the lawn moved and scaled, both head for where their counters are on it, across and down.
    const far = shown('test:sun', { sunBankOffset: () => 100, coinBankOffset: () => 0, uiOnLawn })
    far.sync(at(315, 400))
    far.sync(at(165, 200))
    assert.deepEqual([node.position.x, node.position.y], [165 + 30 + ((115 - 20) * 2 - 15) * 0.5, -(200 + 30 + (0 - 10) * 2 * 0.5)])
    const coins = shown('test:coin', { sunBankOffset: () => 100, coinBankOffset: () => 0, uiOnLawn })
    coins.sync({ ...at(39 + 300, 558), typeId: 'test:coin' })
    coins.sync({ ...at(39 + 100, 558), typeId: 'test:coin' })
    assert.ok(Math.abs(node.position.x - (39 + 100 + 30 + ((39 - 20) * 2 - 39) * 2 / 3)) < 1e-9, 'money too')
    assert.ok(Math.abs(node.position.y + (558 + 30 + ((558 - 10) * 2 - 558) * 2 / 3)) < 1e-9)
})

test("a projectile's impact sounds and splats without a view of the projectile, the board's own over its row", () => {
    const spawned: any[] = [], sounds: unknown[] = []
    const { ProjectileView } = loadClientModule('projectiles/ProjectileView', {
        cc: { Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/particle/ParticlePlayer': { ParticlePlayer: { spawn(args: unknown) { spawned.push(args) } } },
        '@/client/level/LevelStage': loadClientModule('level/LevelStage', {}),
        '@/client/sound/SoundSystem': { SoundSystem: { playSounds(value: unknown) { if (value) sounds.push(value) } } },
        '@/shared/content/teams': teamsModule,
    })
    const zombieNode = {}
    const stage = {
        node: (id: number) => id === 7 ? zombieNode : undefined,
        view: () => undefined,
        // The board's order of a projectile, by its type and row; what it draws at an order.
        projectileOrder: (typeId: string, row: number) => row * 1000 + (typeId === 'test:melon' ? 7 : 0),
        spawnParticle(order: number, args: object) { spawned.push({ ...args, order }) },
        assets: { projectileFrames: { 'test:pea': { originalSize: { width: 28, height: 28 } } } },
        content: {
            definitions: { projectiles: { 'test:pea': { hitbox: { x: 0, y: 0, width: 28, height: 28 } }, 'test:melon': { hitbox: { x: 20, y: 0, width: 60, height: 40 } } } },
            presentation: { zombies: {}, projectiles: {
                'test:pea': { impact: { id: 'test:splat' }, impactSounds: 'splat' },
                'test:melon': { impact: { id: 'test:splash', free: true }, impactSounds: 'thud' },
            } },
        },
    }
    const world = { zombies: [{ entityId: 7, x: 300, y: 100 }] }
    const impact = (data: object) => ProjectileView.impact(stage, { eventId: 1, type: 'projectileImpact', data }, world)
    // Projectile 3 was never drawn: it hit in the tick it was fired.
    impact({ projectileId: 3, typeId: 'test:pea', x: 290, y: 120, targetId: 7, row: 1 })
    assert.deepEqual(sounds, ['splat'])
    assert.equal(spawned[0].parent, zombieNode, 'a splat on a zombie goes with it')
    assert.deepEqual([spawned[0].id, spawned[0].x, spawned[0].y], ['test:splat', 290 + 14 + 35 - 300, -(120 + 14 - 2 - 100)], "ahead of its picture's middle, from the zombie")
    impact({ projectileId: 4, typeId: 'test:melon', x: 280, y: 90, targetId: 7, row: 1, above: true })
    assert.equal(spawned[1].parent, undefined, "the board's own stays on the board")
    assert.deepEqual([spawned[1].x, spawned[1].y, spawned[1].order], [280 + 50 - 400, 300 - (90 + 20), 1007 + 1],
        'at the middle of its hitbox, one over what flies in its row')
    impact({ projectileId: 6, typeId: 'test:pea', x: 290, y: 120, targetId: 2, target: 'plant', row: 1 })
    assert.deepEqual([spawned[2].parent, spawned[2].order], [undefined, renderOrderModule.renderOrder('top')], 'a splat on a plant stays on the board, over everything')
    impact({ projectileId: 5, typeId: 'test:pea', x: 290, y: 120, targetId: 7, row: 1, through: true })
    assert.equal(spawned.length, 3, 'one that flies on through does not splat')
    assert.deepEqual(sounds, ['splat', 'thud', 'splat', 'splat'])
})

test('a part dropped in water: a head goes under as the pool has it, mowed as a mowed one, the newspaper\'s with its glasses; an arm is only heard', () => {
    const spawned: string[] = [], sounds: unknown[] = []
    const { ZombieView } = loadClientModule('zombies/ZombieView', {
        '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule,
        '@/client/view/tints': { entityTint: () => undefined },
        '@/client/sound/SoundSystem': { SoundSystem: { playSounds(value: unknown) { if (value) sounds.push(value) } }, SoundEffect: {} },
    })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const view = Object.assign(Object.create(ZombieView.prototype), { latestZombie: { row: 2 }, scale: 1, dropPosition: () => ({ x: 0, y: 0 }) })
    const stage = { view: () => view, zombieOrder: () => 100, spawnParticle: (_order: number, args: { id: string }) => spawned.push(args.id), content: { presentation: { zombies } } }
    const drop = (typeId: string, part: string, data: object = {}) => {
        ZombieView.partDropped(stage, { eventId: 1, type: 'zombiePartDropped', data: { entityId: 1, typeId, part, ...data } }, {})
        return spawned.splice(0)
    }
    assert.deepEqual(drop('pvz:normal', 'head'), ['pvz:zombiehead'])
    assert.deepEqual(drop('pvz:normal', 'head', { inWater: true }), ['pvz:zombieheadpool'])
    assert.deepEqual(drop('pvz:normal', 'head', { inWater: true, mowered: true }), ['pvz:moweredzombiehead'])
    assert.deepEqual(drop('pvz:newspaper', 'head', { inWater: true }), ['pvz:zombienewspaperheadpool'], 'its head and glasses as the pool has them')
    sounds.length = 0
    assert.deepEqual(drop('pvz:normal', 'arm', { inWater: true }), [])
    assert.equal(sounds.length, 1, 'heard all the same')
    assert.deepEqual(drop('pvz:normal', 'arm'), ['pvz:zombiearm'])
})

/** A node whose place and size a view sets, with the space of its board's layer. */
class PlacedNode {
    isValid = true
    active = true
    name = ''
    children: PlacedNode[] = []
    position = { x: 0, y: 0 }
    scale = { x: 1, y: 1 }
    size = { width: 0, height: 0 }
    setPosition(x: number, y: number) { this.position = { x, y } }
    setScale(x: number, y: number) { this.scale = { x, y } }
    inverseTransformPoint(out: object, point: object) { return Object.assign(out, point) }
}

test('a grave in water stands lower, cut off at the water line, with foam there and no mound, and comes up with a splash', async () => {
    const played: unknown[] = [], splashes: unknown[] = []
    const uiNode = (options: any) => {
        const node = Object.assign(new PlacedNode(), { name: options.name ?? '' })
        if (options.size) node.size = { ...options.size }
        options.parent?.children.push(node)
        return { node, transform: { get width() { return node.size.width }, setContentSize(width: number, height: number) { node.size = { width, height } } } }
    }
    class Vec3 {}
    const foam = Object.assign(new PlacedNode(), { name: 'WaterFoam' }), sought: number[] = []
    const { GraveView } = loadClientModule('gridItems/GraveView', {
        cc: { Mask: { Type: { GRAPHICS_RECT: 0 } }, Sprite: { SizeMode: { RAW: 0 } }, Vec3 },
        '@/client/content/ModResources': { modResources: { async sprite() { return { originalSize: { width: 430, height: 364 } } } } },
        '@/client/render/atlasFrame': { getAtlasFrame() {} },
        '@/client/sound/SoundSystem': { SoundEffect: { DirtRise: 'dirt_rise', PlantWater: 'water' }, SoundSystem: { play: async (sound: unknown) => { played.push(sound) } } },
        '@/client/view/uiNode': { uiNode },
        // The foam's middle is 52 right of and 88 below where it is put, at its size.
        '@/client/view/waterFoam': {
            foamPlayer: () => ({ node: foam, trackIds: ['Zombie_whitewater'],
                getTrackWorldPosition: () => ({ x: foam.position.x + 52 * foam.scale.x, y: foam.position.y - 88 * foam.scale.y }) }),
            seekFoam: (_foam: unknown, tick: number) => { sought.push(tick); return true },
        },
        '@/client/level/waterSplash': { POOL_SPLASH: 'pool', waterSplash: (_stage: unknown, ...splash: unknown[]) => splashes.push(splash) },
    })
    const graves = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/graves.json', 'utf8'))
    const content = {
        definitions: { boards: { 'test:pool': { columns: 9, origin: { x: 40, y: 80 }, cell: { width: 80, height: 85 } } }, plants: {} },
        levels: { levels: { 'test:level': { board: 'test:pool' } } },
        presentation: { graves, gridItems: { 'pvz:grave': { cell: [-4, -9] } } },
    }
    const stage = { terrain: waterRows(2, 3), intro: { complete: true }, quiet: false, gridItemOrder: () => 20, particle: (...particle: unknown[]) => splashes.push(particle) }
    const put = async (row: number, more: object = {}) => {
        const grave = { entityId: 5, typeId: 'pvz:grave', row, column: 4, variant: 7, riseDelay: 0, offsetX: 3, offsetY: -2, riseAtTick: 100, ...more }
        const node = new PlacedNode(), view = new GraveView({ node, content, item: grave, stage })
        await view.initialize()
        // Put down in play: it is there before its rise.
        Object.assign(view, { cameWithLevel: false })
        return { node, sync: (tick: number) => view.sync(grave, { levelId: 'test:level', phase: 'gameplay', gameplayTick: tick, plants: [] }) }
    }
    const shown = async (row: number, tick: number, more: object = {}) => {
        const { node, sync } = await put(row, more)
        foam.active = false
        sync(tick)
        const part = (name: string) => node.children.find(child => child.name === name)!
        return { at: node.position, stone: { top: 0 - part('Stone').position.y, ...part('Stone').size }, dirt: part('Dirt').size.height, foam: foam.active ? { ...foam.position, scale: foam.scale.x } : undefined }
    }
    // Risen on land: at its cell's corner, all of its 91 and its mound.
    const land = await shown(1, 300)
    assert.deepEqual([land.at, land.stone, land.dirt, land.foam], [{ x: 40 + 320 + 3 - 4 - 400, y: 300 - 165 + 2 + 9 }, { top: 0, width: 86, height: 91 }, 91, undefined])
    // In water: 35 lower, down to the line, 90 below the cell's top and so 64 below the stone's, without its mound; its
    // foam's middle 3 right of its own and 1 above the line, at 1.2 of its size.
    const water = await shown(2, 300)
    assert.deepEqual([water.at, water.stone, water.dirt], [{ x: land.at.x, y: 300 - 250 + 2 + 9 - 35 }, { top: 0, width: 86, height: 64 }, 0])
    assert.deepEqual([Math.round(water.foam!.x + 52 * 1.2), Math.round(water.foam!.y - 88 * 1.2), water.foam!.scale], [46, -63, 1.2])
    assert.equal(sought.at(-1), 300, 'its frame by the ticks of play')
    // Under the water as it comes up: none of it, nor foam, until its top is over the line.
    const under = await shown(2, 130)
    assert.deepEqual([under.stone.height, under.foam], [0, undefined])
    assert.ok((await shown(2, 160)).foam)
    // Its coming: no dirt, but a splash where it stands, heard as water, as its stone comes out of the water.
    splashes.length = played.length = 0
    await shown(1, 99)
    assert.deepEqual([splashes, played], [[['pvz:gravestonerise', 40 + 320 + 3 + 14, 165 - 2 + 78, 21]], ['dirt_rise']])
    const comes = async (column: number, riseDelay = 0, team?: string) => {
        splashes.length = played.length = 0
        const { node, sync } = await put(2, { column, riseDelay, ...(team ? { team } : {}) })
        let at: number | undefined
        for (let tick = 99; tick < 320; tick++) {
            sync(tick)
            at ??= splashes.length ? tick : undefined
            assert.equal(splashes.length > 0, node.children.find(child => child.name === 'Stone')!.size.height > 0, `with its stone at ${tick}`)
        }
        assert.deepEqual(played, [])
        assert.equal(splashes.length, 1)
        return { splash: splashes[0], at: at!, x: node.position.x }
    }
    const early = await comes(4), late = await comes(4, 30)
    assert.deepEqual(early.splash, ['pool', 'water', 40 + 320 + 3 - 4 + 43, 250 - 2 - 30, 21, 5])
    assert.deepEqual([early.at, late.at - early.at], [146, 30], 'its rise starts as late as it is late to rise')
    // In the last column 5 further left, the splash with it, whichever way it faces.
    const last = await comes(8), turned = await comes(8, 0, 'plants')
    assert.deepEqual([last.x, turned.x], [early.x + 320 - 5, early.x + 320 - 5 + 86])
    assert.deepEqual([last.splash, turned.splash], Array(2).fill(['pool', 'water', 40 + 640 + 3 - 4 + 43 - 5, 250 - 2 - 30, 21, 5]))
    assert.equal((await shown(1, 300, { column: 8 })).at.x, land.at.x + 320, 'on land it stands where it is')
    const first = await comes(0)
    assert.deepEqual([first.x, first.splash], [early.x - 320 + 5, ['pool', 'water', 40 + 3 - 4 + 43 + 5, 250 - 2 - 30, 21, 5]], 'in the first, 5 further right')
    assert.equal((await shown(1, 300, { column: 0 })).at.x, land.at.x - 320)
    // Risen as the board is first drawn (a save put back), it splashes nothing.
    splashes.length = 0
    await shown(2, 300)
    assert.deepEqual(splashes, [])
    // A picture of one off the board, a planting preview's too, is as on land.
    const node = new PlacedNode(), preview = new GraveView({ node, content, item: { typeId: 'pvz:grave' } })
    await preview.initialize()
    assert.deepEqual(node.children.map(child => child.size.height), [91, 91])
})

test('a zombie that came up out of water has seaweed on its parts, going with each and only while it shows', () => {
    const spawned: any[] = [], after: string[][] = [], owned: object[] = []
    const { ZombieSeaweed } = loadClientModule('zombies/ZombieSeaweed', {
        '@/client/view/uiNode': { uiNode: ({ name, parent }: any) => ({ node: Object.assign(new PlacedNode(), { name, parent }) }) },
        '@/client/particle/ParticlePlayer': { ParticlePlayer: { spawn: (args: any) => spawned.push(args) } },
    })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const places = zombies['pvz:conehead'].seaweed
    assert.deepEqual(places.map((place: any) => [place.track, place.x, place.y]), [['anim_cone', 37, 20], ['Zombie_outerarm_upper', 5, 5], ['Zombie_duckytube', 77, 20]])
    assert.deepEqual(['normal', 'flag', 'buckethead', 'screendoor', 'newspaper'].map(id => zombies[`pvz:${id}`].seaweed?.[0].track),
        ['anim_head1', 'anim_head1', 'anim_bucket', 'anim_head1', undefined])
    const hidden = new Set<string>()
    const player = { node: new PlacedNode(), loadedId: 'swim', trackIds: places.map((place: any) => place.track),
        trackPoint: (track: string, x: number, y: number) => hidden.has(track) ? null : { x: x + 100, y: -y },
        drawAfterTrack: (_node: object, track: string) => after.push([player.loadedId, track]) }
    const seaweed = new ZombieSeaweed(places, player, { add: (node: object) => owned.push(node) }, 7)
    const pieces = spawned.map(args => args.parent)
    assert.deepEqual([spawned.map(args => [args.id, args.seed, args.unsaved]), owned], [[21, 22, 23].map(seed => ['pvz:zombie_seaweed', seed, true]), pieces])
    seaweed.sync(player)
    assert.deepEqual(pieces.map((piece: PlacedNode) => [piece.active, piece.position.x, piece.position.y]), [[true, 137, -20], [true, 105, -5], [true, 177, -20]])
    seaweed.sync(player)
    assert.deepEqual(after, places.map((place: any) => ['swim', place.track]), 'put after its parts once a clip')
    // Its cone knocked off, and another clip without the tube: what was on them shows no more.
    hidden.add('anim_cone').add('Zombie_duckytube')
    Object.assign(player, { loadedId: 'death', trackIds: ['anim_cone', 'Zombie_outerarm_upper'] })
    after.length = 0
    seaweed.sync(player)
    assert.deepEqual([pieces.map((piece: PlacedNode) => piece.active), after], [[false, true, false], [['death', 'anim_cone'], ['death', 'Zombie_outerarm_upper']]])
})

test('a grave buster in water is where a grave is drawn there, on one or not; any other plant there floats', () => {
    const cellFloat = (_board: unknown, row: number) => row === 2 || row === 3 ? 1.5 : 0
    const shared = { '@/shared/content/levelHelpers': { cellFloat }, '@/client/level/LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) },
        '@/client/view/tints': { entityTint: () => undefined } }
    const plants = loadClientModule('plants/PlantView', shared)
    const { GraveBusterView } = loadClientModule('plants/GraveBusterView', { ...shared, './PlantView': plants, '@/shared/content/presentation': presentationModule })
    const context = { content: { presentation: { graves: { water: { y: 35, firstColumnX: 5, lastColumnX: -5 } } }, definitions: { boards: { pool: { rows: 6 } } } } }
    const at = (View: any, row: number, column = 4, graves: object[] = []) => {
        const placed: number[][] = [], node = { position: {}, setPosition: (x: number, y: number) => placed.push([x, 0 - y]), setScale() {}, getComponentsInChildren: () => [] }
        const view = Object.assign(Object.create(View.prototype), { context: { ...context, node, stage: { terrain: waterRows(2, 3), level: { board: 'pool' } } } })
        for (const name of ['flashed', 'syncFrozen', 'onBoard']) view[name] = () => 0
        view.sync({ row, column, x: 0, y: 0, state: 'idle' }, { gridItems: graves, gameplayTick: 0, plants: [] })
        return placed[0].map(value => value + 0)
    }
    const grave = { typeId: 'pvz:grave', row: 2, column: 4 }
    assert.deepEqual([at(GraveBusterView, 2, 4, [grave]), at(GraveBusterView, 2), at(GraveBusterView, 2, 8), at(GraveBusterView, 2, 0), at(GraveBusterView, 1, 8, [{ ...grave, row: 1 }])],
        [[0, 35], [0, 35], [-5, 35], [5, 35], [0, 0]])
    assert.deepEqual([at(plants.PlantView, 2, 4, [grave]), at(plants.PlantView, 2, 8)], [[0, 1.5], [0, 1.5]])
    // PlantDrawHeightOffset: a spikeweed 15 higher than it lies on land, floating.
    const { SpikeweedView } = loadClientModule('plants/SpikeweedView', { ...shared, './PlantView': plants, '@/shared/content/gameplay': gameplayModule })
    assert.deepEqual([at(SpikeweedView, 2), at(SpikeweedView, 1), at(SpikeweedView, 5), at(SpikeweedView, 5, 7)], [[0, -13.5], [0, 0], [0, -3], [0, -14]])
})

test("a plant's tint and light reach its own layers, not what holds it (a tangle kelp's vines), as on a zombie", () => {
    const { PlantView } = loadClientModule('plants/PlantView', { cc: { Color: class {} }, '@/shared/content/levelHelpers': { cellFloat: () => 0 },
        '@/client/level/LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) }, '@/client/view/tints': { entityTint: () => 'blue' } })
    const touched: string[] = [], player = (name: string) => ({ setTint: () => touched.push(`${name} tint`), setExtraAdditiveDraw: () => touched.push(`${name} light`) })
    const layer = player('layer'), vines = player('vines')
    const node = { position: {}, setPosition() {}, setScale() {}, getComponentsInChildren: () => [layer, vines] }
    const view = Object.assign(Object.create(PlantView.prototype), { root: { getComponentsInChildren: () => [layer] },
        context: { node, content: { definitions: { boards: { pool: { rows: 6 } } } }, stage: { terrain: waterRows(), level: { board: 'pool' } } } })
    for (const name of ['flashed', 'syncFrozen', 'onBoard']) view[name] = () => 0
    view.sync({ row: 1, column: 1, x: 0, y: 0, state: 'idle', frozen: true }, { gridItems: [], gameplayTick: 0, plants: [] })
    view.highlight(true)
    assert.deepEqual(touched, ['layer tint', 'layer light'])
})

test('PlantDrawHeightOffset: a spikeweed lies 15 low, 12 in the bottom row, 1 in the last columns of a six-row board and not at all in water; it is heard', () => {
    const played: unknown[][] = []
    const { SpikeweedView } = loadClientModule('plants/SpikeweedView', { './PlantView': { PlantView: class {} }, '@/shared/content/gameplay': gameplayModule,
        '@/client/sound/SoundSystem': { SoundSystem: { play: (...sound: unknown[]) => played.push(sound) }, SoundEffect: { Throw: 'throw' } } })
    const low = (rows: number, row: number, column: number, terrain: unknown = waterRows()) => 15 - new SpikeweedView().riseAt({ rows }, terrain, row, column)
    assert.deepEqual([low(5, 0, 8), low(5, 3, 0), low(5, 4, 0), low(5, 4, 6), low(5, 4, 7), low(5, 4, 8)], [15, 15, 12, 12, 15, 15])
    assert.deepEqual([low(6, 4, 0), low(6, 5, 0), low(6, 5, 6), low(6, 5, 7), low(6, 5, 8)], [15, 12, 12, 1, 1])
    assert.deepEqual([low(6, 2, 4, waterRows(2, 3)), low(6, 1, 4, waterRows(2, 3))], [0, 15])
    SpikeweedView.raised({}, { type: 'spikesRaised', data: {} }, {})
    assert.deepEqual(played, [['throw']], 'at its own pitch')
})

test('a tangle kelp has its vines on the zombie it holds, whose view cuts them off at the water, and is heard and seen', () => {
    const held: unknown[][] = [], played: unknown[][] = [], remains: unknown[][] = [], seen: unknown[][] = [], splashes: unknown[][] = []
    class ZombieView {}
    class PlantView { playable() { return ['pvz:tanglekelp'] } onBoard() {} own(plant: any, field: string) { return plant.own?.[field] } shown(layer: string, plant: any) { return plant.animations[layer].clip } }
    const { TangleKelpView } = loadClientModule('plants/TangleKelpView', {
        './PlantView': { PlantView }, '@/shared/content/teams': teamsModule, '@/shared/content/gameplay': gameplayModule,
        '@/client/level/waterSplash': { POOL_SPLASH: 'pool', waterSplash: (_stage: unknown, ...args: unknown[]) => splashes.push(args) },
        '@/client/zombies/ZombieView': { ZombieView }, '@/client/reanim/clips': { clipNamed: (_clips: unknown, name: string) => ({ reanimId: name }) },
        '@/client/level/remains': { playRemains: (_stage: unknown, ...args: unknown[]) => remains.push(args) },
        '@/client/sound/SoundSystem': { SoundSystem: { play: (...sound: unknown[]) => played.push(sound) }, SoundEffect: { Floop: 'floop', ZombieEnteringWater: 'water', PlantWater: 'plantWater' } } })
    const stage = { view: (id: number, type: unknown) => type === ZombieView && id === 7 || type === PlantView && id === 9 ? { hold: (...args: unknown[]) => held.push(args) } : undefined, plantOrder: () => 60,
        particle: (...args: unknown[]) => seen.push(args) }
    const view = Object.assign(Object.create(TangleKelpView.prototype), { context: { stage, content: { presentation: { clips: {} } } } })
    view.onBoard({ own: { phase: 'waiting' } }, {})
    view.onBoard({ own: { phase: 'grabbing', target: 8, ticks: 1 } }, {})
    assert.deepEqual(held, [], 'none to hold yet')
    view.onBoard({ own: { phase: 'grabbing', target: 7, ticks: 30 } }, {})
    view.onBoard({ own: { phase: 'grabbing', target: 9, ticks: 40 } }, {})
    assert.deepEqual(JSON.parse(JSON.stringify(held)), [[{ reanimId: 'pvz:tanglekelp-grab' }, 30], [{ reanimId: 'pvz:tanglekelp-grab-plant' }, 40]])
    assert.deepEqual([...view.playable()], ['pvz:tanglekelp', 'pvz:tanglekelp-grab', 'pvz:tanglekelp-grab-plant', 'pvz:splash'])
    // On land it is without the water round it, as its packet; in water, and off the board, as it is.
    const posed = (row: number, onBoard = true) => {
        view.context.stage = onBoard ? { ...stage, terrain: waterRows(2) } : undefined
        return ['body', 'blink'].map(layer => view.shown(layer, { row, column: 4, animations: { body: { clip: 'body' }, blink: { clip: 'blink' } } }))
    }
    assert.deepEqual([posed(1), posed(2), posed(1, false)], [['picture', 'blink'], ['body', 'blink'], ['body', 'blink']])
    view.context.stage = stage
    TangleKelpView.grabbed(stage, { data: { entityId: 3, zombieId: 7 } }, {})
    assert.deepEqual(splashes, [], 'a zombie splashes itself')
    TangleKelpView.splashed(stage, { data: { entityId: 3, typeId: 'pvz:tanglekelp', x: 360, y: 250, row: 2 } }, {})
    const order = renderOrderModule.renderOrder('particle', 2)
    assert.deepEqual(JSON.parse(JSON.stringify([played, remains, seen])), [[['floop', { foley: true }], ['water', { foley: true }]],
        [['KelpSplash', 'pvz:splash', 337, 257, order, 3, { scaleX: 1.3, scaleY: 1.3 }]], [['pvz:plantingpool', 391, 314, order]]])

    TangleKelpView.grabbed(stage, { data: { entityId: 3, plantId: 9, plantTypeId: 'pvz:lilypad', x: 440, y: 250, row: 2 } }, {})
    assert.deepEqual(JSON.parse(JSON.stringify(splashes)), [['pool', 'plantWater', 480, 220, 61, 9]])

    // Zombie::Draw: they go down with its body, cut off 120 below where it stands; turned round across its width on one facing right.
    const shared = { '@/shared/content/hitRects': hitRectsModule, '@/shared/content/teams': teamsModule, '@/shared/content/zombieStates': zombieStatesModule }
    const { ZombieView: RealView } = loadClientModule('zombies/ZombieView', { ...shared, './zombieParts': loadClientModule('zombies/zombieParts', shared) })
    const graves = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/graves.json', 'utf8'))
    const vines = (sunk: number | undefined, mirrored = false, presentation: object = {}) => {
        let cut: { y: number, height: number } | null | undefined, scale: number | undefined
        const node = { isValid: true, position: { x: 0, y: 0 }, setPosition(x: number, y: number) { this.position = { x, y } }, setScale(x: number) { scale = x } }
        const zombie = Object.assign(Object.create(RealView.prototype), { scale: 1, mirrored, presentation, gameplay: {}, context: { content: { presentation: { graves } } },
            held: { ready: true, clip: { x: -13, y: -15 }, player: { node, setClip: (value: typeof cut) => { cut = value } } } })
        zombie.syncHeld({ sunk })
        return [node.position.x, node.position.y, scale, cut ? cut.y + cut.height - node.position.y : cut]
    }
    assert.deepEqual([vines(40), vines(90), vines(40, true), vines(undefined)], [[-13, -55, 1, 120], [-13, -105, 1, 120], [133, -55, -1, 120], [-13, -15, 1, null]])
    // One whose body is drawn elsewhere has them where its presentation says, cut off at the same line.
    const grabbed = { x: 6, y: -1 }
    assert.deepEqual([vines(40, false, { grabbed }), vines(40, true, { grabbed })], [[6, -39, 1, 120], [114, -39, -1, 120]])
})

test('a squash in its leap is drawn among the projectiles, its shadow on the ground, and is heard and seen landing', () => {
    const played: unknown[][] = [], remains: unknown[][] = [], seen: unknown[][] = []
    const { SquashView } = loadClientModule('plants/SquashView', { './PlantView': { PlantView: class { playable() { return ['pvz:squash'] } } }, '@/shared/content/gameplay': gameplayModule,
        '@/client/level/remains': { playRemains: (_stage: unknown, ...args: unknown[]) => remains.push(args) }, '@/client/reanim/clips': { clipNamed: (_clips: unknown, name: string) => ({ reanimId: name }) },
        '@/client/sound/SoundSystem': { SoundSystem: { play: (...sound: unknown[]) => played.push(sound) }, SoundEffect: { SquashHmm: 'hmm', Splat: 'splat', ZombieSplash: 'splash', Thump: 'thump' } } })
    const board = { origin: { x: 40, y: 80 }, cell: { width: 80, height: 100 } }
    const context = { content: { definitions: { boards: { board } }, presentation: { clips: {} } }, stage: { level: { board: 'board' } } }
    const view = Object.assign(Object.create(SquashView.prototype), { context })
    const plant = { state: 'airborne', row: 2, column: 4, x: 400, y: 168 }
    assert.deepEqual([view.drawnLayer(plant), view.drawnLayer({ ...plant, state: 'idle' })], ['projectile', undefined])
    assert.deepEqual([view.shadowDrop(plant), view.shadowDrop({ ...plant, y: 288 }), view.shadowDrop({ ...plant, state: 'idle' })], [112, -8, 0])
    assert.equal(Object.assign(Object.create(SquashView.prototype), { context: { content: context.content } }).shadowDrop(plant), 0, 'off the board')
    assert.deepEqual([...view.playable()], ['pvz:squash', 'pvz:splash'])
    SquashView.looked({}, {}, {})
    const stage = { plantOrder: (...asked: unknown[]) => { seen.push(asked); return 5000 }, shake: (...by: unknown[]) => seen.push(by), particle: (...args: unknown[]) => seen.push(args) }
    const data = { entityId: 7, typeId: 'pvz:squash', x: 400, y: 288, row: 2 }
    SquashView.landed(stage, { data }, {})
    assert.deepEqual(JSON.parse(JSON.stringify([played, seen])), [[['hmm', { foley: true }], ['thump', { foley: true }]],
        [[{ typeId: 'pvz:squash', row: 2, x: 400 }, 'projectile'], [1, 4, 'heavy'], ['pvz:dust_squash', 440, 368, 5004]]])
    played.length = seen.length = 0
    SquashView.landed(stage, { data: { ...data, water: true } }, {})
    assert.deepEqual(JSON.parse(JSON.stringify([played, seen.length, remains])), [[['splat', { foley: true }], ['splash']], 1, [['SquashSplash', 'pvz:splash', 389, 308, 5001, 7]]])
})

test('Plant::AnimateNuts: a tall-nut crumbles 32 higher than a wall-nut as it cracks', () => {
    const { WallNutView } = loadClientModule('plants/WallNutView', { './PlantView': { PlantView: class { onBoard() {} } }, '@/shared/content/gameplay': gameplayModule })
    const { TallNutView } = loadClientModule('plants/TallNutView', { './WallNutView': { WallNutView } })
    const puffs = (View: any) => {
        const puffed: unknown[] = [], faces: unknown[] = []
        const view = Object.assign(Object.create(View.prototype), { crackStage: -1, cracks: ['cracked1', 'cracked2'], context: { stage: { plantOrder: () => 100 } },
            presentation: { parts: { face: 'anim_idle' } }, body: { setTrackSpriteOverride: (...face: unknown[]) => faces.push(face) },
            particle: (id: string, x: number, y: number, order: number) => puffed.push([id, x, y, order]) })
        for (const health of [8000, 5000, 5000, 2000]) view.onBoard({ typeId: 'test:nut', x: 200, y: 300, health, maxHealth: 8000 }, {})
        assert.deepEqual(faces, [['anim_idle', null], ['anim_idle', 'cracked1'], ['anim_idle', 'cracked2']])
        return puffed
    }
    assert.deepEqual(puffs(WallNutView), [['pvz:wallnuteatlarge', 240, 310, 104], ['pvz:wallnuteatlarge', 240, 310, 104]])
    assert.deepEqual(puffs(TallNutView), [['pvz:wallnuteatlarge', 240, 278, 104], ['pvz:wallnuteatlarge', 240, 278, 104]])
})

test('a vault a plant stops bonks over it, turned round with the zombie', () => {
    const heard: unknown[] = [], drawn: unknown[] = []
    const { PoleVaulterView } = loadClientModule('zombies/PoleVaulterView', { './ZombieView': { ZombieView: class {} }, '@/shared/content/teams': teamsModule,
        '@/client/sound/SoundSystem': { SoundEffect: { Bonk: 'pvz:bonk' }, SoundSystem: { play: (sound: string, { foley }: { foley: boolean }) => heard.push([sound, foley]) } } })
    const stage = { zombieOrder: () => 80, particle: (...particle: unknown[]) => drawn.push(particle) }
    const data = { entityId: 1, typeId: 'pvz:pole_vaulter', x: 360, y: 280, row: 2 }
    PoleVaulterView.blocked(stage, { eventId: 1, type: 'zombieVaultBlocked', data }, {})
    PoleVaulterView.blocked(stage, { eventId: 2, type: 'zombieVaultBlocked', data: { ...data, team: 'plants' } }, {})
    assert.deepEqual(heard, [['pvz:bonk', true], ['pvz:bonk', true]])
    assert.deepEqual(drawn, [['pvz:tallnutblock', 420, 260, 81, undefined, false], ['pvz:tallnutblock', 380, 260, 81, undefined, true]])
})

test('a frozen plant in water is drawn without its block of ice, as a zombie there; one on a lily pad or on land in it', () => {
    const { PlantView } = loadClientModule('plants/PlantView', { '@/shared/content/planting': plantingModule })
    const plants = { 'test:pad': { layer: 'under' }, 'test:shooter': {}, 'test:nut': { occupiesCell: false } }
    const plant = (typeId: string, row: number, column: number, more: object = {}) => ({ typeId: `test:${typeId}`, state: 'idle', row, column, frozen: true, ...more })
    const pad = plant('pad', 2, 1), held = plant('pad', 2, 2), shooter = plant('shooter', 2, 2), bare = plant('shooter', 3, 4), dry = plant('pad', 1, 1), land = plant('shooter', 0, 1)
    const world = { plants: [pad, held, shooter, bare, dry, land] }, shown: boolean[] = [], paused: boolean[] = []
    const view = Object.assign(Object.create(PlantView.prototype), { ice: { sync: (on: boolean) => shown.push(on) }, context: {
        content: { definitions: { plants } }, stage: { terrain: waterRows(2, 3) }, node: { getComponentsInChildren: () => [{ setPaused: (on: boolean) => paused.push(on) }] } } })
    for (const each of world.plants) view.syncFrozen(each, world)
    assert.deepEqual(shown.splice(0), [false, false, true, false, true, true])
    assert.deepEqual(paused, world.plants.map(() => true), 'what plays on it stands still all the same')
    for (const each of world.plants) view.syncFrozen({ ...each, frozen: undefined }, world)
    assert.ok(shown.every(on => !on))
})

test("a plant's ice is every plant's, its presentation's own, or none", async () => {
    const made: unknown[] = []
    const { PlantView } = loadClientModule('plants/PlantView', {
        '@/client/reanim/ReanimAssets': { prepareReanims: async () => {} }, '@/client/view/uiNode': { uiNode: () => ({ node: {} }) },
        '@/client/view/layerPlayback': { LayerPlayers: class {} }, '@/client/reanim/clips': { clipNamed: () => ({}) },
        '@/client/view/IceTrapView': { IceTrapView: { create: async (...args: unknown[]) => { made.push(args[3]); return {} } } } })
    for (const iceTrap of [undefined, { x: 1, y: 2 }, false]) {
        const view = Object.create(PlantView.prototype)
        Object.defineProperty(view, 'presentation', { value: { iceTrap } })
        Object.assign(view, { animation: { clips: {}, layers: {} }, playable: () => [], pose() {}, context: { node: { isValid: true }, plant: {}, stage: {}, content: { presentation: { clips: {}, iceTrap: { plant: { x: 13, y: 51 } } } } } })
        await view.initialize()
    }
    assert.deepEqual(made, [{ x: 13, y: 51 }, { x: 1, y: 2 }])
    const plants = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/plants.json', 'utf8'))
    assert.deepEqual(Object.keys(plants).filter(id => plants[id].iceTrap === false), ['pvz:lilypad', 'pvz:spikeweed', 'pvz:tanglekelp'])
})

test("a seed over the pool is previewed as far off its edges as its grave or grave buster goes, only the buster as low", () => {
    const shared = { worldTerrain: gameplayModule.worldTerrain, cellFloat: (_terrain: unknown, row: number) => row === 2 ? 1.5 : 0, cellPosition: (_board: unknown, row: number, column: number) => ({ x: column * 80, y: row * 85 }) }
    const { LevelPlantingPreview } = loadClientModule('level/LevelPlantingPreview', {
        '@/shared/content/gameplay': shared, '@/shared/content/presentation': presentationModule, '@/shared/content/graves': gravesModule,
        '@/shared/content/planting': { plantingRefusal: () => undefined, snapshotLawn: () => ({}) }, '@/shared/content/teams': { seedTeam: () => 'zombies' },
        '@/client/plants/definitions': { plantDefinition: () => ({}), packetSubject: (_presentation: unknown, seed: { gridItem?: string }) => ({ gridItem: seed.gridItem }) },
        './LevelGeometry': { plantingCell: (_board: unknown, x: number, y: number) => ({ column: x, row: y }) },
        '@/platform/debug/GameDebugSettings': { GameDebugSettings: { isMobileMode: () => false } },
    })
    const seeds = { buster: { kind: 'plant', id: 'pvz:gravebuster', placement: 'grave' }, shroom: { kind: 'plant', id: 'pvz:puffshroom' },
        grave: { kind: 'gridItem', gridItem: 'pvz:grave' }, crater: { kind: 'gridItem', gridItem: 'pvz:crater' } }
    const content = { definitions: { boards: { pool: { columns: 9, terrain: waterRows(2) } }, seeds },
        presentation: { gridItems: { 'pvz:grave': { cell: [0, 0] }, 'pvz:crater': { cell: [0, 0] } }, graves: { water: { y: 35, firstColumnX: 5, lastColumnX: -5 } } } }
    const node = () => ({ active: false, position: { x: 0, y: 0 }, setScale() {}, setPosition(x: number, y: number) { this.position = { x, y } } })
    const plant = () => ({ node: node(), held: undefined as string | undefined, setPlant(id?: string) { this.held = id }, setMirrored() {},
        riseAt(_board: unknown, _terrain: unknown, row: number) { return this.held && row === 5 ? 3 : 0 } })
    const nodes = { cursorPreview: node(), gridPreview: node(), mobileGridGuide: node(), cursorPlant: plant(), gridPlant: plant() }
    const preview = Object.assign(new LevelPlantingPreview(content, { board: 'pool' }, nodes), { gridItemPreview: () => ({ cursor: node(), grid: node() }) })
    const at = (seedId: keyof typeof seeds, row: number, column: number) => {
        preview.sync({ result: 'playing', cursor: { mode: 'seed', seedId }, gameplayTick: 0 }, { x: column, y: row })
        const { x, y } = nodes.gridPreview.position
        return [x - column * 80, -y - row * 85]
    }
    const columns = [0, 4, 8]
    assert.deepEqual(columns.map(column => at('grave', 2, column)), [[5, 1.5], [0, 1.5], [-5, 1.5]])
    assert.deepEqual(columns.map(column => at('buster', 2, column)), [[5, 35], [0, 35], [-5, 35]])
    for (const seed of ['shroom', 'crater'] as const) assert.deepEqual(columns.map(column => at(seed, 2, column)), columns.map(() => [0, 1.5]), seed)
    for (const seed of ['grave', 'buster'] as const) assert.deepEqual(columns.map(column => at(seed, 1, column)), columns.map(() => [0, 0]), seed)
    // A plant is as high as its view has it in the cell (PlantView.riseAt). Put down, or with another seed in hand, it goes.
    const held = () => [nodes.cursorPlant.held, nodes.gridPlant.held]
    assert.deepEqual([at('shroom', 5, 4), held()], [[0, -3], ['pvz:puffshroom', 'pvz:puffshroom']])
    assert.deepEqual([at('grave', 5, 4), held()], [[0, 0], [undefined, undefined]])
    at('shroom', 5, 4)
    preview.sync({ result: 'playing', cursor: { mode: 'none' }, gameplayTick: 0 }, { x: 4, y: 5 })
    assert.deepEqual([held(), nodes.gridPreview.active], [[undefined, undefined], false])
})

test("a zombie's splash: going in or out about where it stands, as wide as its water.splashWidth; jumping in wider, about its droplets, and heard as the dolphin rider's", () => {
    const played: string[] = [], drawn: unknown[] = []
    const sounds = { '@/client/sound/SoundSystem': { SoundSystem: { play(sound: string) { played.push(sound) } }, SoundEffect: { ZombieEnteringWater: 'entering', ZombieSplash: 'splash', PlantWater: 'water' } } }
    const remains = { playRemains(_stage: object, _name: string, _id: string, x: number, y: number, _order: number, _entity: number, { scaleX, scaleY }: { scaleX: number, scaleY: number }) {
        drawn.push([Math.round(x * 10) / 10, y, scaleX, scaleY])
    } }
    const splashes = { '@/client/level/waterSplash': loadClientModule('level/waterSplash', { ...sounds, './remains': remains }), '@/client/level/remains': remains }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...sounds, ...splashes })
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8'))
    const stage = { content: { presentation: { zombies } }, zombieOrder: () => 100, particle: (_id: string, x: number, y: number) => drawn.push([x, y]) }
    const splash = (data: object) => {
        drawn.length = 0
        ZombieView.splashed(stage, { eventId: 1, type: 'zombieSplashed', data: { entityId: 1, typeId: 'pvz:normal', x: 100, y: 200, row: 2, ...data } }, {})
        return [played.pop(), ...drawn]
    }
    assert.deepEqual(splash({ into: true }), ['splash', [160, 320], [123, 278, 0.8, 0.8]], 'Zombie::PoolSplash')
    assert.deepEqual(splash({ into: false }), ['water', [160, 320], [123, 278, 0.8, 0.8]])
    // Zombie::UpdateZombieSnorkel: PARTICLE_PLANTING_POOL at (mX - 10, mY + 115), REANIM_SPLASH at (mX - 47, mY + 73).
    assert.deepEqual(splash({ into: true, dive: true, x: 90 }), ['entering', [90, 315], [53, 273, 1.2, 0.8]])
    // Zombie::UpdateZombieDolphinRider: at (mX - 46) and (mX - 83); facing right (not in the original), the mirror image across
    // its width of 120, its splash 111 wide from 92 to 203 right of it.
    assert.deepEqual(splash({ into: true, dive: true, x: 54 }), ['entering', [54, 315], [17, 273, 1.2, 0.8]])
    assert.deepEqual(splash({ into: true, dive: true, x: 266, team: 'plants' }), ['entering', [266, 315], [192, 273, 1.2, 0.8]])
    // Not in the original: one whose splash is wider (water.splashWidth), as tall, about the same middle.
    assert.deepEqual(splash({ into: true, typeId: 'pvz:zomboni' }), ['splash', [160, 320], [67.5, 278, 2, 0.8]])
    // A bobsled team's leader with its sled splashes as the sled (`sled`: sled.water.splashWidth); its members alone as any.
    assert.deepEqual(splash({ into: false, typeId: 'pvz:bobsled', sled: true }), ['water', [160, 320], [-6.5, 278, 3.6, 0.8]])
    assert.deepEqual(splash({ into: false, typeId: 'pvz:bobsled' }), ['water', [160, 320], [123, 278, 0.8, 0.8]])
    // A plant going under (drowning.ts) splashes as a zombie going in there does, about its own middle: a zombie stands 30
    // higher in the row, its middle 60 right of it.
    const { PlantView } = loadClientModule('plants/PlantView', { ...sounds, ...splashes, '@/shared/content/teams': teamsModule })
    drawn.length = 0
    PlantView.drowned({ ...stage, plantOrder: () => 50 }, { eventId: 2, type: 'plantDrowned', data: { entityId: 2, typeId: 'pvz:wallnut', x: 120, y: 230, row: 2 } }, {})
    assert.deepEqual([played.pop(), ...drawn], ['splash', [160, 320], [123, 278, 0.8, 0.8]])
    // One a tangle kelp drags under is heard as a zombie it drags.
    PlantView.drowned({ ...stage, plantOrder: () => 50 }, { eventId: 3, type: 'plantDrowned', data: { entityId: 2, typeId: 'pvz:wallnut', x: 120, y: 230, row: 2, dragged: true } }, {})
    assert.equal(played.pop(), 'water')
    // Not in the original: one crushed in water goes as one a tangle kelp drags under, and is not left flat.
    drawn.length = 0
    PlantView.squished({ ...stage, plantOrder: () => 50, squished: { add: () => assert.fail('left flat') } },
        { eventId: 4, type: 'plantSquished', data: { plantId: 2, typeId: 'pvz:wallnut', x: 120, y: 230, row: 2, water: true } }, {})
    assert.deepEqual([played.pop(), ...drawn], ['water', [160, 320], [123, 278, 0.8, 0.8]])
    // Out of a grave in water: no rumble or dirt, and no splash of its own here; the zombie's comes as it does (zombieSplashed).
    drawn.length = 0
    ZombieView.rose({ ...stage, terrain: waterRows(2, 3) }, { eventId: 3, type: 'zombieRoseFromGrave', data: { entityId: 1, row: 2, column: 4 } },
        { zombies: [{ entityId: 1, typeId: 'pvz:normal', x: 100, y: 200, row: 2 }] })
    assert.deepEqual([played.splice(0), ...drawn], [[]])
})

test("a snorkel zombie jumping in is drawn as far up as its jump has it, whole until the water cuts it, and has the water of its own animation", () => {
    const base = { UNCUT: -1000, ZombieView: class {
        protected sinkOf(): object { return { sunk: 7, hidden: 3 } }
        protected drawnSink(zombie: object): object { return (this as unknown as { sinkOf(zombie: object): object }).sinkOf(zombie) }
    } }
    const { SnorkelView } = loadClientModule('zombies/SnorkelView', { './ZombieView': base, '@/shared/content/hitRects': hitRectsModule, '@/shared/content/gameplay': gameplayModule })
    const pool = { tube: [], unclipped: [], water: ['water'] }
    const view = Object.assign(Object.create(SnorkelView.prototype), { presentation: { parts: { pool }, swimSplatDrop: 60 },
        context: { stage: {}, content: { definitions: { zombies: { 'pvz:snorkel': { animation: { clips: { dive: { frames: 20 } } } } } } } } })
    const at = (time: number, state = 'airborne') => ({ typeId: 'pvz:snorkel', state, animations: { body: { clip: 'dive', time } } })
    assert.equal(view.poolParts(at(0)), pool)
    // GetDrawPos: up to 10 higher over its jump, cut 10 below from four fifths of the way.
    const sunk = (sink: object) => ({ ...sink }), drawn = (zombie: object, of = view) => sunk(of.drawnSink(zombie))
    assert.deepEqual([sunk(view.sinkOf(at(10))), drawn(at(10))], [{ sunk: -5, hidden: 0 }, { sunk: -5, hidden: -1000 }])
    assert.deepEqual([sunk(view.sinkOf(at(16))), drawn(at(16))], [{ sunk: -8, hidden: -10 }, { sunk: -8, hidden: -10 }])
    assert.deepEqual(drawn(at(30)), { sunk: -10, hidden: -10 })
    // Projectile::DoImpact: a splat on it lies lower while it swims under the water, not up eating nor on land.
    assert.deepEqual(['swimming', 'up', 'eating', 'down', 'land', 'diving'].map(phase => view.splatDrop({ own: { phase } })), [60, 0, 0, 0, 0, 0])
    // Not jumping in, and off the board (a seed packet, the almanac), as any zombie.
    assert.deepEqual(drawn(at(10, 'walking')), { sunk: 7, hidden: 3 })
    assert.deepEqual(drawn(at(10), Object.assign(Object.create(SnorkelView.prototype), { context: {} })), { sunk: 7, hidden: 3 })
})

test("a dolphin rider is drawn where its phase has it, cut off by the water as its rects are and whole where nothing cuts it; a splat on it swimming lies lower, and the vines riding lie where its presentation has them", () => {
    const base = { UNCUT: -1000, ZombieView: class {
        protected sinkOf(): object { return { sunk: 7, hidden: 3 } }
        protected drawnSink(): object { return { sunk: 7, hidden: 3 } }
        protected grabbedAt(): object { return { x: -20, y: 37 } }
        protected bodyBlend(): number { return 0.2 }
        protected own(zombie: { own?: Record<string, unknown> }, field: string, read: (value: unknown, name: string) => unknown): unknown {
            const value = zombie.own?.[field]
            return value === undefined ? undefined : read(value, field)
        }
    } }
    const { DolphinRiderView } = loadClientModule('zombies/DolphinRiderView', { './ZombieView': base, '@/shared/content/hitRects': hitRectsModule,
        '@/shared/content/zombieStates': zombieStatesModule, '@/shared/validate': validateModule })
    const clips = { dive: { frames: 45 }, ride: { frames: 5 }, jump: { frames: 23 }, swim: { frames: 42 }, waterDeath: { frames: 39 }, walk: { frames: 39 } }
    const view = Object.assign(Object.create(DolphinRiderView.prototype), { presentation: { parts: { pool: 'pool' }, swimSplatDrop: 60 },
        context: { stage: {}, content: { definitions: { zombies: { 'pvz:dolphin_rider': { animation: { clips } } } } } } })
    const at = (phase: string, clip: string, time: number, more: object = {}) => ({ typeId: 'pvz:dolphin_rider', state: 'walking', own: { phase }, animations: { body: { clip, time } }, ...more })
    const both = (zombie: object) => [{ ...view.sinkOf(zombie) }, { ...view.drawnSink(zombie) }]
    const shift = (zombie: object, of = view) => { const shifted = of.bodyShift(zombie); return shifted && { ...shifted } }
    assert.equal(view.poolParts(at('land', 'walk', 0)), 'pool')
    // GetDrawPos: jumping in, whole from 0.56 to 0.65 of the way and cut 10 below from 0.75, not cut between.
    assert.deepEqual(both(at('diving', 'dive', 0.6 * 45)), [{ sunk: 0, hidden: 0 }, { sunk: 0, hidden: 0 }])
    assert.deepEqual(both(at('diving', 'dive', 0.7 * 45)), [{ sunk: 0, hidden: 0 }, { sunk: 0, hidden: -1000 }])
    assert.deepEqual(both(at('diving', 'dive', 0.8 * 45)), [{ sunk: 0, hidden: -10 }, { sunk: 0, hidden: -10 }])
    // Riding, cut 10 below (15 dragged under), 70 further right; in its dolphin's jump as much further as it is up.
    assert.deepEqual(both(at('riding', 'ride', 0, { sunk: 0 })), [{ sunk: 0, hidden: -10 }, { sunk: 0, hidden: -10 }])
    assert.deepEqual(both(at('riding', 'ride', 0, { sunk: 3, poolHeight: 'under' })), [{ sunk: 3, hidden: -12 }, { sunk: 3, hidden: -12 }])
    assert.deepEqual(shift(at('riding', 'ride', 0, { sunk: 0 })), { x: 70, y: 0 })
    assert.deepEqual(shift(at('jumping', 'jump', 11, { sunk: -8 })), { x: 78, y: 0 })
    assert.deepEqual(both(at('jumping', 'jump', 11, { sunk: -8 })), [{ sunk: -8, hidden: 0 }, { sunk: -8, hidden: -1000 }])
    assert.deepEqual(both(at('jumping', 'jump', 0.6 * 23, { sunk: -10 })), [{ sunk: -10, hidden: -13 }, { sunk: -10, hidden: -13 }])
    // Swimming 50 lower, whole but dying (cut 44 below) or dragged under (36).
    assert.deepEqual(shift(at('swimming', 'swim', 0, { sunk: 0 })), { x: 0, y: 50 })
    assert.deepEqual(both(at('swimming', 'swim', 0, { sunk: 0 })), [{ sunk: 0, hidden: 0 }, { sunk: 0, hidden: -1000 }])
    assert.deepEqual(both(at('swimming', 'waterDeath', 0, { sunk: 0, state: 'dying' })), [{ sunk: 0, hidden: 44 }, { sunk: 0, hidden: 44 }])
    // Coming up out of the water, as much hidden as it is down; on land, as any zombie on the ground.
    assert.deepEqual(both(at('ashore', 'walk', 0, { sunk: 25, poolHeight: 'out' })), [{ sunk: 25, hidden: 25 }, { sunk: 25, hidden: 25 }])
    assert.deepEqual([view.sinkOf(at('land', 'walk', 0)), shift(at('land', 'walk', 0))], [undefined, undefined])
    // Off the board (a packet, the almanac), with its dolphin, and rising, as any zombie.
    const off = Object.assign(Object.create(DolphinRiderView.prototype), { context: {} })
    assert.deepEqual([{ ...off.drawnSink(at('riding', 'ride', 0)) }, shift({ typeId: 'pvz:dolphin_rider', animations: {} }, off)], [{ sunk: 7, hidden: 3 }, undefined])
    assert.deepEqual({ ...view.drawnSink(at('riding', 'ride', 0, { riseTicks: 4 })) }, { sunk: 7, hidden: 3 })
    // Projectile::DoImpact: a splat lies lower on it swimming (eating too), not riding; riding, the vines lie where its `grabbed` has them.
    assert.deepEqual(['swimming', 'riding', 'land'].map(phase => view.splatDrop({ own: { phase } })), [60, 0, 0])
    assert.deepEqual(['riding', 'swimming'].map(phase => view.grabbedAt({ own: { phase } })), [{ x: -20, y: 37 }, undefined])
    // PlayZombieReanim's blends: into its jump in, its eat and its death, and from its eat back to its swim; none else.
    const blend = (to: string, from: string) => Object.assign(Object.create(DolphinRiderView.prototype), { bodyClip: from }).bodyBlend({ animations: { body: { clip: to } } })
    assert.deepEqual([blend('dive', 'dolphinWalk'), blend('eat', 'swim'), blend('swim', 'eat'), blend('waterDeath', 'swim'), blend('ride', 'dive'), blend('swim', 'jump'), blend('walk', 'swim')],
        [0.2, 0.2, 0.2, 0.2, 0, 0, 0])
})

test("Zombie::AnimateChewEffect: a wall-nut's crumbs lie 37 right of and 40 below the zombie chewing, as much lower as its body is drawn down, and its chewOffset further; mirrored for one facing right", () => {
    const drawn: unknown[] = []
    const sounds = { '@/client/sound/SoundSystem': { SoundSystem: { play() {} }, SoundEffect: { Chomp: 'chomp', ChompSoft: 'soft' } } }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...sounds, '@/shared/content/teams': teamsModule })
    const zombies = { 'test:plain': {}, 'test:snorkel': { chewOffset: { x: -7, y: 70 } } }
    let sunk = 0
    const stage = {
        content: { presentation: { plants: { 'test:nut': { chewParticle: 'test:crumbs', visual: {} } }, zombies } },
        view: () => ({ bodySunk: () => sunk }),
        particle: (id: string, x: number, y: number, _order: number, _tint: unknown, mirrored: boolean) => drawn.push([id, x, y, mirrored]),
    }
    const chew = (zombie: object) => {
        drawn.length = 0
        ZombieView.chewed(stage, { eventId: 1, type: 'zombieChewedPlant', data: { zombieId: 1, plantId: 2 } },
            { plants: [{ entityId: 2, typeId: 'test:nut' }], zombies: [{ entityId: 1, x: 100, y: 200, row: 2, typeId: 'test:plain', ...zombie }] })
        return drawn[0]
    }
    assert.deepEqual(chew({}), ['test:crumbs', 137, 240, false])
    // In water as far down as it is drawn (mBodyY): a swimmer's 40.
    sunk = 40
    assert.deepEqual(chew({}), ['test:crumbs', 137, 280, false])
    // The snorkel zombie's 7 further left and 70 lower, as it swims 10 up; facing right, mirrored across its width of 120.
    sunk = -10
    assert.deepEqual(chew({ typeId: 'test:snorkel' }), ['test:crumbs', 130, 300, false])
    assert.deepEqual(chew({ typeId: 'test:snorkel', team: 'plants' }), ['test:crumbs', 190, 300, true])
})

test('Zombie::UpdateZombieGroan: one with its tongue out groans as FOLEY_BRAINS, the rest as FOLEY_GROAN', () => {
    const played: string[] = []
    const play = async (effect: string, { foley }: { foley?: boolean }) => { played.push(`${effect}${foley ? ' as foley' : ''}`) }
    const sounds = { '@/client/sound/SoundSystem': { SoundSystem: { play }, SoundEffect: { Groan: 'groan', Brains: 'brains' } } }
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...sounds, '@/shared/content/teams': teamsModule })
    for (const hasTongue of [true, false]) ZombieView.groaned({}, { eventId: 1, type: 'zombieGroaned', data: { entityId: 1 } }, { zombies: [{ entityId: 1, hasTongue }] })
    assert.deepEqual(played, ['brains as foley', 'groan as foley'])
})

test("a zomboni's view: its body shows its damage, the worst with popped tires; it smokes then on one of its two clips; its tire and its blowing up are where it stood", () => {
    const played: unknown[] = [], drawn: unknown[] = []
    const base = { ZombieView: class {
        typeId = 'test:zomboni'
        context = { content: { definitions: { zombies: { 'test:zomboni': {
            zomboni: { speed: { fromX: 700, toX: 300, fast: 0.25, slow: 0.05, untilX: 400 }, failingHealth: 200 },
        } } } } }
        animation = { clips: { popped: { frames: 16 } } }
        root = { position: { x: 0, y: 0 }, setPosition(x: number, y: number) { this.position = { x, y } } }
        protected onBoard(): void {}
        protected bodyStage(zombie: { health: number, maxHealth: number }): number { return zombie.health < zombie.maxHealth / 3 ? 2 : zombie.health < zombie.maxHealth * 2 / 3 ? 1 : 0 }
        protected smokes(zombie: { health: number, maxHealth: number }): boolean { return zombie.health < zombie.maxHealth / 3 }
    } }
    const { ZomboniView } = loadClientModule('zombies/ZomboniView', {
        './ZombieView': base, '@/shared/content/gameplay': gameplayModule, '@/shared/content/teams': teamsModule,
        '@/client/sound/SoundSystem': { SoundSystem: { playSounds(sounds: unknown) { played.push(sounds) } } },
    })
    const view = new ZomboniView()
    const at = (health: number, state = 'walking', clip = 'walk', time = 0) => ({ health, maxHealth: 1350, state, animations: { body: { clip, time, rate: 12 } } })
    // Zombie::UpdateReanim: a pixel each way once it runs down; with popped tires over the last 0.3 of its clip, eased
    // out, and on at its end.
    assert.deepEqual([view.shake(at(200)), view.shake(at(199)), view.shake(at(1350, 'dying', 'popped', 11.2)), view.shake(at(1350, 'dying', 'popped', 13.6)),
        view.shake(at(1350, 'dying', 'popped', 16))].map(by => Math.round(by * 100) / 100), [0, 1, 0, 0.75, 1])
    // Anew each tick, not each frame, and back where it stands once it shakes no more.
    view.onBoard(at(199), { gameplayTick: 5 })
    const shaken = view.root.position
    assert.ok(Math.abs(shaken.x) <= 1 && Math.abs(shaken.y) <= 1 && (shaken.x !== 0 || shaken.y !== 0))
    view.onBoard(at(199), { gameplayTick: 5 })
    assert.equal(view.root.position, shaken)
    view.onBoard(at(1350), { gameplayTick: 6 })
    assert.deepEqual({ ...view.root.position }, { x: 0, y: 0 })
    assert.deepEqual([1350, 899, 449].map(health => [view.bodyStage(at(health)), view.smokes(at(health))]), [[0, false], [1, false], [2, true]])
    // Zombie::ZamboniDeath on spikes: the worst of its damage whatever its health, smoking on anim_wheelie1 alone.
    assert.deepEqual([view.bodyStage(at(1330, 'dying', 'popped')), view.smokes(at(1330, 'dying', 'popped')), view.smokes(at(1330, 'dying', 'poppedHigh'))], [2, true, false])
    // It drives into the house at the speed it has near it: 0.25 less three quarters of the way to 0.05.
    assert.ok(Math.abs(view.glided(100) - 10) < 1e-9)
    const look = {
        popped: { effect: 'test:tire', x: 29, y: 114, sounds: ['pop'] },
        explosion: { effect: 'test:boom', highEffect: 'test:boom2', x: 80, y: 60, sounds: ['bang'] },
    }
    const stage = { content: { presentation: { zombies: { 'test:zomboni': look } } }, zombieOrder: () => 100,
        particle: (...args: unknown[]) => drawn.push(args) }
    const event = (type: string, data: object) => ({ eventId: 1, type, data: { entityId: 3, typeId: 'test:zomboni', x: 400, y: 100, row: 1, ...data } })
    ZomboniView.popped(stage, event('zomboniPopped', {}), {})
    ZomboniView.exploded(stage, event('zomboniExploded', {}), {})
    ZomboniView.exploded(stage, event('zomboniExploded', { high: true, team: 'plants' }), {})
    assert.deepEqual(drawn, [['test:tire', 429, 214, 101, undefined, false], ['test:boom', 480, 160, 101, undefined, false], ['test:boom2', 440, 160, 101, undefined, true]])
    assert.deepEqual(played, [['pop'], ['bang'], ['bang']])
})

test('Plant::Squish: what is crushed on land is heard and lies there flat a while, a save keeping it', () => {
    const played: string[] = []
    const { PlantView } = loadClientModule('plants/PlantView', {
        '@/client/sound/SoundSystem': { SoundSystem: { play(sound: string) { played.push(sound) } }, SoundEffect: { Chomp: 'chomp' } },
        '@/shared/content/teams': teamsModule,
    })
    const flat: unknown[] = [], stage = { squished: { add: (plant: unknown) => flat.push(plant) } }
    const squish = (data: object) => PlantView.squished(stage, { eventId: 1, type: 'plantSquished', data: { plantId: 4, typeId: 'pvz:wallnut', x: 360, y: 180, row: 1, ...data } }, {})
    squish({})
    squish({ team: 'zombies' })
    assert.deepEqual([played, JSON.parse(JSON.stringify(flat))], [['chomp', 'chomp'], [{ typeId: 'pvz:wallnut', x: 360, y: 180, row: 1 }, { typeId: 'pvz:wallnut', x: 360, y: 180, row: 1, team: 'zombies' }]])
    // The board keeps them until their time is over (mDisappearCountdown 500), and a save keeps them with it.
    const nodes: any[] = [], stageOf = { layer: {}, gameplayTick: 100, addScenery: (node: unknown, order: number) => nodes.push([node, order]) }
    const uiNode = () => ({ node: { isValid: true, scale: { x: 1, y: 1 }, setScale(x: number, y: number) { this.scale = { x, y } }, destroy() { this.isValid = false } } })
    const { BoardSquished } = loadClientModule('level/BoardSquished', {
        '@/client/view/offBoard': { createOffBoardPlant: async () => null, holdStill() {} }, '@/client/view/uiNode': { uiNode },
        './LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) }, '@/shared/content/renderOrder': renderOrderModule, '@/shared/content/teams': teamsModule,
    })
    const board = new BoardSquished(stageOf)
    board.add({ typeId: 'pvz:wallnut', x: 360, y: 180, row: 1 })
    stageOf.gameplayTick = 300
    board.add({ typeId: 'pvz:sunflower', x: 120, y: 280, row: 2, team: 'zombies' })
    assert.deepEqual(JSON.parse(JSON.stringify(board.snapshot())), [{ typeId: 'pvz:wallnut', x: 360, y: 180, row: 1, goneTick: 600 },
        { typeId: 'pvz:sunflower', x: 120, y: 280, row: 2, team: 'zombies', goneTick: 800 }])
    // Among the graves of its row, a quarter as tall; the zombies' side's turned round.
    assert.deepEqual(nodes.map(([node, order]) => [order, node.scale.x, node.scale.y]), [[renderOrderModule.renderOrder('graveStone', 1, 8), 1, 0.25], [renderOrderModule.renderOrder('graveStone', 2, 8), -1, 0.25]])
    stageOf.gameplayTick = 600
    board.sync()
    assert.deepEqual([...board.snapshot()].map((plant: { typeId: string }) => plant.typeId), ['pvz:sunflower'])
    board.restore([{ typeId: 'pvz:wallnut', x: 360, y: 180, row: 1, goneTick: 650 }])
    assert.deepEqual(JSON.parse(JSON.stringify(board.snapshot())), [{ typeId: 'pvz:wallnut', x: 360, y: 180, row: 1, goneTick: 650 }])
})

test("a plant a mower takes in water goes in a zombie's puff, about its own middle, one puff heard as one splat", () => {
    const played: string[] = [], drawn: unknown[] = []
    const sounds = { '@/client/sound/SoundSystem': { SoundSystem: { play(sound: string) { played.push(sound) } }, SoundEffect: { Splat: 'splat' } } }
    const remains = { mowerPuff: (_stage: object, ...puff: unknown[]) => drawn.push(puff) }
    const { PlantView } = loadClientModule('plants/PlantView', { ...sounds, '@/client/level/remains': remains, '@/shared/content/teams': teamsModule })
    const { ZombieView } = loadClientModule('zombies/ZombieView', { ...sounds, '@/client/level/remains': remains })
    const stage = { plantOrder: () => 50, zombieOrder: () => 80 }
    PlantView.puffed(stage, { eventId: 1, type: 'plantPuffed', data: { mowerId: 9, plantId: 2, typeId: 'pvz:wallnut', x: 120, y: 230, row: 2 } }, {})
    // A zombie in that cell, its middle there too.
    ZombieView.puffed(stage, { eventId: 2, type: 'zombiePuffed', data: { mowerId: 9, zombieId: 3, typeId: 'pvz:normal', x: 100, y: 200, row: 2 } }, {})
    assert.deepEqual(drawn, [[100, 200, 50, 2], [100, 200, 80, 3]])
    const puffs: unknown[] = []
    const { mowerPuff } = loadClientModule('level/remains', sounds)
    mowerPuff({ particle: (...cloud: unknown[]) => puffs.push(cloud), remains: { play: ({ ...place }: object, clip: string) => puffs.push([place, clip]) } }, 100, 200, 50, 2)
    assert.deepEqual([played, puffs], [['splat'], [['pvz:mowercloud', 210, 200, 51], [{ name: 'MowerPuff', x: 100, y: 200, order: 52, entityId: 2 }, 'pvz:puff']]])
})

test('a splat on a shield in water goes down as far as the body is drawn; one on the body or the helm splats as on land', () => {
    const spawned: any[] = []
    const { ProjectileView } = loadClientModule('projectiles/ProjectileView', {
        cc: { Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/particle/ParticlePlayer': { ParticlePlayer: { spawn(args: unknown) { spawned.push(args) } } },
        '@/client/level/LevelStage': loadClientModule('level/LevelStage', {}),
        '@/client/sound/SoundSystem': { SoundSystem: { playSounds() {} } },
        '@/shared/content/teams': teamsModule,
    })
    const zombies = { 'test:door': { parts: { pool: {} }, shield: { impactSounds: [] } } }
    let drop: number | undefined
    const stage = {
        node: () => ({}),
        view: () => drop === undefined ? undefined : { splatDrop: (zombie: { sunk?: number }) => zombie.sunk === undefined ? 0 : drop },
        content: {
            definitions: { projectiles: { 'test:pea': { hitbox: { x: 0, y: 0, width: 28, height: 28 } } } },
            presentation: { zombies, projectiles: { 'test:pea': { impact: { id: 'test:splat', yRange: [20, 100] }, impactSounds: [] } } },
        },
    }
    const splat = (targetTypeId: string, hit: object, zombie: object = { sunk: 40 }) => {
        const data = { projectileId: 3, typeId: 'test:pea', x: 290, y: 120, targetId: 7, row: 2, targetTypeId, ...hit }
        ProjectileView.impact(stage, { eventId: 1, type: 'projectileImpact', data }, { zombies: [{ entityId: 7, x: 300, y: 100, ...zombie }] })
        return spawned.pop().y
    }
    const dry = -(120 + 14 - 2 - 100)
    assert.equal(splat('test:door', {}), dry, 'on the body, as the original on its swimmers')
    assert.equal(splat('test:door', { helm: true }), dry)
    assert.equal(splat('test:door', { shield: true }, {}), dry, 'on a shield out of the water')
    assert.equal(splat('test:door', { shield: true }), dry - 40, 'on a door 40 down in water, 40 lower')
    // Projectile::DoImpact: lower on one its view has deep in the water, whatever it is hit on (a snorkel zombie's 60).
    drop = 60
    assert.deepEqual([splat('test:door', {}), splat('test:door', {}, {})], [dry - 60, dry])
})

test('a clip that ends plays over its own pictures and goes on where they end; a clip that fits its time is stretched', () => {
    const { shownLayer } = loadClientModule('view/layerPlayback', {})
    // A pack's shooting head of 18 pictures where the animation has 25 (JiangNan's repeater), at 45 a second.
    const played: Record<string, object> = { shootHead: { frames: 25, fps: { min: 45, max: 45 }, next: 'idleHead' }, idleHead: { frames: 25, sync: 'body' },
        land: { frames: 7, fit: true, hold: true }, blink: { frames: 3, once: true } }
    const clips = {
        picture: (name: string) => ({ reanimId: name, rateScale: 1 }), played: (name: string) => played[name],
        frames: (reanimId: string) => ({ shootHead: 18, idleHead: 17, land: 9, blink: 2, body: 4 } as Record<string, number>)[reanimId],
    }
    const layers = { body: { clip: 'body', time: 40, rate: 17 } }
    const shown = (clip: string, time: number) => JSON.parse(JSON.stringify(shownLayer({ clip, time, rate: 45 }, layers, clips) ?? null))
    assert.deepEqual(shown('shootHead', 11.25), { key: 'shootHead', clip: { reanimId: 'shootHead', rateScale: 1 }, time: 11.25, rate: 45, once: true })
    // Past its 18 pictures, the head is back on its idling, before the server's 25 frames are through: at its body's
    // time, starting where its body is as a part of its own 4 pictures (Reanimation::mAnimTime is a part of a clip).
    assert.deepEqual(shown('shootHead', 20), { key: 'idleHead', clip: { reanimId: 'idleHead', rateScale: 1 }, time: 40, rate: 17, sync: { time: 40, own: 4 } })
    assert.equal(shown('blink', 2.5), null, 'a blink is gone once its pictures are')
    assert.equal(shown('land', 3).frames, 7, 'a clip that fits its time is stretched over it')
    // Pictures longer than the clip are stretched over it (a pack's death of 77 pictures for the animation's 39), and
    // pictures are counted in frames of their own, whatever pace they were made at (the cherry bomb's 14, at 30 a second).
    played.death = { frames: 39, hold: true }
    played.explode = { frames: 14, hold: true }
    const longer = shownLayer({ clip: 'death', time: 39, rate: 27 }, layers, { ...clips, frames: (id: string) => id === 'death' ? 77 : clips.frames(id) })
    assert.equal(longer.frames, 39)
    const cherry = shownLayer({ clip: 'explode', time: 5, rate: 12 }, layers,
        { ...clips, frames: () => 14 })
    assert.deepEqual([cherry.once, cherry.frames], [true, undefined], 'its 14 pictures are as long as the clip')
})

/** A layer's player that only says what it was told, for LayerPlayers of one layer (`body`). */
class CallPlayer {
    node = { setPosition() {}, setScale() {} }; durationSeconds = 17 / 12; fps = 12; trackIds = []; fullLastFrame = false; playbackFps = 12
    calls: unknown[][] = []
    change() {} setTracksVisible() {} hide() {}
    play(options: { fps: number }) { this.calls.push(['play', options.fps]); this.playbackFps = options.fps }
    setFps(fps: number) { this.calls.push(['fps', fps]); this.playbackFps = fps }
    seek(time: number) { this.calls.push(['seek', time]) }
}

function bodyLayer() {
    const player = new CallPlayer()
    const { LayerPlayers } = loadClientModule('view/layerPlayback', {
        '@/client/view/uiNode': { uiNode: () => ({ node: { addComponent: () => player } }) },
    })
    return { player, layers: new LayerPlayers({}, ['body']) }
}

test('a layer frozen when its view is made stands still at rate 0, and goes on at its rate once it thaws', () => {
    // A plant or zombie frozen in a save: its view is made from a snapshot whose body goes at 0.
    const { player, layers } = bodyLayer()
    const clip = { reanimId: 'pvz:iceshroom' }
    const show = (rate: number, time: number) => layers.show(() => ({ key: 'body', clip, time, rate }), { blend: () => 0, place() {} })
    show(0, 3)
    show(0, 3)
    show(12, 3.12)
    assert.deepEqual(player.calls, [['play', 0], ['fps', 12], ['seek', 0.26]], 'it takes the pace it goes at as it changes')

    const { ReanimPlayer } = loadClientModule('reanim/ReanimPlayer', {
        cc: { Component: class {}, _decorator: { ccclass: () => (value: unknown) => value } },
        '@/client/render/KernelBatch': { loadKernelMaterial: async () => {} },
    })
    const real = Object.assign(Object.create(ReanimPlayer.prototype), { data: { fps: 12 } })
    real.setFps(0)
    assert.equal(real.playbackFps, 0, 'a player stands still at 0')
    assert.throws(() => real.setFps(-1), /finite and non-negative/)
})

test('a frame of the same time leaves a layer where it has played on to, and the next tick sets it right', () => {
    // With the game clock stopped (D), a click still brings a frame of the same gameplay tick (the shovel taken, a
    // pause): set back to the tick's time, every layer twitched by the part of a tick it had played on.
    const { player, layers } = bodyLayer()
    const clip = { reanimId: 'pvz:sunflower' }
    const show = (time: number) => layers.show(() => ({ key: 'body', clip, time, rate: 12 }), { blend: () => 0, place() {} })
    show(3)
    show(3)
    show(3)
    assert.deepEqual(player.calls, [['play', 12]], 'frames of the same tick leave it playing on')
    show(3.12)
    assert.deepEqual(player.calls, [['play', 12], ['seek', 0.26]], 'the next tick sets it right')
})

test('on the board, a tick that leaves a layer at its time stops it there, and the tick that moves it plays it on from there', () => {
    // The plants of an intro (Plant::Update leaves them still) or of a repick: ticks come, their times do not move.
    // Played on, each plant ran ahead through the whole intro and jumped back to its first pose as play began.
    const { player, layers } = bodyLayer()
    const clip = { reanimId: 'pvz:sunflower' }
    const show = (time: number) => layers.show(() => ({ key: 'body', clip, time, rate: 12 }), { blend: () => 0, place() {}, holdsStill: true })
    show(3)
    show(3)
    show(3)
    assert.deepEqual(player.calls, [['play', 12], ['fps', 0]], 'held where it played on to, without being set back')
    show(3.12)
    assert.deepEqual(player.calls, [['play', 12], ['fps', 0], ['fps', 12], ['seek', 0.26]], 'the tick that moves it plays it on, set right')
})

test('a Mod hears of an event after the base, at the time it asks, and a Mod that failed to load takes its handlers away', () => {
    // The base's handlers are the views' statics: any function stands in for them here.
    const statics = new Proxy({}, { get: () => () => {} })
    const views = Object.fromEntries([['plants/PlantView', 'PlantView'], ['plants/ShooterView', 'ShooterView'], ['plants/ProducerView', 'ProducerView'],
        ['plants/SunShroomView', 'SunShroomView'], ['plants/FusePlantView', 'FusePlantView'], ['plants/PotatoMineView', 'PotatoMineView'],
        ['plants/ChomperView', 'ChomperView'], ['plants/JalapenoView', 'JalapenoView'], ['plants/SpikeweedView', 'SpikeweedView'], ['plants/SquashView', 'SquashView'], ['plants/TangleKelpView', 'TangleKelpView'], ['plants/GraveBusterView', 'GraveBusterView'], ['plants/BowlingNutView', 'BowlingNutView'],
        ['zombies/ZombieView', 'ZombieView'], ['zombies/DancerView', 'DancerView'], ['zombies/NewspaperView', 'NewspaperView'], ['zombies/PoleVaulterView', 'PoleVaulterView'],
        ['zombies/ZomboniView', 'ZomboniView'], ['zombies/BobsledView', 'BobsledView'], ['zombies/DolphinRiderView', 'DolphinRiderView'],
        ['projectiles/ProjectileView', 'ProjectileView'], ['projectiles/FirePeaView', 'FirePeaView'], ['mowers/MowerView', 'MowerView'],
        ['items/ItemView', 'ItemView'], ['items/AwardView', 'AwardView'], ['gridItems/RakeView', 'RakeView']].map(([path, name]) => [`@/client/${path}`, { [name]: statics }]))
    const { StageEventRegistry } = loadClientModule('level/StageEventRegistry', views)
    const registry = new StageEventRegistry()
    const base = registry.of('plantExploded', 'after').length
    assert.ok(base > 0)
    const undo = registry.checkpoint()
    const mine = () => {}
    registry.register('plantExploded', mine)
    registry.register('example:zap', mine, 'before')
    assert.equal(registry.of('plantExploded', 'after').at(-1), mine)
    // The registry is of the module's own realm: its lists are compared by what is in them.
    assert.deepEqual([...registry.of('example:zap', 'before')], [mine])
    assert.equal(registry.of('example:zap', 'after').length, 0)
    undo()
    assert.equal(registry.of('plantExploded', 'after').length, base)
    assert.equal(registry.of('example:zap', 'before').length, 0)
    registry.freeze()
    assert.throws(() => registry.register('example:late', mine), /frozen/)
})

test("the board's flashes are raised by their handlers before the frame's views draw it, and saved once, with the board", async () => {
    const node = { isValid: true, active: true, setPosition() {}, destroy() { this.isValid = false } }
    const { LevelEntityRenderer } = loadClientModule('level/LevelEntityRenderer', { '@/client/view/uiNode': { uiNode: () => ({ node }) } })
    const { EntityFlashes } = clientStubs['./EntityFlashes'] as any
    const { ZombieView } = clientStubs['@/client/zombies/ZombieView'] as any
    const { PlantView } = clientStubs['@/client/plants/PlantView'] as any
    const drawn: number[] = []
    const board = renderer(LevelEntityRenderer, { zombies: { create(context: any) {
        return Object.assign(new ZombieView(), { sync(zombie: any, world: any) { drawn.push(context.stage.flashes.zombie(zombie.entityId, world.gameplayTick).body) } })
    } } })
    board.content.views.events = { of: (type: string, time: string) => type === 'zombieHit' && time === 'before' ? [EntityFlashes.zombieHit] : [] }
    board.syncLayerOrder = () => {}
    const zombie = { entityId: 1, typeId: 'test:zombie', row: 0, x: 500, y: 100 }
    const snapshot = { levelId: 'test:level', gameplayTick: 10, plants: [], zombies: [zombie], projectiles: [], items: [], mowers: [], cursor: { mode: 'none' } }
    board.sync(snapshot, { added: [1], removed: [] }, [])
    await board.creationTasks.get(1)
    assert.ok(board.view(1, ZombieView), "an entity's view of the class asked for")
    assert.equal(board.view(1, PlantView), undefined, 'and none of another')
    assert.equal(board.view(1), board.view(1, ZombieView))
    // Entity 9 came and went between two frames: its flash is no entity's.
    board.sync({ ...snapshot, gameplayTick: 12 }, { added: [], removed: [] }, [
        { eventId: 1, type: 'zombieHit', data: { entityId: 1, body: true } }, { eventId: 2, type: 'zombieHit', data: { entityId: 9, body: true } }])
    assert.deepEqual(drawn.slice(-1), [25], 'a hit shows in the frame it comes in')
    assert.deepEqual(JSON.parse(JSON.stringify(await board.snapshot())), { entities: [], flashes: [{ entityId: 1, tick: 12, ticks: 25 }], remains: [], fireTick: 0, squished: [] })
})

test('the winner of a lost level takes its shadow with it into the house, and shows both, the shadow under its body', () => {
    class Parent { children: object[] = [] }
    const node = (name: string, parent: Parent) => ({
        name, parent, active: false,
        setParent(to: Parent) { this.parent = to; to.children.push(this) },
        setSiblingIndex(index: number) { const { children } = this.parent; children.splice(index, 0, ...children.splice(children.indexOf(this), 1)) },
    })
    const { ZombieView } = loadClientModule('zombies/ZombieView', { cc: { Sprite: { SizeMode: {} } }, '@/client/view/uiNode': { uiNode: ({ name, parent }: { name: string, parent: Parent }) => {
        const made = node(name, parent)
        parent.children.push(made)
        return { node: made }
    } } })
    const layer = new Parent(), house = new Parent(), zombie = node('zombie', layer)
    layer.children.push({ name: 'other' }, zombie)
    let removed = 0
    const view = Object.assign(Object.create(ZombieView.prototype), {
        node: zombie, shadowFrame: {}, shadow: { remove() { removed++ } }, presentation: { shadow: {} }, layers: { player: () => ({ loadedId: null }) },
    })
    // On its way to the door, it leaves the board's shadows for one of its own, on the ground under everything.
    view.syncGameOverWalk({ entityId: 1 }, layer, 0, 300)
    assert.deepEqual(layer.children.map((child: any) => child.name), ['ZombieShadow', 'other', 'zombie'])
    view.syncGameOverWalk({ entityId: 1 }, house, 10, 300)
    view.syncGameOverWalk({ entityId: 1 }, house, 11, 300)
    assert.equal(removed, 1)
    assert.deepEqual(house.children.map((child: any) => child.name), ['ZombieShadow', 'zombie'])
    assert.deepEqual([view.node.parent, view.node.active, view.shadowNode.parent, view.shadowNode.active], [house, true, house, true])
})

test("the winner's blend into its walk goes on by the game over's ticks, its player standing still with the lawn", () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', {})
    const steps: unknown[] = []
    const player = {
        loadedId: 'pvz:walk', durationSeconds: 1, fps: 12, lastFrameTimeSeconds: 0.9, sampleTrack: () => ({ x: 0 }),
        advanceBlend(seconds: number) { steps.push(['blend', Math.round(seconds * 1000) / 1000]) },
        seek(seconds: number) { steps.push(['seek', Math.round(seconds * 1000) / 1000]) },
    }
    const node = () => ({ parent: null as unknown, active: true, setParent(to: unknown) { this.parent = to }, setPosition() {} })
    const view = Object.assign(Object.create(ZombieView.prototype), {
        node: node(), shadowNode: null, scale: 1, gameOverTicks: 0, layers: { player: () => player },
        presentation: { parts: { ground: '_ground' } }, playback: () => ({ fps: 12, timeSeconds: 0 }), placeShadow() {},
    })
    const parent = {}
    view.syncGameOverWalk({ entityId: 1 }, parent, 0, 300, 5)
    view.syncGameOverWalk({ entityId: 1 }, parent, 0, 300, 20)
    view.syncGameOverWalk({ entityId: 1 }, parent, 30, 300, 100)
    assert.deepEqual(steps, [['blend', 0.05], ['seek', 0.05], ['blend', 0.15], ['seek', 0.2], ['blend', 1.1], ['seek', 0.3]],
        'its approach and walk both take the blend on, before its pose is drawn where the walk is')
})

test("the winner's /hitboxes, /hp and /id go with its walk into the house, not where the server left it", () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', { '@/shared/content/teams': teamsModule, '@/shared/content/hitRects': hitRectsModule })
    // Its ground track goes 10 along a second of its 1 s walk, whose frames are spread over 0.9 s.
    const ground = (seconds: number) => seconds * 10
    const player = {
        loadedId: 'pvz:walk', durationSeconds: 1, fps: 12, lastFrameTimeSeconds: 0.9, sampleTrack: (_: string, seconds: number) => ({ x: ground(seconds) }),
        advanceBlend() {}, seek() {},
    }
    const context = { content: { definitions: { zombies: { 'test:zombie': {
        body: { x: 36, y: 0, width: 42, height: 115 }, attack: { x: 20, y: 0, width: 20, height: 115 },
    } } } } }
    const node = { parent: null as unknown, active: true, setParent(to: unknown) { this.parent = to }, setPosition() {} }
    const view = Object.assign(Object.create(ZombieView.prototype), {
        node, shadowNode: null, scale: 1, gameOverTicks: 0, layers: { player: () => player }, context,
        presentation: { parts: { ground: '_ground' } }, playback: () => ({ fps: 12, timeSeconds: 0 }), placeShadow() {},
    })
    const standing = Object.assign(Object.create(ZombieView.prototype), { context })
    // Where the server left it; the game over takes it to x 450 on the doorway's row, y 250, then half a second in.
    const left = { entityId: 1, typeId: 'test:zombie', x: 500, y: 200 }
    assert.deepEqual(view.hitRects(left), standing.hitRects(left))
    view.syncGameOverWalk({ ...left, x: 450 }, {}, 50, 250, 100)
    const walked = (ground(0.5 * 0.9) - ground(0)) / 0.9
    assert.deepEqual(view.hitRects(left), standing.hitRects({ ...left, x: 450 - walked, y: 250 }))
})

test("the level's award is collected by its own view: its sounds and feel, the starburst, its glow gone and its own effect behind it", async () => {
    class FakeNode {
        isValid = true
        active = true
        children: FakeNode[] = []
        components: any[] = []
        scale = { x: 1, y: 1 }
        constructor(readonly name = '', public parent?: FakeNode) { parent?.children.push(this) }
        setPosition() {}
        setScale(x: number, y: number) { this.scale = { x, y } }
        getComponent(type: any) { return this.components.find(component => component instanceof type) ?? null }
        getComponentsInChildren(type: any): any[] { return this.children.flatMap(child => [...child.components.filter(component => component instanceof type), ...child.getComponentsInChildren(type)]) }
        destroy() { this.isValid = false; this.parent!.children.splice(this.parent!.children.indexOf(this), 1) }
    }
    const spawned: { id: string, parent: FakeNode }[] = [], played: string[] = [], felt: string[] = []
    class ParticlePlayer {
        constructor(readonly id: string, readonly node: FakeNode) {}
        overrideScale() {}
        static spawn({ parent, id }: { parent: FakeNode, id: string }) {
            const node = new FakeNode(id, parent)
            node.components.push(new ParticlePlayer(id, node))
            spawned.push({ id, parent })
            return { node }
        }
    }
    const { AwardView } = loadClientModule('items/AwardView', {
        cc: { Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/view/uiNode': { uiNode: (options: any) => ({ node: options.node ?? new FakeNode(options.name, options.parent) }) },
        '@/client/particle/ParticlePlayer': { ParticlePlayer },
        '@/client/sound/SoundSystem': { SoundEffect: { SeedLift: 'seedlift', Drop: 'tap2' }, SoundSystem: {
            play(effect: string) { played.push(effect) },
            playSounds(sounds: { audio: string }[]) { for (const sound of sounds) played.push(sound.audio) },
        } },
        '@/client/content/ModResources': { modResources: { font: async () => ({}) } },
        '@/client/hud/SeedPacketRenderer': { SEED_PACKET_WIDTH: 50, SEED_PACKET_HEIGHT: 70, SeedPacketRenderer: { drawSeedPacket: ({ parent, name }: any) => new FakeNode(name, parent) } },
        '@/client/level/LevelGeometry': { levelAwardSize: () => ({ width: 50, height: 70 }) },
        '@/client/plants/definitions': { plantPacket: () => ({ plant: {} }) },
        '@/platform/Haptics': { Haptics: { play(style = 'light') { felt.push(style) } } },
    })
    const layer = new FakeNode('AwardLayer'), node = new FakeNode('Entity-5', layer)
    const stage: any = { level: { award: { id: 'test:seed', kind: 'seed' } }, levelEndTicks: () => -1,
        content: { presentation: { awards: { 'test:keys': { collectSounds: [{ audio: 'keys', foley: false }] } } } } }
    const view = new AwardView({ node, stage, content: { presentation: {}, definitions: { seeds: { 'test:seed': { sunCost: 50 } } } } })
    await view.initialize()
    stage.view = (entityId: number, type: any) => entityId === 5 && view instanceof type ? view : undefined
    const item = { entityId: 5, x: 100, y: 200, scale: 1, alpha: 255, landed: true, state: 'available' }
    view.sync(item)
    const back = node.children.find(child => child.name === AwardView.BACK)!
    assert.deepEqual(back.children.map(child => child.name), ['pvz:seedpacket'], 'a landed seed packet glows')
    AwardView.collected(stage, { eventId: 1, type: 'levelAwardCollected', data: { entityId: 5, awardId: 'test:seed', x: 100, y: 200 } }, {})
    assert.deepEqual([played, felt], [['seedlift', 'tap2'], ['medium']])
    assert.deepEqual(spawned.slice(1).map(({ id, parent }) => [id, parent.name]), [['pvz:starburst', 'AwardLayer'], ['pvz:award', AwardView.BACK]])
    assert.deepEqual(back.children.map(child => child.name), ['pvz:award'], 'the glow goes as it is collected')
    view.sync({ ...item, state: 'collecting' })
    assert.deepEqual(back.children.map(child => child.name), ['pvz:award'], 'and nothing else takes what is behind it away')
    // Grown, it is twice its size on the screen: on a lawn shown at 0.8, its node scaled by a Mod to 1.25 (its own size
    // on the screen), the 2x packet is drawn at its own size.
    Object.assign(stage, { levelEndTicks: () => 400, lawnScale: () => 0.8, uiOnLawn: () => ({ x: 400, y: 200 }) })
    node.setScale(1.25, 1.25)
    view.sync({ ...item, state: 'collecting' })
    const large = node.children.find(child => child.name === 'FinalSeedPacketLarge')!
    assert.ok(large.active && Math.abs(0.8 * node.scale.x * large.scale.x * 2 - 2) < 1e-9, 'twice its size on the screen')
    AwardView.collected(stage, { eventId: 2, type: 'levelAwardCollected', data: { entityId: 6, x: 0, y: 0 } }, {})
    assert.deepEqual(played, ['seedlift', 'tap2', 'seedlift', 'tap2'], 'heard even before its view is made')
    AwardView.collected(stage, { eventId: 3, type: 'levelAwardCollected', data: { entityId: 7, awardId: 'test:keys', x: 0, y: 0 } }, {})
    assert.deepEqual(played.slice(4), ['keys'], "an award with sounds of its own (the car keys' TAP2) is heard as those alone")
})

test('each flash event is heard once by its flash handler, before the frame is drawn', () => {
    const statics = new Proxy({}, { get: () => () => {} })
    const views = Object.fromEntries([['plants/PlantView', 'PlantView'], ['plants/ShooterView', 'ShooterView'], ['plants/ProducerView', 'ProducerView'],
        ['plants/SunShroomView', 'SunShroomView'], ['plants/FusePlantView', 'FusePlantView'], ['plants/PotatoMineView', 'PotatoMineView'],
        ['plants/ChomperView', 'ChomperView'], ['plants/JalapenoView', 'JalapenoView'], ['plants/SpikeweedView', 'SpikeweedView'], ['plants/SquashView', 'SquashView'], ['plants/TangleKelpView', 'TangleKelpView'], ['plants/GraveBusterView', 'GraveBusterView'], ['plants/BowlingNutView', 'BowlingNutView'],
        ['zombies/ZombieView', 'ZombieView'], ['zombies/DancerView', 'DancerView'], ['zombies/NewspaperView', 'NewspaperView'], ['zombies/PoleVaulterView', 'PoleVaulterView'],
        ['zombies/ZomboniView', 'ZomboniView'], ['zombies/BobsledView', 'BobsledView'], ['zombies/DolphinRiderView', 'DolphinRiderView'],
        ['projectiles/ProjectileView', 'ProjectileView'], ['projectiles/FirePeaView', 'FirePeaView'], ['mowers/MowerView', 'MowerView'],
        ['items/ItemView', 'ItemView'], ['items/AwardView', 'AwardView'], ['gridItems/RakeView', 'RakeView']].map(([path, name]) => [`@/client/${path}`, { [name]: statics }]))
    const { StageEventRegistry } = loadClientModule('level/StageEventRegistry', views)
    const { EntityFlashes } = clientStubs['./EntityFlashes'] as any
    const registry = new StageEventRegistry()
    for (const [type, handler] of [['zombieChewedPlant', 'plantHit'], ['plantHit', 'plantHit'], ['sunProduced', 'produced'], ['sunDrained', 'produced'],
        ['zombieHit', 'zombieHit'], ['zombieBurned', 'zombieBurned']]) {
        assert.deepEqual([...registry.of(type, 'before')], [EntityFlashes[handler]], type)
        assert.ok(!registry.of(type, 'after').includes(EntityFlashes[handler]), type)
    }
})

test('the grave rise effect faces the same way as the zombie it raises, under the stone of its grave', () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', {
        '@/client/sound/SoundSystem': { SoundSystem: { playSounds() {} } },
    })
    const particles: unknown[][] = []
    const stage = { graveRise: { particle: 'pvz:zombierise', sounds: [] }, particle: (...args: unknown[]) => particles.push(args),
        terrain: waterRows(), content: { presentation: presentationFixture } }
    const gridItems = [{ entityId: 5, typeId: 'pvz:grave', row: 2, column: 3, offsetX: 3 }]
    for (const team of [undefined, 'plants']) {
        ZombieView.rose(stage, { data: { entityId: 1, row: 2, column: 3 } },
            { zombies: [{ entityId: 1, typeId: 'pvz:normal', x: 200, y: 100, row: 2, team }], gridItems })
    }
    const order = renderOrderModule.renderOrder('particle', 2)
    // Where the original puts it, and turned round about the stone's middle, 64 right of the zombie by the grave's 3.
    assert.deepEqual(particles, [['pvz:zombierise', 260, 210, order, undefined, false], ['pvz:zombierise', 200 + 2 * 67 - 60, 210, order, undefined, true]])
})

test('a zombie with steps kicks up their effect under its feet as its walk comes to each mark, mirrored walking right', () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', { '@/shared/content/teams': teamsModule })
    const definitions = gameplayModule.parseGameplayDefinitions(readGameplaySource('definitions'))
    const particles: unknown[][] = []
    const view = Object.assign(Object.create(ZombieView.prototype), {
        context: { stage: { particle: (...args: unknown[]) => particles.push(args), zombieOrder: (row: number) => 100 + row } },
        presentation: presentationFixture.zombies['pvz:football'],
        animation: definitions.zombies['pvz:football'].animation,
    })
    const walk = (time: number, zombie: object = {}) =>
        view.step({ x: 300.7, y: 50.2, row: 2, state: 'walking', animations: { body: { clip: 'walk', time, rate: 20 } }, ...zombie })
    // Zombie::UpdateZombieWalking: 0.03 and 0.61 of the 30-frame walk, (81, 106) and (87, 110) from where the frame draws
    // it, not in whole pixels, at mRenderOrder - 1.
    walk(0); walk(1); walk(18); walk(19)
    walk(31, { team: 'plants' })
    walk(40, { state: 'eating' })
    walk(0, { animations: { body: { clip: 'eat', time: 0, rate: 36 } } }); walk(20, { animations: { body: { clip: 'eat', time: 20, rate: 36 } } })
    assert.deepEqual(particles, [
        ['pvz:dust_foot', 300.7 + 81, 50.2 + 106, 101, undefined, false],
        ['pvz:dust_foot', 300.7 + 87, 50.2 + 110, 101, undefined, false],
        ['pvz:dust_foot', 300.7 + (120 - 81), 50.2 + 106, 101, undefined, true],
    ], 'none while it eats, nor on another clip')
})

test('a mind-controlled zombie is drawn purple, between purple and blue while cold, and a burned one black without either', () => {
    const { ZombieView } = loadClientModule('zombies/ZombieView', {
        cc: { Color: { BLACK: 'black', WHITE: 'white' } }, '@/client/view/tints': loadClientModule('view/tints', {}),
    })
    const drawn: unknown[][] = []
    const player = { loadedId: 'test', setColorOverride(color: unknown) { drawn.push(['color', color]) }, setTint(tint: unknown) { drawn.push(['tint', tint]) } }
    const view = Object.assign(Object.create(ZombieView.prototype), { layers: { player: () => player }, color: 'normal' })
    for (const zombie of [{ chilled: true }, { chilled: true, mindControlled: true }, { frozen: true, mindControlled: true }, { mindControlled: true },
        { mindControlled: true }, { state: 'burned', mindControlled: true }, {}]) {
        view.applyColor({ state: 'walking', ...zombie })
    }
    assert.deepEqual(JSON.parse(JSON.stringify(drawn)), [
        ['color', 'white'], ['tint', { r: 75, g: 75, b: 255 }],
        ['color', 'white'], ['tint', { r: 102, g: 70, b: 224 }],
        ['color', 'white'], ['tint', { r: 128, g: 64, b: 192 }],
        ['color', 'black'], ['tint', null],
        ['color', 'white'], ['tint', null],
    ], 'both tints halfway while it is mind-controlled and cold (frozen is cold too), and nothing new while it stays so')
})

test("a shot leaves the muzzle effect of the plant that fired it just over the row's mowers, mirrored across its hitbox for the zombies' side", () => {
    const { ShooterView } = loadClientModule('plants/ShooterView', { '@/shared/content/teams': teamsModule, './PlantView': { PlantView: class {} } })
    const definitions = gameplayModule.parseGameplayDefinitions(readGameplaySource('definitions'))
    const particles: unknown[][] = []
    const stage = { content: { presentation: presentationFixture, definitions }, particle(...args: unknown[]) { particles.push(args) } }
    const shot = (data: object) => ShooterView.shot(stage, { type: 'projectileFired', data: { typeId: 'pvz:spore', x: 100, y: 120, row: 2, ...data } })
    shot({ plantTypeId: 'pvz:puffshroom' })
    shot({ plantTypeId: 'pvz:scaredyshroom', team: 'zombies' })
    shot({ plantTypeId: 'pvz:snowpea', typeId: 'pvz:snow_pea' })
    shot({ plantTypeId: 'pvz:peashooter', typeId: 'pvz:pea' })
    // Plant::Fire: aOriginX + 18 (+ 27, + 8), aOriginY + 13, at RENDER_LAYER_LAWN_MOWER and 1 in the row.
    const order = renderOrderModule.renderOrder('lawnMower', 2, 1)
    assert.deepEqual(JSON.parse(JSON.stringify(particles)), [
        ['pvz:puffshroommuzzle', 118, 133, order, null, false],
        // The spore's hitbox runs from 0 to 40: 27 in from one side is 13 in from the other.
        ['pvz:puffshroommuzzle', 113, 133, order, null, true],
        ['pvz:snowpeapuff', 108, 133, order, null, false],
    ], 'the peashooter has none')
})

test('a spore grows from 0.3 of its size to whole over its first 30 ticks, as Projectile::Draw draws a puff', () => {
    const { ProjectileView } = loadClientModule('projectiles/ProjectileView', {
        cc: { Sprite: { SizeMode: { RAW: 0 } } }, '@/client/level/LevelStage': loadClientModule('level/LevelStage', {}),
        '@/shared/content/teams': teamsModule,
    })
    const spore = presentationFixture.projectiles['pvz:spore']
    assert.deepEqual(spore.grow, { ticks: 30, from: 0.3 })
    assert.deepEqual([0, 1, 15, 30, 75].map(age => Math.round(ProjectileView.grown(spore, age) * 1000) / 1000), [0.3, 0.323, 0.65, 1, 1])
    assert.equal(ProjectileView.grown(spore, undefined), 1, 'without an age (a waiting mower) it is whole')
    assert.equal(ProjectileView.grown(presentationFixture.projectiles['pvz:pea'], 1), 1, 'a pea does not grow')
})

test("Differs from the original, whose leader draws it as it crashes: a bobsled's wreck is a particle of its own, from where the sled was, at the leader's order, turned with it; none of the team draws the sled then", () => {
    const { BobsledView } = loadClientModule('zombies/BobsledView', { './ZombieView': loadClientModule('zombies/ZombieView', {}),
        '@/shared/content/teams': teamsModule, '@/shared/content/zombieStates': zombieStatesModule })
    const spawned: unknown[][] = []
    const stage = { content: { presentation: presentationFixture }, zombieOrder: (row: number, typeId: string, drawn?: number) => typeId === 'pvz:bobsled' ? row * 10 + (drawn ?? 5) : NaN,
        particle: (...args: unknown[]) => spawned.push(args) }
    const leader = { entityId: 1, typeId: 'pvz:bobsled', x: 400, y: 200, row: 2, team: 'zombies' }
    for (const zombie of [leader, { ...leader, team: 'plants' }, { ...leader, sunk: 40 }, { ...leader, entityId: 2 }]) {
        BobsledView.crashed(stage, { type: 'bobsledCrashed', data: { entityId: 1 } }, { zombies: [zombie] })
    }
    // Its middle 82 right of and 72 below where the leader stands: the sled's (-76, 15), half its wreck's 316 by 104, 5 down;
    // at the leader's order (sled.renderOffsets[0]), over it as its particle.
    assert.deepEqual(spawned, [
        ['pvz:bobsledwreck', 482, 272, 19, undefined, false],
        ['pvz:bobsledwreck', 400 + teamsModule.ZOMBIE_WIDTH - 82, 272, 19, undefined, true],
        ['pvz:bobsledwreck', 482, 312, 19, undefined, false],
    ], 'none for one that is not there')
    const view = Object.create(BobsledView.prototype)
    const drawn = [0, 1, 2, 3].flatMap(place => ['walking', 'burned'].map(state => view.sledDraw({ state }, { place, phase: 'crash' })))
    assert.deepEqual(drawn.map(({ back, front }: { back?: string, front?: string }) => [back, front]), Array(8).fill([undefined, undefined]))
    // ZombieInitialize's mRenderOrder, 3, 1, 2 and 0 against a zombie's 4: each keeps its own once the team has let it go.
    view.presentation = presentationFixture.zombies['pvz:bobsled']
    for (const own of [{ phase: 'push' }, {}]) {
        assert.deepEqual([0, 1, 2, 3].map(place => view.drawnOffset({ typeId: 'pvz:bobsled', own: { place, ...own } })), [-1, -3, -2, -4])
    }
})

test("the zombies that do something of their own add it to the zombie's view: a dancer's facing and rise, a pole vaulter's landing, a newspaper zombie's rage", async () => {
    const base = loadClientModule('zombies/ZombieView', {})
    const { DancerView } = loadClientModule('zombies/DancerView', { './ZombieView': base, '@/shared/content/zombieStates': zombieStatesModule })
    const { PoleVaulterView } = loadClientModule('zombies/PoleVaulterView', { './ZombieView': base })
    const { NewspaperView } = loadClientModule('zombies/NewspaperView', { './ZombieView': base })
    const graves = { zombie: { depth: 1 } }, rise = { depth: 2 }
    const context = { content: { presentation: { graves } } }
    const dancer = Object.assign(Object.create(DancerView.prototype), { context, presentation: { dance: { rise } } })
    const plain = Object.assign(Object.create(base.ZombieView.prototype), { context })
    const moonwalking = { state: 'walking', own: { phase: 'moonwalk' }, animations: { body: { clip: 'moonwalk' } } }
    assert.deepEqual([dancer.turnedRound(moonwalking), dancer.turnedRound({ ...moonwalking, team: 'plants' }), dancer.turnedRound({ ...moonwalking, state: 'eating' }),
        plain.turnedRound(moonwalking), plain.turnedRound({ team: 'plants' })], [true, false, false, false, true], 'it moonwalks in the other way round from its side, not as it eats')
    assert.equal(dancer.turnedRound({ ...moonwalking, animations: { body: { clip: 'walk' } } }), false,
        'having stopped eating in its moonwalk, it walks on facing the way it goes')
    assert.deepEqual([dancer.rise({ own: { phase: 'rise' } }), dancer.rise({ own: { phase: 'walk' } }), plain.rise({ own: { phase: 'rise' } })], [rise, graves.zombie, graves.zombie])
    assert.throws(() => dancer.turnedRound({ typeId: 'pvz:dancer', own: { phase: 'tango' } }), /pvz:dancer\.own\.phase/, 'its view reads its own as its kind has it')
    const danced = (from: string, to: string, won = false, state = 'walking') => {
        Object.assign(dancer, { bodyClip: from, won })
        return dancer.bodyBlend({ state, animations: { body: { clip: to } } })
    }
    assert.deepEqual([danced('walk', 'raise'), danced('raise', 'walk'), danced('point', 'walk'), danced('walk', 'eat'), danced('eat', 'raise'),
        danced('raise', 'walk', true), danced('walk', 'mowered', false, 'mowered')], [0.1, 0.1, 0.2, 0.2, 0.2, 0, 0],
        'from beat to beat over 10 ticks, into its other clips over 20; into the house and mowed at once')

    const vaulter = Object.create(PoleVaulterView.prototype)
    const blend = (from: string, zombie: object, won = false) => { Object.assign(vaulter, { bodyClip: from, won }); return vaulter.bodyBlend({ state: 'walking', ...zombie }) }
    assert.deepEqual([blend('jump', { own: { hasPole: false } }), blend('run', { own: { hasPole: false } }, true), blend('jump', { own: { hasPole: false }, state: 'airborne' }),
        blend('walk', {}), blend('walk', { state: 'mowered' })], [0, 0, 0.2, 0.2, 0],
        "StartWalkAnim(0) as it lands and as it walks into the house (WalkIntoHouse); a mowed one is its driver at once")
    vaulter.bodyClip = 'jump'
    assert.deepEqual([vaulter.mowedOnWalk({ own: { hasPole: false } }), vaulter.mowedOnWalk({ own: { hasPole: true } }), plain.mowedOnWalk({})], [true, false, false])

    const clips = { walk: { id: 'walk' }, walk2: { id: 'walk2' }, eat: { id: 'eat' }, enragedWalk: { id: 'enragedWalk' }, enragedEat: { id: 'enragedEat' }, gasp: { id: 'gasp' } }
    const newspaper = Object.assign(Object.create(NewspaperView.prototype), {
        context: { content: { animations: { resolve: () => clips } } }, presentation: { enragedHead: { track: 'head', sprite: 'mad' } }, sprites: { mad: 'madhead' },
    })
    const shown = (enraged: boolean) => { newspaper.latestZombie = enraged ? { own: { enraged: true } } : {}; return ['walk', 'walk2', 'eat', 'gasp'].map(name => newspaper.clip(name).id) }
    assert.deepEqual([shown(false), shown(true)], [['walk', 'walk2', 'eat', 'gasp'], ['enragedWalk', 'enragedWalk', 'enragedEat', 'gasp']])
    const heads: unknown[] = [], player = { setTrackSpriteOverride: (track: string, sprite: unknown) => heads.push([track, sprite]) }
    for (const [enraged, clip] of [[false, 'walk'], [true, 'gasp'], [true, 'enragedWalk']] as const) newspaper.putOnParts({ ...enraged ? { own: { enraged } } : {}, animations: { body: { clip } } }, player)
    assert.deepEqual(heads, [['head', null], ['head', null], ['head', 'madhead']], 'its enraged head once it has gasped')

    // The sprites of every zombie load once, by the base view, not again by each kind.
    await assert.rejects(() => base.ZombieView.preload({}))
    assert.equal(await DancerView.preload({}), undefined)
})

test("each of the base's zombies is drawn by a view the registry has", () => {
    const view = (name: string) => ({ [name]: class {} })
    const { ZombieViewRegistry } = loadClientModule('zombies/ZombieViewRegistry', {
        '@/client/content/EntityViewRegistry': { EntityViewRegistry }, './ZombieView': view('ZombieView'), './DancerView': view('DancerView'),
        './NewspaperView': view('NewspaperView'), './PoleVaulterView': view('PoleVaulterView'),
    })
    const registry = new ZombieViewRegistry()
    const zombies = JSON.parse(readFileSync('mods/pvz-base/presentation/definitions/zombies.json', 'utf8')) as Record<string, { view?: string }>
    for (const [id, zombie] of Object.entries(zombies)) assert.ok(registry.has(zombie.view ?? 'zombie'), id)
    assert.deepEqual(['pvz:pole_vaulter', 'pvz:newspaper', 'pvz:dancer', 'pvz:backup_dancer'].map(id => zombies[id].view), ['polevaulter', 'newspaper', 'dancer', 'dancer'])
})

test('the flag zombie shows the arm that holds its flag while it carries it, and its free arm once it has let it go', () => {
    const base = loadClientModule('zombies/ZombieView', {})
    const { FlagZombieView } = loadClientModule('zombies/FlagZombieView', { './ZombieView': base })
    const flagArm = { holding: ['Zombie_flaghand'], free: ['anim_innerarm1'], front: 'Zombie_innerarm_screendoor' }
    const view = Object.assign(Object.create(FlagZombieView.prototype), { presentation: { parts: { flagArm } } })
    const plain = Object.create(base.ZombieView.prototype)
    const walk = { body: { clip: 'walk', time: 0, rate: 12 } }, shown = (value: unknown) => JSON.parse(JSON.stringify(value))
    assert.deepEqual(shown(view.ownParts({ animations: { ...walk, flag: { clip: 'flag', time: 0, rate: 15 } } })), [[flagArm.free, false], [flagArm.holding, true]])
    assert.deepEqual(shown(view.ownParts({ animations: walk })), [[flagArm.free, true], [flagArm.holding, false]], 'Zombie::DropFlag')
    assert.deepEqual(shown(plain.ownParts({ animations: walk })), [])
})

test("the ice's sparkle (Board::UpdateIce): at its end, turned round with the plants' side's ice, its alpha a tenth of the ticks the ice has left", async () => {
    class Color { constructor(public r: number, public g: number, public b: number, public a: number) {} }
    const node = () => ({ isValid: true, active: true, setScale() {}, setPosition() {}, destroy() { this.isValid = false } })
    const { BoardIceTrails } = loadClientModule('level/BoardIceTrails', {
        cc: { Color, Mask: { Type: { GRAPHICS_RECT: 0 } }, Sprite: { SizeMode: { RAW: 0 } } },
        '@/client/content/ModResources': { modResources: { sprite: async () => ({ originalSize: { width: 100, height: 50 } }) } },
        '@/client/view/uiNode': { uiNode: () => ({ node: node(), transform: { contentSize: { height: 50 }, setContentSize() {} }, opacity: { opacity: 255 } }) },
        './LevelStage': { boardToLayer: (x: number, y: number) => ({ x, y }) },
    })
    const definitions = gameplayModule.parseGameplayDefinitions(readGameplaySource('definitions')), board = definitions.boards['pvz:frontyard']
    const sparkles: any[] = []
    const stage = { layer: node(), content: { definitions }, level: { board: 'pvz:frontyard' }, terrain: waterRows(), addScenery() {},
        spawnParticle: (_order: number, args: object) => {
            const sparkle = { ...args, isValid: true, alpha: [] as number[], node: { setPosition() {} }, overrideColor(color: Color) { this.alpha.push(color.a) }, stop() {} }
            sparkles.push(sparkle)
            return sparkle
        } }
    const trails = new BoardIceTrails(stage)
    const sync = (ticks: number) => trails.sync([{ row: 1, team: 'zombies', edge: 300, ticks }, { row: 3, team: 'plants', edge: 300, ticks }])
    sync(3000)
    await trails.loading
    for (const ticks of [3000, 2550, 1000, 5]) sync(ticks)
    assert.deepEqual(sparkles.map(({ id, x, mirrored }) => [id, x, mirrored]),
        [['pvz:icesparkle', 300, false], ['pvz:icesparkle', gameplayModule.sideX(board, 300, 'plants'), true]])
    // Tinted again only as its alpha changes.
    assert.deepEqual(sparkles.map(({ alpha }) => alpha), Array(2).fill([255, 100, 0]))
})

test('a snorkel zombie leaping out of the water takes its walk at once (StartWalkAnim(0)); its other clips blend as any zombie\'s', () => {
    const base = { ZombieView: class { protected bodyBlend(): number { return 0.2 } } }
    const { SnorkelView } = loadClientModule('zombies/SnorkelView', { './ZombieView': base })
    const blend = (from: string, phase: string) => Object.assign(Object.create(SnorkelView.prototype), { bodyClip: from }).bodyBlend({ state: 'walking', own: { phase } })
    assert.deepEqual([blend('under', 'land'), blend('dive', 'swimming'), blend('under', 'up'), blend('walk', 'land')], [0, 0.2, 0.2, 0.2])
})
