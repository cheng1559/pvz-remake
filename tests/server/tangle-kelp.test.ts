import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { freezeHostiles } from '@/server/combat/freeze'
import { zombieRect } from '@/server/combat/targets'
import { heldEntities, plantInPlay, entityHeld } from '@/server/level/lawn'
import { destroyEatenPlant } from '@/server/plants/damage'
import type { Plant } from '@/server/plants/Plant'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { Squash } from '@/server/plants/Squash'
import { TangleKelp } from '@/server/plants/TangleKelp'
import { findAbilityTarget, PLAIN_TARGETING } from '@/server/plants/targeting'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { MowingProjectile } from '@/server/projectiles/MowingProjectile'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { EconomyStateResource, SeedBankResource } from '@/server/state/resources'
import { World } from '@/server/state/World'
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
const ROW = 2

/** The pool's sandbox in play, its mowers gone, with a tangle kelp in `column` of row 2: its attack rect is 80 wide from its corner. */
function begin({ side, mowers = false, column = 4 }: { side?: 'zombies', mowers?: boolean, column?: number } = {}) {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options('pvz:sandbox-pool'))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = definitions.boards[levels.levels['pvz:sandbox-pool'].board]
    if (!mowers) for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, column: number, team: 'zombies' | undefined = side, row = ROW) =>
        world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, row, column, team))!
    const kelp = put('tanglekelp', column) as TangleKelp, corner = { ...kelp.position }
    /** A zombie in water (not with `dry`), its body's left edge `x` from the kelp's corner, standing unless it `walks`. */
    const zombie = (x: number, { typeId = 'pvz:normal', team, row = ROW, dry = false, walks = false }: { typeId?: string, team?: 'plants', row?: number, dry?: boolean, walks?: boolean } = {}) => {
        const made = world.zombies.get(spawnZombie(world, definitions, typeId, row, 400, zombieRowY(board, row)))!
        if (team) made.team = team
        if (!dry) made.sunk = 40
        made.position.x += corner.x + x - zombieRect(world, made).x
        if (!walks) made.speedPerTick = 0
        return made
    }
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    const events = (...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))
    const alive = (plant: Plant) => plantInPlay(world, plant.id) === plant
    server.drainEvents()
    return { server, world, kelp, corner, put, zombie, tick, events, alive, board }
}

test('the tangle kelp is a plant of its own kind, with the original’s numbers', () => {
    assert.ok(new PlantRegistry().factory(definitions).create('pvz:tanglekelp') instanceof TangleKelp)
    const { maxHealth, kelp } = definitions.plants['pvz:tanglekelp']
    assert.deepEqual([maxHealth, kelp], [300, { attack: { x: 0, y: 0, width: 80, height: 80 }, targeting: { eatingExtraRange: 0, plantReach: 40, submerged: true }, ticks: 100, dragTicks: 50, splashTicks: 80 }])
    const { position, sunCost, cooldownTicks, initialCooldownTicks, placement, needsWater } = definitions.seeds['pvz:tanglekelp'] as Record<string, any>
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks, placement, needsWater], [19, 25, 3000, 2000, 'water', 'ADVICE_TANGLEKELP_ON_WATER'])
    const bad = (change: (source: Record<string, any>) => void) => () => {
        const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
        change(source)
        return parseGameplayDefinitions(source)
    }
    assert.throws(bad(({ plants }) => { plants['pvz:tanglekelp'].kelp.dragTicks = 101 }), /kelp\.dragTicks must not exceed ticks/)
    assert.throws(bad(({ seeds }) => { seeds['pvz:peashooter'].needsWater = 'ADVICE' }), /needsWater is for water plant seeds/)
})

