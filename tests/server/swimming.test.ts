import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { planting } from '@/server/seeds/planting'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { LevelStateResource, RandomResource } from '@/server/state/resources'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { STRAIGHT } from '@/server/projectiles/motions'
import type { Dancer } from '@/server/zombies/Dancer'
import type { PoleVaulter } from '@/server/zombies/PoleVaulter'
import type { Zombie } from '@/server/zombies/Zombie'
import { zombieBody } from '@/server/zombies/animation'
import { zombiePartDropped } from '@/server/zombies/parts'
import { spawnZombie } from '@/server/zombies/spawn'
import { explode } from '@/server/combat/explosions'
import { freezeHostiles } from '@/server/combat/freeze'
import { isTargetableZombie } from '@/server/zombies/damage'
import { hasWater, isPoolRow, isWaterCell, mowerY, parseGameplayDefinitions, parseGameplayLevels, type Terrain, ZOMBIE_CLIPS, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { adventureSeeds } from './adventure-seeds'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const pool = definitions.boards['pvz:pool']
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool',
    randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ownedSeeds: adventureSeeds(levels, 'pvz:adventure-1-4') }
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session

/** The pool sandbox in play, and a zombie of `typeId` come on in row `row` (from 0) at x `x`, its tube as it is said (`/zombie`'s). */
function swimmer(typeId = 'normal', row = 2, x = 700, tube = ''): { server: IntegratedGameServer, zombie: () => Zombie } {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const world = session(server).world, id = spawnZombie(world, definitions, `pvz:${typeId}`, row, x, zombieRowY(pool, row), tube ? tube === 'tube' : undefined)
    // No mower to run it over as it comes out of the water at the house's end.
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    server.tick()
    server.drainEvents()
    return { server, zombie: () => session(server).world.zombies.get(id)! }
}

const splashes = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieSplashed').map(event => event.data.into)

test('a pool row is one all of whose cells are water, and the pool board has its two', () => {
    assert.deepEqual([-1, 0, 1, 2, 3, 4, 5, 6].map(row => isPoolRow(pool.terrain, row)), [false, false, false, true, true, false, false, false])
    const cell = pool.terrain.map((cells, row) => cells.map((_, column): Terrain => row === 1 && column === 4 ? 'water' : 'land'))
    assert.deepEqual([[1, 4], [1, 5], [1, 9], [1, -1], [6, 4]].map(([row, column]) => isWaterCell(cell, row, column)), [true, false, false, false, false])
    assert.equal(isPoolRow(cell, 1), false, 'a cell of water makes no pool row')
})

test('a board of no terrain is all land; one of its own has a known terrain for each of its cells', () => {
    const { terrain } = definitions.boards['pvz:frontyard']
    assert.deepEqual([terrain.length, hasWater(terrain), hasWater(pool.terrain)], [5, false, true])
    assert.ok(terrain.every(row => row.length === 9 && row.every(cell => cell === 'land')))
    const parse = (terrain: unknown) => () => parseGameplayDefinitions({ ...readGameplaySource('definitions'),
        boards: { ...readGameplaySource('definitions').boards, 'pvz:pool': { ...readGameplaySource('definitions').boards['pvz:pool'], terrain } } })
    const rows = pool.terrain
    for (const wrong of [rows.slice(1), [...rows, rows[0]], [rows[0].slice(1), ...rows.slice(1)]]) assert.throws(parse(wrong), /must have 6 rows of 9 cells/)
    for (const wrong of [[['lava', ...rows[0].slice(1)], ...rows.slice(1)], { rows: [2, 3] }, ['water', ...rows.slice(1)]]) assert.throws(parse(wrong), /terrain/)
})

test('Zombie::CheckForPool and UpdateZombiePool: in left of 680 a pixel a tick for 40, swimming there, and out as it reaches dry cells', () => {
    const { server, zombie } = swimmer()
    for (let tick = 0; tick < 1000 && zombie().sunk === undefined; tick++) server.tick()
    // Both x + 45 and x + 75 over water, x below 680: the tick it went in it stood at 679.
    assert.equal(zombie().poolHeight, 'in')
    assert.equal(zombie().sunk, 0)
    assert.deepEqual([server.snapshot().zombies[0].sunk, server.snapshot().zombies[0].poolHeight], [0, 'in'], 'its view sees it go in')
    assert.deepEqual(splashes(server), [true])
    assert.ok([ZOMBIE_CLIPS.walk, ZOMBIE_CLIPS.walk2].includes(zombieBody(zombie()).clip as 'walk'), 'it walks on as it goes down')
    const sunk: number[] = []
    for (let tick = 0; tick < 40; tick++) { server.tick(); sunk.push(zombie().sunk!) }
    assert.deepEqual(sunk, Array.from({ length: 40 }, (_, index) => index + 1))
    assert.equal(zombie().poolHeight, undefined)
    assert.equal(zombieBody(zombie()).clip, ZOMBIE_CLIPS.swim, 'all the way in, it swims')
    // The water hides its bottom: its rect is 40 down and 33 shorter (GetZombieRect).
    assert.deepEqual([server.snapshot().zombies[0].sunk, server.snapshot().zombies[0].poolHeight], [40, undefined])

    // A save keeps it in the water.
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    const again = [...session(restored).world.zombies][0]
    assert.deepEqual([again.sunk, again.poolHeight], [40, undefined])

    // Out at the left of the pool, by the same two points: a splash, its walk again, and a pixel up a tick.
    zombie().position.x = -4
    for (let tick = 0; tick < 100 && zombie().poolHeight !== 'out'; tick++) server.tick()
    assert.equal(zombie().poolHeight, 'out')
    assert.equal(server.snapshot().zombies[0].poolHeight, 'out')
    assert.deepEqual(splashes(server), [false])
    assert.notEqual(zombieBody(zombie()).clip, ZOMBIE_CLIPS.swim)
    for (let tick = 0; tick < 39; tick++) server.tick()
    assert.equal(zombie().sunk, 1)
    server.tick()
    assert.deepEqual([zombie().sunk, zombie().poolHeight], [undefined, undefined])
})

