import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { explode } from '@/server/combat/explosions'
import { hostilePlants, topStacked } from '@/server/combat/targets'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { damagePlant } from '@/server/plants/damage'
import { planting } from '@/server/seeds/planting'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { STRAIGHT } from '@/server/projectiles/motions'
import { mowerY, parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { adventureSeeds } from './adventure-seeds'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool',
    randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ownedSeeds: adventureSeeds(levels, 'pvz:adventure-1-4') }
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session

function pool(): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    server.drainEvents()
    return server
}

/** A plant put down without any check (`/plant`). */
const put = (server: IntegratedGameServer, typeId: string, row: number, column: number, team?: 'zombies') =>
    planting.createPlant(session(server), `pvz:${typeId}`, row, column, team)

const standing = (server: IntegratedGameServer) => server.snapshot().plants.map(plant => plant.typeId.slice(4))

const drowned = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'plantDrowned').map(event => event.data)

test("the shovel digs up a lily pad of the player's from under a plant of the zombies' side, which goes under", () => {
    const server = pool(), pad = put(server, 'lilypad', 2, 4), chomper = put(server, 'chomper', 2, 4, 'zombies')
    server.tick()
    runCommand(server, { type: 'selectTool', toolId: 'pvz:shovel' })
    server.drainEvents()
    assert.equal(runCommand(server, { type: 'useToolAt', row: 2, column: 4 }), undefined)
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'plantShoveled').map(event => event.data.entityId), [pad])
    server.tick()
    assert.deepEqual([standing(server), drowned(server).map(data => data.entityId)], [[], [chomper]])
})

test('whatever takes a lily pad in water, what stood on it goes under with it the same tick, with a splash and nothing else', () => {
    const server = pool(), { world } = session(server)
    const under = put(server, 'lilypad', 2, 4)
    const nut = put(server, 'wallnut', 2, 4), at = world.plants.get(nut)!.position
    put(server, 'lilypad', 3, 8)
    put(server, 'peashooter', 3, 8)
    server.tick()
    damagePlant(world, definitions, under, 300, world)
    assert.deepEqual(standing(server), ['wallnut', 'lilypad', 'peashooter'])
    server.drainEvents()
    server.tick()
    assert.deepEqual(standing(server), ['lilypad', 'peashooter'])
    assert.deepEqual(server.drainEvents().filter(event => String(event.type).startsWith('plant')).map(event => [event.type, event.data]),
        [['plantDrowned', { entityId: nut, typeId: 'pvz:wallnut', x: at.x, y: at.y, row: 2 }]])
    // One that goes off as it dies does not: it goes under.
    const explosive = pool(), pad = put(explosive, 'lilypad', 2, 4)
    put(explosive, 'explodenut', 2, 4)
    explosive.tick()
    session(explosive).world.destroyEntity(pad)
    explosive.drainEvents()
    explosive.tick()
    assert.deepEqual(explosive.drainEvents().filter(event => ['plantDrowned', 'plantExploded'].includes(event.type)).map(event => event.type), ['plantDrowned'])
})

test('a blast takes a pad and what is on it itself, so that nothing goes under', () => {
    const server = pool(), { world } = session(server)
    put(server, 'lilypad', 2, 4)
    const nut = put(server, 'wallnut', 2, 4)
    server.tick()
    explode(world, definitions, { ...world.plants.get(nut)!.position }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, world, 'zombies')
    server.tick()
    assert.deepEqual([standing(server), drowned(server)], [[], []])
})

test('a pad gone takes every plant stacked on it, none elsewhere, and one of no plant on it splashes nothing', () => {
    const server = pool(), { world } = session(server)
    const pads = [[2, 4], [2, 5], [3, 4]].map(([row, column]) => put(server, 'lilypad', row, column))
    for (const typeId of ['sunflower', 'wallnut']) put(server, typeId, 2, 4)
    put(server, 'peashooter', 3, 4)
    server.tick()
    world.destroyEntity(pads[0])
    world.destroyEntity(pads[1])
    server.drainEvents()
    server.tick()
    assert.deepEqual([standing(server), drowned(server).length], [['lilypad', 'peashooter'], 2])
    // Dug up, the plant on a pad leaves it, and nothing goes under.
    executeDebugGameCommand(session(server), { name: 'removeplant', args: ['4', '5'] })
    server.tick()
    assert.deepEqual([standing(server), drowned(server)], [['lilypad'], []])
})

