import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { freezeHostiles } from '@/server/combat/freeze'
import { Jalapeno } from '@/server/plants/Jalapeno'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { zombieRect } from '@/server/combat/targets'
import { spawnZombie } from '@/server/zombies/spawn'
import { type FireStrip, parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const options = (levelId: string, save?: JsonValue): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...(save === undefined ? {} : { save }) })
const FREEZE = definitions.plants['pvz:iceshroom'].fuse!.freeze!

/** A sandbox in play, its mowers gone, with a jalapeno in `row` and `column`. */
function begin({ levelId = 'pvz:sandbox-day', row = 2, column = 4, side, content = definitions }:
    { levelId?: string, row?: number, column?: number, side?: 'zombies', content?: typeof definitions } = {}) {
    const server = new IntegratedGameServer(content, levels)
    server.start(options(levelId))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = content.boards[levels.levels[levelId].board]
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, atRow = row, atColumn = column, team?: 'zombies') =>
        world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, atRow, atColumn, team))!
    const plant = put('jalapeno', row, column, side) as Jalapeno
    /** A zombie standing, on the plants' side with `team`, its body's left edge at `x` on the board. */
    const zombie = (x: number, { typeId = 'pvz:normal', team, atRow = row }: { typeId?: string, team?: 'plants', atRow?: number } = {}) => {
        const made = world.zombies.get(spawnZombie(world, content, typeId, atRow, 400, zombieRowY(board, atRow)))!
        if (team) made.team = team
        made.position.x += x - zombieRect(world, content, made).x
        made.speedPerTick = 0
        return made
    }
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    const there = (entity: { id: number }) => world.zombies.get(entity.id) !== undefined || world.plants.get(entity.id) !== undefined
    server.drainEvents()
    return { server, world, plant, put, zombie, tick, there }
}
const events = (server: IntegratedGameServer, ...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))