test('Zombie::CanTargetPlant and CheckIfPreyCaught: out of the water it reaches no plant in water, going in it does not eat', () => {
    const { server, zombie } = swimmer()
    const game = session(server), pad = planting.createPlant(game, 'pvz:lilypad', 2, 8)
    const states: string[] = []
    for (let tick = 0; tick < 1000 && zombie().state !== 'eating'; tick++) {
        server.tick()
        if (!states.includes(`${zombie().state}:${zombie().poolHeight ?? (zombie().sunk === undefined ? 'dry' : 'in water')}`)) {
            states.push(`${zombie().state}:${zombie().poolHeight ?? (zombie().sunk === undefined ? 'dry' : 'in water')}`)
        }
    }
    // On the deck it walks past the pad its bite reaches, going down it still walks, and once in it eats the pad.
    assert.deepEqual(states, ['walking:dry', 'walking:in', 'walking:in water', 'eating:in water'])
    assert.equal(zombie().sunk, 40)
    for (let tick = 0; tick < 200; tick++) server.tick()
    assert.ok((game.world.plants.get(pad)?.health ?? 0) < 300)
})

test('Zombie::CheckForPool with the board frozen: the zombie freezes on the edge as long and is chilled, and goes in after', () => {
    const { server, zombie } = swimmer()
    const level = session(server).world.resources.get(LevelStateResource)
    for (let tick = 0; tick < 1000 && Math.trunc(zombie().position.x) > 680; tick++) server.tick()
    level.iceTrap = { zombies: 250 }
    for (let tick = 0; tick < 10 && zombie().frozenTicks === undefined; tick++) server.tick()
    assert.equal(zombie().sunk, undefined)
    assert.ok(zombie().frozenTicks! > 240, 'frozen as long as the board')
    assert.equal(zombie().chilledTicks > 1900, true, 'ApplyChill(true)')
    assert.deepEqual(splashes(server), [])
    for (let tick = 0; tick < 400 && zombie().sunk === undefined; tick++) server.tick()
    assert.equal(zombie().poolHeight, 'in', 'it goes in once the ice is gone')
})

/** The state a game's random is in. */
const random = (server: IntegratedGameServer) => session(server).world.resources.get(RandomResource).snapshot()

test('Zombie::HitIceTrap in water (mInPool): frozen for 300 from as it goes in until it is out, cold already or not, without a draw', () => {
    const freeze = definitions.plants['pvz:iceshroom'].fuse!.freeze!
    const at: Record<string, (zombie: Zombie) => boolean> = {
        in: zombie => zombie.poolHeight === 'in', swimming: zombie => zombie.sunk === 40 && !zombie.poolHeight, out: zombie => zombie.poolHeight === 'out',
    }
    for (const type of ['ducky', 'normal', 'football']) for (const [name, reached] of Object.entries(at)) for (const cold of [false, true]) {
        const { server, zombie } = swimmer(type === 'ducky' ? 'normal' : type, 2, 700, type === 'ducky' ? 'tube' : 'notube'), { world } = session(server)
        for (let tick = 0; tick < 6000 && !reached(zombie()); tick++) server.tick()
        if (cold) zombie().chilledTicks = 100
        const before = random(server), health = zombie().health
        freezeHostiles(world, definitions, 'plants', freeze, world)
        assert.deepEqual([zombie().frozenTicks, zombie().chilledTicks, random(server)], [300, 2000, before], `${type} ${name}`)
        assert.ok(zombie().health < health || zombie().helmHealth, 'hurt all the same')
        for (let tick = 0; tick < 300; tick++) server.tick()
        assert.equal(zombie().frozenTicks, undefined)
        assert.equal(server.drainEvents().filter(event => event.type === 'iceReleased').length, 1, 'its ice breaks off as on land')
    }
    // On land, and by a freeze that says nothing of water, for a time drawn.
    const land = swimmer('normal', 1), { waterTicks: _, ...anywhere } = freeze, wet = swimmer()
    for (let tick = 0; tick < 1000 && wet.zombie().sunk !== 40; tick++) wet.server.tick()
    for (const [{ server, zombie }, by] of [[land, freeze], [wet, anywhere]] as const) {
        const before = random(server), { world } = session(server)
        freezeHostiles(world, definitions, 'plants', by, world)
        assert.ok(zombie().frozenTicks! >= 400 && zombie().frozenTicks! <= 600)
        assert.notDeepEqual(random(server), before)
    }
})

/** A lawn mower comes at the zombie, sinking there in water: what is heard of it, and the zombie's state after (none once it is gone). */
function mowed({ server, zombie }: ReturnType<typeof swimmer>, row = 2): { events: string[], state: string | undefined } {
    const { world } = session(server), { id, position } = zombie()
    server.drainEvents()
    launchProjectile(world, definitions, world, { typeId: 'pvz:lawnmower', position: { x: position.x, y: mowerY(pool, row), row }, motion: STRAIGHT })
    const events: string[] = []
    for (let tick = 0; tick < 60 && !events.some(type => type === 'zombiePuffed' || type === 'zombieMowered'); tick++) {
        server.tick()
        for (const { type, data } of server.drainEvents()) if (data.entityId === id || data.zombieId === id) events.push(type === 'zombiePartDropped' ? `${type}:${data.part}` : type)
    }
    return { events, state: world.zombies.get(id)?.state }
}

