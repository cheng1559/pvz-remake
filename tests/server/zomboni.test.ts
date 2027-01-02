import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { planting } from '@/server/seeds/planting'
import { addZombie } from '@/server/level/waves'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { STRAIGHT } from '@/server/projectiles/motions'
import { LevelStateResource } from '@/server/state/resources'
import type { Zomboni } from '@/server/zombies/Zomboni'
import { zombieBody } from '@/server/zombies/animation'
import { spawnZombie } from '@/server/zombies/spawn'
import { raiseZombieFromGrave } from '@/server/gridItems/graves'
import { explode } from '@/server/combat/explosions'
import { freezeHostiles } from '@/server/combat/freeze'
import { damageZombie } from '@/server/zombies/damage'
import { ZombieRegistry } from '@/server/zombies/ZombieRegistry'
import { plantingRefusal, snapshotLawn } from '@/shared/content/planting'
import { icedCell, mowerY, parseGameplayDefinitions, parseGameplayLevels, parseIceTrails, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { adventureSeeds } from './adventure-seeds'
import { runCommand } from './run-command'

const source = readGameplaySource('definitions')
const definitions = parseGameplayDefinitions(source)
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const pool = definitions.boards['pvz:pool']
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool',
    randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ownedSeeds: adventureSeeds(levels, 'pvz:adventure-1-4') }
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session

/** The pool sandbox in play, with no mower: rows 0, 1, 4 and 5 are land, 2 and 3 water. */
function play(): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    for (const mower of [...session(server).world.mowers]) session(server).world.destroyEntity(mower.id)
    return server
}

/** A zomboni put down in a row (from 0), 30 left of a column's cell; the plants' side's faces right. */
function driver(row = 1, column = 5, team?: 'plants', server = play()): { server: IntegratedGameServer, zombie: () => Zomboni, id: number } {
    const id = addZombie(session(server).world, session(server).definitions, 'pvz:zomboni', { row, column, team })[0]
    server.drainEvents()
    return { server, id, zombie: () => session(server).world.zombies.get(id) as Zomboni }
}

const events = (server: IntegratedGameServer, ...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))
const trails = (server: IntegratedGameServer) => session(server).world.resources.get(LevelStateResource).iceTrails
function run(server: IntegratedGameServer, until: () => boolean, most = 3000): number {
    let ticks = 0
    while (!until() && ticks < most) { server.tick(); ticks++ }
    assert.ok(until(), `not within ${most} ticks`)
    return ticks
}
const near = (actual: number, expected: number, within = 1e-6) => assert.ok(Math.abs(actual - expected) < within, `${actual} is not ${expected}`)
const changed = (change: (zombie: any) => void) => {
    const copy = structuredClone(source) as { zombies: Record<string, any> }
    change(copy.zombies['pvz:zomboni'])
    return parseGameplayDefinitions(copy)
}

test("the zomboni is a zombie of its own kind, with the original's numbers", () => {
    const { kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, unchillable, fireproof, zomboni } = definitions.zombies['pvz:zomboni']
    assert.deepEqual([kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, unchillable, fireproof, zomboni], [
        'zomboni', 1350, { points: 7, weight: 2000, firstWave: 10 }, { minX: 800, maxX: 809, flagWaveOffset: 0 }, { min: 0.23, max: 0.37 },
        { x: 0, y: -13, width: 153, height: 140 }, { x: 10, y: -13, width: 133, height: 140 }, -175, true, true,
        { speed: { fromX: 700, toX: 300, fast: 0.25, slow: 0.05, untilX: 400 }, failingHealth: 200, runDown: { chewTicks: 150, speedScale: 0.5 }, ice: { behind: 118, leastX: 25, ticks: 3000 },
            popped: { ticks: 280, highOneIn: 4, highWithinX: 600 } },
    ])
    assert.deepEqual([definitions.seeds['pvz:zomboni'].sunCost, definitions.almanac['pvz:zomboni']], [175, { place: 12, startingLevel: 26 }])
    const registry = new ZombieRegistry()
    registry.validate(definitions)
    assert.equal(registry.factory(definitions).create('pvz:zomboni').constructor.name, 'Zomboni')
    // It drives on its walk, at its own pace and no ground's, and has neither an eat nor a death to fall on.
    const { clips } = definitions.zombies['pvz:zomboni'].animation
    assert.deepEqual([clips.walk.frames, clips.walk.fps, clips.walk.ground, clips.eat, clips.death], [13, { min: 12, max: 12 }, undefined, undefined, undefined])
    assert.throws(() => changed(zombie => { zombie.animation.clips.walk.ground = Array.from({ length: 13 }, (_, frame) => frame) }), /clips\.walk must be a clip that has fps, without a ground/)
    assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips.popped.hold })), /clips\.popped must be a clip that is held and has fps/)
    assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips.poppedHigh })), /clips\.poppedHigh must be a clip that is held and has fps/)
    assert.throws(() => registry.validate(changed(zombie => { zombie.kind = 'zombie' })), /zomboni/)
})

