import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { freezeHostiles } from '@/server/combat/freeze'
import { zombieRect } from '@/server/combat/targets'
import { plantInPlay } from '@/server/level/lawn'
import { chillPlant } from '@/server/plants/chill'
import type { Plant } from '@/server/plants/Plant'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { PotatoMine } from '@/server/plants/PotatoMine'
import { Squash } from '@/server/plants/Squash'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { Newspaper } from '@/server/zombies/Newspaper'
import { PoleVaulter } from '@/server/zombies/PoleVaulter'
import { spawnZombie } from '@/server/zombies/spawn'
import { parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const options = (levelId: string, save?: JsonValue): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...(save === undefined ? {} : { save }) })
/** The ticks its phases start on, from the one it finds something on, and the one it crushes what is under it on. */
const CROUCHES = 80, LEAPS = 125, FALLS = 175, STRIKES = 180, LANDS = 185, GOES = 285

/** A sandbox in play, its mowers gone, with a squash in `row` and column 4: its attack rect is 20 to 65 from its corner. */
function begin({ levelId = 'pvz:sandbox-day', row = 2, column = 4, side, pad = false }: { levelId?: string, row?: number, column?: number, side?: 'zombies', pad?: boolean } = {}) {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options(levelId))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = definitions.boards[levels.levels[levelId].board]
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, atColumn = column, team: 'zombies' | undefined = side, atRow = row) =>
        world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, atRow, atColumn, team))!
    if (pad) put('lilypad')
    const squash = put('squash') as Squash, corner = { ...squash.position }
    /** A zombie standing, its body's left edge `x` from the squash's corner. */
    const zombie = (x: number, { typeId = 'pvz:normal', team, atRow = row, speed = 0 }: { typeId?: string, team?: 'plants', atRow?: number, speed?: number } = {}) => {
        const made = world.zombies.get(spawnZombie(world, definitions, typeId, atRow, 400, zombieRowY(board, atRow)))!
        if (team) made.team = team
        made.position.x += corner.x + x - zombieRect(world, definitions, made).x
        made.speedPerTick = speed
        return made
    }
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    const events = (...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))
    const alive = (plant: Plant) => plantInPlay(world, plant.id) === plant
    server.drainEvents()
    return { server, world, squash, corner, put, zombie, tick, events, alive, board }
}
/** Whether a squash that has had a tick has found something. */
const found = (squash: Squash) => squash.phase !== 'waiting'

test('the squash is a plant of its own kind, with the original’s numbers', () => {
    assert.ok(new PlantRegistry().factory(definitions).create('pvz:squash') instanceof Squash)
    const { maxHealth, squash } = definitions.plants['pvz:squash']
    assert.deepEqual([maxHealth, squash], [300, {
        attack: { x: 20, y: 0, width: 45, height: 80 }, damage: 1800, reach: 70, targeting: { eatingExtraRange: 40, insetKey: 'pvz:squash', submerged: true },
        lookTicks: 80, crouchTicks: 45, riseTicks: 50, hoverTicks: 20, fallTicks: 10, hitTicks: 5, restTicks: 100,
    }])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:squash']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [17, 50, 3000, 2000])
    assert.deepEqual(['pole_vaulter', 'football', 'normal'].map(id => definitions.zombies[`pvz:${id}`].squash), [{ behind: 60 }, { behind: 60, margin: 20 }, undefined])
    const bad = (change: (source: Record<string, any>) => void) => () => {
        const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
        change(source)
        return parseGameplayDefinitions(source)
    }
    assert.throws(bad(({ plants }) => { plants['pvz:squash'].squash.hoverTicks = 50 }), /squash\.hoverTicks must be less than riseTicks/)
    assert.throws(bad(({ plants }) => { plants['pvz:squash'].squash.hitTicks = 11 }), /squash\.hitTicks must not exceed fallTicks/)
    assert.throws(bad(({ zombies }) => { zombies['pvz:normal'].squash = { near: 1 } }), /squash\.near is not supported/)
    assert.throws(bad(({ zombies }) => { zombies['pvz:normal'].squash = { behind: 0 } }), /squash\.behind/)
})

