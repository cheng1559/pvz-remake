import assert from 'node:assert/strict'
import test from 'node:test'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { updateMowerCoins } from '@/server/level/loot'
import { lawnMowerCount } from '@/server/level/lawn'
import { planting } from '@/server/seeds/planting'
import type { MowingProjectile } from '@/server/projectiles/MowingProjectile'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { STRAIGHT } from '@/server/projectiles/motions'
import type { PoolCleaner } from '@/server/projectiles/PoolCleaner'
import { ProjectileRegistry } from '@/server/projectiles/ProjectileRegistry'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { EconomyStateResource } from '@/server/state/resources'
import { spawnZombie } from '@/server/zombies/spawn'
import { animateCurveFloat } from '@/shared/content/animation'
import { mowerY, parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import { debugCliCatalog, getDebugCliCompletions, getDebugCliSuffix } from '@/shared/debug/DebugCli'
import { type GameCommand, type JsonValue, type StartSessionPacket, parseClientPacket } from '@/shared/protocol'
import { readGameplaySource } from '../../tools/mod/content'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const board = definitions.boards['pvz:pool']
const CLEANER = 'pvz:pool_cleaner', MOWER = 'pvz:lawnmower'
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const start = (more: Partial<StartSessionPacket> = {}): StartSessionPacket => ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool',
    randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...more })

/** The pool sandbox, its player having bought `ownedItems`, in play unless `intro`. */
function pool(ownedItems?: string[], intro = false): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(start(ownedItems ? { ownedItems } : {}))
    if (!intro) assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    server.drainEvents()
    return server
}
const waiting = (server: IntegratedGameServer) => [...session(server).world.mowers].sort((a, b) => a.position.row - b.position.row).map(mower => mower.typeId)
const command = (server: IntegratedGameServer, name: string, ...args: string[]) => executeDebugGameCommand(session(server), { name, args })
const POOL_ROWS = [MOWER, MOWER, CLEANER, CLEANER, MOWER, MOWER], ALL_LAWN = Array(6).fill(MOWER)

/** A mower of `typeId` set off along a row by `/mower`, at its own place. */
function running(server: IntegratedGameServer, typeId: string, row: number, team?: 'zombies', x = -21): PoolCleaner & MowingProjectile {
    const { world } = session(server)
    const id = launchProjectile(world, definitions, world, { typeId, position: { x, y: mowerY(board, row), row }, motion: STRAIGHT, ...(team ? { team } : {}) })
    return world.projectiles.get(id) as PoolCleaner & MowingProjectile
}

test('LawnMower::LawnMowerInitialize: a pool row has the pool cleaner once it is bought, any other row the level its mower', () => {
    assert.deepEqual(waiting(pool(['pvz:pool-cleaner'])), POOL_ROWS)
    assert.deepEqual(waiting(pool([])), ALL_LAWN, 'not bought')
    assert.deepEqual(waiting(pool(['pvz:rake'])), ALL_LAWN)
    assert.deepEqual(waiting(pool()), POOL_ROWS, 'without a player every item counts as bought')
    // A row of water there, not a row with water in it.
    const server = pool([])
    for (const row of ['1', '2']) command(server, 'mower', 'trigger', row)
    command(server, 'terrain', 'water', '1')
    command(server, 'terrain', 'water', '2', '5')
    const bought = pool(['pvz:pool-cleaner'])
    for (const row of ['1', '2']) command(bought, 'mower', 'trigger', row)
    command(bought, 'terrain', 'water', '1')
    command(bought, 'terrain', 'water', '2', '5')
    command(bought, 'mower', 'reset')
    assert.deepEqual(waiting(bought), [CLEANER, MOWER, CLEANER, CLEANER, MOWER, MOWER])
})