test('Zombie::UpdateZamboni: it goes slower the nearer the house, from 0.25 at 700 to 0.05 at 300, set only past 400; nothing chills or freezes it', () => {
    const server = play(), { world } = session(server)
    const id = spawnZombie(world, definitions, 'pvz:zomboni', 1, 800, zombieRowY(pool, 1)), zombie = () => world.zombies.get(id) as Zomboni
    const came = zombie().speedPerTick
    assert.ok(came >= 0.23 && came <= 0.37, 'PickRandomSpeed as it comes on')
    server.tick()
    near(zombie().speedPerTick, 0.25)
    near(zombie().position.x, 800 - 0.25)
    assert.equal(zombieBody(zombie()).rate, 12, 'its drive at its own pace')
    run(server, () => zombie().position.x <= 600)
    near(zombie().speedPerTick, 0.25 + (zombie().position.x + zombie().speedPerTick - 700) / -400 * -0.2, 1e-3)
    freezeHostiles(world, definitions, 'plants', definitions.plants['pvz:iceshroom'].fuse!.freeze!, world)
    assert.deepEqual([zombie().frozenTicks, zombie().chilledTicks, zombie().health], [undefined, 0, 1350])
    // Past 400 its speed is what it had there.
    const slow = driver(1, 5)
    slow.server.tick()
    near(slow.zombie().speedPerTick, 0.25 - (410 - 700) / -400 * 0.2)
    run(slow.server, () => slow.zombie().position.x <= 399)
    const kept = slow.zombie().speedPerTick
    near(kept, 0.1, 1e-3)
    for (let tick = 0; tick < 300; tick++) slow.server.tick()
    assert.equal(slow.zombie().speedPerTick, kept)
    // One put down nearer than that keeps the speed it came on with.
    const placed = driver(1, 2)
    const first = placed.zombie().speedPerTick
    for (let tick = 0; tick < 50; tick++) placed.server.tick()
    assert.equal(placed.zombie().speedPerTick, first)
    assert.ok(first >= 0.23 && first <= 0.37)
})

