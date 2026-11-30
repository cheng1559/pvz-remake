import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { TallNut } from '@/server/plants/TallNut'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import type { PoleVaulter } from '@/server/zombies/PoleVaulter'
import { spawnZombie } from '@/server/zombies/spawn'
import { zombieBody } from '@/server/zombies/animation'
import { parseGameplayDefinitions, parseGameplayLevels, ZOMBIE_CLIPS, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const FRAMES = definitions.zombies['pvz:pole_vaulter'].animation.clips[ZOMBIE_CLIPS.jump].frames
const options = (levelId: string): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [] })

/** A sandbox in play, its mowers gone, with a pole vaulter in `row`, on the plants' side with `team`. */
function begin(levelId = 'pvz:sandbox-day', row = 2, x = 700, team?: 'plants') {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options(levelId))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), ground = zombieRowY(definitions.boards[levels.levels[levelId].board], row)
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const id = spawnZombie(world, definitions, 'pvz:pole_vaulter', row, x, ground)
    if (team) world.zombies.get(id)!.team = team
    const vaulter = () => world.zombies.get(id) as PoleVaulter
    const put = (typeId: string, column: number, side?: 'zombies') => world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, row, column, side))!
    /** Ticks until `done`, its last part of its jump before. */
    const until = (done: () => boolean) => {
        let part = 0
        for (let tick = 0; tick < 4000 && !done(); tick++) {
            if (vaulter().state === 'airborne') part = zombieBody(vaulter()).time / FRAMES
            server.tick()
        }
        assert.ok(done())
        return part
    }
    server.drainEvents()
    return { server, world, vaulter, put, until, ground }
}
const blocks = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieVaultBlocked').map(event => event.data)

test('the tall-nut is a wall-nut of its own kind with 8000 health, and the one plant that stops a vault', () => {
    const factory = new PlantRegistry().factory(definitions)
    const nut = factory.create('pvz:tallnut') as TallNut
    assert.ok(nut instanceof TallNut)
    assert.deepEqual(Object.keys(definitions.plants).filter(id => factory.create(id).blocksVault()), ['pvz:tallnut'])
    assert.deepEqual([definitions.plants['pvz:tallnut'].maxHealth, definitions.plants['pvz:tallnut'].body], [8000, { x: 10, y: 0, width: 80, height: 80 }])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:tallnut']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [23, 125, 3000, 2000])
    // Plant::DoBlink: cracked all over it blinks no more.
    assert.deepEqual([8000, 5334, 5333, 2667, 2666, 2665, 1].map(health => Object.assign(nut, { health, maxHealth: 8000 }).blinkMisses()),
        [false, false, false, false, false, true, true])
})

test('Zombie::UpdateZombiePolevaulter: a tall-nut stops it between 0.6 and 0.7 of its jump, at the nut, 30 higher, coming down a pixel a tick', () => {
    const { server, vaulter, put, until, ground } = begin(), nut = put('tallnut', 4)
    until(() => vaulter().state === 'airborne')
    const part = until(() => vaulter().state !== 'airborne')
    assert.ok(part > 0.6 && part <= 0.7, `${part}`)
    assert.deepEqual([vaulter().state, vaulter().hasPole, vaulter().position.x, vaulter().position.y], ['walking', false, nut.position.x, ground - 30])
    assert.deepEqual(blocks(server), [{ entityId: vaulter().id, typeId: 'pvz:pole_vaulter', x: nut.position.x, y: nut.position.y, row: 2 }])
    assert.equal(zombieBody(vaulter()).clip, ZOMBIE_CLIPS.walk)
    const heights: number[] = []
    for (let tick = 0; tick < 32; tick++) { server.tick(); heights.push(ground - vaulter().position.y) }
    assert.deepEqual(heights, [...Array.from({ length: 30 }, (_, index) => 29 - index), 0, 0])
    assert.equal(vaulter().state, 'eating', 'before it, it eats it')
    assert.ok(nut.health < 8000)
    assert.deepEqual(blocks(server), [], 'once')
})

