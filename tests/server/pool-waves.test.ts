import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { LevelStateResource, WaveResource } from '@/server/state/resources'
import { zombieBody } from '@/server/zombies/animation'
import { parseGameplayDefinitions, parseGameplayLevels, ZOMBIE_CLIPS } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const command = (server: IntegratedGameServer, name: string, ...args: string[]) => executeDebugGameCommand(session(server), { name, args })

/** A level of `waves` on the pool, or as `more` has it, in play. */
function play(waves: string[][], more: object = {}): { server: IntegratedGameServer, options: StartSessionPacket, levels: ReturnType<typeof parseGameplayLevels> } {
    const source = readGameplaySource('levels')
    source.levels['pvz:sandbox-pool'] = { ...source.levels['pvz:sandbox-pool'], waves: waves.map(zombies => ({ zombies: zombies.map(id => `pvz:${id}`) })), ...more }
    const levels = parseGameplayLevels(source, definitions), server = new IntegratedGameServer(definitions, levels)
    const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool', randomSeed: 7, initialMoney: 0, firstAdventure: false, mods: [] }
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    server.drainEvents()
    return { server, options, levels }
}

/** The rows the zombies of the next wave come on in, in order. */
function nextWave(server: IntegratedGameServer): number[] {
    assert.equal(command(server, 'nextwave').ok, true)
    return server.drainEvents().filter(event => event.type === 'zombieSpawned').map(event => Number(event.data.row))
}

const many = (id: string, count = 40): string[] => Array(count).fill(id)
const rowsOf = (rows: number[]) => [...new Set(rows)].sort((a, b) => a - b)

test('Board::RowCanHaveZombieType: the first five waves send nothing down a pool row, the later ones only those of spawn.poolRows', () => {
    const { server } = play(Array(5).fill(many('normal')).concat(['normal', 'flag', 'conehead', 'buckethead'].map(id => many(id)),
        ['screendoor', 'pole_vaulter', 'newspaper', 'football', 'dancer', 'backup_dancer'].map(id => many(id)), [many('normal')]))
    for (let wave = 0; wave < 5; wave++) assert.deepEqual(rowsOf(nextWave(server)), [0, 1, 4, 5], `wave ${wave}`)
    for (const id of ['normal', 'flag', 'conehead', 'buckethead']) assert.deepEqual(rowsOf(nextWave(server)), [0, 1, 2, 3, 4, 5], id)
    // The dancing zombie goes down any other row of a board with a pool.
    for (const id of ['screendoor', 'pole_vaulter', 'newspaper', 'football', 'dancer', 'backup_dancer']) assert.deepEqual(rowsOf(nextWave(server)), [0, 1, 4, 5], id)
    // What a row is goes by the terrain as it is: a row with one cell of land is no pool row, and takes any.
    command(server, 'terrain', 'land', '3', '9')
    assert.ok(nextWave(server).includes(2))
})

test("Board::IsZombieTypePoolOnly: one of spawn.poolRows 'only' goes down the pool rows alone, from the first wave", () => {
    const { server } = play([many('snorkel'), many('snorkel')])
    assert.deepEqual(rowsOf(nextWave(server)), [2, 3])
    // With no pool row left none takes it, and it comes on in the last (PickRowForNewZombie).
    for (const row of ['3', '4']) command(server, 'terrain', 'land', row, '9')
    assert.deepEqual(rowsOf(nextWave(server)), [5])
})

test("a pool row is one by the level's terrain, and a row with cells of water takes any zombie from the first", () => {
    const { server } = play([many('normal'), many('football')], { board: 'pvz:frontyard', activeRows: [0, 1, 2, 3, 4] })
    command(server, 'terrain', 'water', '2')
    command(server, 'terrain', 'water', '4', '5')
    assert.deepEqual(rowsOf(nextWave(server)), [0, 2, 3, 4])
    assert.deepEqual(rowsOf(nextWave(server)), [0, 2, 3, 4])
})

