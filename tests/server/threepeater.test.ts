import { readGameplaySource } from '../../tools/mod/content'
import { withFixedBanks } from '../fixedBankLevels'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { Threepeater } from '@/server/plants/Threepeater'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { spawnZombie } from '@/server/zombies/spawn'
import { parseGameplayDefinitions, parseGameplayLevels, rowGroundY, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

/** The base content, the threepeater's `shooter` with `changes`. */
function content(changes: object = {}) {
    const source = readGameplaySource('definitions')
    Object.assign(source.plants['pvz:threepeater'].shooter, changes)
    const definitions = parseGameplayDefinitions(JSON.parse(JSON.stringify(source)))
    return { definitions, levels: parseGameplayLevels(withFixedBanks(readGameplaySource('levels')), definitions) }
}
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const options = (levelId: string, save?: JsonValue): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...(save === undefined ? {} : { save }) })

/** A level in play with a threepeater at `row` and `column`, ready to look for something to shoot, and its mowers gone. */
function begin({ levelId = 'pvz:sandbox-day', row = 2, column = 1, side, changes = {} }:
    { levelId?: string, row?: number, column?: number, side?: 'zombies', changes?: object } = {}) {
    const { definitions, levels } = content(changes)
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options(levelId))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = definitions.boards[levels.levels[levelId].board]
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, atRow: number, atColumn: number, team?: 'zombies') =>
        world.plants.get(planting.createPlant(session(server), typeId, atRow, atColumn, team))!
    const plant = put('pvz:threepeater', row, column, side) as Threepeater
    plant.readyAtTick = 0
    const zombie = (atRow: number, x: number) => world.zombies.get(spawnZombie(world, definitions, 'pvz:normal', atRow, x, zombieRowY(board, atRow)))!
    /** The clips its heads play, the one of each, top to bottom. */
    const heads = () => [3, 2, 1].map(head => plant.animations![`head${head}`].clip)
    const peas = () => [...world.projectiles].sort((a, b) => a.id - b.id)
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    server.drainEvents()
    return { server, world, definitions, levels, board, plant, put, zombie, heads, peas, tick }
}
const IDLE = ['idleHead3', 'idleHead2', 'idleHead1'], SHOOT = ['shootHead3', 'shootHead2', 'shootHead1']

test('the threepeater is a shooter of its own kind, of the rows beside its own too', () => {
    const { definitions } = content()
    assert.ok(new PlantRegistry().factory(definitions).create('pvz:threepeater') instanceof Threepeater)
    const { maxHealth, shooter } = definitions.plants['pvz:threepeater']
    assert.deepEqual([maxHealth, shooter!.windupTicks, shooter!.cadenceTicks, shooter!.projectile, shooter!.motion], [300, 35, { min: 136, max: 150 }, 'pvz:pea', undefined])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:threepeater']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [18, 325, 750, undefined])
})

test('Plant::LaunchThreepeater: with a zombie in its row or one beside it all three heads shoot, 34 ticks later and from one place, each its row', () => {
    for (const row of [1, 2, 3]) {
        const { plant, zombie, heads, peas, tick, server } = begin()
        zombie(row, 700)
        tick()
        assert.deepEqual(heads(), SHOOT, `row ${row}`)
        tick(33)
        assert.deepEqual(peas(), [])
        tick()
        assert.deepEqual(peas().map(pea => [pea.typeId, pea.position.row, pea.motion]), [3, 2, 1].map(to => ['pvz:pea', to, 'straight']), 'the row below first, as Plant::UpdateShooting')
        // Plant::Fire's 45 and 10 from its corner; they have moved on for this tick.
        assert.deepEqual(peas().map(pea => [Math.round((pea.position.x - plant.position.x) * 100) / 100, pea.position.y - plant.position.y]), [[48.33, 13], [48.33, 10], [48.33, 7]])
        const fired = server.drainEvents().filter(event => event.type === 'projectileFired').map(event => event.data)
        assert.deepEqual(fired.map(({ x, y, row: from }) => [x, y, from]), Array(3).fill([plant.position.x + 45, plant.position.y + 10, 2]), 'set off from its own')
        assert.equal(plant.burst, undefined)
        tick(40)
        assert.deepEqual(heads(), IDLE, 'their clips are over')
    }
    const { zombie, heads, peas, tick } = begin()
    zombie(0, 700)
    zombie(4, 700)
    tick(40)
    assert.deepEqual([heads(), peas()], [IDLE, []], 'two rows away it sees nothing')
})