test('a pad on land, and a plant in water with no pad under it from the start, take nothing under', () => {
    const server = pool(), { world } = session(server)
    const land = put(server, 'lilypad', 1, 4)
    put(server, 'peashooter', 1, 4)
    put(server, 'sunflower', 2, 4)
    // Two pads in one cell: the plant stands while one is left.
    const [first] = [put(server, 'lilypad', 3, 4), put(server, 'lilypad', 3, 4)]
    put(server, 'wallnut', 3, 4)
    server.tick()
    world.destroyEntity(land)
    world.destroyEntity(first)
    for (let tick = 0; tick < 5; tick++) server.tick()
    assert.deepEqual([standing(server).sort(), drowned(server)], [['lilypad', 'peashooter', 'sunflower', 'wallnut'], []])
})

test('a restored game takes under what stood on a pad gone in its first tick', () => {
    const server = pool()
    const pad = put(server, 'lilypad', 2, 4)
    put(server, 'wallnut', 2, 4)
    server.tick()
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    session(restored).world.destroyEntity(pad)
    restored.tick()
    assert.deepEqual([standing(restored), drowned(restored).length], [[], 1])
})

/** The nut `typeId` rolling from a pad in (`row`, `column`), until it is gone or 600 ticks: where its middle was as it went under. */
function rolled(server: IntegratedGameServer, typeId: string, row: number, column: number, direction = 0, team?: 'zombies'): { x: number, row: number } | undefined {
    const nut = put(server, typeId, row, column, team), { world } = session(server)
    Object.assign(world.plants.get(nut)!, { direction })
    for (let tick = 0; tick < 600 && world.plants.get(nut); tick++) server.tick()
    const [gone] = drowned(server)
    return gone && { x: Number(gone.x) + 40, row: Number(gone.row) }
}

test('a bowled nut goes under as its middle comes over open water, off a pad, and rolls on over pads and off the water', () => {
    const server = pool()
    for (const column of [1, 2, 3]) put(server, 'lilypad', 2, column)
    const gone = rolled(server, 'bowling-wallnut', 2, 1)!
    // Cell 4 starts at 40 + 4 * 80; it goes two or three pixels a tick.
    assert.ok(gone.x >= 360 && gone.x < 363, `${gone.x}`)
    assert.deepEqual(standing(server), ['lilypad', 'lilypad', 'lilypad'], 'the pads stay')
    // An explode-o-nut goes under without going off.
    const explosive = pool()
    put(explosive, 'lilypad', 3, 1)
    assert.ok(rolled(explosive, 'bowling-explodenut', 3, 1))
    // A pad of the other side's holds it too, as far as it comes to it; over pads all the way it rolls off the board.
    const padded = pool()
    for (let column = 0; column < 9; column++) put(padded, 'lilypad', 2, column)
    assert.equal(rolled(padded, 'bowling-wallnut', 2, 0), undefined)
    assert.equal(standing(padded).length, 9)
    // On land it never does.
    assert.equal(rolled(pool(), 'bowling-wallnut', 1, 0), undefined)
    // The zombies' rolls left.
    const left = pool()
    for (const column of [7, 8]) put(left, 'lilypad', 2, column, 'zombies')
    const west = rolled(left, 'bowling-wallnut', 2, 8, 0, 'zombies')!
    assert.ok(west.x < 600 && west.x > 596, `${west.x}`)
})

test('a nut slanting from the lawn goes under as its middle comes into the pool\'s row, not as it turns to it', () => {
    const server = pool(), { world } = session(server), nut = put(server, 'bowling-wallnut', 1, 2)
    Object.assign(world.plants.get(nut)!, { direction: 1 })
    world.plants.get(nut)!.position.row = 2
    const down: number[] = []
    for (let tick = 0; tick < 200 && world.plants.get(nut); tick++) {
        down.push(world.plants.get(nut)!.position.y)
        server.tick()
    }
    // Row 2 starts at 80 + 2 * 85; its middle is 40 down, and it goes 2 a tick.
    const last = down.at(-1)! + 40
    assert.ok(last < 250 && last >= 246, `${last}`)
    assert.equal(drowned(server).length, 1)
})