test('a lawn with no water has a dancing zombie only where its troupe has a row on either side; one that calls up no one there takes any', () => {
    const yard = { board: 'pvz:frontyard', activeRows: [0, 1, 2, 3, 4] }
    const { server } = play([many('dancer'), many('backup_dancer'), many('dancer')], yard)
    assert.deepEqual(rowsOf(nextWave(server)), [1, 2, 3])
    // A row that takes no zombie of a pick counts none of its ticks (TodUpdateSmoothArrayPick).
    const picks = session(server).world.resources.get(WaveResource).rowPicks!
    assert.deepEqual([0, 4].map(row => [picks[row].lastPicked, picks[row].secondLastPicked]), [[0, 0], [0, 0]])
    assert.ok([1, 2, 3].every(row => picks[row].lastPicked + picks[row].secondLastPicked > 0))
    assert.deepEqual(rowsOf(nextWave(server)), [0, 1, 2, 3, 4], 'those called up go by no such rule')
    command(server, 'terrain', 'water', '1', '1')
    assert.deepEqual(rowsOf(nextWave(server)), [0, 1, 2, 3, 4], 'a board with water has it anywhere but down a pool row')
    const narrow = play([many('dancer')], { ...yard, activeRows: [1, 2, 3] })
    assert.deepEqual(rowsOf(nextWave(narrow.server)), [2], 'rows without zombies are no rows for it')
})

test('with no row that takes it, a zombie comes down the last one, and one row takes what comes', () => {
    const { server } = play([many('football', 6)], { activeRows: [2, 3] })
    assert.deepEqual(nextWave(server), Array(6).fill(3))
    assert.deepEqual(nextWave(play([['football']], { activeRows: [2] }).server), [2])
})

/** A pool level of one wave, sent, its zombies out of the way but there, so that the level goes on. */
function lastWave(more: object = {}) {
    const game = play([['normal', 'conehead', 'buckethead']], more)
    nextWave(game.server)
    for (const zombie of session(game.server).world.zombies) zombie.frozenTicks = 100000
    return game
}
const run = (server: IntegratedGameServer, ticks: number) => { for (let tick = 0; tick < ticks; tick++) server.tick() }
/** Those that came up out of the water. */
const risen = (server: IntegratedGameServer) => [...session(server).world.zombies].filter(zombie => zombie.seaweed)

test('Board::SpawnZombiesFromPool: 200 ticks after the last wave three come up out of the pool rows, each in a cell of columns 6 to 9, with a splash', () => {
    const { server } = lastWave()
    run(server, 199)
    assert.equal(risen(server).length, 0)
    server.drainEvents()
    server.tick()
    const zombies = risen(server).sort((a, b) => a.id - b.id), cells = zombies.map(({ position }) => [position.row, (position.x + 25 - 40) / 80])
    assert.equal(zombies.length, 3)
    for (const [row, column] of cells) assert.ok([2, 3].includes(row) && [5, 6, 7, 8].includes(column), `${row}, ${column}`)
    assert.equal(new Set(cells.map(String)).size, 3)
    for (const zombie of zombies) {
        assert.ok(['pvz:normal', 'pvz:conehead', 'pvz:buckethead'].includes(zombie.typeId))
        assert.deepEqual([zombie.sunk, zombie.poolHeight, zombie.tube, zombieBody(zombie).clip], [40, undefined, true, ZOMBIE_CLIPS.swim])
        assert.ok(zombie.riseTicks! > 48)
    }
    const events = server.drainEvents()
    assert.deepEqual(events.filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.entityId, data.x, data.into]),
        zombies.map(zombie => [zombie.id, zombie.position.x, false]))
    assert.equal(events.filter(event => event.type === 'zombieRoseFromGrave' || event.type === 'zombieSpawned').length, 0)
    run(server, 300)
    assert.equal(risen(server).length, 3, 'once')
})