test('it goes only into water, each aquatic seed saying so in its own words', () => {
    const advised = (seedId: string, row: number, column: number) => {
        const { server, events } = begin()
        const { world } = session(server), bank = world.resources.get(SeedBankResource)
        bank.packets = [{ seedId, readyAtTick: 0, cooldownTotal: 0 }] as typeof bank.packets
        world.resources.get(EconomyStateResource).sun = 1000
        assert.equal(runCommand(server, { type: 'selectSeed', seedId }), undefined)
        const before = server.snapshot().advice
        const rejected = runCommand(server, { type: 'placePlant', row, column }), advice = server.snapshot().advice
        return [rejected, ...(advice && JSON.stringify(advice) !== JSON.stringify(before) ? [advice.key] : [])]
    }
    const [kelpRejected, ...kelpSaid] = advised('pvz:tanglekelp', 0, 3), [padRejected, ...padSaid] = advised('pvz:lilypad', 0, 3)
    assert.deepEqual([kelpRejected, padRejected], ['cell-needs-water', 'cell-needs-water'])
    assert.deepEqual([kelpSaid, padSaid], [['ADVICE_TANGLEKELP_ON_WATER'], ['ADVICE_LILYPAD_ON_WATER']])
    assert.deepEqual(advised('pvz:tanglekelp', ROW, 6), [undefined])
    assert.deepEqual(advised('pvz:tanglekelp', ROW, 4), ['cell-occupied'])
})

test('it grabs what touches it, drags it under half way and takes it along, a tick at a time as the original’s', () => {
    const { world, kelp, corner, zombie, tick, events } = begin()
    tick(20)
    assert.deepEqual([kelp.phase, kelp.target], ['waiting', undefined])
    const victim = zombie(80)
    tick()
    assert.deepEqual([kelp.phase, kelp.phaseTicks, kelp.target, entityHeld(world, victim.id)], ['grabbing', 100, victim.id, true])
    assert.deepEqual(events('kelpGrabbed', 'zombieSplashed').map(({ type, data }) => [type, data.zombieId ?? data.entityId, data.into]), [['kelpGrabbed', victim.id, undefined], ['zombieSplashed', victim.id, false]])
    tick(49)
    assert.deepEqual([victim.poolHeight, victim.sunk, events('zombieSplashed').length], [undefined, 40, 0])
    tick()
    assert.deepEqual([victim.poolHeight, victim.sunk, events('zombieSplashed').length], ['under', 41, 1])
    tick(29)
    assert.deepEqual([victim.sunk, events('kelpSplashed')], [70, []])
    tick()
    assert.deepEqual(events('kelpSplashed').map(event => event.data), [{ entityId: kelp.id, typeId: 'pvz:tanglekelp', x: corner.x, y: corner.y, row: ROW }])
    tick(19)
    assert.deepEqual([victim.sunk, world.plants.has(kelp.id)], [90, true])
    tick()
    assert.deepEqual([world.plants.has(kelp.id), world.zombies.has(victim.id), [...heldEntities(world)]], [false, false, []])
})

test('Plant::FindTargetZombie: on its row, in water, with its head, the leftmost of those that touch its cell, and one nobody holds', () => {
    const grabs = (x: number, change: Parameters<ReturnType<typeof begin>['zombie']>[1] = {}, more: (zombie: ReturnType<ReturnType<typeof begin>['zombie']>) => void = () => {}) => {
        const { kelp, zombie, tick } = begin()
        more(zombie(x, change))
        tick()
        return kelp.target !== undefined
    }
    // Its body is 42 wide.
    assert.deepEqual([grabs(80), grabs(81), grabs(-42), grabs(-43)], [true, false, true, false])
    assert.deepEqual([grabs(40, { row: 3 }), grabs(40, { dry: true }), grabs(40, { team: 'plants' })], [false, false, false])
    assert.deepEqual([grabs(40, {}, zombie => { zombie.hasHead = false }), grabs(40, {}, zombie => { zombie.riseTicks = 40 })], [false, false])
    assert.equal(grabs(40, { typeId: 'pvz:pole_vaulter' }, zombie => { zombie.state = 'airborne' }), false)
    assert.deepEqual([grabs(40, {}, zombie => { zombie.poolHeight = 'in' }), grabs(40, {}, zombie => { zombie.poolHeight = 'out' })], [true, true], 'going in or coming out too')
    assert.equal(grabs(40, {}, zombie => { zombie.frozenTicks = 300 }), true)
    const { world, kelp, put, zombie, tick } = begin(), right = zombie(60), left = zombie(20)
    tick()
    assert.equal(kelp.target, left.id)
    const other = put('tanglekelp', 4) as TangleKelp
    tick()
    assert.equal(other.target, right.id, 'not the one held')
    tick(99)
    assert.deepEqual([left, right].map(one => world.zombies.has(one.id)), [false, true])
})