test('Zombie::CanTargetPlant: a zombie eats the plant on a pad before the pad, however far off to a side that one stands', () => {
    // A puff-shroom's and a sun-shroom's place is 5 left to 4 right of its cell's: at both ends and in the middle.
    for (const typeId of ['puffshroom', 'sunshroom', 'wallnut']) for (const off of [-5, 0, 4]) for (const zombie of ['normal', 'buckethead']) {
        const server = pool(), { world } = session(server)
        const pad = put(server, 'lilypad', 2, 2), top = put(server, typeId, 2, 2)
        world.plants.get(top)!.position.x = world.plants.get(pad)!.position.x + off
        for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
        executeDebugGameCommand(session(server), { name: 'zombie', args: [zombie, '3', '6'] })
        const health = (id: number) => world.plants.get(id)?.health ?? 0
        const full = [health(pad), health(top)]
        for (let tick = 0; tick < 3000 && health(top) === full[1] && health(pad) === full[0]; tick++) server.tick()
        assert.deepEqual([health(top) < full[1], health(pad)], [true, full[0]], `${typeId} ${off} ${zombie}`)
        // It eats all of that one first, and goes on to the pad.
        world.plants.get(top)!.health = 4
        for (let tick = 0; tick < 3000 && health(pad) === full[0]; tick++) server.tick()
        assert.deepEqual([health(top), health(pad) < full[0]], [0, true], `${typeId} ${off} ${zombie}`)
    }
})

test('a chomper takes the plant on a pad that stands too far off for it, over the pad it reaches', () => {
    const { plants } = definitions
    for (const off of [-5, 4]) {
        const server = pool(), { world } = session(server)
        const pad = put(server, 'lilypad', 2, 3, 'zombies'), top = put(server, 'puffshroom', 2, 3, 'zombies')
        world.plants.get(top)!.position.x = world.plants.get(pad)!.position.x + off
        const candidates = hostilePlants(world, definitions, 'plants', 2)
        for (const { plant } of candidates) assert.equal(topStacked(plants, candidates, candidates.find(other => other.plant === plant)!).plant.id, top)
        put(server, 'lilypad', 2, 2)
        const chomper = put(server, 'chomper', 2, 2)
        // Its reach ends on the pad, short of what is on it.
        const attack = plants['pvz:chomper'].chomper!.attack, reach = world.plants.get(chomper)!.position.x + attack.x + attack.width
        const move = reach - (world.plants.get(pad)!.position.x + plants['pvz:lilypad'].body.x)
        for (const id of [pad, top]) world.plants.get(id)!.position.x += move
        for (let tick = 0; tick < 200 && world.plants.get(top); tick++) server.tick()
        assert.deepEqual([world.plants.has(top), world.plants.has(pad)], [false, true], `${off}`)
    }
})

/** A lawn mower comes at what is on a cell from its edge, sinking there in water: the events of plants, each with the tick it came. */
function mowed(server: IntegratedGameServer, row: number, column: number): Array<{ tick: number, type: string, data: Record<string, unknown> }> {
    const { world } = session(server), board = definitions.boards['pvz:pool']
    launchProjectile(world, definitions, world, { typeId: 'pvz:lawnmower', position: { x: board.origin.x + column * 80 - 38, y: mowerY(board, row), row }, motion: STRAIGHT })
    const events: ReturnType<typeof mowed> = []
    for (let tick = 0; tick < 100; tick++) {
        server.tick()
        for (const { type, data } of server.drainEvents()) if (type.startsWith('plant') || type === 'iceReleased') events.push({ tick, type, data })
    }
    return events
}