test('Zombie::MowDown in water (mInPool): a mower takes a zombie in a puff, and in a pool row nothing of it drops', () => {
    for (const type of ['normal', 'buckethead', 'screendoor', 'football']) {
        const wet = swimmer(type)
        for (let tick = 0; tick < 6000 && wet.zombie().sunk !== 40; tick++) wet.server.tick()
        assert.deepEqual(mowed(wet), { events: ['zombiePuffed'], state: undefined }, type)
    }
    // On its deck, and on its way out, which is in water still: flattened on the one, in a puff on the other.
    assert.equal(mowed(swimmer('normal', 2, 720)).state, 'mowered')
    const out = swimmer()
    for (let tick = 0; tick < 6000 && out.zombie().poolHeight !== 'out'; tick++) out.server.tick()
    assert.deepEqual(mowed(out), { events: ['zombiePuffed'], state: undefined })
    // In a row with water but no pool row: its parts drop too, going under.
    const pond = swimmer('buckethead', 1, 500), run = (...args: string[]) => executeDebugGameCommand(session(pond.server), { name: 'terrain', args })
    for (const column of ['5', '6', '7', '8']) run('water', '2', column)
    for (let tick = 0; tick < 60; tick++) pond.server.tick()
    assert.equal(pond.zombie().sunk, 40)
    const { events, state } = mowed(pond, 1)
    assert.deepEqual([events.slice().sort(), state], [['zombieHelmDropped', 'zombiePartDropped:arm', 'zombiePartDropped:head', 'zombiePuffed'], undefined])
})

test('Zombie::PlayDeathAnim in water: anim_waterdeath, its roll taken all the same, no fall, faded at once', () => {
    const { server, zombie } = swimmer()
    for (let tick = 0; tick < 1000 && !(zombie().sunk === 40 && zombie().poolHeight === undefined); tick++) server.tick()
    zombie().health = 0
    server.tick()
    const body = zombieBody(zombie()), clip = definitions.zombies['pvz:normal'].animation.clips.waterDeath
    assert.deepEqual([zombie().state, body.clip], ['dying', ZOMBIE_CLIPS.waterDeath])
    // Zombie::UpdateDeath: mZombieFade 10 in water, not 100.
    assert.equal(zombie().deathTicksRemaining, Math.ceil(clip.frames / body.rate * 100) + 10)
    const events: string[] = [], id = zombie().id
    for (let tick = 0; tick < 200 && session(server).world.zombies.get(id); tick++) {
        server.tick()
        events.push(...server.drainEvents().map(event => event.type))
    }
    assert.ok(!events.includes('zombieDying'), 'it marks no fall')
    // Saved as it goes down, it goes on from there; a clip that is no death of its own is none to have been saved on.
    const dying = swimmer()
    for (let tick = 0; tick < 1000 && !(dying.zombie().sunk === 40 && dying.zombie().poolHeight === undefined); tick++) dying.server.tick()
    dying.zombie().health = 0
    for (let tick = 0; tick < 20; tick++) dying.server.tick()
    const save = dying.server.save() as unknown as { zombies: Array<{ animations: Record<string, object> }> }, restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: save as unknown as JsonValue })
    for (let tick = 0; tick < 120; tick++) {
        dying.server.tick()
        restored.tick()
        assert.deepEqual(restored.snapshot().zombies, dying.server.snapshot().zombies)
    }
    assert.equal(restored.snapshot().zombies.length, 0)
    const zombies = save.zombies.map(zombie => ({ ...zombie, animations: { body: { clip: 'swim', time: 1, rate: 12 } } }))
    assert.throws(() => new IntegratedGameServer(definitions, levels).start({ ...options, save: { ...save, zombies } as unknown as JsonValue }), /invalid animation state/)
})

test('Zombie::ApplyBurn in water (mInPool): a burning blast takes a zombie out at once with its loot, leaving no charred remains', () => {
    const { server, zombie } = swimmer()
    for (let tick = 0; tick < 1000 && zombie().sunk === undefined; tick++) server.tick()
    server.drainEvents()
    const world = session(server).world, burned = zombie(), { position } = burned
    explode(world, definitions, { x: position.x, y: position.y, row: position.row }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, world)
    assert.equal(world.hasEntity(burned.id), false)
    assert.equal(burned.droppedLoot, true, 'DieWithLoot')
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieCharred' || event.type === 'zombieBurned'), [])
})

test('Zombie::DropHead and DropArm in water (mInPool): its parts drop in water from the tick it goes in', () => {
    const { server, zombie } = swimmer()
    const dropped = () => {
        zombiePartDropped(session(server).world, zombie().id, 'arm')
        return server.drainEvents().filter(event => event.type === 'zombiePartDropped').map(event => event.data.inWater)
    }
    assert.deepEqual(dropped(), [undefined], 'on the deck')
    for (let tick = 0; tick < 1000 && zombie().sunk === undefined; tick++) server.tick()
    server.drainEvents()
    assert.deepEqual(dropped(), [true], 'going in')
})

/** A pole vaulter over a lily pad in column `column` of a pool row: what is heard and seen of its jump, by the ticks since it took off. */
function vaulted(column: number): { heard: unknown[], from: number, sunk: Array<number | undefined> } {
    const { server, zombie } = swimmer('pole_vaulter')
    planting.createPlant(session(server), 'pvz:lilypad', 2, column)
    for (let tick = 0; tick < 3000 && zombie().state !== 'airborne'; tick++) {
        server.drainEvents()
        server.tick()
    }
    const heard: unknown[] = [], sunk: Array<number | undefined> = [], from = Math.trunc(zombie().position.x)
    for (let tick = 0; tick <= 240; tick++) {
        for (const { type, data } of server.drainEvents()) {
            if (type === 'zombieVaultSound') heard.push([tick, data.sound])
            if (type === 'zombieSplashed') heard.push([tick, data.jump ? 'lands' : data.into ? 'in' : 'out', data.x])
        }
        if (zombie().state === 'airborne') sunk.push(zombie().sunk)
        server.tick()
    }
    assert.equal(zombie().state, 'walking')
    return { heard, from, sunk }
}