test('held, a zombie swims on and bites nothing new; one that eats goes on chewing till it is dragged under', () => {
    const swims = begin(), swimmer = swims.zombie(70, { walks: true })
    swims.tick()
    const from = swimmer.position.x
    swims.tick(40)
    assert.ok(swimmer.position.x < from - 5, 'it swims on')
    // A lily pad in its way: it would bite it, and does not.
    const bites = begin(), pad = bites.put('lilypad', 3), biter = bites.zombie(-20)
    pad.inedibleTicks = undefined
    bites.tick(20)
    assert.deepEqual([bites.kelp.target, biter.state, pad.health], [biter.id, 'walking', 300])
    const eats = begin(), food = eats.put('lilypad', 4), eater = eats.zombie(20)
    food.inedibleTicks = undefined
    eats.world.destroyEntity(eats.kelp.id)
    eats.tick(20)
    assert.equal(eater.state, 'eating')
    const kelp = eats.put('tanglekelp', 4) as TangleKelp, health = food.health
    eats.tick()
    assert.deepEqual([kelp.target, eater.state], [eater.id, 'eating'])
    eats.tick(48)
    assert.deepEqual([eater.state, food.health], ['eating', health], 'it chews, hurting nothing')
    eats.tick(2)
    assert.deepEqual([eater.state, eater.poolHeight], ['walking', 'under'])
})

test('mowers, potato mines, chompers, squashes and other kelps leave a held zombie alone; a projectile does not', () => {
    const { server, world, kelp, zombie, tick, put, corner } = begin({ mowers: true }), held = zombie(60)
    tick()
    assert.equal(kelp.target, held.id)
    const found = (headless: boolean) => findAbilityTarget(world, definitions, kelp, { attack: { x: 0, width: 80 }, targeting: PLAIN_TARGETING, headless })
    assert.deepEqual([found(false), found(true)], [undefined, held.id])
    const squash = put('squash', 4) as Squash
    tick()
    assert.equal(squash.phase, 'waiting')
    world.destroyEntity(squash.id)
    // A running mower goes through it, and one waiting is not set off by it.
    const mower = world.projectiles.get(launchProjectile(world, definitions, world, { typeId: 'pvz:pool_cleaner', motion: 'straight', position: { x: corner.x, y: corner.y, row: ROW } }))!
    assert.ok(mower instanceof MowingProjectile)
    tick(20)
    assert.ok(world.zombies.has(held.id))
    const waiting = [...world.mowers].find(one => one.position.row === ROW)!
    held.position.x = waiting.position.x
    tick(2)
    assert.ok(world.mowers.has(waiting.id))
    world.destroyEntity(kelp.id)
    const free = zombie(0)
    free.position.x = waiting.position.x
    tick(2)
    assert.ok(!world.mowers.has(waiting.id), 'as another does')
    const shot = begin(), target = shot.zombie(40)
    shot.tick()
    launchProjectile(shot.world, definitions, shot.world, { typeId: 'pvz:pea', motion: 'straight', position: { x: shot.corner.x, y: 290, row: ROW } })
    shot.tick(5)
    assert.equal(target.health, 250)
    assert.ok(server)
})

