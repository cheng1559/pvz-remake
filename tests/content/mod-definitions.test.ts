import { exampleClient } from './example-client'
import { parseParticle } from '@/shared/content/particle'
import { parseReanim } from '@/shared/content/reanim'
import { readBaseContent, readPresentationSource } from '../../tools/mod/content'
import { readModContent } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import * as fflate from 'fflate'
import { loadScript } from '../loadScript'
import { ModAssets } from '@/shared/mod/ModAssets'
import { ModHost } from '@/shared/mod/ModHost'
import { EntityViewRegistry } from '@/client/content/EntityViewRegistry'
import { World } from '@/server/state/World'
import { DefinitionSources } from '@/shared/content/DefinitionRegistry'
import { createServerModHost } from '@/server/session/createModHost'
import * as modApi from '@/shared/mod'
import { buildGameplayContent, buildPresentationDefinitions } from '@/shared/content/DefinitionRegistry'
import { parsePresentationDefinitions } from '@/shared/content/presentation'
import { ClientAnimationRegistry } from '@/client/content/ClientAnimationRegistry'
import { assertPresented } from '@/client/content/assertPresented'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import { GameplayRegistry } from '@/server/registry/GameplayRegistry'
import { runCommand } from '../server/run-command'
import { parseModContent, contentJson } from '@/shared/mod/content'
import { debugSuccess, getDebugCliCompletions, parseDebugCliCommand, type DebugCliCommand } from '@/shared/debug/DebugCli'
import { executor } from '@/server/debug/debugCommands'
import { startFromSave } from '../server/start-from-save'

const base = () => readBaseContent().gameplay
const gameplay = () => ({ ownerId: 'example', data: readModContent('mods/example/content.json').gameplay })
const presentation = () => ({ ownerId: 'example', data: readModContent('mods/example/content.json').presentation })
const build = (sources = [gameplay()]) => {
    return buildGameplayContent(base(), sources)
}

function installed(id: string, server: any, client?: any) {
    const manifest = modApi.parseModManifest({ schemaVersion: 1, apiVersion: 1, id, version: '1.0.0', contentHash: id,
        gameplay: { nodeModule: 'node.js', cocosModule: 'server.js' }, ...(client ? { client: { module: 'client.js' } } : {}) })
    return { manifest, content: { resources: {} }, files: { 'sprite.png': new Uint8Array([0]) }, modules: { 'server.js': server, 'client.js': client } }
}

test('Mod JSON decodes UTF-8 without package imports and uses the native single-argument decoder contract', () => {
    let decodes = 0
    class NativeDecoder {
        constructor(readonly encoding: string) { assert.equal(encoding, 'utf-8') }
        decode(...args: Uint8Array[]) {
            assert.equal(args.length, 1)
            assert.ok(args[0] instanceof Uint8Array)
            decodes++
            return new TextDecoder(this.encoding).decode(args[0])
        }
    }
    const exports = loadScript('assets/scripts/shared/mod/ModAssets.ts',
        (id: string) => assert.fail(`ModAssets must not import a runtime package: ${id}`), { TextDecoder: NativeDecoder })
    const expected = { name: '玉米投手', description: 'Butter 🧈', damage: 20 }
    const files = { 'assets/test.json': new TextEncoder().encode(JSON.stringify(expected)) }
    const assets = new exports.ModAssets(installed('utf8', () => {}).manifest, files)
    assert.deepEqual(JSON.parse(JSON.stringify(assets.json('assets/test.json'))), expected)
    assert.equal(decodes, 1)
})

test('Release preloading loads every running pack\'s resources, then has each animation ready to play', async () => {
    const steps: string[] = [], progress: number[] = []
    const modules: Record<string, unknown> = {
        './ModResources': { modResources: {
            async preload(report: (progress: number) => void) { steps.push('resources'); report(1) },
            async ids(kind: string) { return kind === 'reanim' ? ['pvz:sunflower', 'example:solar'] : [] },
        } },
        '@/client/reanim/ReanimAssets': { async prepareReanims(ids: string[]) { steps.push(...ids) } },
        '@/client/sound/SoundSystem': { SoundSystem: { async preloadAll() { steps.push('sounds') } } },
        '@/client/particle/ParticleAssets': { ParticleAssets: { async preloadAll() { steps.push('particles') } } },
        './preloadTasks': { async preloadTasks(tasks: (() => Promise<unknown>)[], report: (progress: number) => void = () => {}) {
            for (const [index, task] of tasks.entries()) { await task(); report((index + 1) / tasks.length) }
        } },
    }
    const exports = loadScript('assets/scripts/client/content/PreloadAssets.ts', (id: string) => modules[id] ?? {})
    await exports.preloadAssets((value: number) => progress.push(value))
    assert.deepEqual(steps, ['resources', 'pvz:sunflower', 'example:solar', 'sounds', 'particles'],
        'the archives\' resources are loaded before the animations are made ready from them')
    assert.ok(progress.every((value, index) => index === 0 || value >= progress[index - 1]))
    assert.equal(progress.at(-1), 1)
})