test('a save as it comes down keeps it coming down; frozen it stays up', () => {
    const { server, vaulter, put, until, ground } = begin()
    put('tallnut', 4)
    until(() => vaulter().state === 'airborne')
    until(() => vaulter().state !== 'airborne')
    for (let tick = 0; tick < 10; tick++) server.tick()
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start({ ...options('pvz:sandbox-day'), save: server.save() as unknown as JsonValue })
    const again = () => [...session(restored).world.zombies][0]
    assert.equal(ground - again().position.y, 20)
    restored.tick()
    assert.equal(ground - again().position.y, 19)
    again().frozenTicks = 5
    for (let tick = 0; tick < 4; tick++) restored.tick()
    assert.equal(ground - again().position.y, 19)
    for (let tick = 0; tick < 30; tick++) restored.tick()
    assert.equal(again().position.y, ground)
})

test('it vaults over any other plant, and a tall-nut on a lily pad stops it, too', () => {
    const over = begin()
    const wall = over.put('wallnut', 4)
    over.until(() => over.vaulter().state === 'airborne')
    over.until(() => over.vaulter().state !== 'airborne')
    assert.ok(over.vaulter().position.x < wall.position.x - 40)
    assert.deepEqual([blocks(over.server), over.vaulter().position.y], [[], over.ground])
    const stacked = begin('pvz:sandbox-day')
    stacked.put('lilypad', 4)
    const nut = stacked.put('tallnut', 4)
    stacked.until(() => stacked.vaulter().state === 'airborne')
    stacked.until(() => stacked.vaulter().state !== 'airborne')
    assert.deepEqual([stacked.vaulter().position.x, blocks(stacked.server).length], [nut.position.x, 1], 'the top plant of its cell')
})

test("turned round, the plants' side's is stopped by a zombies' tall-nut, mirrored", () => {
    const { server, vaulter, put, until, ground } = begin('pvz:sandbox-day', 2, 60, 'plants'), nut = put('tallnut', 5, 'zombies')
    until(() => vaulter().state === 'airborne')
    until(() => vaulter().state !== 'airborne')
    // Its right edge where the nut's is, as a zombie facing left has its left edge on the nut's.
    assert.deepEqual([vaulter().position.x, vaulter().position.y], [nut.position.x - 40, ground - 30])
    assert.deepEqual(blocks(server).map(data => data.team), ['plants'])
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.equal(vaulter().state, 'eating')
})

test('Zombie::UpdateZombieDolphinRider: in water only its body is 30 higher, going down a pixel a tick, when it eats nothing, without a splash', () => {
    const { server, vaulter, put, until, ground } = begin('pvz:sandbox-pool', 2)
    put('lilypad', 4)
    const nut = put('tallnut', 4)
    until(() => vaulter().state === 'airborne')
    assert.equal(vaulter().sunk, 40)
    server.drainEvents()
    until(() => vaulter().state !== 'airborne')
    const events = server.drainEvents()
    assert.deepEqual([vaulter().position.x, vaulter().position.y, vaulter().sunk, vaulter().poolHeight], [nut.position.x, ground, 10, 'in'])
    assert.deepEqual(events.filter(event => event.type === 'zombieSplashed'), [])
    assert.equal(events.filter(event => event.type === 'zombieVaultBlocked').length, 1)
    const sunk: unknown[] = []
    for (let tick = 0; tick < 30; tick++) {
        server.tick()
        sunk.push(vaulter().sunk)
        assert.equal(vaulter().state, 'walking')
    }
    assert.deepEqual([sunk, vaulter().poolHeight, vaulter().position.y], [Array.from({ length: 30 }, (_, index) => 11 + index), undefined, ground])
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.deepEqual([vaulter().state, vaulter().sunk], ['eating', 40])
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieSplashed'), [])
})