test("Board::mIceMinX and mIceTimer: it leaves its row iced 118 behind it; the ice lasts 3000 ticks after it, keeps the other side's plants off and melts for a hostile jalapeno", () => {
    const { server, zombie, id } = driver(1, 5), { world } = session(server)
    server.tick()
    assert.deepEqual(trails(server), [{ row: 1, team: 'zombies', edge: 528, ticks: 3000 }], 'trunc(410 + 118)')
    assert.deepEqual(server.snapshot().iceTrails, trails(server), 'its view sees it')
    const level = levels.levels['pvz:sandbox-pool']
    const refusal = (seedId: string, team: 'plants' | 'zombies', row: number, column: number) =>
        plantingRefusal(snapshotLawn(definitions, level, server.snapshot()), definitions.seeds[seedId], team, row, column)
    // Board::IsIceAt: from the column of its end + 12 on.
    assert.deepEqual([5, 6, 7, 8].map(column => refusal('pvz:peashooter', 'plants', 1, column)), [undefined, 'cell-has-ice', 'cell-has-ice', 'cell-has-ice'])
    assert.deepEqual([0, 4].map(row => refusal('pvz:peashooter', 'plants', row, 7)), [undefined, undefined], 'its own row alone')
    // Not in the original: its own side plants on its ice.
    assert.equal(refusal('pvz:peashooter', 'zombies', 1, 7), undefined)
    // The server refuses it, with no advice (PLANTING_NOT_HERE).
    executeDebugGameCommand(session(server), { name: 'sun', args: ['set', '9990'] })
    executeDebugGameCommand(session(server), { name: 'seed', args: ['1', 'pvz:peashooter'] })
    server.drainEvents()
    assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'pvz:peashooter' }), undefined)
    assert.equal(runCommand(server, { type: 'placePlant', row: 1, column: 7 }), 'cell-has-ice')
    assert.equal(server.snapshot().advice, undefined)
    // A plant that stands on it is left as it is.
    const nut = planting.createPlant(session(server), 'pvz:wallnut', 1, 8), health = world.plants.get(nut)!.health
    for (let tick = 0; tick < 100; tick++) server.tick()
    assert.deepEqual([world.plants.get(nut)!.health, trails(server)![0].ticks], [health, 3000], 'its time starts over while the zomboni lays it')
    assert.equal(trails(server)![0].edge, Math.trunc(zombie().position.x + zombie().speedPerTick + 118))
    // A save keeps it.
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    assert.deepEqual(restored.snapshot().iceTrails, server.snapshot().iceTrails)
    // The zomboni gone, it runs down; a jalapeno of the zombies' side leaves it, one of the plants' melts it in 20.
    world.destroyEntity(id)
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.equal(trails(server)![0].ticks, 2990)
    const burn = (team?: 'zombies') => {
        const jalapeno = planting.createPlant(session(server), 'pvz:jalapeno', 1, 2, team)
        run(server, () => !world.plants.has(jalapeno), 300)
    }
    burn('zombies')
    assert.ok(trails(server)![0].ticks > 2000)
    burn()
    assert.equal(trails(server)![0].ticks, 20)
    assert.equal(run(server, () => trails(server) === undefined, 30), 20)
    assert.equal(server.snapshot().iceTrails, undefined)
    assert.equal(refusal('pvz:peashooter', 'plants', 1, 7), undefined)
})

test("Not in the original: the plants' side's zomboni is the mirror image, its ice its side's own from the board's left; in water none is laid, and a cell of water has none", () => {
    const { server, zombie } = driver(1, 3, 'plants')
    const from = zombie().position.x
    server.tick()
    assert.ok(zombie().position.x > from, 'it drives right')
    // Its corner as a side going left has it: 800 - (250 + 31.48 + 120), put down facing right its facingRightOffsetX
    // further, and 118 behind that.
    assert.deepEqual(trails(server), [{ row: 1, team: 'plants', edge: 516, ticks: 3000 }])
    const { terrain } = session(server).world.resources.get(LevelStateResource)
    const iced = (side: 'plants' | 'zombies') => [0, 1, 2, 3, 8].map(column => icedCell(trails(server), pool, terrain, 1, column, side))
    assert.deepEqual([iced('plants'), iced('zombies')], [[true, true, true, false, false], [false, false, false, false, false]])
    const level = levels.levels['pvz:sandbox-pool'], lawn = () => snapshotLawn(definitions, level, server.snapshot())
    assert.deepEqual(['plants', 'zombies'].map(team => plantingRefusal(lawn(), definitions.seeds['pvz:peashooter'], team as 'plants', 1, 1)), [undefined, 'cell-has-ice'])
    // A zomboni of each side in a row: each its own trail.
    addZombie(session(server).world, session(server).definitions, 'pvz:zomboni', { row: 1, column: 7 })
    server.tick()
    assert.deepEqual(trails(server)!.map(trail => [trail.team, trail.edge]), [['plants', 516], ['zombies', 688]])
    // In water it sinks as any zombie, and leaves no ice.
    const wet = driver(2, 6)
    for (let tick = 0; tick < 100; tick++) wet.server.tick()
    assert.deepEqual([wet.zombie().sunk, trails(wet.server)], [40, undefined])
    // A cell of water in an iced row has none.
    const pond = driver(1, 5)
    executeDebugGameCommand(session(pond.server), { name: 'terrain', args: ['water', '2', '8'] })
    pond.server.tick()
    const cells = session(pond.server).world.resources.get(LevelStateResource).terrain
    assert.deepEqual([6, 7, 8].map(column => icedCell(trails(pond.server), pool, cells, 1, column, 'zombies')), [true, false, true])
    assert.throws(() => parseIceTrails([{ row: 1, team: 'birds', edge: 100, ticks: 5 }], 'trails'), /trails\[0\]\.team/)
    assert.throws(() => parseIceTrails([{ row: 1, team: 'plants', edge: 100, ticks: 0 }], 'trails'), /trails\[0\]\.ticks/)
})