test('a save between the last wave and what comes up out of the pool keeps when it does', () => {
    const { server, options, levels } = lastWave()
    run(server, 120)
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    run(restored, 79)
    assert.equal(risen(restored).length, 0)
    restored.tick()
    assert.equal(risen(restored).length, 3)
})

test('none comes up while the board keeps the zombies frozen, nor later, nor once the award has dropped; its own graves open besides', () => {
    const frozen = lastWave()
    run(frozen.server, 199)
    session(frozen.server).world.resources.get(LevelStateResource).iceTrap = { zombies: 10 }
    run(frozen.server, 100)
    assert.equal(risen(frozen.server).length, 0)
    // The plants' side frozen keeps none of them.
    const plants = lastWave()
    run(plants.server, 199)
    session(plants.server).world.resources.get(LevelStateResource).iceTrap = { plants: 10 }
    run(plants.server, 1)
    assert.equal(risen(plants.server).length, 3)
    const won = lastWave()
    command(won.server, 'item', 'award')
    run(won.server, 300)
    assert.equal(risen(won.server).length, 0)
    // Put on the lawn after the last wave came: what is there as they open is what opens.
    const graves = lastWave()
    command(graves.server, 'griditem', 'grave', '1', '8')
    run(graves.server, 198)
    graves.server.drainEvents()
    run(graves.server, 2)
    assert.equal(risen(graves.server).length, 3)
    assert.equal(graves.server.drainEvents().filter(event => event.type === 'zombieRoseFromGrave').length, 1)
})

test('what comes up goes by the terrain: none on a lawn with no pool row, and no more than it has cells', () => {
    const yard = { board: 'pvz:frontyard', activeRows: [0, 1, 2, 3, 4] }
    const dry = lastWave(yard)
    run(dry.server, 300)
    assert.equal(risen(dry.server).length, 0)
    const wet = lastWave(yard)
    command(wet.server, 'terrain', 'water', '3')
    command(wet.server, 'terrain', 'water', '4', '8')
    run(wet.server, 200)
    assert.deepEqual(risen(wet.server).map(zombie => zombie.position.row), [2, 2, 2])
    const out = lastWave({ ...yard, activeRows: [1, 2, 3] })
    command(out.server, 'terrain', 'water', '1')
    run(out.server, 200)
    assert.equal(risen(out.server).length, 0, 'a row no zombies come down')
})

test('/raisezombies raises those of the pool too', () => {
    const { server } = play([['normal']])
    const raise = () => { const result = command(server, 'raisezombies'); return result.ok && result.message }
    assert.equal(raise(), 'Raised 3 zombie(s)')
    command(server, 'griditem', 'grave', '3', '2')
    assert.equal(raise(), 'Raised 4 zombie(s)')
    session(server).world.resources.get(LevelStateResource).iceTrap = { zombies: 10 }
    assert.equal(raise(), 'Raised 1 zombie(s)')
    const two = play([['normal']], { poolZombies: 2 }).server
    assert.deepEqual(command(two, 'raisezombies'), { ok: true, message: 'Raised 2 zombie(s)' }, "as many as the level's poolZombies")
})

test("spawn.poolRows is true, 'only' or left out", () => {
    const source = readGameplaySource('definitions') as { zombies: Record<string, { spawn: object }> }
    const normal = source.zombies['pvz:normal']
    assert.throws(() => parseGameplayDefinitions({ ...source, zombies: { ...source.zombies, 'pvz:normal': { ...normal, spawn: { ...normal.spawn, poolRows: 'some' } } } }), /spawn\.poolRows must be true/)
    const with_ = (rows: true | 'only') => Object.entries(definitions.zombies).filter(([, zombie]) => zombie.spawn.poolRows === rows).map(([id]) => id).sort()
    assert.deepEqual(with_(true), ['pvz:buckethead', 'pvz:conehead', 'pvz:flag', 'pvz:normal'])
    assert.deepEqual(with_('only'), ['pvz:dolphin_rider', 'pvz:snorkel'])
})