test('however it goes while it holds one, the zombie goes with it, with its loot; waiting, it takes none', () => {
    const goes = (take: (game: ReturnType<typeof begin>) => void, ticks = 1) => {
        const game = begin(), victim = game.zombie(40)
        game.tick(20)
        assert.equal(game.kelp.target, victim.id)
        take(game)
        game.tick(ticks)
        return [game.world.plants.has(game.kelp.id), game.world.zombies.has(victim.id), victim.droppedLoot === true]
    }
    const gone = [false, false, true]
    assert.deepEqual(goes(game => {
        assert.equal(runCommand(game.server, { type: 'selectTool', toolId: 'pvz:shovel' }), undefined)
        assert.equal(runCommand(game.server, { type: 'useToolAt', row: ROW, column: 4 }), undefined)
        assert.ok(![...game.world.zombies].length, 'at once')
    }), gone)
    assert.deepEqual(goes(game => destroyEatenPlant(game.world, definitions, game.kelp.id, game.world)), gone)
    assert.deepEqual(goes(game => { game.put('cherrybomb', 4, 'zombies'); (game.put('cherrybomb', 5, 'zombies') as Plant & { fuseTicks: number }).fuseTicks = 1 }), gone)
    const empty = begin(), near = empty.zombie(200)
    empty.tick()
    empty.world.destroyEntity(empty.kelp.id)
    assert.ok(empty.world.zombies.has(near.id))
    // Killed meanwhile, the zombie falls, and the kelp goes on to its end.
    const killed = begin(), victim = killed.zombie(40)
    killed.tick()
    victim.health = 0
    killed.tick(99)
    assert.deepEqual([killed.world.plants.has(killed.kelp.id), victim.poolHeight], [true, undefined])
    killed.tick()
    assert.deepEqual([killed.world.plants.has(killed.kelp.id), killed.world.zombies.has(victim.id)], [false, false])
})

test('what is taken out of the world is told so, once, whatever took it out', () => {
    const world = new World(), told: number[] = []
    const add = () => { const id = world.createEntity(); world.insert(world.items as never, { id, removed: () => told.push(id) } as never); return id }
    const [now, later] = [add(), add()]
    world.destroyEntity(now)
    world.markDestroy(later)
    assert.deepEqual(told, [now])
    world.destroyEntity(later)
    world.destroyEntity(later)
    assert.deepEqual(told, [now, later])
})

test('frozen, a held zombie does not sink, and goes all the same; the kelp holding one is not frozen, and waiting it is as a plant in water', () => {
    const { world, kelp, zombie, tick } = begin(), held = zombie(40)
    tick()
    held.frozenTicks = 500
    tick(90)
    assert.deepEqual([held.poolHeight, held.sunk], ['under', 40])
    const freeze = definitions.plants['pvz:iceshroom'].fuse!.freeze!
    freezeHostiles(world, definitions, 'zombies', freeze, world)
    assert.deepEqual([kelp.frozenTicks, kelp.chilledTicks], [undefined, freeze.chillTicks])
    kelp.chilledTicks = 0
    tick(10)
    assert.deepEqual([world.plants.has(kelp.id), world.zombies.has(held.id)], [false, false])
    const waiting = begin()
    freezeHostiles(waiting.world, definitions, 'zombies', freeze, waiting.world)
    assert.equal(waiting.kelp.frozenTicks, 300)
})

test('a pole vaulter neither vaults over it nor, held, over anything; one that has left the water by then goes under from there', () => {
    const { world, kelp, put, zombie, tick } = begin()
    world.destroyEntity(kelp.id)
    put('wallnut', 4)
    const free = zombie(30, { typeId: 'pvz:pole_vaulter' }) as PoleVaulter
    tick(2)
    assert.equal(free.state, 'airborne')
    const held = begin()
    held.put('wallnut', 4)
    const vaulter = held.zombie(30, { typeId: 'pvz:pole_vaulter' }) as PoleVaulter
    held.tick(40)
    assert.deepEqual([held.kelp.target, vaulter.state, vaulter.hasPole], [vaulter.id, 'walking', true])
    const alone = begin({ column: 8 }), runs = alone.zombie(46, { typeId: 'pvz:pole_vaulter', dry: true }) as PoleVaulter
    alone.tick(5)
    assert.deepEqual([alone.kelp.target, runs.hasPole], [undefined, true], 'on land it runs on over it')
    const out = begin(), left = out.zombie(40)
    out.tick(30)
    left.sunk = undefined
    left.position.x = -60
    out.tick(21)
    assert.deepEqual([left.poolHeight, left.sunk], ['under', 1])
    out.tick(10)
    assert.deepEqual([left.poolHeight, left.sunk], ['under', 11], 'it does not come up again')
})