test('it looks, crouches, leaps over what is near, falls on it and lies there, a tick at a time as the original’s', () => {
    const { world, squash, corner, zombie, tick, events } = begin()
    tick(50)
    assert.deepEqual([squash.phase, squash.state, squash.animations!.body.clip], ['waiting', 'idle', 'idle'], 'nothing near')
    const victim = zombie(100)
    tick()
    // Its middle, 21 right of its left edge, less half the squash's width.
    assert.deepEqual([squash.phase, squash.phaseTicks, squash.target, squash.targetX, squash.animations!.body.clip], ['look-ahead', 80, victim.id, corner.x + 81, 'lookRight'])
    assert.deepEqual(events('squashLooked').map(event => event.data), [{ entityId: squash.id, typeId: 'pvz:squash' }])
    tick(CROUCHES)
    assert.deepEqual([squash.phase, squash.animations!.body.clip], ['crouching', 'jumpUp'])
    tick(LEAPS - CROUCHES - 1)
    assert.deepEqual([squash.state, { ...squash.position }], ['idle', corner])
    tick()
    assert.deepEqual([squash.phase, squash.state, { ...squash.position }, squash.animations!.body.clip], ['rising', 'airborne', corner, 'jumpUp'])
    // Up over where it comes down 30 ticks on, half the way at 15, and there it stays.
    const place = () => [squash.position.x - corner.x, squash.position.y - corner.y, squash.position.row]
    tick(15)
    assert.deepEqual(place(), [41, -56, 2])
    tick(15)
    assert.deepEqual(place(), [81, -112, 2])
    tick(19)
    assert.deepEqual([squash.phase, ...place()], ['rising', 81, -112, 2])
    tick()
    assert.deepEqual([squash.phase, ...place(), squash.animations!.body.clip], ['falling', 81, -112, 2, 'jumpDown'])
    tick(STRIKES - FALLS - 1)
    assert.equal(world.zombies.get(victim.id), victim)
    tick()
    assert.deepEqual([world.zombies.get(victim.id), ...place()], [undefined, 81, -52, 2], 'half way down it crushes it, leaving no body')
    assert.deepEqual(events('squashLanded'), [])
    tick(LANDS - STRIKES)
    assert.deepEqual([squash.phase, ...place()], ['landed', 81, 8, 2])
    assert.deepEqual(events('squashLanded').map(event => event.data), [{ entityId: squash.id, typeId: 'pvz:squash', x: corner.x + 81, y: corner.y + 8, row: 2 }])
    tick(GOES - LANDS - 1)
    assert.equal(world.plants.get(squash.id), squash)
    tick()
    assert.equal(world.plants.get(squash.id), undefined)
})

test('Plant::FindSquashTarget: on its row, 70 from its attack rect, 110 for one eating, and behind it no further than it reaches', () => {
    const finds = (x: number, change: Parameters<ReturnType<typeof begin>['zombie']>[1] = {}, more: (zombie: ReturnType<ReturnType<typeof begin>['zombie']>) => void = () => {}) => {
        const { squash, zombie, tick } = begin()
        more(zombie(x, change))
        tick()
        return found(squash)
    }
    assert.deepEqual([finds(135), finds(136)], [true, false], 'its attack rect ends at 65')
    const eats = (zombie: { state: string }) => { zombie.state = 'eating' }
    assert.deepEqual([finds(175, {}, eats), finds(176, {}, eats)], [true, false])
    // Its body is 42 wide: its right edge at 20, where the attack rect starts.
    assert.deepEqual([finds(-22), finds(-23)], [true, false])
    assert.deepEqual([finds(100, { atRow: 1 }), finds(100, { team: 'plants' })], [false, false], 'another row, its own side')
    assert.equal(finds(100, {}, zombie => { zombie.hasHead = false }), false)
    assert.equal(finds(100, {}, zombie => { zombie.riseTicks = 100 }), false)
    // The football zombie and the pole vaulter it leaps back for from 60 further.
    assert.deepEqual([finds(-97, { typeId: 'pvz:football' }), finds(-98, { typeId: 'pvz:football' })], [true, false])
    const vaulted = (zombie: object) => { (zombie as PoleVaulter).hasPole = false }
    assert.deepEqual([finds(-82, { typeId: 'pvz:pole_vaulter' }, vaulted), finds(-83, { typeId: 'pvz:pole_vaulter' }, vaulted)], [true, false])
    assert.equal(finds(100, { typeId: 'pvz:pole_vaulter' }, vaulted), true)
    // Holding its pole, only from within 20 of the squash's back.
    const holding = { typeId: 'pvz:pole_vaulter' }
    assert.deepEqual([finds(100, holding), finds(20, holding), finds(19, holding), finds(-82, holding), finds(-83, holding)], [false, false, true, true, false])
    assert.equal(finds(19, holding, zombie => { zombie.state = 'airborne' }), false)
})