test("Not in the original: it goes into water and comes out of it about its middle (poolProbe), the plants' side's mirrored, its splash 20 nearer its back", () => {
    // Where it stands as it goes in and comes out, as its splashes have it: 20 nearer its back than where they are.
    const stood = (team?: 'plants') => {
        const { server, zombie } = driver(2, team ? 0 : 8, team), back = team ? -20 : 20, at: number[] = []
        assert.equal(zombie().sunk, undefined, 'put down in the column it comes on from, it is not in yet')
        const splashed = () => {
            for (const { data } of events(server, 'zombieSplashed')) at.push(Number(data.x) - back)
            return at.length
        }
        run(server, () => splashed() === 1 && zombie().poolHeight === undefined)
        zombie().position.x = team ? 640.5 : 40.5
        run(server, () => splashed() === 2)
        return at
    }
    assert.deepEqual(stood(), [619, 38])
    assert.deepEqual(stood('plants'), [61, 642])
    // Out of a grave in water its splash is the one it goes in with, of its own side.
    for (const team of [undefined, 'plants'] as const) {
        const server = play(), { world } = session(server)
        const { x } = world.zombies.get(raiseZombieFromGrave(world, definitions, { row: 2, column: 4, ...team ? { team } : {} }, 'pvz:zomboni', 150))!.position
        assert.deepEqual(events(server, 'zombieSplashed').map(({ data }) => [data.into, data.x]), [[false, Math.trunc(x) + (team ? -20 : 20)]])
    }
})

test('Zombie::CheckSquish: it bites nothing and crushes the cell of what it drives over, but not what wheels leave, nor its own side', () => {
    const { server, zombie } = driver(1, 6), game = session(server), { world } = game
    const nut = planting.createPlant(game, 'pvz:wallnut', 1, 4), own = planting.createPlant(game, 'pvz:wallnut', 1, 2, 'zombies')
    const health = world.plants.get(nut)!.health
    run(server, () => !world.plants.has(nut))
    // Crushed whole at once, as it reaches it by 20: 10 + its attack rect's start short of the plant's right side.
    const squished = events(server, 'plantSquished')
    assert.deepEqual(squished.map(({ data }) => [data.typeId, data.x, data.y, data.row, data.water]), [['pvz:wallnut', 360, world.plants.get(own)!.position.y, 1, undefined]])
    assert.ok(health > 1000)
    assert.deepEqual([zombie().state, zombie().health], ['walking', 1350])
    // Its own side's stays, driven through.
    run(server, () => zombie().position.x < 100, 6000)
    assert.equal(world.plants.get(own)!.health, health)
    // What it drives over: not a spikeweed, a squash nor an awake plant with a fuse; one asleep, as any plant.
    const kinds = ['wallnut', 'spikeweed', 'squash', 'cherrybomb', 'jalapeno', 'iceshroom', 'potatomine', 'sunflower']
    const plants = kinds.map((kind, column) => world.plants.get(planting.createPlant(game, `pvz:${kind}`, 0, column))!)
    assert.deepEqual(plants.map(plant => plant.drivenOver(world)), [true, false, false, false, false, true, true, true])
    assert.deepEqual(plants.map(plant => plant.spiky()), [false, true, false, false, false, false, false, false])
})

