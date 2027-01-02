import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { Spikeweed } from '@/server/plants/Spikeweed'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { LevelStateResource } from '@/server/state/resources'
import { freezeHostiles } from '@/server/combat/freeze'
import { zombieRect } from '@/server/combat/targets'
import { spawnZombie } from '@/server/zombies/spawn'
import { parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import { plantingRefusal, type PlantingLawn } from '@/shared/content/planting'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const options = (levelId: string, save?: JsonValue): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...(save === undefined ? {} : { save }) })
const SPIKES = definitions.plants['pvz:spikeweed'].spikes!

/** A sandbox in play, its mowers gone, with a spikeweed in `row` and `column`. */
function begin({ levelId = 'pvz:sandbox-day', row = 2, column = 4, side }: { levelId?: string, row?: number, column?: number, side?: 'zombies' } = {}) {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options(levelId))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = definitions.boards[levels.levels[levelId].board]
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, atRow = row, atColumn = column, team?: 'zombies') =>
        world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, atRow, atColumn, team))!
    const plant = put('spikeweed', row, column, side) as Spikeweed
    /** A zombie standing, on the plants' side with `team`, its body from `x` right of the plant's corner. */
    const zombie = (x: number, { typeId = 'pvz:normal', team, atRow = row, still = true }: { typeId?: string, team?: 'plants', atRow?: number, still?: boolean } = {}) => {
        const { body } = definitions.zombies[typeId]
        const made = world.zombies.get(spawnZombie(world, definitions, typeId, atRow, plant.position.x + x - body.x, zombieRowY(board, atRow)))!
        if (team) made.team = team
        if (still) made.speedPerTick = 0
        return made
    }
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    server.drainEvents()
    return { server, world, plant, put, zombie, tick }
}
const heard = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'spikesRaised' || event.type === 'plantAreaAttack')
    .map(event => event.type === 'spikesRaised' ? event.type : event.data.hits)

test('the spikeweed is a plant of its own kind, low and on the ground only', () => {
    assert.ok(new PlantRegistry().factory(definitions).create('pvz:spikeweed') instanceof Spikeweed)
    const { maxHealth, low } = definitions.plants['pvz:spikeweed']
    assert.deepEqual([maxHealth, low, SPIKES], [300, true, { attack: { x: 20, y: 0, width: 30, height: 80 }, damage: 20, ticks: 100, hitTicks: 25 }])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:spikeweed']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [21, 100, 750, undefined])
    const source = readGameplaySource('definitions')
    source.plants['pvz:spikeweed'].spikes.hitTicks = 100
    assert.throws(() => parseGameplayDefinitions(source), /spikes\.hitTicks must be less than ticks/)
})

test('Plant::UpdateSpikeweed: trodden on it attacks, 25 ticks in takes 20 off all on it, and 101 ticks on attacks again', () => {
    const { server, plant, zombie, tick } = begin()
    const on = [zombie(49), zombie(0)], beside = zombie(51), other = zombie(30, { atRow: 1 })
    tick()
    assert.deepEqual([plant.attackTicks, plant.animations!.body.clip, heard(server)], [100, 'attack', ['spikesRaised']])
    tick(24)
    assert.deepEqual([on.map(each => each.health), heard(server)], [[270, 270], []])
    const late = zombie(20)
    tick()
    assert.deepEqual([[...on, late].map(each => each.health), heard(server)], [[250, 250, 250], [3]], 'those on it then')
    assert.deepEqual([beside.health, other.health], [270, 270])
    tick(40)
    assert.equal(plant.animations!.body.clip, 'ready')
    tick(35)
    assert.deepEqual([plant.attackTicks, heard(server)], [undefined, []])
    tick()
    assert.deepEqual([plant.attackTicks, heard(server)], [100, ['spikesRaised']])
    tick(25)
    assert.deepEqual(on.map(each => each.health), [230, 230])
})

test('one that just touches it sets it off, and is not struck unless it is on it', () => {
    for (const [x, raised, health] of [[50, ['spikesRaised', 0], 270], [51, [], 270], [49, ['spikesRaised', 1], 250]] as const) {
        const { server, zombie, tick } = begin(), touching = zombie(x)
        tick(30)
        assert.deepEqual([heard(server), touching.health], [raised, health], `${x}`)
    }
})

test('its blow goes past a shield to the helm and the body (DAMAGE_BYPASSES_SHIELD), and hits one that has lost its head, none in the air or rising', () => {
    const { zombie, tick } = begin()
    const door = zombie(30, { typeId: 'pvz:screendoor' }), cone = zombie(30, { typeId: 'pvz:conehead' }), headless = zombie(30), airborne = zombie(30), rising = zombie(30)
    headless.hasHead = false
    airborne.state = 'airborne'
    rising.riseTicks = 1000
    const before = [door, cone, airborne, rising].map(each => each.health + each.helmHealth + each.shieldHealth), shield = door.shieldHealth, helm = cone.helmHealth, body = headless.health
    tick(26)
    assert.deepEqual([door.shieldHealth, door.health, cone.helmHealth, cone.health], [shield, 250, helm - 20, 270])
    assert.ok(headless.health <= body - 20)
    assert.deepEqual([airborne, rising].map(each => each.health + each.helmHealth + each.shieldHealth), before.slice(2))
})