test('it goes for the nearest, keeps to it as it looks again, and leaps where it looked with nothing near any more', () => {
    const first = begin(), far = first.zombie(120), near = first.zombie(80), over = first.zombie(20)
    first.tick()
    assert.equal(first.squash.target, over.id, 'the one it overlaps the most')
    assert.deepEqual([first.squash.phase, first.squash.targetX], ['look-ahead', first.corner.x + 1])
    // Moved off, it is still what it goes for while it is in reach, whatever is nearer.
    over.position.x += 110
    first.tick(LEAPS)
    assert.deepEqual([first.squash.target, first.squash.targetX], [over.id, first.corner.x + 111])
    first.tick(GOES)
    assert.deepEqual([far, near, over].map(zombie => first.world.zombies.has(zombie.id)), [false, true, false], 'all it comes down on')
    // Another it leaps on when that is out of reach, and where it looked when all are.
    const again = begin(), gone = again.zombie(60)
    again.zombie(110)
    again.tick()
    gone.position.x += 200
    again.tick(LEAPS)
    assert.deepEqual([again.squash.target, again.squash.targetX], [gone.id, again.corner.x + 91], 'where the other is, though it keeps the first in mind')
    const alone = begin(), away = alone.zombie(60)
    alone.tick()
    away.position.x += 200
    alone.tick(LANDS)
    assert.deepEqual([alone.squash.phase, alone.squash.position.x], ['landed', alone.corner.x + 41])
})

test('Zombie::ZombieTargetLeadX: it looks where its prey is, and leaps where that will be 30 ticks on', () => {
    const leaps = (more: (zombie: ReturnType<ReturnType<typeof begin>['zombie']>) => void, typeId = 'pvz:normal') => {
        const { squash, zombie, tick, world } = begin()
        const prey = zombie(100, { typeId })
        tick(LEAPS)
        more(prey)
        const { x, width } = zombieRect(world, definitions, prey)
        tick()
        assert.ok(squash.state === 'airborne')
        return squash.targetX! + 40 - (x + Math.trunc(width / 2))
    }
    assert.equal(leaps(zombie => { zombie.speedPerTick = 0.5 }), -15)
    assert.equal(leaps(zombie => { zombie.speedPerTick = 0.5; zombie.chilledTicks = 500 }), -6, 'chilled, at four tenths of its speed')
    assert.equal(leaps(zombie => { zombie.speedPerTick = 0.5; zombie.chilledTicks = 500; zombie.frozenTicks = 300 }), 0)
    assert.equal(leaps(zombie => { zombie.speedPerTick = 0.5; zombie.state = 'eating' }), 0)
    assert.equal(leaps(zombie => { zombie.speedPerTick = 0.5; (zombie as Newspaper).gaspTicks = 100 }, 'pvz:newspaper'), 0, 'one gasping stands')
})

test('Plant::DoSquashDamage: all under it takes 1800, on a shield and behind it; a football zombie from 20 further', () => {
    const strikes = (x: number, typeId: string, more: (zombie: ReturnType<ReturnType<typeof begin>['zombie']>) => void = () => {}) => {
        const { squash, zombie, tick, corner } = begin()
        squash.phase = 'falling'
        squash.state = 'airborne'
        squash.phaseTicks = 6
        squash.targetX = corner.x
        const struck = zombie(x, { typeId })
        struck.maxHealth = struck.health = 5000
        more(struck)
        tick()
        return [5000 - struck.health, struck.helmHealth, struck.shieldHealth]
    }
    assert.deepEqual([strikes(64, 'pvz:normal'), strikes(65, 'pvz:normal'), strikes(-21, 'pvz:normal'), strikes(-22, 'pvz:normal')].map(([lost]) => lost), [1800, 0, 1800, 0])
    assert.deepEqual([strikes(84, 'pvz:football'), strikes(85, 'pvz:football')], [[400, 0, 0], [0, 1400, 0]])
    assert.deepEqual(strikes(40, 'pvz:screendoor'), [1800, 0, 0])
    assert.ok(strikes(40, 'pvz:normal', zombie => { zombie.hasHead = false })[0] >= 1800, 'one that has lost its head too')
    assert.deepEqual(strikes(40, 'pvz:pole_vaulter', zombie => { zombie.state = 'airborne' })[0], 0)
})