test('a risen potato mine it drives over goes off under it, and in water it crushes a lily pad with what is on it, unheard', () => {
    const armed = play(), mine = session(armed).world.plants.get(planting.createPlant(session(armed), 'pvz:potatomine', 1, 4))!
    for (let tick = 0; tick < 1600; tick++) armed.tick()
    const { server, zombie } = driver(1, 6, undefined, armed), { world } = session(server)
    run(server, () => zombie() === undefined || !world.plants.has(mine.id), 6000)
    assert.equal(zombie(), undefined, 'Plant::Squish: it blows up, and the zomboni with it')
    assert.deepEqual(events(server, 'zomboniExploded', 'plantExploded').map(event => event.type).sort(), ['plantExploded', 'zomboniExploded'])
    const wet = driver(2, 6), water = session(wet.server)
    const pad = planting.createPlant(water, 'pvz:lilypad', 2, 4), shooter = planting.createPlant(water, 'pvz:peashooter', 2, 4)
    run(wet.server, () => !water.world.plants.has(pad), 6000)
    assert.equal(water.world.plants.has(shooter), false)
    assert.deepEqual(events(wet.server, 'plantSquished').map(({ data }) => [data.typeId, data.water]).sort(), [['pvz:lilypad', true], ['pvz:peashooter', true]])
    // From the land it does not reach a plant in water.
    const dry = driver(1, 6)
    executeDebugGameCommand(session(dry.server), { name: 'terrain', args: ['water', '2', '5'] })
    const floating = planting.createPlant(session(dry.server), 'pvz:lilypad', 1, 4)
    dry.zombie().position.x = 200
    for (let tick = 0; tick < 50; tick++) dry.server.tick()
    assert.equal(session(dry.server).world.plants.has(floating), true)
})

test('Zombie::ZamboniDeath: no part of it drops; low on health it runs down, and it blows up with its loot, as under a mower', () => {
    const { server, zombie, id } = driver(1, 5), { world } = session(server)
    damageZombie(world, definitions, id, 1000, {})
    assert.deepEqual([zombie().health, zombie().hasHead, zombie().hasArm, zombie().state], [350, true, true, 'walking'])
    assert.deepEqual(events(server, 'zombiePartDropped', 'zomboniExploded', 'zombieDying'), [], 'below a third of its health')
    // Zombie::UpdatePlaying: below 200 it loses 3 a tick, one tick in five.
    for (let tick = 0; tick < 200; tick++) server.tick()
    assert.equal(zombie().health, 350)
    damageZombie(world, definitions, id, 160, {})
    assert.equal(zombie().failing(), true)
    const { x, y } = zombie().position
    run(server, () => zombie() === undefined, 1000)
    const [blown] = events(server, 'zomboniExploded')
    assert.deepEqual([blown.data.typeId, blown.data.row, blown.data.high, Math.abs(Number(blown.data.x) - x) < 100, blown.data.y], ['pvz:zomboni', 1, undefined, true, y])
    // A hit that takes all it has left blows it up at once.
    const killed = driver(1, 5)
    damageZombie(session(killed.server).world, definitions, killed.id, 5000, {})
    assert.equal(killed.zombie(), undefined)
    assert.deepEqual(events(killed.server, 'zomboniExploded', 'zombiePartDropped').map(event => event.type), ['zomboniExploded'])
    // Zombie::MowDown: so does a mower, which runs on.
    const mown = driver(1, 5), lawn = session(mown.server).world, { position } = mown.zombie()
    launchProjectile(lawn, definitions, lawn, { typeId: 'pvz:lawnmower', position: { x: position.x - 150, y: mowerY(pool, 1), row: 1 }, motion: STRAIGHT })
    run(mown.server, () => mown.zombie() === undefined, 300)
    assert.deepEqual([events(mown.server, 'zomboniExploded', 'zombieMowered', 'zombiePuffed').map(event => event.type), [...lawn.projectiles].length], [['zomboniExploded'], 1])
    // Zombie::ApplyBurn: a burning blast that takes all its health leaves its own charred remains.
    const burned = driver(1, 5), field = session(burned.server).world, at = burned.zombie().position
    explode(field, definitions, { x: at.x, y: at.y, row: 1 }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, field)
    burned.server.tick()
    assert.equal(burned.zombie(), undefined)
    assert.deepEqual(events(burned.server, 'zombieCharred', 'zomboniExploded').map(event => [event.type, event.data.typeId]), [['zombieCharred', 'pvz:zomboni']])
})