test('a head without a row zombies come in holds still, at the edge of the lawn and beside rows out of play', () => {
    for (const [levelId, row, rows, heads] of [
        ['pvz:sandbox-day', 0, [1, 0], ['idleHead3', 'shootHead2', 'shootHead1']],
        ['pvz:sandbox-day', 4, [4, 3], ['shootHead3', 'shootHead2', 'idleHead1']],
        ['pvz:adventure-1-1', 2, [2], ['idleHead3', 'shootHead2', 'idleHead1']],
        ['pvz:adventure-1-2', 1, [2, 1], ['idleHead3', 'shootHead2', 'shootHead1']],
        ['pvz:sandbox-pool', 1, [2, 1, 0], SHOOT],
        ['pvz:sandbox-pool', 5, [5, 4], ['shootHead3', 'shootHead2', 'idleHead1']],
    ] as const) {
        const game = begin({ levelId, row })
        game.zombie(row, 700)
        game.tick()
        assert.deepEqual(game.heads(), heads, `${levelId} ${row}`)
        game.tick(34)
        assert.deepEqual(game.peas().map(pea => pea.position.row), rows, `${levelId} ${row}`)
    }
})

test('MOTION_THREEPEATER: a pea of a row beside it goes there as it flies, 100 down or up, and hits what is in that row alone', () => {
    const { zombie, peas, tick, plant } = begin()
    const [above, own, below] = [1, 2, 3].map(row => zombie(row, 700)), far = [0, 4].map(row => zombie(row, 690))
    tick(35)
    const [down, , up] = peas()
    let y = 10 + 3, velocity = 3 * 0.97
    for (let flown = 0; flown < 100; flown++) {
        assert.ok(Math.abs(down.position.y - plant.position.y - y) < 1e-9 && Math.abs(up.position.y - plant.position.y - (20 - y)) < 1e-9)
        y += velocity
        velocity *= 0.97
        tick()
    }
    assert.ok(y > 105 && y < 110)
    tick(100)
    assert.deepEqual([above, own, below].map(hit => hit.health), [250, 250, 250])
    assert.deepEqual(far.map(missed => missed.health), [270, 270])
    // It is of its row from the start: what stands right before the plant there is hit while the pea is still by its mouth.
    const close = begin(), beside = close.zombie(1, close.plant.position.x + 40)
    close.tick(36)
    assert.equal(beside.health, 250)
})

test("its shadow goes from the ground of the plant's row to the ground of its own, on the pool too, whose rows are nearer", () => {
    for (const levelId of ['pvz:sandbox-day', 'pvz:sandbox-pool']) {
        const { server, zombie, tick, board } = begin({ levelId, row: 1 })
        zombie(1, 900)
        tick(35)
        const ground = (y: number, height: number) => y + 40 + height
        const shown = () => server.snapshot().projectiles.map(pea => ground(pea.y, pea.height!))
        const part = 1 - 0.97
        shown().forEach((at, index) => {
            const own = rowGroundY(board, 1), row = rowGroundY(board, [2, 1, 0][index])
            assert.ok(Math.abs(at - (own + (row - own) * part)) < 1e-9, `${levelId} ${index}: ${at}`)
        })
        tick(150)
        shown().forEach((at, index) => assert.ok(Math.abs(at - rowGroundY(board, [2, 1, 0][index])) < 1.5, `${levelId} ${index}: ${at}`))
    }
})

test("on the zombies' side it shoots left, at the plants of three rows, over the low ones", () => {
    const low = begin({ column: 8, side: 'zombies' })
    low.put('pvz:potatomine', 1, 2)
    low.tick(40)
    assert.deepEqual([low.heads(), low.peas()], [IDLE, []], 'it aims at no low plant')
    const { plant, put, peas, tick, heads } = begin({ column: 8, side: 'zombies' })
    const mine = put('pvz:potatomine', 3, 4), nut = put('pvz:wallnut', 3, 2), other = put('pvz:wallnut', 0, 4)
    tick()
    assert.deepEqual(heads(), SHOOT)
    tick(34)
    assert.deepEqual(peas().map(pea => [pea.position.row, pea.team]), [[3, 'zombies'], [2, 'zombies'], [1, 'zombies']])
    assert.ok(peas().every(pea => Math.abs(pea.position.x - (plant.position.x + 10 - 3.33)) < 1e-9), 'its mouth mirrored')
    tick(250)
    assert.deepEqual([mine, nut, other].map(target => target.maxHealth - target.health > 0), [false, true, false])
})