test('having found something it is neither hurt by a bite nor frozen, but a shovel digs it up; leaping, nothing takes it for a plant', () => {
    const { server, world, squash, zombie, tick, put, alive } = begin()
    const eater = zombie(10)
    tick(50)
    assert.deepEqual([squash.phase, eater.state, squash.health], ['look-back', 'eating', 300], 'it is chewed unhurt')
    freezeHostiles(world, definitions, 'zombies', definitions.plants['pvz:iceshroom'].fuse!.freeze!, world)
    assert.deepEqual([squash.frozenTicks, squash.chilledTicks > 0], [undefined, true], 'only chilled')
    squash.chilledTicks = 0
    tick(LEAPS + 1 - 50)
    assert.equal(squash.state, 'airborne')
    tick(2)
    assert.equal(eater.state, 'walking', 'what chewed it walks on')
    // Its cell takes another plant, and a hostile pea passes it by.
    assert.equal(planting.findPlantAt(session(server), 2, 4), undefined)
    const wallnut = put('wallnut')
    assert.ok(alive(wallnut) && !alive(squash))
    const pea = launchProjectile(world, definitions, world, { typeId: 'pvz:pea', motion: 'straight', team: 'zombies', position: { x: squash.position.x + 60, y: 300, row: 2 } })
    tick(30)
    assert.deepEqual([world.projectiles.get(pea), squash.health], [undefined, 300])
    assert.ok(wallnut.health < wallnut.maxHealth)

    const dug = begin()
    dug.zombie(100)
    dug.tick(10)
    assert.equal(dug.server.snapshot().plants.length, 1)
    assert.equal(runCommand(dug.server, { type: 'selectTool', toolId: 'pvz:shovel' }), undefined)
    assert.equal(runCommand(dug.server, { type: 'useToolAt', row: 2, column: 4 }), undefined)
    assert.equal(dug.world.plants.get(dug.squash.id), undefined)
})

test('waiting, it is frozen and eaten as any plant; chilled, it does all at half its pace', () => {
    const { world, squash, zombie, tick } = begin()
    freezeHostiles(world, definitions, 'zombies', definitions.plants['pvz:iceshroom'].fuse!.freeze!, world)
    assert.ok(squash.frozenTicks! > 0)
    zombie(100)
    tick(20)
    assert.equal(squash.phase, 'waiting')
    const chilled = begin()
    chillPlant(chilled.world, definitions, chilled.squash, 2000)
    chilled.zombie(100)
    chilled.tick(2)
    assert.ok(found(chilled.squash))
    chilled.tick(2 * LEAPS)
    assert.equal(chilled.squash.state, 'airborne')
    chilled.tick(2 * (GOES - LEAPS) - 1)
    assert.ok(chilled.world.plants.has(chilled.squash.id))
    chilled.tick(2)
    assert.equal(chilled.world.plants.get(chilled.squash.id), undefined)
})

test('over water it goes with a splash, leaving its lily pad; past the water’s end it lands', () => {
    const lands = (column: number, x: number) => {
        const { world, squash, zombie, tick, events, put } = begin({ levelId: 'pvz:sandbox-pool', column, pad: true })
        zombie(x)
        tick(LANDS + 1)
        const [landed] = events('squashLanded')
        return { world, squash, put, water: landed.data.water, here: world.plants.has(squash.id), pads: [...world.plants].filter(plant => plant.typeId === 'pvz:lilypad').length }
    }
    const { water, here, pads } = lands(4, 100)
    assert.deepEqual([water, here, pads], [true, false, 1])
    // In the last column, over the deck: the water ends at 760.
    const over = lands(8, 58), past = lands(8, 59)
    assert.deepEqual([over.water, over.here, past.water, past.here], [true, false, undefined, true], 'its middle at 759 and at 760')
})