test('Zombie::UpdateZombieDolphinRider: a pole vaulter in water is heard leaving it, and splashes where it lands as it comes down into it', () => {
    const { heard, from, sunk } = vaulted(4)
    assert.equal(from, 439)
    assert.deepEqual([...new Set(sunk)], [40], 'it stays as far down through its jump')
    // Its jump is 43 frames at 24 a second: leaving the water at 0.36 of them, its pole at 0.4, its feet in it at 0.74.
    assert.deepEqual(heard, [[65, 'water'], [72, 'polevault'], [133, 'lands', from - 150]], 'no step on grass, no splash as it leaves')
    // Over the first column's pad it lands past the pool: it comes out of the water there as any zombie does.
    const last = vaulted(0)
    assert.deepEqual(last.heard.map(event => (event as unknown[])[1]), ['water', 'polevault', 'out'])
})

test("a vault's times in water are parts of its jump, leaving it before it lands", () => {
    const source = readGameplaySource('definitions'), vault = (water: object) => () => parseGameplayDefinitions({ ...source, zombies: { ...source.zombies,
        'pvz:pole_vaulter': { ...source.zombies['pvz:pole_vaulter'], vault: { ...source.zombies['pvz:pole_vaulter'].vault, water } } } })
    assert.deepEqual(definitions.zombies['pvz:pole_vaulter'].vault!.water, { leaves: 0.36, lands: 0.74 })
    assert.throws(vault({ leaves: 0.8, lands: 0.71 }), /leaves must not be past its lands/)
    assert.throws(vault({ leaves: 0.4, lands: 1.2 }), /lands must be between 0 and 1/)
    assert.throws(vault({ leaves: 0.4 }), /lands/)
})

test('a pole vaulter jumps in water only once all the way in (HEIGHT_ZOMBIE_NORMAL): it runs past the last column, its pole kept', () => {
    const { server, zombie } = swimmer('pole_vaulter'), vaulter = zombie() as PoleVaulter
    const pad = planting.createPlant(session(server), 'pvz:lilypad', 2, 8)
    planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    for (let tick = 0; tick < 3000 && vaulter.state !== 'airborne'; tick++) {
        server.tick()
        if (vaulter.poolHeight !== undefined) assert.deepEqual([vaulter.state, vaulter.hasPole], ['walking', true])
    }
    assert.equal(Math.trunc(vaulter.position.x), 439, 'it jumps over the next one')
    assert.equal(session(server).world.plants.get(pad)!.health, 300)
})

test('a dancer goes into the water dancing on: neither in nor out does it change what it plays', () => {
    const { server, zombie } = swimmer('dancer')
    const played: string[] = []
    for (let tick = 0; tick < 3000 && !(zombie().sunk === 40 && zombie().poolHeight === undefined); tick++) {
        const before = zombieBody(zombie())
        server.tick()
        if (zombie().poolHeight === undefined && zombie().sunk === 40) played.push(before.clip, zombieBody(zombie()).clip)
    }
    assert.deepEqual(played, [ZOMBIE_CLIPS.moonwalk, ZOMBIE_CLIPS.moonwalk], 'it moonwalks on as it is all the way in')
})

test('a dancer calls up no backup dancer where one would be over water, from dry ground or from the water', () => {
    // The rows of the troupe it first calls up, from row `row` at x 600 (rows 2 and 3 are the pool's).
    const calledUp = (row: number) => {
        const { server } = swimmer('dancer', row, 600)
        for (let tick = 0; tick < 3000; tick++) {
            server.tick()
            const ids = server.drainEvents().filter(event => event.type === 'dancerCalledUp').map(event => Number(event.data.entityId))
            if (!ids.length) continue
            return ids.map(id => session(server).world.zombies.get(id)!.position.row).sort()
        }
        return undefined
    }
    assert.deepEqual(calledUp(1), [0, 1, 1], 'on dry ground; none into the pool row below')
    assert.deepEqual(calledUp(2), [1], 'in water, only the one above on dry ground')
})

test('a dancer calls up a backup dancer on the deck of a pool row, and waits for none where one would be over water', () => {
    const calledUp = (row: number, x: number) => {
        const { server, zombie } = swimmer('dancer', row, x), dancer = zombie() as Dancer
        // It snaps its fingers here and now.
        dancer.phaseTicks = 1
        const places: number[][] = []
        for (let tick = 0; tick < 1500 && !places.length; tick++) {
            server.tick()
            for (const event of server.drainEvents().filter(event => event.type === 'dancerCalledUp')) {
                const { position } = session(server).world.zombies.get(Number(event.data.entityId))!
                places.push([position.row, position.x])
            }
        }
        // Past its hold, it goes by the beat, calling up what its troupe is missing (NeedsMoreBackupDancers).
        for (let tick = 0; tick < 250; tick++) server.tick()
        assert.notEqual(dancer.phase, 'hold')
        return { places, missing: dancer.troupe!.filter(id => id === null).length, waits: dancer.summonTicks !== undefined }
    }
    assert.deepEqual(calledUp(1, 760), { places: [[0, 760], [2, 760], [1, 660], [1, 860]], missing: 0, waits: false }, 'one on the deck of the pool row below')
    assert.deepEqual(calledUp(2, 760), { places: [[1, 760], [3, 760], [2, 860]], missing: 1, waits: false }, 'from the deck, none into the water ahead')
    assert.deepEqual(calledUp(2, 600), { places: [[1, 600], [2, 700]], missing: 2, waits: false }, 'from the water, one on the deck behind')
})