test('CutScene::PlaceLawnItems: what is bought before the mowers come on counts, not once the level is in play', () => {
    const server = pool([], true), buy: GameCommand = { type: 'syncPurse', money: 0, packetUpgrades: 0, ownedItems: ['pvz:pool-cleaner'] }
    assert.deepEqual(waiting(server), ALL_LAWN)
    assert.equal(runCommand(server, buy), undefined)
    assert.deepEqual(waiting(server), POOL_ROWS, 'bought in the store from the seed chooser')
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    assert.deepEqual(waiting(server), POOL_ROWS)
    const playing = pool([])
    assert.equal(runCommand(playing, buy), undefined)
    assert.deepEqual(waiting(playing), ALL_LAWN)
    command(playing, 'mower', 'trigger', '3')
    command(playing, 'mower', 'reset', '3')
    assert.equal(waiting(playing)[2], CLEANER, 'but for a new one')
    // A save keeps each mower's kind, and not what is bought: that is the profile's.
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start(start({ save: playing.save() as unknown as JsonValue, ownedItems: [] }))
    assert.deepEqual(waiting(restored), waiting(playing))
    command(restored, 'mower', 'trigger', '4')
    command(restored, 'mower', 'reset', '4')
    assert.equal(waiting(restored)[3], MOWER)
    for (const ownedItems of [['pvz:rake', ''], 'pvz:rake']) {
        assert.throws(() => parseClientPacket(start({ ownedItems: ownedItems as string[] })), /ownedItems/)
        assert.throws(() => parseClientPacket({ type: 'command', protocolVersion: 1, sequence: 1, command: { ...buy, ownedItems: ownedItems as string[] } }), /ownedItems/)
    }
})

test("the settings' pool mower is a projectile that mows and an item of the store", () => {
    const parse = (poolMower: unknown) => parseGameplayDefinitions({ ...readGameplaySource('definitions'), poolMower })
    assert.throws(() => parse({ id: 'pvz:no_such', item: 'pvz:rake' }), /poolMower\.id/)
    assert.throws(() => parse({ id: CLEANER, item: 'pvz:no_such' }), /poolMower\.item/)
    const pea = parse({ id: 'pvz:pea', item: 'pvz:rake' })
    assert.throws(() => new ProjectileRegistry().validate(pea, levels), /poolMower\.id must be a projectile that mows/)
    assert.equal(parse(undefined).poolMower, undefined, 'none at all without it')
    new ProjectileRegistry().validate(parse(undefined), levels)
})

/** Where a lawn mower running along a row sinks: where it stood, and what is heard of it; none if it runs on off the board. */
function sunk(server: IntegratedGameServer, row: number, team?: 'zombies', x?: number): { x: number, team: unknown } | undefined {
    const mower = running(server, MOWER, row, team, x)
    for (let tick = 0; tick < 600 && session(server).world.hasEntity(mower.id); tick++) server.tick()
    const [event] = server.drainEvents().filter(event => event.type === 'mowerSunk')
    if (!event) return undefined
    assert.deepEqual([event.data.entityId, event.data.typeId, event.data.row, event.data.y], [mower.id, MOWER, row, mowerY(board, row)])
    return { x: event.data.x as number, team: event.data.team }
}

test('LawnMower::Update: a lawn mower sinks past x 50 in a pool row, and wherever it comes over water in any other', () => {
    const inPool = sunk(pool(), 2)!
    assert.ok(inPool.x > 50 && inPool.x <= 50 + 3.33, String(inPool.x))
    assert.equal(sunk(pool(), 1), undefined, 'on land it runs off the board')
    // A single cell of water: 10 past its edge.
    for (const column of [0, 4, 8]) {
        const server = pool()
        command(server, 'terrain', 'water', '2', String(column + 1))
        const { x } = sunk(server, 1)!
        assert.ok(x >= 50 + column * 80 && x <= 50 + column * 80 + 3.34, `${column}: ${x}`)
    }
    // Land in a pool row bears it, as far as it goes.
    const dry = pool()
    command(dry, 'terrain', 'land', '3')
    assert.equal(sunk(dry, 2), undefined)
    // One of the zombies' side, running left, as far in from the other end.
    const left = sunk(pool(), 2, 'zombies', 780)!
    assert.ok(left.team === 'zombies' && left.x < 700 && left.x >= 700 - 3.34, String(left.x))
})