test("spikes pop its tires (DAMAGE_SPIKE): they are spent on it, it stops, and blows up 280 ticks on; a save keeps it there", () => {
    const { server, zombie } = driver(1, 8), game = session(server), { world } = game
    const spikes = planting.createPlant(game, 'pvz:spikeweed', 1, 7)
    run(server, () => zombie().state === 'dying', 600)
    const [popped] = events(server, 'zomboniPopped')
    // Past 600 it is never its other way (Rand(4) == 0 && mPosX < 600).
    assert.deepEqual([popped.data.typeId, popped.data.high, zombieBody(zombie()).clip, zombie().deathTicksRemaining], ['pvz:zomboni', undefined, 'popped', 279])
    assert.ok(zombie().health > 0, 'whatever health it has left')
    server.tick()
    assert.equal(world.plants.has(spikes), false, 'the spikeweed is gone with its spikes')
    const stood = zombie().position.x
    // Nothing hits it any more, it crushes nothing and lays no more ice.
    const nut = planting.createPlant(game, 'pvz:wallnut', 1, 7), ice = trails(server)![0].ticks
    for (let tick = 0; tick < 100; tick++) server.tick()
    assert.deepEqual([zombie().position.x, world.plants.has(nut), trails(server)![0].ticks], [stood, true, ice - 100])
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
    assert.equal(run(server, () => zombie() === undefined, 400), 178)
    assert.deepEqual(events(server, 'zomboniExploded').map(({ data }) => [data.x, data.high]), [[stood, undefined]])
    for (let tick = 0; tick < 178; tick++) restored.tick()
    assert.deepEqual(restored.snapshot().zombies, [])
    // Nearer the house than 600 it takes its other way once in four, and blows up as that has it.
    let high = 0
    for (let seed = 1; seed <= 24; seed++) {
        const near600 = new IntegratedGameServer(definitions, levels)
        near600.start({ ...options, randomSeed: seed })
        runCommand(near600, { type: 'completeIntro' })
        const id = addZombie(session(near600).world, session(near600).definitions, 'pvz:zomboni', { row: 1, column: 4 })[0]
        damageZombie(session(near600).world, definitions, id, 20, { spike: true })
        const body = zombieBody(session(near600).world.zombies.get(id)!).clip
        assert.ok(body === 'popped' || body === 'poppedHigh')
        if (body === 'poppedHigh') high++
    }
    assert.ok(high > 0 && high < 14, `${high} of 24 its other way`)
    // No save has one doing what it never does.
    const save = driver(1, 5).server.save() as unknown as { zombies: Array<Record<string, unknown>> }
    const load = (change: Record<string, unknown>) => () => new IntegratedGameServer(definitions, levels)
        .start({ ...options, save: { ...save, zombies: save.zombies.map(zombie => ({ ...zombie, ...change })) } as unknown as JsonValue })
    assert.throws(load({ state: 'eating' }), /is invalid for its kind/)
    assert.throws(load({ state: 'dying', deathTicksRemaining: 10 }), /is invalid for its kind/)
})

test("Not in the original: it runs a hostile zombie down as a zombie bites another (Zombie::EatZombie), its bite's 5 every 4 ticks through a shield, driving on, with no gulp, and every one it reaches at once", () => {
    const { server, zombie, id } = driver(1, 6), game = session(server), { world } = game
    const door = world.zombies.get(addZombie(game.world, game.definitions, 'pvz:screendoor', { row: 1, column: 2, team: 'plants' })[0])!
    const { health, shieldHealth } = door
    run(server, () => door.health < health)
    const from = zombie().age, x = zombie().position.x, bites: number[][] = []
    for (let tick = 0; tick < 16; tick++) {
        const before = door.health
        server.tick()
        if (door.health < before) bites.push([zombie().age - from, before - door.health])
    }
    assert.deepEqual(bites, [[4, 5], [8, 5], [12, 5], [16, 5]])
    assert.deepEqual([door.shieldHealth, zombie().state], [shieldHealth, 'walking'])
    assert.ok(zombie().position.x < x)
    run(server, () => door.health === 0)
    // No gulp as it is gone: one on it is the screen door zombie's own.
    assert.deepEqual(events(server, 'zombieAteZombie').filter(({ data }) => data.zombieId === id), [])
    // Every hostile zombie it reaches, at once.
    {
        const { server } = driver(1, 6), game = session(server), { world } = game
        const [a, b] = [0, 1].map(() => world.zombies.get(addZombie(game.world, game.definitions, 'pvz:normal', { row: 1, column: 6, team: 'plants' })[0])!)
        const health = a.health
        run(server, () => a.health < health || b.health < health, 8)
        assert.deepEqual([health - a.health, health - b.health], [5, 5])
    }
})