test('its pad gone under it, it goes under too, but not once it has leapt', () => {
    for (const leapt of [false, true]) {
        const { world, squash, zombie, tick } = begin({ levelId: 'pvz:sandbox-pool', pad: true })
        zombie(100)
        tick(leapt ? LEAPS + 10 : 10)
        world.destroyEntity([...world.plants].find(plant => plant.typeId === 'pvz:lilypad')!.id)
        tick()
        assert.equal(world.plants.has(squash.id), leapt)
    }
})

test('a save has it wherever it is in its leap', () => {
    for (const ticks of [0, 40, 100, 140, 170, 178, 200]) {
        const { server, zombie, tick, squash } = begin()
        if (ticks) zombie(100)
        tick(ticks + 1)
        const loaded = new IntegratedGameServer(definitions, levels)
        loaded.start(options('pvz:sandbox-day', server.save() as unknown as JsonValue))
        const other = session(loaded).world.plants.get(squash.id) as Squash
        assert.ok(other instanceof Squash)
        for (let each = 0; each < 60; each++) { server.tick(); loaded.tick() }
        const shown = (game: IntegratedGameServer) => game.snapshot().plants.map(({ state, x, y, own }) => ({ state, x, y, own }))
        assert.deepEqual(shown(loaded), shown(server), `${ticks}`)
    }
    const { server, zombie, tick } = begin()
    zombie(100)
    tick(LEAPS + 5)
    const text = JSON.stringify(server.save())
    for (const [from, to] of [['"state":"airborne"', '"state":"idle"'], ['"phase":"rising"', '"phase":"waiting"'], ['"phase":"rising"', '"phase":"crouching"']]) {
        assert.ok(text.includes(from))
        const loaded = new IntegratedGameServer(definitions, levels)
        assert.throws(() => loaded.start(options('pvz:sandbox-day', JSON.parse(text.replace(from, to)))), /invalid for its kind/)
    }
})

test('Plant::Squish, not in the original for a squash: hostile plants under it are crushed whatever their health, the whole stack', () => {
    const { world, squash, tick, put, alive, events } = begin()
    const pad = put('lilypad', 5, 'zombies'), nut = put('tallnut', 5, 'zombies'), beside = put('wallnut', 6, 'zombies')
    tick()
    assert.deepEqual([squash.phase, squash.target], ['look-ahead', nut.id], 'the top one of those stacked')
    tick(STRIKES)
    assert.deepEqual([pad, nut, beside].map(alive), [false, false, true])
    assert.deepEqual(events('plantSquished').map(event => event.data.plantId), [pad.id, nut.id])
    assert.ok(world.plants.has(squash.id))
    // Within its reach alone, as a zombie: its body starts 10 from its corner.
    const far = begin()
    far.put('wallnut', 6, 'zombies')
    far.tick()
    assert.equal(found(far.squash), false, 'two cells off')
    const own = begin()
    own.put('wallnut', 5)
    own.tick()
    assert.equal(found(own.squash), false, 'its own side')
})