test('a save has it and what it holds wherever they are', () => {
    for (const ticks of [0, 10, 60, 90]) {
        const { server, zombie, tick, kelp } = begin()
        if (ticks) zombie(40)
        tick(ticks + 1)
        const loaded = new IntegratedGameServer(definitions, levels)
        loaded.start(options('pvz:sandbox-pool', server.save() as unknown as JsonValue))
        assert.ok(session(loaded).world.plants.get(kelp.id) instanceof TangleKelp)
        const shown = (game: IntegratedGameServer) => [game.snapshot().plants.map(({ own }) => own), game.snapshot().zombies.map(({ x, sunk, poolHeight }) => ({ x, sunk, poolHeight }))]
        assert.deepEqual(shown(loaded), shown(server), `${ticks}`)
        for (let each = 0; each < 100; each++) { server.tick(); loaded.tick() }
        assert.deepEqual(shown(loaded), shown(server), `${ticks} on`)
        assert.equal(shown(loaded)[0].length, ticks ? 0 : 1)
    }
    const { server, zombie, tick } = begin()
    zombie(40)
    tick(10)
    const text = JSON.stringify(server.save())
    assert.ok(text.includes('"phase":"grabbing"'))
    const loaded = new IntegratedGameServer(definitions, levels)
    assert.throws(() => loaded.start(options('pvz:sandbox-pool', JSON.parse(text.replace('"phase":"grabbing"', '"phase":"waiting"')))), /invalid for its kind/)
})

test('zombies neither bite it nor stop for it, and a hostile chomper passes it over; on the zombies’ side it grabs the plants’ zombies', () => {
    const { kelp, zombie, tick } = begin({ column: 8 }), dry = zombie(46, { dry: true })
    tick(30)
    assert.deepEqual([kelp.health, dry.state, kelp.target], [300, 'walking', undefined])
    const bitten = begin(), pad = bitten.put('lilypad', 5, 'zombies'), chomper = bitten.put('chomper', 5, 'zombies') as Plant & { phase: string }
    bitten.tick(5)
    assert.deepEqual([chomper.phase, pad.health], ['ready', 300])
    bitten.put('wallnut', 4)
    bitten.tick()
    assert.equal(chomper.phase, 'biting', 'as it bites another there')
    // Not in the original, whose kelp is in water alone: on land they bite it, a hostile chomper too, as a spikeweed in water.
    const land = begin(), onLand = land.put('tanglekelp', 4, undefined, 1), eater = land.zombie(20, { row: 1, dry: true })
    land.tick(20)
    assert.ok(eater.state === 'eating' && onLand.health < 300, 'eaten on land')
    const chomped = begin(), lunch = chomped.put('tanglekelp', 4, undefined, 1), hostile = chomped.put('chomper', 5, 'zombies', 1) as Plant & { phase: string }
    chomped.tick()
    assert.deepEqual([hostile.phase, lunch.troddenOn(chomped.world)], ['biting', false])
    const other = begin({ side: 'zombies' }), own = other.zombie(40), foe = other.zombie(60, { team: 'plants' })
    other.tick()
    assert.deepEqual([other.kelp.target, entityHeld(other.world, own.id)], [foe.id, false])
    other.tick(100)
    assert.deepEqual([other.world.zombies.has(foe.id), other.world.zombies.has(own.id)], [false, true])
})