test("Not in the original: the plants' side's runs the zombies' down too, and two hostile zombonis run each other down, heard chewing as they first bite and every 152 ticks on", () => {
    const plants = driver(1, 1, 'plants'), { world } = session(plants.server)
    const normal = world.zombies.get(addZombie(session(plants.server).world, session(plants.server).definitions, 'pvz:normal', { row: 1, column: 6 })[0])!
    run(plants.server, () => normal.health === 0)
    assert.equal(plants.zombie().state, 'walking')
    // Its prey gone, with a chew still to come, the next it meets is heard as it first bites it.
    const next = world.zombies.get(addZombie(session(plants.server).world, session(plants.server).definitions, 'pvz:normal', { row: 1, column: 8 })[0])!, unbitten = next.health
    plants.server.drainEvents()
    run(plants.server, () => next.health < unbitten)
    assert.deepEqual(events(plants.server, 'zombieChewedZombie').filter(({ data }) => data.zombieId === plants.id).map(({ data }) => data.targetId), [next.id])
    const { server, zombie, id } = driver(1, 7), other = session(server).world.zombies.get(addZombie(session(server).world, session(server).definitions, 'pvz:zomboni', { row: 1, column: 1, team: 'plants' })[0])!
    // A zombie's chew as it first bites the one it runs down, then at its first bite 150 ticks on: its bites are 4 apart.
    const heard: number[] = []
    let first: number | undefined
    for (let tick = 0; tick < 3000 && heard.length < 3; tick++) {
        server.tick()
        if (first === undefined && other.health < 1350) first = zombie().age
        if (events(server, 'zombieChewedZombie').some(({ data }) => data.zombieId === id)) heard.push(zombie().age)
    }
    assert.ok(first !== undefined)
    assert.deepEqual(heard, [first, first + 152, first + 304])
    assert.deepEqual([zombie().state, other.state], ['walking', 'walking'])
    // Each as the other: the same bites, on the same ticks, whichever goes first.
    assert.ok(zombie().health < 1350 - 300)
    assert.equal(zombie().health, other.health)
})

test("Not in the original: running a zombie down it goes at `runDown.speedScale` of its speed at once, from the bite that finds one to the first that finds none; a save keeps it", () => {
    const { server, zombie } = driver(1, 6), game = session(server), { world } = game
    const bucket = world.zombies.get(addZombie(game.world, game.definitions, 'pvz:buckethead', { row: 1, column: 2, team: 'plants' })[0])!
    // Its step a tick, over its speed.
    const step = () => {
        const { x } = zombie().position
        server.tick()
        return (x - zombie().position.x) / zombie().speedPerTick
    }
    const before: number[] = []
    let scale = step()
    while (!zombie().runningDown && before.length < 3000) {
        before.push(scale)
        scale = step()
    }
    // Its own speed up to the tick it first bites, and `speedScale` of it from that tick on, with no step between.
    const { speedScale } = definitions.zombies['pvz:zomboni'].zomboni!.runDown
    const after = [scale, ...Array.from({ length: 80 }, step)]
    assert.ok(before.length > 0 && before.every(each => Math.abs(each - 1) < 1e-9), JSON.stringify(before.slice(-5)))
    assert.ok(after.every(each => Math.abs(each - speedScale) < 1e-9), JSON.stringify(after))
    assert.ok(bucket.health > 0)
    // A save keeps where it is in it.
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    for (let tick = 0; tick < 10; tick++) { server.tick(); restored.tick() }
    assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
    // Back to its own speed at once, at its first bite tick after its prey is gone.
    run(server, () => bucket.health === 0)
    assert.ok(run(server, () => !zombie().runningDown, 4) <= 4)
    near(step(), 1)
})