test('any zombie goes into the water, one without a swim on its walk; a dancer and a pole vaulter too', () => {
    for (const typeId of ['pole_vaulter', 'newspaper', 'dancer']) {
        const { server, zombie } = swimmer(typeId)
        for (let tick = 0; tick < 3000 && !(zombie().sunk === 40 && zombie().poolHeight === undefined); tick++) server.tick()
        assert.equal(zombie().sunk, 40, typeId)
        assert.notEqual(zombieBody(zombie()).clip, ZOMBIE_CLIPS.swim, typeId)
    }
})

/** The zombie of `swimmer`, all the way into the water. */
function swum(...args: Parameters<typeof swimmer>): ReturnType<typeof swimmer> {
    const game = swimmer(...args)
    for (let tick = 0; tick < 3000 && !(game.zombie().sunk === 40 && game.zombie().poolHeight === undefined); tick++) game.server.tick()
    assert.equal(game.zombie().sunk, 40)
    game.server.drainEvents()
    return game
}

const TUBED = ['normal', 'flag', 'conehead', 'buckethead', 'screendoor']

test('Zombie::LoadPlainZombieReanim: the plain zombies that come on in a pool row wear a ducky tube, no others and nowhere else', () => {
    assert.deepEqual(Object.keys(definitions.zombies).filter(id => definitions.zombies[id].tube).sort(), TUBED.map(id => `pvz:${id}`).sort())
    for (const typeId of Object.keys(definitions.zombies).map(id => id.slice(4))) {
        const { server, zombie } = swimmer(typeId), worn = TUBED.includes(typeId) ? true : undefined
        assert.deepEqual([zombie().tube, server.snapshot().zombies[0].tube], [worn, worn], `${typeId} in a pool row`)
        assert.deepEqual([swimmer(typeId, 1).zombie().tube, swimmer(typeId, 5).zombie().tube], [undefined, undefined], `${typeId} elsewhere`)
    }
})

test("a zombie seed's zombie wears no ducky tube, a tube seed's wears one, in any row", () => {
    const seeds = Object.entries(definitions.seeds).flatMap(([id, seed]) => seed.kind === 'zombie' && seed.tube ? [{ id, zombie: seed.id, sunCost: seed.sunCost }] : [])
    assert.deepEqual(seeds, TUBED.map(type => ({ id: `pvz:ducky_tube${type === 'normal' ? '' : `_${type}`}`, zombie: `pvz:${type}`, sunCost: definitions.seeds[`pvz:${type}`].sunCost })))
    const placing = [['pvz:normal', 'pvz:normal', undefined], ['pvz:football', 'pvz:football', undefined], ...seeds.map(({ id, zombie }) => [id, zombie, true] as const)] as const
    for (const [seedId, typeId, tube] of placing) {
        for (const row of [1, 2]) {
            const { server } = swimmer('dancer', 5)
            executeDebugGameCommand(session(server), { name: 'seed', args: ['1', seedId] })
            executeDebugGameCommand(session(server), { name: 'sun', args: ['set', '9990'] })
            assert.equal(runCommand(server, { type: 'selectSeed', seedId }), undefined)
            assert.equal(runCommand(server, { type: 'placePlant', row, column: 8 }), undefined)
            const placed = server.snapshot().zombies.at(-1)!
            assert.deepEqual([placed.row, placed.typeId, placed.tube], [row, typeId, tube], `${seedId} in ${row}`)
        }
    }
})

test('one that can wear a ducky tube and has none walks, eats and dies in water as any without one', () => {
    const { server, zombie } = swum('normal', 2, 700, 'notube'), clip = () => zombieBody(zombie()).clip
    assert.ok(['walk', 'walk2'].includes(clip()), 'on its walk')
    const pad = planting.createPlant(session(server), 'pvz:lilypad', 2, 7)
    for (let tick = 0; tick < 1000 && zombie().state !== 'eating'; tick++) server.tick()
    session(server).world.destroyEntity(pad)
    for (let tick = 0; tick < 10 && zombie().state === 'eating'; tick++) server.tick()
    assert.ok(['walk', 'walk2'].includes(clip()), 'and walks on after eating')
    zombie().health = 0
    server.tick()
    assert.ok([ZOMBIE_CLIPS.death, ZOMBIE_CLIPS.death2, ZOMBIE_CLIPS.superLongDeath].includes(clip() as 'death'), clip())
    // Zombie::UpdateDeath: its fall is heard on land alone (mInPool).
    const falls = (game: IntegratedGameServer) => {
        const heard: string[] = []
        for (let tick = 0; tick < 1200 && [...session(game).world.zombies].length; tick++) {
            game.tick()
            heard.push(...game.drainEvents().map(event => event.type))
        }
        return heard.filter(type => type === 'zombieDying').length
    }
    server.drainEvents()
    assert.equal(falls(server), 0)
    const dry = swimmer('normal', 1)
    dry.zombie().health = 0
    assert.equal(falls(dry.server), 1)
    const tubed = swum('normal', 2, 700, 'tube')
    assert.equal(zombieBody(tubed.zombie()).clip, ZOMBIE_CLIPS.swim)
    // A tube on land changes nothing it does there.
    const land = swimmer('normal', 1, 700, 'tube')
    assert.equal(land.zombie().tube, true)
    for (let tick = 0; tick < 300; tick++) land.server.tick()
    assert.deepEqual([land.zombie().sunk, ['walk', 'walk2'].includes(zombieBody(land.zombie()).clip)], [undefined, true])
})