test('a mower a plant fires over the ground flies over water, and a chewing one sinks all the same', () => {
    const server = pool(), { world } = session(server)
    const fired = launchProjectile(world, definitions, world, { typeId: MOWER, position: { x: 100, y: mowerY(board, 2) - 13, row: 2 }, motion: STRAIGHT })
    for (let tick = 0; tick < 60; tick++) server.tick()
    assert.ok(world.hasEntity(fired))
    const mower = running(server, MOWER, 3)
    mower.chompCounter = 50
    for (let tick = 0; tick < 200 && world.hasEntity(mower.id); tick++) server.tick()
    assert.equal(world.hasEntity(mower.id), false)
})

/** A pool cleaner's run along a row: where it stood as each step of it began, and its splashes. */
function cleaned(server: IntegratedGameServer, row: number, team?: 'zombies', x?: number) {
    const cleaner = running(server, CLEANER, row, team, x), { world } = session(server), steps: Array<[string, number]> = []
    let last: string | undefined
    for (let tick = 0; tick < 900 && world.hasEntity(cleaner.id); tick++) {
        server.tick()
        if (!world.hasEntity(cleaner.id)) break
        if (cleaner.waterHeight !== last) steps.push([last = cleaner.waterHeight ?? 'land', cleaner.position.x])
        last = cleaner.waterHeight
    }
    return { steps, splashes: server.drainEvents().filter(event => event.type === 'mowerSplashed').map(event => event.data.into) }
}

test('LawnMower::UpdatePool: a pool cleaner is in water from x 26 to 660 of a pool row, going in and out over 14 ticks each', () => {
    const server = pool(), { steps, splashes } = cleaned(server, 2)
    assert.deepEqual([steps.map(([step]) => step), splashes], [['in', 'swimming', 'out', 'land'], [true, false]])
    const [into, swims, out, land] = steps.map(([, x]) => x)
    assert.ok(into > 26 && into <= 26 + 2.5 && out >= 660 && out < 660 + 2.5, `${into} ${out}`)
    assert.deepEqual([(swims - into) / 2.5, (land - out) / 2.5], [14, 14])
    // Its depth, a step at a time.
    const one = pool(), cleaner = running(one, CLEANER, 3, undefined, 24)
    const depths = Array.from({ length: 16 }, () => { one.tick(); return cleaner.sunk })
    assert.deepEqual(depths, [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, undefined, undefined])
    assert.equal(cleaner.waterHeight, 'swimming')
})

test('a pool cleaner stays on land where there is no water under it, whole cells or a row made land', () => {
    assert.deepEqual(cleaned(pool(), 1), { steps: [], splashes: [] }, 'a row of land')
    const dry = pool()
    command(dry, 'terrain', 'land', '3')
    assert.deepEqual(cleaned(dry, 2), { steps: [], splashes: [] }, 'a pool row made land')
    const one = pool()
    command(one, 'terrain', 'water', '2', '5')
    assert.deepEqual(cleaned(one, 1), { steps: [], splashes: [] }, 'longer than a cell of water, it runs over it')
    const two = pool()
    for (const column of ['5', '6']) command(two, 'terrain', 'water', '2', column)
    assert.deepEqual(cleaned(two, 1).steps.map(([step]) => step), ['in', 'swimming', 'out', 'land'])
    // Land under one afloat brings it up.
    const drained = pool(), cleaner = running(drained, CLEANER, 2)
    for (let tick = 0; tick < 120; tick++) drained.tick()
    assert.equal(cleaner.waterHeight, 'swimming')
    command(drained, 'terrain', 'land', '3')
    drained.tick()
    assert.equal(cleaner.waterHeight, 'out')
    // One of the zombies' side goes in from the other end.
    const { steps } = cleaned(pool(), 2, 'zombies', 790)
    assert.deepEqual(steps.map(([step]) => step), ['in', 'swimming', 'out', 'land'])
    assert.ok(steps[0][1] < 724 && steps[0][1] >= 724 - 2.5, String(steps[0][1]))
})