/** Exercise the real app loader without requiring the Cocos engine in Node. */
function modLoader(installed: any[], ready = async () => installed, clientModules: Record<string, unknown> = {}) {
    const hosts: ModHost[] = []
    const keep = (host: ModHost) => { hosts.push(host); return host }
    const gameplay = base()
    const presentation = parsePresentationDefinitions(readPresentationSource())
    // Each registry draws a type by its table's `view`, or its own kind without one, for the entity in its context, as the client's do.
    class Views extends EntityViewRegistry<any, any> {
        constructor(table: string, own: string | undefined, entity: string) {
            super((presentation: any, typeId) => presentation[table][typeId] && (presentation[table][typeId].view ?? own), context => context[entity].typeId)
            const views = [...Object.values(presentation.plants).map((entry: any) => entry.view ?? 'plant'), ...Object.values(presentation.zombies).map((entry: any) => entry.view ?? 'zombie'),
                ...Object.values(presentation.projectiles).map((entry: any) => entry.view ?? 'projectile'), ...Object.values(presentation.gridItems).map((entry: any) => entry.view),
                ...Object.values(presentation.items).map((entry: any) => entry.view ?? 'item'), 'award']
            for (const kind of new Set(views)) this.register(kind, () => ({}))
        }
    }
    class ClientViews {
        plants = new Views('plants', 'plant', 'plant'); zombies = new Views('zombies', 'zombie', 'zombie')
        projectiles = new Views('projectiles', 'projectile', 'projectile'); gridItems = new Views('gridItems', undefined, 'item'); items = new Views('items', 'item', 'item')
        events = { register() {}, checkpoint: () => () => {}, freeze() {} }
        checkpoint() {
            const undo = [this.plants, this.zombies, this.projectiles, this.gridItems, this.items, this.events].map(registry => registry.checkpoint())
            return () => { for (const step of undo.reverse()) step() }
        }
        freeze() { for (const registry of [this.plants, this.zombies, this.projectiles, this.gridItems, this.items, this.events]) registry.freeze() }
    }
    const failures = new Map<string, string>(), errors: unknown[][] = []
    const modules: Record<string, unknown> = {
        cc: { JsonAsset: class {} },
        '@/client/content/ModResources': { modResources: {
            async baseContent() { return { content: { gameplay: 'gameplay.json' }, files: {
                'gameplay.json': new TextEncoder().encode(JSON.stringify(gameplay)),
            } } },
        } },
        '@/client/content/ClientAnimationRegistry': { ClientAnimationRegistry },
        '@/client/content/assertPresented': { assertPresented },
        '@/shared/mod/content': { contentJson },
        // The base's own tables: validating it must not load the Mods it is validating them against.
        '@/client/content/loadPresentationDefinitions': { basePresentationJson: () => readPresentationSource() },
        '@/shared/content/DefinitionRegistry': { DefinitionSources, buildGameplayContent, buildPresentationDefinitions },
        '@/shared/mod/ModAssets': { ModAssets },
        '@/server/registry/GameplayRegistry': { GameplayRegistry },
        '@/server/session/createModHost': { createServerModHost: (...args: Parameters<typeof createServerModHost>) => keep(createServerModHost(...args)) },
        '@/client/content/ClientViews': { ClientViews },
        '@/client/content/createModHost': {
            ClientModAssets: class extends ModAssets { async sprite(path: string) {
                const png = this.bytes(path)
                assert.deepEqual(Array.from(png.slice(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10])
                return { source: path }
            } },
            createClientModHost: (owner: string, sources: DefinitionSources, views: Record<string, Views>) =>
                keep(new ModHost(owner, { ...clientModules, 'content/definitions': sources, 'client/views': views })),
        },
        '@/client/content/ModManager': { modManager: { ready, failures } },
        '@/client/content/ModRuntime': {
            async mountMod() {},
            async importModModule(owner: string, path: string) {
                const mod = installed.find(mod => mod.manifest.id === owner)
                if (mod.modules) {
                    const entry = mod.modules[path]
                    if (entry instanceof Error) throw entry
                    return { register: entry }
                }
                const cache = new Map<string, Record<string, unknown>>()
                const load = (file: string): Record<string, unknown> => {
                    const cached = cache.get(file)
                    if (cached) return cached
                    const exports: Record<string, unknown> = {}
                    cache.set(file, exports)
                    // Execute the same local SystemJS dependency graph emitted for Cocos.
                    new Function('System', fflate.strFromU8(mod.files[file]))({
                        register(dependencies: string[], declare: Function) {
                            const module = declare((key: string, value: unknown) => { exports[key] = value })
                            dependencies.forEach((dependency, index) => {
                                assert.ok(dependency.startsWith('./'), 'the example must stay self-contained')
                                module.setters[index](load(posix.join(posix.dirname(file), dependency)))
                            })
                            module.execute()
                        },
                    })
                    return exports
                }
                return load(path)
            },
        },
    }
    const loader = loadScript('assets/scripts/app/ModLoader.ts', (id: string) => modules[id] ?? {},
        { console: { info() {}, error: (...args: unknown[]) => errors.push(args) } })
    return { load: loader.loadInstalledMods, failures, errors, dispose: () => { for (const host of hosts.reverse()) host.dispose() } }
}

test('a failed Mod rolls back both entries and patches while the other Mods keep loading', async () => {
    const target = { value: () => 1 }, registrations: string[] = []
    let disposeHealthy!: () => void
    const first = installed('first', ({ host, assets }: any) => {
        registrations.push(assets.id)
        host.get('content/definitions').register(assets.id, { plants: {} })
        disposeHealthy = host.around(target, 'value', (next: any) => next() + 1)
    })
    const old = installed('legacy', (api: any) => api.registerDefinitions('assets/gameplay.json'))
    const broken = installed('broken', ({ host, assets }: any) => {
        const { specs } = host.get('shared/debug/DebugCli')
        host.around(specs, 'list', (next: any) => [...next(), { name: 'broken:leaked', parameters: [], minimum: 0 }])
        const { executor } = host.get('server/debug/debugCommands')
        host.around(executor, 'execute', (next: any, session: unknown, command: DebugCliCommand) =>
            command.name === 'broken:leaked' ? debugSuccess('Leaked command') : next(session, command))
        host.get('content/definitions').register(assets.id, { plants: { 'broken:leaked': {} } })
        const registry = host.get('gameplay/registry')
        registry.plants.register(assets.id, 'broken:leaked', host.get('server/plants/Plant').Plant)
        registry.zombies.register(assets.id, 'broken:leaked', host.get('server/zombies/Zombie').Zombie)
        registry.extensions.register('broken:leaked-state')
        host.around(target, 'value', (next: any) => next() + 100)
    }, async ({ host, assets }: any) => {
        host.get('content/definitions').register(assets.id, { plants: { 'broken:leaked': {} } })
        const views = host.get('client/views')
        for (const registry of [views.plants, views.zombies]) {
            registry.register('broken:leaked', () => ({}))
            registry.freeze()
        }
        host.around(target, 'value', (next: any) => next() * 10)
        // Its server patches are live until it fails.
        live = [parseDebugCliCommand('/broken:leaked'), executor.execute(undefined as never, { name: 'broken:leaked', args: [] })]
        await Promise.reject(new Error('client initialization failed'))
    })
    const last = installed('last', ({ assets }: any) => { registrations.push(assets.id) })
    const execute = executor.execute
    let live: unknown[] = []
    const loader = modLoader([first, old, broken, last])
    try {
        const result = await loader.load()
        assert.equal(await loader.load(), result, 'a caught error must not leave a rejected startup promise or repeat registrations')
        assert.deepEqual(registrations, ['first', 'last'])
        assert.deepEqual(Array.from(result.manifests, (mod: any) => mod.id), ['first', 'last'])
        assert.equal(target.value(), 2, 'only the healthy Mod patch remains')
        assert.deepEqual(live, [{ name: 'broken:leaked', args: [] }, debugSuccess('Leaked command')])
        assert.deepEqual(getDebugCliCompletions('/broken:leaked', undefined, true), [])
        assert.equal((parseDebugCliCommand('/broken:leaked') as { failure: string }).failure, 'syntax')
        assert.equal(executor.execute, execute, 'the game command executor is unwrapped')
        assert.equal(result.gameplayDefinitions.length, 1)
        assert.equal(result.presentationDefinitions.length, 0)
        assert.deepEqual(result.gameplay.extensions.snapshot(new World()), {})
        for (const kinds of [result.gameplay.plants, result.gameplay.zombies]) assert.equal(kinds.has('broken:leaked'), false)
        for (const views of [result.views.plants, result.views.zombies]) {
            assert.equal(views.has('broken:leaked'), false)
            views.register('test:after', () => ({}))
        }
        const content = buildGameplayContent(base(), result.gameplayDefinitions)
        result.gameplay.freeze(content.definitions, content.levels)
        assert.match(loader.failures.get('legacy')!, /registerDefinitions is not a function/)
        assert.match(loader.failures.get('broken')!, /client.js.*client initialization failed/)
        assert.equal(loader.errors.length, 2)
    } finally { disposeHealthy?.() }
})

test('import failures and enabled-list errors leave a usable base-game Mod state', async () => {
    const bad = installed('bad-import', new Error('Module file is corrupt'))
    for (const loader of [modLoader([bad]), modLoader([], async () => { throw new Error('Cannot read Mod archive') })]) {
        const result = await loader.load()
        assert.equal(result.manifests.length, 0)
        assert.equal(result.gameplayDefinitions.length, 0)
        assert.equal(result.presentationDefinitions.length, 0)
        assert.equal(loader.errors.length, 1)
    }
})

test('invalid registered gameplay and presentation are rejected before UI startup, without rejecting other Mods', async () => {
    const badGameplay = installed('bad-config', ({ host, assets }: any) => {
        host.get('content/definitions').register(assets.id, { plants: { 'bad-config:invalid': { maxHealth: -1 } } })
    })
    const badPresentation = installed('bad-view', () => {}, ({ host, assets }: any) => {
        host.get('content/definitions').register(assets.id, { plants: { 'bad-view:invalid': { visual: {} } } })
    })
    const good = installed('good', () => {})
    const loader = modLoader([badGameplay, badPresentation, good])
    const result = await loader.load()
    assert.deepEqual(Array.from(result.manifests, (mod: any) => mod.id), ['good'])
    assert.equal(result.gameplayDefinitions.length, 0)
    assert.equal(result.presentationDefinitions.length, 0)
    assert.match(loader.failures.get('bad-config')!, /definitions:/)
    assert.match(loader.failures.get('bad-view')!, /definitions:/)
})

test('definition registries reject collisions, unknown IDs of other namespaces and unresolved references', () => {
    assert.throws(() => build([gameplay(), gameplay()]), /duplicate registration/)
    // Under another Mod's ID, its entries change what is there, and nothing is there.
    assert.throws(() => build([{ ...gameplay(), ownerId: 'other' }]), /changes unknown \w+ entry: example:/)
    const missing = gameplay()
    missing.data.plants['example:rapid_pea'].shooter.projectile = 'example:missing'
    assert.throws(() => build([missing]), /unknown ID/)

    const source = readPresentationSource()
    const before = JSON.stringify(source)
    const installed = buildPresentationDefinitions(source, [presentation()])
    assert.equal(JSON.stringify(source), before, 'registration cannot change the base asset')
    assert.ok(Object.isFrozen(installed.plants['example:rapid_pea']))
    const invalid = presentation()
    delete invalid.data.plants['example:rapid_pea'].clips.blink
    // What draws a plant has the pictures of every clip its animation plays.
    const any = { draws: () => true }, views = { plants: any, zombies: any, projectiles: any, gridItems: any, items: any }
    assert.doesNotThrow(() => assertPresented(build(), installed, views))
    assert.throws(() => assertPresented(build(), buildPresentationDefinitions(source, [invalid]), views), /missing blink animation/)
    // A packet's picture is on clips and layers of its animation.
    for (const layers of [{ body: 'none' }, { none: 'body' }]) {
        const pictured = presentation()
        pictured.data.plants['example:rapid_pea'].packet = { layers }
        assert.throws(() => assertPresented(build(), buildPresentationDefinitions(source, [pictured]), views), /pictured on a layer or clip its animation does not have/)
    }
    // A frozen one is drawn without its block of ice where it says `false`.
    for (const iceTrap of [false, { x: 1, y: 2 }, true]) {
        const frozen = presentation()
        frozen.data.plants['example:rapid_pea'].iceTrap = iceTrap
        if (iceTrap === true) assert.throws(() => buildPresentationDefinitions(source, [frozen]), /iceTrap/)
        else assert.deepEqual(buildPresentationDefinitions(source, [frozen]).plants['example:rapid_pea'].iceTrap, iceTrap)
    }
})

test('a Mod adds and changes item, award and rule presentations, and one missing fails at load', () => {
    const source = readPresentationSource()
    const any = { draws: () => true }, views = { plants: any, zombies: any, projectiles: any, gridItems: any, items: any }
    const sun = source.items['pvz:sun'], almanac = source.awards['pvz:almanac'], whack = source.rules['whack-a-zombie']
    // Like every other table: new IDs in the Mod's own namespace, and changes to anyone's under their IDs.
    const plain = buildPresentationDefinitions(source, [presentation()])
    const added = buildPresentationDefinitions(source, [{ ownerId: 'example', data: { ...presentation().data,
        items: { 'example:moon': sun, 'pvz:sun': { clips: { idle: { x: 1, y: 2 } } } },
        awards: { 'example:key': almanac, 'pvz:almanac': { x: 7 } },
        rules: { 'example:rule': whack, 'whack-a-zombie': { seedBankSlide: 3 } },
    } }])
    assert.deepEqual([added.items['example:moon'], added.awards!['example:key'], added.rules!['example:rule']], [sun, almanac, whack])
    assert.deepEqual([[added.items['pvz:sun'].clips!.idle.x, added.items['pvz:sun'].clips!.idle.y], added.awards!['pvz:almanac'].x, added.rules!['whack-a-zombie'].seedBankSlide], [[1, 2], 7, 3])
    for (const kind of ['items', 'awards', 'rules']) {
        assert.throws(() => buildPresentationDefinitions(source, [{ ownerId: 'other', data: { [kind]: { 'pvz:extra': {} } } }]), new RegExp(`changes unknown ${kind} entry: pvz:extra`))
    }

    // A gameplay item or a level award the presentation has nothing for fails as content is put together.
    const content = build()
    const item = { ...content, definitions: { ...content.definitions, items: { ...content.definitions.items, 'example:moon': content.definitions.items['pvz:sun'] } } }
    assert.throws(() => assertPresented(item, plain, views), /Item presentation is not installed: example:moon/)
    assert.doesNotThrow(() => assertPresented(item, added, views))
    const level = content.levels.levels['pvz:adventure-1-4'], award = { ...level.award, id: 'example:key' } as typeof level.award
    const awarded = { ...content, levels: { ...content.levels, levels: { ...content.levels.levels, 'example:level': { ...level, award } } } }
    assert.throws(() => assertPresented(awarded, plain, views), /Award presentation is not installed: example:key/)
    assert.doesNotThrow(() => assertPresented(awarded, added, views))
    const note = { ...content.levels.levels['pvz:adventure-1-9'].award, id: 'example:key' } as typeof level.award
    const noted = { ...content, levels: { ...content.levels, levels: { ...content.levels.levels, 'example:level': { ...level, award: note } } } }
    assert.throws(() => assertPresented(noted, added, views), /Award presentation is not installed: example:key/, 'a note needs its pages')
})

test('what a Mod writes under another namespace\'s ID is a JSON merge patch, applied after every registration, a later Mod\'s value winning, and checked', () => {
    const basePlants = base().plants
    // An object is changed field by field and keeps its other fields, in the settings, a table's entry and a level alike;
    // a list is replaced whole.
    const result = build([gameplay(), { ownerId: 'first', data: {
        settings: { economy: { maxSun: 20000 } }, seeds: { 'pvz:peashooter': { sunCost: 75 } }, plants: { 'pvz:peashooter': { maxHealth: 999 } },
        levels: { 'pvz:adventure-1-1': { seedPackets: ['pvz:sunflower'] } },
    } }])
    const { definitions } = result
    assert.deepEqual(definitions.economy, { maxSun: 20000, maxMoney: 99999 })
    assert.deepEqual([definitions.seeds['pvz:peashooter'].sunCost, definitions.seeds['pvz:peashooter'].cooldownTicks], [75, 750])
    assert.equal(definitions.plants['pvz:peashooter'].maxHealth, 999)
    assert.deepEqual(result.levels.levels['pvz:adventure-1-1'].seedPackets, ['pvz:sunflower'], 'after the example Mod\'s own change to it')
    assert.equal(base().plants['pvz:peashooter'].maxHealth, basePlants['pvz:peashooter'].maxHealth, 'the base asset is unchanged')
    // Mods are taken in load order: one changes the IDs of the Mods before it, not of those after it.
    const change = { ownerId: 'other', data: { plants: { 'example:rapid_pea': { maxHealth: 7 } } } }
    assert.equal(build([gameplay(), change]).definitions.plants['example:rapid_pea'].maxHealth, 7)
    assert.throws(() => build([change, gameplay()]), /changes unknown plants entry: example:rapid_pea/)
    // In load order, the later Mod's value of a field wins, and a null removes its field.
    const source = readPresentationSource()
    const installed = buildPresentationDefinitions(source, [
        { ownerId: 'first', data: { conveyor: { x: 1, clipX: 5 }, plants: { 'pvz:explodenut': { visual: { tint: null } } } } },
        { ownerId: 'second', data: { conveyor: { x: 2 } } },
    ])
    assert.deepEqual([installed.conveyor.x, installed.conveyor.clipX, installed.conveyor.width], [2, 5, source.conveyor.width])
    assert.equal(installed.plants['pvz:explodenut'].visual.tint, undefined)
    assert.ok(source.plants['pvz:explodenut'].visual.tint, 'changes do not change the base asset')
    // A table or an entry that is not there, a field its object does not have, and a value it does not take fail at load.
    assert.throws(() => buildPresentationDefinitions(source, [{ ownerId: 'first', data: { nonsense: {} } }]), /unknown definition table: nonsense/)
    assert.throws(() => build([{ ownerId: 'first', data: { plants: { 'pvz:missing': { maxHealth: 1 } } } }]), /changes unknown plants entry: pvz:missing/)
    assert.throws(() => buildPresentationDefinitions(source, [{ ownerId: 'first', data: { conveyor: { speed: 2 } } }]), /speed/)
    assert.throws(() => build([{ ownerId: 'first', data: { plants: { 'pvz:peashooter': { maxHealth: -1 } } } }]), /maxHealth/)
    // A table written in the gameplay settings would be lost under the table itself.
    assert.throws(() => build([{ ownerId: 'first', data: { settings: { plants: { 'pvz:peashooter': { maxHealth: -1 } } } } }]), /cannot hold the plants table/)
    // A field or an ID named __proto__ is a field or an ID like any other, never the object's prototype.
    assert.throws(() => build([{ ownerId: 'first', data: JSON.parse('{"boards":{"pvz:frontyard":{"__proto__":{"times":{}}}}}') }]), /__proto__/)
    assert.throws(() => build([{ ownerId: 'first', data: JSON.parse('{"plants":{"__proto__":{}}}') }]), /changes unknown plants entry: __proto__/)
})

test('Mods load in the order of the list: one changes the definitions of the Mods loaded before it, not of those after', async () => {
    const register = (data: object) => ({ host, assets }: any) => { host.get('content/definitions').register(assets.id, data) }
    const early = installed('early', register({ storePages: { 'early:page': { level: 5 } } }))
    const middle = installed('middle', register({ storePages: { 'late:page': { level: 6 } } }))
    const late = installed('late', register({ storePages: { 'late:page': { level: 5 }, 'early:page': { level: 7 } } }))
    const loader = modLoader([early, middle, late])
    const result = await loader.load()
    assert.deepEqual(Array.from(result.manifests, (mod: any) => mod.id), ['early', 'late'])
    assert.match(loader.failures.get('middle')!, /changes unknown storePages entry: late:page/)
    const { storePages } = buildGameplayContent(base(), result.gameplayDefinitions).definitions
    assert.deepEqual([storePages['early:page'].level, storePages['late:page'].level], [7, 5])
})

test('a packed Mod registers both entity kinds, runs custom behaviors and restores without modifying base content', async () => {
    const temporary = mkdtempSync(join(tmpdir(), 'pvz-plant-mod-'))
    let dispose = () => {}
    try {
        const output = join(temporary, 'example')
        const packed = spawnSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'tools/mod/cli.ts', 'pack', 'mods/example', '--out', output], { encoding: 'utf8' })
        assert.equal(packed.status, 0, packed.stdout + packed.stderr)
        const archive = fflate.unzipSync(readFileSync(output + '.zip'))
        const files = Object.fromEntries(Object.entries(archive).map(([name, bytes]) => [name.slice('example/'.length), bytes]))
        const manifest = modApi.parseModManifest(JSON.parse(fflate.strFromU8(files['manifest.json'])))
        assert.match(manifest.contentHash, /^[a-f0-9]{64}$/)
        assert.ok(!Object.keys(files).some(name => name.endsWith('.ts')))
        assert.deepEqual(JSON.parse(fflate.strFromU8(files['assets/gameplay.json'])), gameplay().data)
        assert.deepEqual(JSON.parse(fflate.strFromU8(files['assets/presentation.json'])), presentation().data)
        assert.ok(!Object.keys(files).some(name => /^assets\/(gameplay|presentation)\//.test(name)))
        const client = exampleClient()
        const initialize = client.MainMenuScreen.prototype.initialize
        const execute = client.executor.execute
        const loader = modLoader([{ manifest, files, content: parseModContent(contentJson(files, 'content.json'), files) }], undefined, client.modules)
        dispose = loader.dispose
        const loaded = await loader.load()
        assert.deepEqual([...loader.failures], [])
        assert.deepEqual(Array.from(loaded.manifests, (entry: any) => entry.id), [manifest.id])
        assert.ok(loaded.views.plants.has('example:beacon'))
        assert.deepEqual(getDebugCliCompletions('/example:').sort(), ['/example:charge', '/example:hello'])
        assert.deepEqual(await client.executor.execute('/sun set 1', true, () => assert.fail()), { ok: false, failure: 'condition', key: 'DEBUG_NO_ACTIVE_GAME' }, 'failed conditions name a string key')
        parseParticle(contentJson(files, 'assets/particles/sparks.json'))
        parseReanim(contentJson(files, 'assets/reanim/beacon.json'))
        const hello = await client.executor.execute('/example:hello', false, () => assert.fail('client command must not reach server'))
        assert.match(hello.ok ? hello.message : '', /Mod Lab/)
        await new Promise(setImmediate)
        assert.deepEqual(client.sounds, ['example:chime'])
        const menu = new client.MainMenuScreen()
        await menu.initialize(menu.ui); await menu.initialize(menu.ui)
        assert.equal(menu.initialized, 2, 'wrapper keeps the original menu initialization')
        assert.equal(client.buttons.length, 1, 're-initializing does not duplicate the Mod panel')
        client.buttons[0].onClick()
        assert.match(client.dialogs[0].options.message, /example:charge/)
        const particles: unknown[][] = []
        const view = await loaded.views.plants.create({ node: new client.Node(), plant: { typeId: 'example:beacon' },
            content: { presentation: { plants: { 'example:beacon': { view: 'example:beacon' } } } },
            stage: { particle: (...args: unknown[]) => particles.push(args) } })
        assert.equal(view.body.loadedId, 'example:beacon')
        const world = { phase: 'gameplay', result: 'playing', paused: false, gameplayTick: 50, extensions: { 'example:charge': { '1': { remainingTicks: 200 } } } }
        view.sync({ entityId: 1, x: 0, y: 0 }, world)
        view.sync({ entityId: 1, x: 0, y: 0 }, world)
        assert.equal(particles.length, 1, 'drawing the same authoritative tick does not duplicate particles')
        world.paused = true; world.gameplayTick = 100
        view.sync({ entityId: 1, x: 0, y: 0 }, world)
        assert.equal(particles.length, 1)
        assert.equal(view.body.tint.b, 110)
        const baseGameplay = base()
        // The VM emulates Cocos; copy its JSON across the test realm boundary.
        const gameplayDefinitions = JSON.parse(JSON.stringify(loaded.gameplayDefinitions))
        const presentationDefinitions = JSON.parse(JSON.stringify(loaded.presentationDefinitions))
        const { definitions, levels } = buildGameplayContent(baseGameplay, gameplayDefinitions)
        const visuals = buildPresentationDefinitions(readPresentationSource(), presentationDefinitions)
        assert.ok(Object.isFrozen(definitions.plants['example:rapid_pea']))
        assert.ok(visuals.levels?.['example:testing'], 'custom levels must include registered client presentation')
        assert.deepEqual(levels.levels['pvz:adventure-1-1'].seedPackets, ['pvz:peashooter', 'example:rapid_pea', 'example:beacon'])
        assert.equal(baseGameplay.levels['pvz:adventure-1-1'].seedPackets, undefined, 'the base 1-1 bank comes from the available seeds')
        const animations = new ClientAnimationRegistry(visuals)
        assert.equal(animations.resolve('example:rapid_pea').shootHead.rateScale, 1)
        assert.equal(animations.resolve('pvz:peashooter').shootHead.rateScale, 1)
        const systems = loaded.gameplay
        const server = new IntegratedGameServer(definitions, levels, systems)
        const mods = [{ id: manifest.id, version: manifest.version, contentHash: manifest.contentHash }]
        server.start({ protocolVersion: 1, type: 'startSession', sequence: 1, levelId: 'example:testing', randomSeed: 42, initialMoney: 0, firstAdventure: false, mods })
        assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
        assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'example:rapid_pea' }), undefined)
        assert.equal(runCommand(server, { type: 'placePlant', row: 2, column: 0 }), undefined)
        assert.equal(server.snapshot().sun, 225)
        assert.equal(server.snapshot().plants[0].typeId, 'example:rapid_pea')
        server.enqueueDebugCommand(100, '/zombie normal 3 7')
        server.processBoundaryCommands()
        server.drainCommandResults()
        let hit = false
        for (let tick = 0; tick < 300 && !hit; tick++) {
            server.tick()
            hit = server.drainEvents().some(event => event.type === 'projectileImpact' && event.data.typeId === 'example:pea')
        }
        assert.ok(hit, 'the custom projectile must reach and damage the zombie')
        assert.equal(server.snapshot().zombies[0].health, 240)
        server.enqueueDebugCommand(101, '/zombie example:regenerating_zombie 2 9')
        server.processBoundaryCommands()
        assert.equal(server.drainCommandResults()[0].debug?.ok, true)
        const summoned = server.snapshot().zombies.find(zombie => zombie.typeId === 'example:regenerating_zombie' && zombie.row === 1)!
        const saved = server.save()
        const savedPlant = saved.plants.find(plant => plant.typeId === 'example:rapid_pea')!
        assert.deepEqual(Object.keys(savedPlant['example:regeneration'] as object), ['ticks'], 'its kind keeps its count as its own field')
        savedPlant.health = 100
        const savedZombie = saved.zombies.find(zombie => zombie.id === summoned.entityId)!
        assert.deepEqual(savedZombie['example:regeneration'], { ticks: 0 })
        savedZombie.health = 400
        const badCount = structuredClone(saved)
        Object.assign(badCount.zombies.find(zombie => zombie.id === summoned.entityId)!, { 'example:regeneration': { ticks: -1 } })
        assert.throws(() => startFromSave(new IntegratedGameServer(definitions, levels, systems), badCount, { levelId: 'example:testing', mods: mods }),
            /Invalid Saved zombie \d+\.example:regeneration/)
        startFromSave(server, saved, { levelId: 'example:testing', mods: mods })
        const restored = new IntegratedGameServer(definitions, levels, systems)
        startFromSave(restored, server.save(), { levelId: 'example:testing', mods: mods })
        for (let tick = 0; tick < 100; tick++) assert.deepEqual(restored.tick(), server.tick())
        assert.equal(server.snapshot().plants[0].health, 110, 'the registered behavior must heal independently of shooting')
        assert.equal(server.snapshot().zombies.find(zombie => zombie.entityId === summoned.entityId)!.health, 410)
        assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'example:beacon' }), undefined)
        assert.equal(runCommand(server, { type: 'placePlant', row: 2, column: 1 }), undefined)
        const beacon = server.snapshot().plants.find(plant => plant.typeId === 'example:beacon')!
        let sequence = 200
        const command = (input: string) => {
            server.enqueueDebugCommand(sequence++, input); server.processBoundaryCommands()
            return server.drainCommandResults()[0].debug!
        }
        assert.equal(command('/example:charge 0 1').ok, false)
        assert.equal(command('/example:charge 3 9').ok, false)
        assert.equal(command('/example:charge 3 2').ok, true)
        assert.equal((server.snapshot().extensions['example:charge'] as any)[beacon.entityId].remainingTicks, 300)
        const chargeSave = server.save()
        const bad = structuredClone(chargeSave)
        bad.plants.find(plant => plant.id === beacon.entityId)!.extensions!['example:charge'] = { remainingTicks: 0 }
        assert.throws(() => startFromSave(restored, bad, { levelId: 'example:testing', mods: mods }), /Invalid example charge/)
        assert.equal(runCommand(server, { type: 'pause' }), undefined)
        for (let i = 0; i < 20; i++) server.tick()
        assert.equal((server.snapshot().extensions['example:charge'] as any)[beacon.entityId].remainingTicks, 300)
        assert.equal(runCommand(server, { type: 'resume' }), undefined)
        startFromSave(restored, server.save(), { levelId: 'example:testing', mods: mods })
        const sun = server.snapshot().sun
        for (let i = 0; i < 300; i++) assert.deepEqual(restored.tick(), server.tick())
        assert.equal(server.snapshot().sun, sun + 75, 'charged beacon earns three times its configured sun')
        assert.equal((server.snapshot().extensions['example:charge'] as any)[beacon.entityId], undefined)
        dispose()
        assert.equal(client.MainMenuScreen.prototype.initialize, initialize)
        assert.equal(client.executor.execute, execute)
        assert.equal(client.dialogs[0].node.isValid, false)
        assert.equal(client.buttons[0].node.isValid, false)
        assert.ok(!getDebugCliCompletions('/example:').some(value => value.includes('example:charge') || value.includes('example:hello')))
    } finally { dispose(); rmSync(temporary, { recursive: true, force: true }) }
})