test('a save keeps a ducky tube, and only on a zombie that can wear one', () => {
    const { server } = swimmer('normal', 1, 700, 'tube')
    const save = server.save() as unknown as { zombies: Array<{ typeId: string, tube?: unknown }> }
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: save as unknown as JsonValue })
    assert.equal(restored.snapshot().zombies[0].tube, true)
    const start = (zombie: object) => new IntegratedGameServer(definitions, levels)
        .start({ ...options, save: { ...save, zombies: save.zombies.map(saved => ({ ...saved, ...zombie })) } as unknown as JsonValue })
    start({})
    assert.throws(() => start({ tube: false }), /tube must be true/)
    assert.throws(() => start({ typeId: 'pvz:newspaper' }), /invalid for the level/)
})

test("/zombie puts a zombie down without a ducky tube and a tube seed's with one, in any row, in a cell or from the right", () => {
    const { server } = swimmer('normal', 1)
    const run = (name: string, ...at: string[]) => {
        assert.equal(executeDebugGameCommand(session(server), { name: 'zombie', args: [name, ...at] }).ok, true, name)
        const { typeId, row, tube } = server.snapshot().zombies.at(-1)!
        return [typeId, row, tube]
    }
    for (const type of TUBED) for (const at of [['2'], ['3'], ['2', '9'], ['3', '9'], ['3', '9', 'plants']]) {
        assert.deepEqual(run(type, ...at), [`pvz:${type}`, Number(at[0]) - 1, undefined])
        assert.deepEqual(run(`ducky_tube${type === 'normal' ? '' : `_${type}`}`, ...at), [`pvz:${type}`, Number(at[0]) - 1, true])
    }
    assert.deepEqual(run('football', '3'), ['pvz:football', 2, undefined])
    const { ok, failure } = executeDebugGameCommand(session(server), { name: 'zombie', args: ['ducky_tube_football', '3'] })
    assert.deepEqual([ok, failure], [false, 'condition'])
})

test('a tube seed needs a zombie that can wear one, which needs a swim', () => {
    const source = readGameplaySource('definitions') as { seeds: Record<string, object>, zombies: Record<string, object> }
    const parse = (seeds: object, zombies: object = {}) => () => parseGameplayDefinitions({ ...source, seeds: { ...source.seeds, ...seeds }, zombies: { ...source.zombies, ...zombies } })
    parse({})()
    const seed = source.seeds['pvz:ducky_tube']
    assert.throws(parse({ 'pvz:ducky_tube': { ...seed, id: 'pvz:football' } }), /ducky_tube.tube needs a zombie that can wear a ducky tube/)
    assert.throws(parse({ 'pvz:ducky_tube': { ...seed, tube: false } }), /tube must be true/)
    assert.throws(parse({ 'pvz:grave': { ...source.seeds['pvz:grave'], tube: true } }), /grave.tube is for zombie seeds/)
    assert.throws(parse({}, { 'pvz:newspaper': { ...source.zombies['pvz:newspaper'], tube: true } }), /newspaper.tube needs a swim/)
})

/** A pool game with a grave in each of `cells`, risen, its other zombies gone. */
function graves(cells: Array<[number, number, string?]>): IntegratedGameServer {
    const { server } = swimmer('normal', 5)
    executeDebugGameCommand(session(server), { name: 'kill', args: [] })
    for (const [row, column, team] of cells) executeDebugGameCommand(session(server), { name: 'griditem', args: ['grave', `${row + 1}`, `${column + 1}`, ...(team ? [team] : [])] })
    for (let tick = 0; tick < 150; tick++) server.tick()
    server.drainEvents()
    return server
}

test('an ice-shroom freezes a plant in water as a zombie there, for 300 whatever it was; one on a lily pad as on land', () => {
    const freeze = definitions.plants['pvz:iceshroom'].fuse!.freeze!, between = (ticks: number, { min, max }: { min: number, max: number }) => ticks >= min && ticks <= max
    const server = swimmer().server, game = session(server), { world } = game
    const put = (id: string, row: number, column: number, team?: 'zombies') => planting.createPlant(game, `pvz:${id}`, row, column, team)
    const pad = put('lilypad', 2, 1), held = put('lilypad', 2, 2), shooter = put('peashooter', 2, 2), dying = put('lilypad', 3, 4), onDying = put('wallnut', 3, 4)
    const cold = put('peashooter', 3, 1), coldShooter = put('peashooter', 1, 1), bare = put('peashooter', 2, 5), bomb = put('cherrybomb', 2, 6)
    const theirs = put('peashooter', 2, 7, 'zombies')
    // Lily pads of a kind the ice does not spare, as a Mod's: in water, on land, and one it takes.
    const soft = put('lilypad', 3, 6), dry = put('lilypad', 1, 2)
    for (const id of [soft, dry, dying]) world.plants.get(id)!.keptFromIce = () => false
    for (const id of [cold, coldShooter]) world.plants.get(id)!.chilledTicks = 500
    world.plants.get(dying)!.health = freeze.damage
    freezeHostiles(world, definitions, 'zombies', freeze, world)
    const frozen = (id: number) => world.plants.get(id)?.frozenTicks
    assert.deepEqual([bare, cold, soft].map(frozen), [300, 300, 300], 'in water with no pad under it, and a pad')
    for (const id of [shooter, onDying, dry]) assert.ok(between(frozen(id)!, freeze.ticks), `on a pad, or a pad on land: ${frozen(id)}`)
    assert.ok(between(frozen(coldShooter)!, freeze.coldTicks))
    assert.equal(world.plants.get(dying), undefined, 'the ice took the pad, which held it as it froze')
    for (const id of [bomb, pad, held]) {
        const { frozenTicks, chilledTicks, health, maxHealth } = world.plants.get(id)!
        assert.deepEqual([frozenTicks, chilledTicks, health], [undefined, freeze.chillTicks, maxHealth], 'kept from the ice, in water too')
    }
    assert.equal(frozen(theirs), undefined, 'of its own side')
    for (const id of [soft, shooter, bare]) assert.equal(world.plants.get(id)!.chilledTicks, freeze.chillTicks)
    assert.equal(world.plants.get(bare)!.health, 300 - freeze.damage)
    // A freeze that says nothing of water freezes it as on land.
    const { waterTicks: _, ...anywhere } = freeze, other = swimmer().server
    const lone = planting.createPlant(session(other), 'pvz:peashooter', 2, 1)
    freezeHostiles(session(other).world, definitions, 'zombies', anywhere, session(other).world)
    assert.ok(between(session(other).world.plants.get(lone)!.frozenTicks!, freeze.ticks))
})