test('a pool cleaner runs at 2.5, slowing to 1 as it sucks something up, and a save keeps how it is in water and its suck', () => {
    const server = pool(), cleaner = running(server, CLEANER, 2)
    const from = cleaner.position.x
    server.tick()
    assert.equal(cleaner.position.x - from, 2.5)
    cleaner.chompCounter = 50
    let slowest = Infinity
    for (let tick = 0; tick < 50; tick++) {
        const { x } = cleaner.position
        server.tick()
        slowest = Math.min(slowest, cleaner.position.x - x)
    }
    assert.ok(Math.abs(slowest - 1) < 0.05, String(slowest))
    const saved = pool(), other = running(saved, CLEANER, 3)
    for (let tick = 0; tick < 24; tick++) saved.tick()
    other.suckTicks = 40
    assert.deepEqual([other.waterHeight, other.sunk! > 0], ['in', true])
    const save = saved.save() as unknown as JsonValue, restored = new IntegratedGameServer(definitions, levels)
    restored.start(start({ save }))
    for (let tick = 0; tick < 330; tick++) {
        saved.tick()
        restored.tick()
        assert.deepEqual(restored.snapshot().projectiles, saved.snapshot().projectiles)
    }
    for (const wrong of [{ waterHeight: 'deep' }, { sunk: '4' }, { suckTicks: 0 }]) {
        const broken = JSON.parse(JSON.stringify(save))
        Object.assign(broken.projectiles[0], wrong)
        assert.throws(() => new IntegratedGameServer(definitions, levels).start(start({ save: broken })))
    }
})

/** A pool cleaner runs into a zombie of `typeId` put at `x` of a row: the events of either. */
function sucked(server: IntegratedGameServer, row: number, typeId = 'pvz:normal', ready: (zombie: ReturnType<Session['world']['zombies']['get']> & object) => void = () => {}) {
    const { world } = session(server), id = spawnZombie(world, definitions, typeId, row, 420, zombieRowY(board, row), { tube: false })
    for (let tick = 0; tick < 80; tick++) server.tick()
    const zombie = world.zombies.get(id)!
    ready(zombie)
    server.drainEvents()
    const cleaner = running(server, CLEANER, row, undefined, zombie.position.x - 20), events: string[] = []
    for (let tick = 0; tick < 40 && world.hasEntity(id); tick++) server.tick()
    for (const { type, data } of server.drainEvents()) if (data.entityId === id || data.zombieId === id || data.entityId === cleaner.id) events.push(type)
    return { events, gone: !world.hasEntity(id), cleaner }
}

test('LawnMower::MowZombie: a pool cleaner sucks a zombie up, on land and in water, whatever it is doing, with nothing of it dropping', () => {
    for (const row of [1, 2]) for (const typeId of ['pvz:normal', 'pvz:buckethead', 'pvz:screendoor', 'pvz:football', 'pvz:flag']) {
        const { events, gone, cleaner } = sucked(pool(), row, typeId)
        assert.deepEqual([gone, events.filter(type => type !== 'mowerSplashed')], [true, ['mowerSucked']], `${typeId} in row ${row}`)
        assert.deepEqual([cleaner.suckTicks! > 60, cleaner.chompCounter > 40, (cleaner.snapshot(session(pool()).world).own as { suckTicks: number }).suckTicks], [true, true, cleaner.suckTicks])
    }
    for (const state of ['dying', 'burned', 'airborne'] as const) {
        const { events, gone } = sucked(pool(), 1, 'pvz:normal', zombie => { Object.assign(zombie, { state, deathTicksRemaining: 200 }) })
        assert.deepEqual([gone, events.includes('mowerSucked'), events.includes('zombiePuffed')], [true, true, false], state)
    }
    // Its suck is over 69 ticks after.
    const server = pool(), { cleaner } = sucked(server, 1)
    const left = cleaner.suckTicks!
    for (let tick = 0; tick < left - 1; tick++) server.tick()
    assert.equal(cleaner.suckTicks, 1)
    server.tick()
    assert.equal(cleaner.suckTicks, undefined)
    // One of its own side it passes.
    assert.equal(sucked(pool(), 1, 'pvz:normal', zombie => { zombie.team = 'plants' }).gone, false)
})