test('a save as it winds up and one with its peas under way go on as the game does; frozen it waits', () => {
    const { server, definitions, levels, zombie, tick, peas, plant, world } = begin()
    for (const row of [1, 2, 3]) zombie(row, 700)
    const follow = () => {
        const restored = new IntegratedGameServer(definitions, levels)
        restored.start(options('pvz:sandbox-day', server.save() as unknown as JsonValue))
        for (let each = 0; each < 60; each++) { server.tick(); restored.tick() }
        const shown = (game: IntegratedGameServer) => game.snapshot().projectiles.map(({ x, y, row, height }) => ({ x, y, row, height }))
        assert.deepEqual(shown(restored), shown(server))
        assert.ok(shown(server).length)
    }
    tick(20)
    follow()
    assert.equal(peas().length, 3)
    follow()
    for (const pea of peas()) world.destroyEntity(pea.id)
    plant.readyAtTick = 0
    tick(10)
    plant.frozenTicks = 50
    tick(40)
    assert.deepEqual(peas(), [])
    tick(45)
    assert.equal(peas().length, 3)
})

test('by another motion it shoots the same rows: thrown to what it aims at in each, or to 700 in one with nothing; homing at the nearest of all', () => {
    const { board, zombie, peas, tick, world, server } = begin({ changes: { motion: 'lob' } })
    const above = zombie(1, 600), own = zombie(2, 400)
    tick(35)
    assert.deepEqual(peas().map(pea => [pea.position.row, pea.motion]), [[3, 'lob'], [2, 'lob'], [1, 'lob']])
    const setOff = peas().map(pea => ({ id: pea.id, y: pea.position.y })), ids = setOff.map(pea => pea.id)
    // Its shadow sets off on the ground of the plant's row, and shrinks by how far up it is over where it would be unthrown.
    server.snapshot().projectiles.forEach(pea => assert.ok(Math.abs(pea.y + 40 + pea.height! - rowGroundY(board, 2)) < 1, `${pea.y} ${pea.height}`))
    const landed = new Map<number, { y: number, lift?: number }>()
    let at120 = { x: 0, y: 0 }
    for (let flown = 0; flown < 200 && peas().length; flown++) {
        const before = server.snapshot().projectiles
        tick()
        for (const pea of before) if (!world.projectiles.has(pea.entityId)) landed.set(pea.entityId, pea)
        if (flown === 118) at120 = { ...world.projectiles.get(ids[0])!.position }
        if (flown === 5) for (const { id, y } of setOff) assert.ok(world.projectiles.get(id)!.position.y < y, 'each is thrown up, to the row above too')
    }
    assert.deepEqual([above, own].map(hit => hit.health), [250, 250])
    // In 120 ticks it is at 700, as far down the board as its row is, and then comes down on the ground of it.
    assert.ok(Math.abs(at120.x - 700) < 1 && Math.abs(at120.y - (setOff[0].y + 100)) < 10, `${at120.x} ${at120.y}`)
    const below = landed.get(ids[0])!
    assert.ok(rowGroundY(board, 3) - (below.y + 40) < 12 && below.lift === undefined, `${below.y} ${below.lift}`)

    const seeking = begin({ changes: { motion: 'homing' } })
    const near = seeking.zombie(4, 300)
    seeking.zombie(0, 700)
    seeking.tick(35)
    assert.deepEqual(seeking.peas().map(pea => pea.motionState!.target), Array(3).fill(near.id))
    seeking.plant.readyAtTick = 10000
    seeking.tick(300)
    assert.equal(near.health, 210)
})

test('with an area attack it takes what is ahead of it in each of its rows', () => {
    const { server, zombie, tick, peas } = begin({ changes: { projectile: undefined, area: { damage: 20, hitsShieldAndBody: true }, range: 300 } })
    const hit = [zombie(1, 300), zombie(3, 350)], missed = [zombie(1, 700), zombie(4, 300)]
    tick(35)
    assert.deepEqual([hit, missed].map(zombies => zombies.map(each => each.health)), [[250, 250], [270, 270]])
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'plantAreaAttack').map(event => event.data.hits), [2])
    assert.deepEqual(peas(), [])
})

test('a mower it shoots along a row beside it flies there over the lawn, and does not run on the ground', () => {
    const { zombie, peas, tick, world } = begin({ levelId: 'pvz:sandbox-pool', row: 1, changes: { projectile: 'pvz:lawnmower' } })
    zombie(1, 700)
    tick(35)
    const [down, own, up] = peas()
    assert.deepEqual([down, own, up].map(mower => mower.ridesRow(world)), [false, false, false])
    tick(60)
    assert.ok(world.projectiles.has(down.id), 'the one over the pool does not sink')
})