test('not in the original, it grabs a hostile plant in water in the next cell ahead, which goes under half way, what stands on it too', () => {
    const { world, kelp, put, tick, events, alive } = begin()
    const pad = put('lilypad', 5, 'zombies'), nut = put('wallnut', 5, 'zombies')
    tick()
    assert.deepEqual([kelp.target, entityHeld(world, pad.id)], [pad.id, true], 'the pad, not what stands on it')
    assert.deepEqual(events('kelpGrabbed').map(({ data }) => [data.plantId, data.plantTypeId, data.zombieId]), [[pad.id, 'pvz:lilypad', undefined]])
    tick(49)
    assert.deepEqual([pad, nut].map(alive), [true, true])
    tick()
    assert.deepEqual([pad, nut].map(alive), [false, false])
    // The pad it drags under, and what stands on it, which goes under as the pad goes.
    assert.deepEqual(events('plantDrowned', 'plantExploded').map(({ data }) => [data.entityId, data.dragged]), [[pad.id, true], [nut.id, undefined]])
    tick(30)
    assert.equal(events('kelpSplashed').length, 1)
    tick(20)
    assert.equal(world.plants.has(kelp.id), false)
    const grabs = (column: number, typeId = 'lilypad', row = ROW, own = false) => {
        const game = begin(), other = game.put(typeId, column, 'zombies', row)
        if (own) delete other.team
        game.tick()
        return game.kelp.target !== undefined
    }
    assert.deepEqual([grabs(5), grabs(6), grabs(3), grabs(5, 'lilypad', 3), grabs(5, 'lilypad', ROW, true)], [true, false, false, false, false])
    assert.deepEqual([grabs(5, 'tanglekelp'), grabs(5, 'wallnut')], [true, true], 'what is in the water itself')
    // The nearest to its own end, of zombies and plants alike.
    const both = begin(), other = both.put('lilypad', 5, 'zombies'), near = both.zombie(20)
    both.tick()
    assert.deepEqual([both.kelp.target, entityHeld(both.world, other.id)], [near.id, false])
    // On the zombies' side it is mirrored.
    const left = begin({ side: 'zombies' }), behind = left.put('lilypad', 5, undefined as never), ahead = left.put('lilypad', 3, undefined as never)
    for (const plant of [behind, ahead]) delete plant.team
    left.tick()
    assert.equal(left.kelp.target, ahead.id)
})

test('the plant it holds goes under at once as the kelp goes, and gone itself leaves it to its end; two kelps go together, and none grabs what another holds', () => {
    const dug = begin(), pad = dug.put('lilypad', 5, 'zombies')
    dug.tick(10)
    dug.world.destroyEntity(dug.kelp.id)
    assert.equal(dug.alive(pad), false)
    assert.deepEqual(dug.events('plantDrowned').map(({ data }) => [data.entityId, data.dragged]), [[pad.id, true]])
    const gone = begin(), taken = gone.put('lilypad', 5, 'zombies')
    gone.tick(10)
    gone.world.destroyEntity(taken.id)
    gone.tick(90)
    assert.deepEqual([gone.alive(gone.kelp), gone.events('plantDrowned')], [true, []])
    gone.tick()
    assert.equal(gone.alive(gone.kelp), false)
    const pair = begin(), facing = pair.put('tanglekelp', 5, 'zombies') as TangleKelp
    pair.tick()
    assert.deepEqual([pair.kelp.target, facing.target], [facing.id, pair.kelp.id])
    pair.tick(49)
    assert.deepEqual([pair.alive(pair.kelp), pair.alive(facing)], [true, true])
    pair.tick()
    assert.deepEqual([pair.alive(pair.kelp), pair.alive(facing)], [false, false])
    const two = begin(), one = two.put('lilypad', 5, 'zombies'), second = two.put('tanglekelp', 4) as TangleKelp
    two.tick(5)
    assert.deepEqual([two.kelp.target, second.target], [one.id, undefined])
    // `/plantinvincible` keeps damage off, which going under is not.
    const kept = begin(), sunk = kept.put('lilypad', 5, 'zombies')
    kept.server.enqueueDebugCommand(1, '/plantinvincible')
    kept.server.processBoundaryCommands()
    kept.tick(51)
    assert.equal(kept.alive(sunk), false)
})