test("a zombie that reaches a pool row's house end sets its pool cleaner off, sucked up first", () => {
    const server = pool(), { world } = session(server)
    const id = spawnZombie(world, definitions, 'pvz:normal', 2, 30, zombieRowY(board, 2))
    const seen: Array<[string, unknown]> = []
    for (let tick = 0; tick < 1500 && world.hasEntity(id); tick++) {
        server.tick()
        for (const { type, data } of server.drainEvents()) if (type.startsWith('mower')) seen.push([type, data.typeId])
    }
    assert.deepEqual(seen.slice(0, 2), [['mowerActivated', CLEANER], ['mowerSucked', CLEANER]])
    assert.deepEqual([world.hasEntity(id), waiting(server).length], [false, 5])
})

test('a pool cleaner sucks up what stands on a cell together, on land and in water, whichever it meets first', () => {
    for (const row of [1, 2]) for (const off of [-5, 4]) {
        const server = pool(), { world } = session(server)
        const pad = planting.createPlant(session(server), 'pvz:lilypad', row, 4, 'zombies'), top = planting.createPlant(session(server), 'pvz:puffshroom', row, 4, 'zombies')
        world.plants.get(top)!.position.x = world.plants.get(pad)!.position.x + off
        const own = planting.createPlant(session(server), 'pvz:wallnut', row, 6)
        server.tick()
        server.drainEvents()
        running(server, CLEANER, row)
        const events: string[] = []
        for (let tick = 0; tick < 400; tick++) {
            server.tick()
            for (const { type } of server.drainEvents()) if (type.startsWith('plant') || type === 'mowerSucked') events.push(type)
        }
        assert.deepEqual([events, [...world.plants].map(plant => plant.id)], [['mowerSucked'], [own]], `row ${row}, ${off}`)
    }
})

test('/mower reset has a new mower roll in where one has gone, or one of the type it names, last, in place of any other', () => {
    const server = pool(['pvz:pool-cleaner']), { world } = session(server)
    const typesOf = () => waiting(server)
    assert.deepEqual(command(server, 'mower', 'reset'), { ok: false, failure: 'condition', key: 'DEBUG_NO_MOWERS' }, 'none has gone')
    assert.equal(command(server, 'mower', 'reset', '1', 'pool_cleaner').ok, true)
    assert.deepEqual(typesOf(), [CLEANER, MOWER, CLEANER, CLEANER, MOWER, MOWER], 'on land too, whatever is bought')
    assert.equal(command(server, 'mower', 'reset', '3', 'pvz:LawnMower').ok, true)
    assert.deepEqual(typesOf(), [CLEANER, MOWER, MOWER, CLEANER, MOWER, MOWER])
    assert.deepEqual(command(server, 'mower', 'reset', '3', 'lawnmower'), { ok: false, failure: 'condition', key: 'DEBUG_NO_MOWERS' }, 'one of it waits there')
    assert.equal(command(server, 'mower', 'reset', 'pool_cleaner').ok, true, 'in every row')
    assert.deepEqual(typesOf(), Array(6).fill(CLEANER))
    for (const [args, failure] of [[['reset', '3', 'pea'], 'condition'], [['reset', 'nope'], 'condition'], [['reset', '9'], 'syntax'], [['reset', '9', 'lawnmower'], 'syntax'],
        [['reset', 'nope', 'lawnmower'], 'syntax'], [['trigger', '3', 'lawnmower'], 'syntax'], [['trigger', 'lawnmower'], 'syntax']] as const) {
        assert.equal(command(server, 'mower', ...args).failure, failure, args.join(' '))
    }
    assert.deepEqual(typesOf(), Array(6).fill(CLEANER))
    // Rolling in (MOWER_ROLLING_IN): from -160 to where it waits, over 100 ticks, setting off for nothing meanwhile.
    const rolling = [...world.mowers].find(mower => mower.position.row === 0)!
    assert.deepEqual([rolling.position.x, rolling.rolling], [-160, 0])
    assert.deepEqual(command(server, 'mower', 'trigger', '1'), { ok: false, failure: 'condition', key: 'DEBUG_NO_MOWERS' })
    const zombie = spawnZombie(world, definitions, 'pvz:normal', 0, -30, zombieRowY(board, 0))
    world.zombies.get(zombie)!.speedPerTick = 0
    for (let tick = 1; tick <= 99; tick++) {
        server.tick()
        assert.equal(rolling.position.x, animateCurveFloat(0, 100, tick, -160, -21, 'ease-in-out'), String(tick))
    }
    assert.ok(world.hasEntity(zombie) && world.hasEntity(rolling.id))
    world.destroyEntity(zombie)
    server.tick()
    assert.deepEqual([rolling.position.x, rolling.rolling], [-21, undefined])
    assert.equal(command(server, 'mower', 'trigger', '1').ok, true)
})