test('squished, an awake plant with a fuse and a risen potato mine go off, a squash that has found something takes no harm, and an explode-o-nut goes off as it is crushed', () => {
    const squishes = (typeId: string, { levelId = 'pvz:sandbox-night', more = () => {} }: { levelId?: string, more?: (plant: Plant) => void } = {}) => {
        const { squash, tick, put, alive, events, corner } = begin({ levelId })
        const other = put(typeId, 5, 'zombies')
        more(other)
        squash.phase = 'falling'
        squash.state = 'airborne'
        squash.phaseTicks = 6
        squash.targetX = squash.position.x = corner.x + 80
        tick()
        return [alive(other), ...events('plantSquished', 'plantExploded', 'plantBurned', 'plantFroze').map(event => event.type)]
    }
    assert.deepEqual(squishes('peashooter'), [false, 'plantSquished'])
    assert.deepEqual(squishes('cherrybomb'), [false, 'plantExploded'])
    assert.deepEqual(squishes('jalapeno'), [false, 'plantBurned'])
    assert.deepEqual(squishes('doomshroom'), [false, 'plantExploded'])
    assert.deepEqual(squishes('iceshroom'), [false, 'plantFroze'])
    assert.deepEqual(squishes('iceshroom', { levelId: 'pvz:sandbox-day' }), [false, 'plantSquished'], 'asleep')
    const risen = (phase: PotatoMine['phase']) => ({ more: (mine: Plant) => { (mine as PotatoMine).phase = phase; (mine as PotatoMine).phaseTicks = 500 } })
    assert.deepEqual([squishes('potatomine', risen('arming')), squishes('potatomine', risen('rising')), squishes('potatomine', risen('armed'))],
        [[false, 'plantSquished'], [false, 'plantExploded'], [false, 'plantExploded']])
    assert.deepEqual(squishes('explodenut'), [false, 'plantSquished', 'plantExploded'])
    assert.deepEqual([squishes('squash', { more: other => { Object.assign(other, { phase: 'look-ahead', phaseTicks: 50, targetX: 0 }) } }), squishes('squash')],
        [[true], [false, 'plantSquished']], 'one that has found something, and one waiting')
})

test('squished in water a plant is told apart, and a squash that has found something goes under with its crushed pad', () => {
    const { squash, tick, put, alive, events, corner } = begin({ levelId: 'pvz:sandbox-pool', pad: true })
    const pads = [5, 6].map(column => put('lilypad', column, 'zombies')), nut = put('wallnut', 5, 'zombies'), other = put('squash', 6, 'zombies') as Squash
    Object.assign(other, { phase: 'look-ahead', phaseTicks: 80, targetX: 0 })
    tick(5)
    const lands = (on: Squash, column: number) => {
        Object.assign(on, { phase: 'falling', state: 'airborne', phaseTicks: 6, targetX: corner.x + 80 * (column - 4) })
        on.position.x = on.targetX!
        tick()
        return events('plantSquished', 'plantDrowned').map(event => [event.type, event.data.plantId ?? event.data.entityId, event.data.water])
    }
    assert.deepEqual(lands(squash, 5), [['plantSquished', pads[0].id, true], ['plantSquished', nut.id, true]])
    assert.deepEqual(lands(squash, 6), [['plantSquished', pads[1].id, true], ['plantDrowned', other.id, undefined]])
    assert.equal(alive(other), false)
})

test('/plantinvincible, which keeps damage off, keeps no plant from it', () => {
    const { server, squash, tick, put, alive, corner } = begin()
    const nut = put('wallnut', 5, 'zombies')
    server.enqueueDebugCommand(1, '/plantinvincible')
    server.processBoundaryCommands()
    squash.phase = 'falling'
    squash.state = 'airborne'
    squash.phaseTicks = 6
    squash.targetX = squash.position.x = corner.x + 80
    tick()
    assert.equal(alive(nut), false)
})

test('on the zombies’ side it is mirrored: it looks and leaps left, on the plants’ zombies and plants', () => {
    const { world, squash, zombie, tick } = begin({ side: 'zombies' })
    // Its attack rect is 15 to 60 from its corner, its reach 70 further left.
    const prey = zombie(-97, { team: 'plants', speed: 0.5 })
    tick()
    assert.deepEqual([squash.phase, squash.target], ['look-ahead', prey.id])
    prey.speedPerTick = 0
    const { x } = zombieRect(world, definitions, prey)
    tick(LEAPS)
    assert.equal(squash.targetX, x + 21 - 40)
    tick(STRIKES - LEAPS)
    assert.equal(world.zombies.get(prey.id), undefined)
    const back = begin({ side: 'zombies' })
    back.zombie(60, { team: 'plants' })
    back.tick()
    assert.deepEqual([back.squash.phase, back.squash.animations!.body.clip], ['look-back', 'lookLeft'])
    const past = begin({ side: 'zombies' })
    past.zombie(61, { team: 'plants' })
    past.tick()
    assert.equal(found(past.squash), false)
    const plants = begin({ side: 'zombies' })
    const nut = plants.put('wallnut', 3, undefined as never)
    delete nut.team
    plants.tick(STRIKES + 1)
    assert.equal(plants.alive(nut), false)
})