/** Its graves' zombies come up, and none out of the pool besides: the board keeps the zombies frozen as they do. */
function open(server: IntegratedGameServer): boolean {
    const level = session(server).world.resources.get(LevelStateResource)
    level.iceTrap = { zombies: 1 }
    const { ok } = executeDebugGameCommand(session(server), { name: 'raisezombies', args: [] })
    delete level.iceTrap
    return ok
}

test('Zombie::RiseFromGrave in the pool: out of a grave in water it comes up swimming, over 50 ticks, with seaweed, and splashes but once', () => {
    const server = graves([[2, 4], [1, 4]]), { world } = session(server)
    assert.equal(open(server), true)
    const [wet, dry] = [2, 1].map(row => [...world.zombies].find(zombie => zombie.position.row === row)!)
    assert.deepEqual([wet.riseTicks, wet.sunk, wet.poolHeight, wet.tube, wet.seaweed, zombieBody(wet).clip], [50, 40, undefined, true, true, ZOMBIE_CLIPS.swim])
    assert.deepEqual([dry.riseTicks, dry.sunk, dry.tube, dry.seaweed, ['walk', 'walk2'].includes(zombieBody(dry).clip)], [150, undefined, undefined, undefined, true])
    assert.ok(['pvz:normal', 'pvz:conehead', 'pvz:buckethead'].includes(wet.typeId))
    const shown = () => { const { riseTicks, sunk, seaweed } = server.snapshot().zombies.find(zombie => zombie.row === 2)!; return [riseTicks, sunk, seaweed] }
    assert.deepEqual(shown(), [50, 40, true])
    const { x } = wet.position
    const events: string[] = server.drainEvents().map(event => event.type)
    assert.equal(events.filter(type => type === 'zombieRoseFromGrave').length, 2)
    for (let tick = 0; tick < 49; tick++) server.tick()
    assert.deepEqual([wet.riseTicks, wet.position.x, shown()], [1, x, [1, 40, true]], 'it stands still as it comes')
    // A save keeps it coming, with its seaweed.
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options, save: server.save() as unknown as JsonValue })
    const again = [...session(restored).world.zombies].find(zombie => zombie.position.row === 2)!
    assert.deepEqual([again.riseTicks, again.sunk, again.seaweed], [1, 40, true])
    server.tick()
    assert.deepEqual([wet.riseTicks, shown()], [0, [undefined, 40, true]])
    for (let tick = 0; tick < 100; tick++) server.tick()
    assert.ok(wet.position.x < x, 'then it swims on')
    assert.deepEqual([wet.sunk, wet.poolHeight, zombieBody(wet).clip], [40, undefined, ZOMBIE_CLIPS.swim])
    assert.deepEqual(splashes(server), [], 'going into no water: its grave is in it')
})

test('out of a grave in water at either end of its row, and on either side', () => {
    const server = graves([[2, 0], [3, 8], [2, 5, 'plants']]), { world } = session(server)
    open(server)
    for (const zombie of world.zombies) assert.deepEqual([zombie.riseTicks, zombie.sunk, zombie.seaweed], [50, 40, true])
    for (let tick = 0; tick < 60; tick++) server.tick()
    for (const zombie of world.zombies) assert.deepEqual([zombie.riseTicks, zombie.sunk, zombie.poolHeight], [0, 40, undefined], `at ${zombie.position.x}`)
})

test('one coming up out of water takes no damage nor ice, and a burning blast takes it whole', () => {
    const server = graves([[2, 4]]), { world } = session(server)
    open(server)
    const zombie = [...world.zombies][0]
    const freeze = definitions.plants['pvz:iceshroom'].fuse!.freeze!, { health, helmHealth } = zombie
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.equal(isTargetableZombie(zombie, 'plants'), false, 'nothing aims at it')
    freezeHostiles(world, definitions, 'plants', freeze, world)
    assert.deepEqual([zombie.health, zombie.helmHealth, zombie.frozenTicks, zombie.chilledTicks], [health, helmHealth, undefined, 0])
    server.drainEvents()
    const { position } = zombie
    explode(world, definitions, { x: position.x, y: position.y, row: position.row }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, world)
    assert.equal(world.hasEntity(zombie.id), false)
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieCharred' || event.type === 'zombieBurned'), [], 'leaving nothing charred')
})