test('a save keeps a mower rolling in, of any kind that mows, where it is; the level its end turns it into gold too', () => {
    const server = pool([]), { world } = session(server)
    command(server, 'mower', 'reset', '5', 'pool_cleaner')
    for (let tick = 0; tick < 40; tick++) server.tick()
    const save = server.save() as unknown as { mowers: Array<{ position: { x: number, row: number }, typeId: string, rolling?: number }> }
    const saved = save.mowers.find(mower => mower.position.row === 4)!
    assert.deepEqual([saved.typeId, saved.rolling], [CLEANER, 40])
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start(start({ save: save as unknown as JsonValue, ownedItems: [] }))
    for (let tick = 0; tick < 70; tick++) {
        server.tick()
        restored.tick()
        assert.deepEqual(restored.snapshot().mowers, server.snapshot().mowers)
    }
    for (const change of [(mower: typeof saved) => { mower.position.x = -21 }, (mower: typeof saved) => { mower.typeId = 'pvz:pea' }, (mower: typeof saved) => { mower.rolling = 41 }, (mower: typeof saved) => { delete mower.rolling }]) {
        const broken = JSON.parse(JSON.stringify(save)) as typeof save
        change(broken.mowers.find(mower => mower.position.row === 4)!)
        assert.throws(() => new IntegratedGameServer(definitions, levels).start(start({ save: broken as unknown as JsonValue })), /Saved mower .* is invalid/)
    }
    command(server, 'mower', 'reset', '6', 'pool_cleaner')
    world.resources.get(EconomyStateResource).mowerCoinTicks = 1
    updateMowerCoins(world, definitions, world as never)
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'mowerScored').map(event => event.data.row), [5], 'the lowest, rolling in')
})

test('Board::mLawnMowers.mSize counts the mowers waiting and those running along their rows, of either kind', () => {
    const server = pool(), { world } = session(server)
    assert.equal(lawnMowerCount(world), 6)
    for (const row of ['2', '3']) command(server, 'mower', 'trigger', row)
    assert.equal(lawnMowerCount(world), 6)
    launchProjectile(world, definitions, world, { typeId: MOWER, position: { x: 100, y: mowerY(board, 2) - 40, row: 2 }, motion: STRAIGHT })
    launchProjectile(world, definitions, world, { typeId: 'pvz:pea', position: { x: 100, y: 200, row: 2 }, motion: STRAIGHT })
    assert.equal(lawnMowerCount(world), 6, 'not one that flies, nor a pea')
})

test("/mower reset completes the levels' mowers and the pool rows', after the row or in its place", () => {
    const catalog = debugCliCatalog(definitions, levels)
    assert.deepEqual(catalog.mowers, ['lawnmower', 'pool_cleaner'])
    assert.deepEqual(getDebugCliCompletions('/mower reset 3 ', catalog, true), ['/mower reset 3 lawnmower', '/mower reset 3 pool_cleaner'])
    assert.deepEqual(getDebugCliCompletions('/mower reset po', catalog), ['/mower reset pool_cleaner'])
    assert.deepEqual(getDebugCliCompletions('/mower trigger po', catalog), [])
    assert.equal(getDebugCliSuffix('/mower reset', catalog), ' [row] [mower_name]')
})