test('Zombie::CanTargetPlant: zombies walk over it without biting it, and a pole vaulter does not vault over it', () => {
    const { plant, zombie, tick, put } = begin()
    const walker = zombie(90, { still: false }), vaulter = zombie(200, { typeId: 'pvz:pole_vaulter', still: false })
    const states = new Set<string>()
    for (let each = 0; each < 1200; each++) {
        tick()
        for (const { state } of [walker, vaulter]) states.add(state)
    }
    assert.deepEqual([...states], ['walking'])
    assert.ok(walker.position.x + 36 + 42 < plant.position.x && vaulter.position.x < plant.position.x - 100, 'both are past it')
    assert.equal(plant.health, 300)
    // Stacked by a cheat, what lies under it is bitten still.
    const under = begin(), nut = under.put('wallnut')
    under.world.destroyEntity(under.plant.id)
    const over = under.put('spikeweed')
    under.zombie(45, { still: false })
    under.tick(200)
    assert.ok(nut.health < nut.maxHealth && over.health === 300)
    assert.ok(put('wallnut', 1).health)
})

test('planted in water it is bitten as any other plant, by one it reaches struck all the while, and out of reach by most', () => {
    // A football zombie bites from nearer, its body just on the spikes; a zombie that bites from further is not.
    for (const [typeId, struck] of [['pvz:normal', false], ['pvz:football', true]] as const) {
        const { server, plant, zombie, tick } = begin({ levelId: 'pvz:sandbox-pool' })
        assert.equal(plant.troddenOn(session(server).world), false)
        const swimmer = zombie(150, { typeId, still: false }), health = swimmer.health + swimmer.helmHealth
        for (let each = 0; each < 2500 && swimmer.state !== 'eating'; each++) tick()
        tick(200)
        assert.ok(plant.health < 200, typeId)
        assert.equal(swimmer.health + swimmer.helmHealth < health, struck, typeId)
    }
})

test('a save in an attack goes on with it; frozen it waits in it, and chilled it attacks at half speed', () => {
    const { server, world, plant, zombie, tick } = begin(), on = zombie(30), freeze = definitions.plants['pvz:iceshroom'].fuse!.freeze!
    tick(11)
    assert.equal(plant.attackTicks, 90)
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start(options('pvz:sandbox-day', server.save() as unknown as JsonValue))
    const again = [...session(restored).world.plants][0] as Spikeweed
    assert.equal(again.attackTicks, 90)
    for (let each = 0; each < 15; each++) restored.tick()
    assert.deepEqual([again.attackTicks, [...session(restored).world.zombies][0].health], [75, 250])
    freezeHostiles(world, definitions, 'zombies', freeze, world)
    assert.ok(plant.frozenTicks! >= freeze.ticks.min && plant.frozenTicks! <= freeze.ticks.max)
    assert.deepEqual([plant.chilledTicks, plant.health], [freeze.chillTicks, 300 - freeze.damage])
    tick(100)
    assert.deepEqual([plant.attackTicks, on.health], [90, 270])
    delete plant.frozenTicks
    tick(29)
    assert.deepEqual([plant.attackTicks, on.health], [76, 270])
    tick()
    assert.deepEqual([plant.attackTicks, on.health], [75, 250])
})

test("on the zombies' side it strikes the plants' zombies, mirrored, and not its own", () => {
    const { plant, world, zombie, tick, server } = begin({ side: 'zombies' })
    const own = zombie(40), foe = zombie(40, { team: 'plants' })
    // Turned round, its reach is 30 to 60 from its corner, and the zombie's body mirrored too.
    foe.position.x += plant.position.x + 59 - zombieRect(world, foe).x
    const past = zombie(40, { team: 'plants' })
    past.position.x += plant.position.x + 61 - zombieRect(world, past).x
    tick(26)
    assert.deepEqual([own.health, foe.health, past.health, heard(server)], [270, 250, 270, ['spikesRaised', 1]])
})

test('a chomper of the other side does not bite it; a fume-shroom reaches it, and a pea flies over it', () => {
    const { server, plant, put, tick } = begin({ side: 'zombies', column: 5 })
    const chomper = put('chomper', 2, 4) as unknown as { phase: string }
    const shooter = put('peashooter', 2, 1) as unknown as { readyAtTick: number, burst?: object }
    shooter.readyAtTick = 0
    tick(200)
    assert.deepEqual([chomper.phase, plant.health, shooter.burst], ['ready', 300, undefined])
    session(server).world.resources.get(LevelStateResource).time = 'night'
    const fume = put('fumeshroom', 2, 3) as unknown as { readyAtTick: number }
    fume.readyAtTick = 0
    tick(80)
    assert.ok(plant.health < 300)
})

test('Board::CanPlantAt: it goes neither onto water nor onto a lily pad, and says so in its own words, as the potato mine does in its', () => {
    const terrain = definitions.boards['pvz:pool'].terrain
    const lawn = (under: boolean): PlantingLawn => ({ level: levels.levels['pvz:sandbox-pool'], board: definitions.boards['pvz:pool'], terrain,
        plantAt: (_row, _column, layer) => under && layer !== 'normal' ? { typeId: 'pvz:lilypad' } : undefined, graveAt: () => undefined, craterAt: () => undefined, gridItemAt: () => undefined })
    const refused = (seedId: string, row: number, under = false) => plantingRefusal(lawn(under), definitions.seeds[seedId], 'plants', row, 4)
    for (const seed of ['pvz:spikeweed', 'pvz:potatomine']) {
        assert.deepEqual([refused(seed, 0), refused(seed, 2), refused(seed, 2, true), refused(seed, 0, true)], [undefined, ...Array(3).fill('cell-needs-soil')], seed)
    }
    assert.deepEqual([refused('pvz:peashooter', 2, true), refused('pvz:peashooter', 0, true)], [undefined, undefined])
    assert.deepEqual(['pvz:spikeweed', 'pvz:potatomine'].map(id => (definitions.seeds[id] as { needsSoil?: string }).needsSoil), ['ADVICE_PLANTING_NEEDS_GROUND', 'ADVICE_POTATO_MINE_ON_LILY'])
})