test('the jalapeno is a fuse of its own kind, whose fire is in place of a blast or a freeze', () => {
    assert.ok(new PlantRegistry().factory(definitions).create('pvz:jalapeno') instanceof Jalapeno)
    const { maxHealth, fuse, fire, unfreezable } = definitions.plants['pvz:jalapeno']
    assert.deepEqual([maxHealth, fuse, fire, unfreezable], [300, { ticks: 100 }, { damage: 1800, iceTicks: 20 }, true])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:jalapeno']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [20, 125, 5000, 3500])
    const changed = (change: (plants: Record<string, any>) => void) => () => {
        const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
        change(source.plants)
        new PlantRegistry().validate(parseGameplayDefinitions(source))
    }
    assert.doesNotThrow(changed(() => {}))
    assert.throws(changed(plants => { delete plants['pvz:jalapeno'].fire }), /fuse needs exactly one of explosion and freeze, or the plant's fire/)
    assert.throws(changed(plants => { plants['pvz:jalapeno'].fuse.explosion = plants['pvz:cherrybomb'].fuse.explosion }), /fuse needs exactly one/)
    assert.throws(changed(plants => { plants['pvz:jalapeno'].fire.damage = 0 }), /fire\.damage/)
    assert.throws(changed(plants => { delete plants['pvz:jalapeno'].fire.iceTicks }), /fire/)
    assert.throws(changed(plants => { plants['pvz:jalapeno'].kind = 'fuse' }), /fire/, 'another kind takes no fire')
})

test('Plant::BurnRow: 100 ticks on, all the zombies of its row are burned, dying, in the air and rising too, but those off the board', () => {
    const { server, world, plant, zombie, tick, there } = begin()
    const row = [-60, 5, 300, 700, 800].map(x => zombie(x))
    const worn = ['pvz:conehead', 'pvz:buckethead', 'pvz:screendoor', 'pvz:football', 'pvz:newspaper'].map(typeId => zombie(400, { typeId }))
    const airborne = zombie(500), rising = zombie(500), dying = zombie(500), headless = zombie(500)
    airborne.state = 'airborne'
    rising.riseTicks = 1000
    dying.state = 'dying'
    dying.deathTicksRemaining = 1000
    headless.hasHead = false
    const off = zombie(801), others = [1, 3].map(atRow => zombie(300, { atRow })), ours = zombie(300, { team: 'plants' })
    tick(99)
    assert.ok(there(plant) && [...row, ...worn].every(there), 'not yet')
    assert.equal(events(server, 'plantBurned').length, 0)
    tick()
    const heard = events(server, 'plantBurned', 'plantExploded', 'zombieCharred', 'zombieBurned')
    assert.deepEqual(heard[0].data, { entityId: plant.id, typeId: 'pvz:jalapeno', strips: [{ row: 2 }] })
    assert.deepEqual(heard.map(({ type }) => type).sort(), ['plantBurned', 'zombieBurned', ...Array(row.length + worn.length).fill('zombieCharred')])
    assert.deepEqual([plant, ...row, ...worn, airborne, rising, dying].filter(there), [])
    assert.deepEqual([headless.state, headless.deathTicksRemaining], ['burned', 299])
    assert.deepEqual([off, ...others].map(each => each.health), [270, 270, 270])
    assert.ok(there(ours), 'bitten by the others, not burned')
    assert.equal([...world.plants].length, 0)
})

test('a zombie in water is gone with no charred remains', () => {
    const { server, zombie, tick, there } = begin({ levelId: 'pvz:sandbox-pool' }), swimmer = zombie(300)
    swimmer.sunk = 40
    tick(100)
    assert.equal(there(swimmer), false)
    assert.equal(events(server, 'zombieCharred').length, 0)
})

test('Zombie::RemoveColdEffects: one tougher than the blast is rid of its cold before it takes the 1800, its ice not breaking off', () => {
    const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
    source.zombies['pvz:normal'].maxHealth = 3000
    const { server, zombie, tick } = begin({ content: parseGameplayDefinitions(source) })
    const frozen = zombie(300), elsewhere = zombie(300, { atRow: 1 })
    for (const each of [frozen, elsewhere]) Object.assign(each, { frozenTicks: 1000, chilledTicks: 1000 })
    tick(100)
    assert.deepEqual([frozen.health, frozen.frozenTicks, frozen.chilledTicks], [1200, undefined, 0])
    assert.ok(elsewhere.frozenTicks! > 0 && elsewhere.chilledTicks > 0)
    assert.equal(events(server, 'iceReleased').length, 0)
})

test("on the zombies' side it burns the plants' zombies and the plants of its row, whatever their health, and none of its own side", () => {
    const { server, plant, put, zombie, tick, there } = begin({ side: 'zombies', column: 8 })
    const shooter = put('peashooter', 2, 0), nut = put('wallnut', 2, 3), tall = put('tallnut', 2, 5), mate = put('wallnut', 2, 6, 'zombies'), other = put('peashooter', 1, 3)
    for (const each of [nut, tall, mate]) Object.assign(each, { frozenTicks: 1000, chilledTicks: 1000 })
    const own = zombie(740), foe = zombie(300, { team: 'plants' })
    tick(100)
    assert.deepEqual([plant, shooter, nut, tall, foe, own, other].map(there), [false, false, false, false, false, true, true])
    assert.deepEqual([mate.health, mate.frozenTicks! > 0], [4000, true])
    assert.deepEqual(events(server, 'iceReleased', 'plantBurned').map(({ type, data }) => [type, data.team]), [['plantBurned', 'zombies']])
})

test('it takes a lily pad in water and what is on it, so that nothing goes under, and graves stay', () => {
    const { server, world, put, tick, there } = begin({ levelId: 'pvz:sandbox-pool', side: 'zombies', column: 8 })
    const pad = put('lilypad', 2, 3), nut = put('wallnut', 2, 3)
    executeDebugGameCommand(session(server), { name: 'griditem', args: ['grave', '3', '6'] })
    const items = [...world.gridItems].length
    assert.ok(items > 0)
    tick(101)
    assert.deepEqual([pad, nut].map(there), [false, false])
    assert.equal(events(server, 'plantDrowned').length, 0)
    assert.equal([...world.gridItems].length, items)
})

test('lit, it is chewed without harm and not frozen; chilled, its fuse burns at half speed', () => {
    const { world, plant, zombie, tick, there } = begin(), eater = zombie(300)
    eater.position.x = plant.position.x
    tick(50)
    assert.equal(plant.health, 300)
    freezeHostiles(world, definitions, 'zombies', FREEZE, world)
    assert.deepEqual([plant.frozenTicks, plant.chilledTicks, plant.health, plant.fuseTicks], [undefined, FREEZE.chillTicks, 300, 50])
    tick(99)
    assert.ok(there(plant))
    tick()
    assert.deepEqual([plant, eater].map(there), [false, false])
})

test('an explode-o-nut it burns goes off, and neither sets the other off again', () => {
    const { server, plant, put, zombie, tick, there } = begin(), nut = put('explodenut', 2, 5, 'zombies'), beside = put('wallnut', 1, 4)
    const near = zombie(480, { atRow: 1, team: 'plants' })
    tick(100)
    assert.deepEqual([plant, nut, beside, near].map(there), [false, false, false, false])
    assert.deepEqual(events(server, 'plantExploded', 'plantBurned', 'plantHit').map(({ type, data }) => [type, data.entityId ?? data.plantId]),
        [['plantBurned', plant.id], ['plantHit', nut.id], ['plantHit', beside.id], ['plantExploded', nut.id]])
})

test('a save of one whose fuse burns goes on with it', () => {
    const { server, tick } = begin()
    tick(60)
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start(options('pvz:sandbox-day', server.save() as unknown as JsonValue))
    const again = [...session(restored).world.plants][0] as Jalapeno
    assert.equal(again.fuseTicks, 40)
    restored.drainEvents()
    for (let each = 0; each < 40; each++) restored.tick()
    assert.equal(events(restored, 'plantBurned').length, 1)
})

test('a kind that burns elsewhere says where: each target once, only within the stretches', () => {
    class Column extends Jalapeno {
        protected burns(): FireStrip[] {
            return [0, 1, 2, 3, 4].map(row => ({ row, left: this.position.x, right: this.position.x + 80 }))
        }
    }
    const { server, plant, zombie, put, tick, there } = begin()
    Object.setPrototypeOf(plant, Column.prototype)
    const left = plant.position.x, right = left + 80
    const burned = [0, 1, 2, 3, 4].map(atRow => zombie(left + 10, { atRow })), edges = [zombie(left - 41), zombie(right - 1)]
    const spared = [zombie(left - 42), zombie(right)], far = put('wallnut', 1, 4, 'zombies'), beside = put('wallnut', 1, 5, 'zombies')
    tick(100)
    assert.deepEqual([...burned, ...edges, ...spared].map(there), [...Array(7).fill(false), true, true])
    assert.deepEqual([there(far), beside.health], [false, 4000])
    assert.deepEqual(events(server, 'plantBurned')[0].data.strips, [0, 1, 2, 3, 4].map(row => ({ row, left, right })))
    const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
    source.zombies['pvz:normal'].maxHealth = 5000
    const twice = begin({ content: parseGameplayDefinitions(source) }), tough = twice.zombie(300)
    Object.assign(twice.plant, { burns: () => [{ row: 2 }, { row: 2, left: 0 }] })
    twice.tick(100)
    assert.equal(tough.health, 3200, 'once, however many reach it')
})