/** A pool game in play with nothing on its lawn, and what a zombie put down there by `put` is as it is put down. */
function putDown(put: (game: Session, server: IntegratedGameServer) => unknown): { server: IntegratedGameServer, zombie: Zombie, events: Array<{ type: string, data: Record<string, unknown> }> } {
    const { server } = swimmer('normal', 5), game = session(server)
    executeDebugGameCommand(game, { name: 'kill', args: [] })
    for (const name of ['cooldown', 'suncost']) executeDebugGameCommand(game, { name, args: [] })
    server.drainEvents()
    put(game, server)
    return { server, zombie: [...game.world.zombies].at(-1)!, events: server.drainEvents().map(event => ({ type: event.type, data: event.data as Record<string, unknown> })) }
}
const command = (...args: string[]) => (game: Session) => assert.equal(executeDebugGameCommand(game, { name: 'zombie', args }).ok, true, args.join(' '))

test('a zombie put down over water is in it at once, as deep as it swims and setting off there, with one splash', () => {
    for (const [args, clips, tube] of [
        [['ducky_tube', '3', '5'], ['swim'], true], [['normal', '3', '5'], ['walk', 'walk2'], undefined], [['ducky_tube_screendoor', '4', '9'], ['swim'], true],
        [['football', '3', '5'], ['swim'], undefined], [['newspaper', '4', '1'], ['walk'], undefined], [['pole_vaulter', '3', '9'], ['run'], undefined],
        [['dancer', '4', '5'], ['moonwalk'], undefined], [['ducky_tube', '3', '9', 'plants'], ['swim'], true], [['football', '3', '9', 'plants'], ['swim'], undefined],
    ] as const) {
        const { server, zombie, events } = putDown(command(...args)), name = args.join(' ')
        assert.deepEqual([zombie.sunk, zombie.poolHeight, zombie.tube, zombie.seaweed], [40, undefined, tube, undefined], name)
        assert.ok((clips as readonly string[]).includes(zombieBody(zombie).clip), `${name}: ${zombieBody(zombie).clip}`)
        assert.deepEqual(events.filter(({ type }) => type === 'zombieSplashed').map(({ data }) => [data.into, data.x, data.row]),
            [[false, Math.trunc(zombie.position.x), zombie.position.row]], name)
        for (let tick = 0; tick < 5; tick++) server.tick()
        assert.deepEqual([zombie.sunk, zombie.poolHeight, splashes(server)], [40, undefined, []], `${name} stays in it`)
    }
})

test('on land, and come on from the right of the row, a zombie is not put in the water', () => {
    for (const args of [['normal', '2', '5'], ['normal', '3']]) {
        const { zombie, events } = putDown(command(...args))
        assert.deepEqual([zombie.sunk, events.filter(({ type }) => type === 'zombieSplashed')], [undefined, []], args.join(' '))
    }
})

test("a zombie seed's zombie goes straight into the water, with the board frozen too, and a pole vaulter there jumps", () => {
    const seed = (seedId: string, row: number, column: number) => (game: Session, server: IntegratedGameServer) => {
        executeDebugGameCommand(game, { name: 'seed', args: ['1', seedId] })
        assert.equal(runCommand(server, { type: 'selectSeed', seedId }), undefined)
        assert.equal(runCommand(server, { type: 'placePlant', row, column }), undefined)
    }
    const { zombie, events } = putDown(seed('pvz:normal', 2, 4))
    assert.deepEqual([zombie.sunk, zombie.tube, events.filter(({ type }) => ['zombieSplashed', 'zombiePlaced'].includes(type)).map(({ type }) => type)], [40, undefined, ['zombieSplashed', 'zombiePlaced']])
    assert.equal(putDown(seed('pvz:ducky_tube', 2, 4)).zombie.sunk, 40)
    assert.equal(putDown(seed('pvz:normal', 1, 4)).zombie.sunk, undefined)
    const frozen = putDown((game, server) => {
        game.world.resources.get(LevelStateResource).iceTrap = { zombies: 250 }
        seed('pvz:normal', 2, 4)(game, server)
    })
    assert.deepEqual([frozen.zombie.sunk, frozen.zombie.frozenTicks], [40, undefined])
    const vaulter = putDown((game, server) => {
        planting.createPlant(game, 'pvz:lilypad', 2, 4)
        seed('pvz:pole_vaulter', 2, 5)(game, server)
    })
    for (let tick = 0; tick < 400 && vaulter.zombie.state !== 'airborne'; tick++) vaulter.server.tick()
    assert.equal(vaulter.zombie.state, 'airborne')
})

test('the football zombie swims all the way in, on a swim made from its run, as fast, and runs again as it comes out', () => {
    const { clips } = definitions.zombies['pvz:football'].animation
    assert.deepEqual([clips.swim.frames, clips.swim.ground], [clips.walk.frames, clips.walk.ground])
    const { server, zombie } = swimmer('football'), clip = () => zombieBody(zombie()).clip
    for (let tick = 0; tick < 1000 && zombie().sunk === undefined; tick++) server.tick()
    assert.equal(clip(), ZOMBIE_CLIPS.walk, 'it runs as it goes down')
    for (let tick = 0; tick < 40; tick++) server.tick()
    assert.deepEqual([zombie().sunk, zombie().poolHeight, clip()], [40, undefined, ZOMBIE_CLIPS.swim])
    // As fast as it runs on land: how far each goes over three rounds of its clip (30 frames at some 31.6 a second).
    const land = swimmer('football', 1)
    const goes = (game: typeof land) => {
        const from = game.zombie().position.x
        for (let tick = 0; tick < 285; tick++) game.server.tick()
        return from - game.zombie().position.x
    }
    const swum = goes({ server, zombie }), run = goes(land)
    assert.ok(swum > 90 && Math.abs(swum - run) < 3, `${swum} and ${run}`)
    zombie().position.x = -4
    for (let tick = 0; tick < 100 && zombie().poolHeight !== 'out'; tick++) server.tick()
    assert.equal(clip(), ZOMBIE_CLIPS.walk)
})