test('a mower takes what stands on a cell of water at once, in one puff, however far off to a side it stands', () => {
    for (const typeId of ['wallnut', 'puffshroom', 'explodenut']) for (const off of [-5, -1, 0, 4]) for (const padFirst of [true, false]) {
        const server = pool(), { world } = session(server)
        const put2 = (types: string[]) => types.map(type => put(server, type, 2, 4, 'zombies'))
        const ids = put2(padFirst ? ['lilypad', typeId] : [typeId, 'lilypad'])
        const top = world.plants.get(ids[padFirst ? 1 : 0])!
        top.position.x += off
        // The ice one is in goes with it, breaking nothing off.
        top.frozenTicks = 5000
        server.tick()
        const events = mowed(server, 2, 4)
        assert.deepEqual([events.map(event => event.type), standing(server)], [['plantPuffed'], []], `${typeId} ${off}`)
        assert.deepEqual([ids.includes(Number(events[0].data.plantId)), events[0].data.row], [true, 2])
    }
    // A pad alone, and a plant in water with none.
    for (const typeId of ['lilypad', 'sunflower']) {
        const server = pool()
        put(server, typeId, 3, 6, 'zombies')
        assert.deepEqual([mowed(server, 3, 6).map(event => [event.type, event.data.typeId]), standing(server)], [[['plantPuffed', `pvz:${typeId}`]], []])
    }
})

test('a mower squashes plants on land, spares its own side, and takes a pad from under a plant of its own; /plantinvincible keeps none', () => {
    const land = pool()
    put(land, 'lilypad', 1, 4, 'zombies')
    put(land, 'wallnut', 1, 4, 'zombies')
    put(land, 'sunflower', 1, 6)
    assert.deepEqual([mowed(land, 1, 4).map(event => event.type), standing(land)], [['plantMowered', 'plantMowered'], ['sunflower']])
    const own = pool()
    put(own, 'lilypad', 2, 2)
    put(own, 'wallnut', 2, 2)
    put(own, 'lilypad', 2, 5, 'zombies')
    put(own, 'sunflower', 2, 5)
    own.tick()
    assert.deepEqual([mowed(own, 2, 5).map(event => [event.type, event.data.typeId]), mowed(own, 2, 2), standing(own)],
        [[['plantPuffed', 'pvz:lilypad'], ['plantDrowned', 'pvz:sunflower']], [], ['lilypad', 'wallnut']])
    const kept = pool()
    executeDebugGameCommand(session(kept), { name: 'plantinvincible', args: [] })
    put(kept, 'lilypad', 2, 4, 'zombies')
    assert.deepEqual([mowed(kept, 2, 4).map(event => event.type), standing(kept)], [['plantPuffed'], []])
})

test('a rolling nut, which holds no cell, goes in a puff of its own, the pad under it in another', () => {
    for (const [row, type] of [[2, 'plantPuffed'], [1, 'plantMowered']] as const) {
        const server = pool(), { world } = session(server)
        const ids = ['lilypad', 'bowling-wallnut'].map(typeId => put(server, typeId, row, 4, 'zombies'))
        const { x } = world.plants.get(ids[0])!.position
        launchProjectile(world, definitions, world, { typeId: 'pvz:lawnmower', position: { x, y: mowerY(definitions.boards['pvz:pool'], row), row }, motion: STRAIGHT })
        server.tick()
        const events = server.drainEvents().filter(event => event.type.startsWith('plant'))
        assert.deepEqual([events.map(event => event.type), events.map(event => event.data.plantId).sort()], [[type, type], ids.slice().sort()])
    }
})

test('Board::GetTopPlantAt: a chomper swallows and a bowled nut strikes the top plant of a stack, not the pad it was put down on', () => {
    const bites = pool()
    put(bites, 'lilypad', 2, 3, 'zombies')
    const top = put(bites, 'sunflower', 2, 3, 'zombies')
    put(bites, 'lilypad', 2, 2)
    put(bites, 'chomper', 2, 2)
    for (let tick = 0; tick < 200 && session(bites).world.plants.get(top); tick++) bites.tick()
    assert.deepEqual(bites.snapshot().plants.filter(plant => plant.team === 'zombies').map(plant => plant.typeId), ['pvz:lilypad'])
    assert.ok(bites.drainEvents().some(event => event.type === 'chomperBit' && event.data.plantId === top))
    const struck = pool()
    for (const column of [1, 2, 3]) put(struck, 'lilypad', 2, column)
    const pad = put(struck, 'lilypad', 2, 4, 'zombies'), wall = put(struck, 'wallnut', 2, 4, 'zombies')
    put(struck, 'bowling-wallnut', 2, 1)
    const { world } = session(struck), full = world.plants.get(wall)!.health
    for (let tick = 0; tick < 300 && world.plants.get(wall)?.health === full; tick++) struck.tick()
    assert.deepEqual([world.plants.get(wall)?.health, world.plants.get(pad)?.health], [full - 1800, 300])
})
