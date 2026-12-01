import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { freezeHostiles } from '@/server/combat/freeze'
import { zombieRect } from '@/server/combat/targets'
import { chillPlant } from '@/server/plants/chill'
import { PlantRegistry } from '@/server/plants/PlantRegistry'
import { Torchwood } from '@/server/plants/Torchwood'
import { FirePea } from '@/server/projectiles/FirePea'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { planting } from '@/server/seeds/planting'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { spawnZombie } from '@/server/zombies/spawn'
import { parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const content = (change: (source: Record<string, any>) => void = () => {}) => {
    const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
    change(source)
    return parseGameplayDefinitions(source)
}
const definitions = content()
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session
const options = (levelId: string, save?: JsonValue): StartSessionPacket =>
    ({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], ...(save === undefined ? {} : { save }) })
const ROW = 2

/** A day sandbox in play, its mowers gone, with a torchwood in `columns` of row 2: its flame is 50 to 80 from its corner. */
function begin({ columns = [4], side, base = definitions }: { columns?: number[], side?: 'zombies', base?: typeof definitions } = {}) {
    const server = new IntegratedGameServer(base, levels)
    server.start(options('pvz:sandbox-day'))
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = session(server), board = base.boards[levels.levels['pvz:sandbox-day'].board]
    for (const mower of [...world.mowers]) world.destroyEntity(mower.id)
    const put = (typeId: string, row: number, column: number, team?: 'zombies') =>
        world.plants.get(planting.createPlant(session(server), `pvz:${typeId}`, row, column, team))!
    const torches = columns.map(column => put('torchwood', ROW, column, side) as Torchwood)
    const cellX = (column: number) => board.origin.x + column * board.cell.width
    /** A projectile set off at `x`; `to`, the row it slants to. */
    const fly = (typeId: string, x: number, { row = ROW, to, team, motion = 'straight', target }: { row?: number, to?: number, team?: 'zombies', motion?: string, target?: number } = {}) => {
        const id = launchProjectile(world, base, world, { typeId: `pvz:${typeId}`, motion, team, target, row: to,
            position: { x, y: board.origin.y + row * board.cell.height + 10, row } })
        return () => world.projectiles.get(id)
    }
    /** A zombie standing, its body's left edge at `x`. */
    const zombie = (x: number, { typeId = 'pvz:normal', row = ROW, team }: { typeId?: string, row?: number, team?: 'plants' } = {}) => {
        const made = world.zombies.get(spawnZombie(world, base, typeId, row, 400, zombieRowY(board, row)))!
        if (team) made.team = team
        made.position.x += x - zombieRect(world, base, made).x
        made.speedPerTick = 0
        return made
    }
    const tick = (times = 1) => { for (let each = 0; each < times; each++) server.tick() }
    const events = (...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))
    server.drainEvents()
    return { server, world, torches, put, fly, zombie, tick, events, cellX }
}
/** One without a torchwood. */
const open = (base = definitions) => begin({ columns: [], base })

test('the torchwood is a plant of its own kind, which no cold reaches; what it lights is the projectiles\u2019 own to say', () => {
    const factory = new PlantRegistry().factory(definitions)
    assert.ok(factory.create('pvz:torchwood') instanceof Torchwood)
    const { maxHealth, torch, unchillable } = definitions.plants['pvz:torchwood']
    assert.deepEqual([maxHealth, torch, unchillable], [300, { attack: { x: 50, y: 0, width: 30, height: 80 } }, true])
    const { position, sunCost, cooldownTicks, initialCooldownTicks } = definitions.seeds['pvz:torchwood']
    assert.deepEqual([position, sunCost, cooldownTicks, initialCooldownTicks], [22, 175, 750, undefined])
    assert.deepEqual(['pea', 'snow_pea', 'fire_pea', 'spore', 'melon'].map(id => definitions.projectiles[`pvz:${id}`].lit), ['pvz:fire_pea', 'pvz:pea', undefined, undefined, undefined])
    assert.throws(() => content(({ projectiles }) => { projectiles['pvz:pea'].lit = 'pvz:missing' }), /projectiles\.pvz:pea\.lit references unknown ID pvz:missing/)
    assert.throws(() => content(({ projectiles }) => { projectiles['pvz:melon'].splash = true }), /splash/)
    assert.throws(() => content(({ projectiles }) => { projectiles['pvz:melon'].splash.most = 0 }), /splash\.most/)
    assert.throws(() => content(({ zombies }) => { zombies['pvz:conehead'].helm.fireproof = true }), /helm/, 'a shield only')
    const { world, torches: [plant] } = begin()
    chillPlant(world, definitions, plant, 1000)
    freezeHostiles(world, definitions, 'zombies', definitions.plants['pvz:iceshroom'].fuse!.freeze!, world)
    assert.deepEqual([plant.chilledTicks, plant.frozenTicks, plant.health], [0, undefined, 300])
})

test('Plant::UpdateTorchwood: a pea 10 in its flame becomes a fire pea, the same entity in its slot, flying on as it did', () => {
    const { world, torches: [torch], fly, tick, events, cellX } = begin()
    // The pea is 15 back and 40 on from where it is, in whole pixels; it moves 3.33 after the plants are up.
    const before = fly('spore', 0), early = fly('pea', cellX(4) + 19.9), pea = fly('pea', cellX(4) + 20), { id, age, position } = pea()!
    tick()
    assert.deepEqual([early()!.typeId, pea()!.typeId], ['pvz:pea', 'pvz:fire_pea'])
    const lit = pea()!
    assert.ok(lit instanceof FirePea)
    assert.deepEqual([lit.id, lit.age, lit.position.x, lit.litColumn, lit.motion], [id, age + 1, cellX(4) + 20 + 3.33, torch.column, 'straight'])
    assert.equal(lit.position, position)
    assert.deepEqual([...world.projectiles].map(each => each.id), [before()!.id, early()!.id, id])
    assert.deepEqual(lit.definition, definitions.projectiles['pvz:fire_pea'])
    assert.deepEqual(events('projectileLit').map(({ data }) => [data.projectileId, data.typeId]), [[id, 'pvz:fire_pea']])
    tick(3)
    assert.deepEqual([early()!.typeId, events('projectileLit').length], ['pvz:fire_pea', 1], 'each once')
})

test('a snow pea becomes a pea, which the same torchwood does not light, and the next does', () => {
    const { fly, tick, events, cellX } = begin({ columns: [3, 4] })
    const pea = fly('snow_pea', cellX(3) + 20)
    tick()
    assert.deepEqual([pea()!.typeId, pea()!.definition.chillTicks, pea()!.litColumn], ['pvz:pea', undefined, 3])
    tick(20)
    assert.equal(pea()!.typeId, 'pvz:pea')
    tick(5)
    assert.deepEqual([pea()!.typeId, pea()!.litColumn], ['pvz:fire_pea', 4])
    assert.deepEqual(events('projectileLit').map(({ data }) => data.typeId), ['pvz:pea', 'pvz:fire_pea'])
})

test('it lights nothing of another row, of the other side, thrown or homing over it, or that is not lit; a pea slanting to its row it does', () => {
    const { fly, zombie, tick, cellX } = begin()
    const target = zombie(780).id, x = cellX(4) + 20
    const passing = [fly('pea', x, { row: 1 }), fly('pea', x, { team: 'zombies' }), fly('pea', x, { motion: 'lob', target }), fly('pea', x, { motion: 'homing', target }), fly('spore', x)]
    const slanting = fly('pea', x, { row: 1, to: ROW })
    tick()
    assert.deepEqual(passing.map(each => each()?.typeId), ['pvz:pea', undefined, 'pvz:pea', 'pvz:pea', 'pvz:spore'], 'the hostile one hit it')
    assert.equal(slanting()!.typeId, 'pvz:fire_pea')
    assert.ok((slanting()!.motionState as { velocityY: number }).velocityY > 0, 'it goes on slanting')
})

test("on the zombies' side it lights that side's peas, its flame mirrored, and none of the plants'", () => {
    const { fly, tick, cellX } = begin({ side: 'zombies' })
    // Its flame is 0 to 30 from its corner.
    const [theirs, short, ours] = [fly('pea', cellX(4) + 35, { team: 'zombies' }), fly('pea', cellX(4) + 36, { team: 'zombies' }), fly('pea', cellX(4) - 100, {})]
    tick()
    assert.deepEqual([theirs, short, ours].map(each => each()!.typeId), ['pvz:fire_pea', 'pvz:pea', 'pvz:pea'])
})

test('Projectile::PeaAboutToHitTorchwood: a pea a torchwood is just about to light passes over a zombie before it', () => {
    const before = (torch: Parameters<typeof begin>[0], options: Parameters<ReturnType<typeof begin>['fly']>[2] = {}) => {
        const game = begin(torch), zombie = game.zombie(game.cellX(4) + 25), pea = game.fly('pea', game.cellX(4) - 60, options)
        const hits: string[] = []
        for (let each = 0; each < 60 && pea(); each++) {
            game.tick()
            hits.push(...game.events('projectileImpact', 'firePeaBurst').map(event => event.type))
        }
        return [hits, zombie.maxHealth - zombie.health]
    }
    assert.deepEqual(before({}), [['firePeaBurst'], 40], 'lit first, it burns it')
    assert.deepEqual(before({ columns: [] }), [['projectileImpact'], 20])
    assert.deepEqual(before({ side: 'zombies' }), [['projectileImpact'], 0], "it hits the other side's torchwood itself")
    assert.deepEqual(before({ columns: [5] }), [['projectileImpact'], 20], 'not just ahead')
    assert.deepEqual(before({}, { row: 1, to: ROW }), [['projectileImpact'], 20], 'one slanting does not')
    // One a snow pea became passes no more over what stands before the torchwood that turned it.
    const { fly, zombie, tick, events, cellX } = begin(), target = zombie(cellX(4) + 62), pea = fly('snow_pea', cellX(4) + 20)
    for (let each = 0; each < 60 && pea(); each++) tick()
    assert.deepEqual([events('projectileImpact').length, target.health, target.chilledTicks], [1, 250, 0])
})

test('Projectile::DoImpact for a fireball: 40 off the shield and the body both, rid of its cold, with no armor heard', () => {
    const hit = (typeId: string) => {
        const { fly, zombie, tick, events } = open(), target = zombie(330, { typeId }), before = [target.shieldHealth, target.helmHealth, target.health]
        Object.assign(target, { frozenTicks: 500, chilledTicks: 500 })
        const pea = fly('fire_pea', 300)
        for (let each = 0; each < 20 && pea(); each++) tick()
        const heard = events('firePeaBurst', 'projectileImpact', 'iceReleased')
        return [before.map((value, index) => value - [target.shieldHealth, target.helmHealth, target.health][index]), target.frozenTicks, target.chilledTicks, heard.map(event => event.type)]
    }
    assert.deepEqual(hit('pvz:normal'), [[0, 0, 40], undefined, 0, ['firePeaBurst']])
    assert.deepEqual(hit('pvz:conehead'), [[0, 40, 0], undefined, 0, ['firePeaBurst']])
    assert.deepEqual(hit('pvz:newspaper'), [[40, 0, 40], undefined, 0, ['firePeaBurst']])
    const [lost, frozen, chilled, heard] = hit('pvz:screendoor')
    assert.deepEqual([lost, heard], [[40, 0, 0], ['projectileImpact']], 'Zombie::IsFireResistant')
    assert.ok((frozen as number) > 0 && (chilled as number) > 0)
})

test('without its door, or as its type is, a zombie burns or is fireproof', () => {
    const { fly, zombie, tick, events } = open(), target = zombie(330, { typeId: 'pvz:screendoor' })
    target.shieldHealth = 0
    fly('fire_pea', 300)
    tick(20)
    assert.deepEqual([target.health, events('firePeaBurst').length], [230, 1])
    const proof = open(content(({ zombies }) => { zombies['pvz:normal'].fireproof = true })), other = proof.zombie(330)
    other.chilledTicks = 500
    proof.fly('fire_pea', 300)
    proof.tick(20)
    assert.deepEqual([other.health, other.chilledTicks > 0, proof.events('firePeaBurst').length], [230, true, 0], 'it is only hit')
})

test('Projectile::DoSplashDamage for a fireball: 13 to each other within 100 of its back in its row, cold or not, 40 in all, none to what is fireproof', () => {
    const burn = (...others: Parameters<ReturnType<typeof begin>['zombie']>[]) => {
        const { fly, zombie, tick } = open(), struck = zombie(330), rest = others.map(args => zombie(...args))
        for (const each of rest) each.chilledTicks = 500
        const pea = fly('fire_pea', 301.3)
        for (let each = 0; each < 20 && pea(); each++) tick()
        return [struck, ...rest].map(each => each.maxHealth - each.health)
    }
    // It hits as its back is at 301 and is 30 long: the splash goes to 401.
    const row = (value: number) => ({ row: value })
    assert.deepEqual(burn([345], [400], [401], [259], [340, row(1)], [340, row(3)], [340, { typeId: 'pvz:screendoor' }]), [40, 13, 13, 0, 0, 0, 0, 0])
    assert.deepEqual([3, 4, 5, 10, 50].map(count => burn(...Array.from({ length: count }, () => [340] as [number]))[1]), [13, 10, 8, 4, 1])
    const { fly, zombie, tick } = open(), struck = zombie(330), beside = zombie(340)
    for (const each of [struck, beside]) each.chilledTicks = 500
    fly('fire_pea', 301.3)
    tick()
    assert.deepEqual([struck.chilledTicks, beside.chilledTicks > 400], [0, true], 'only what it hits is warmed')
    const paper = open(), first = paper.zombie(330), reader = paper.zombie(340, { typeId: 'pvz:newspaper' }), shield = reader.shieldHealth
    paper.fly('fire_pea', 301.3)
    paper.tick()
    assert.deepEqual([first.health, shield - reader.shieldHealth, reader.maxHealth - reader.health], [230, 13, 13])
})

test('a fire pea of the other side burns plants, rid of their cold, and what else of its row is within 100 of its back', () => {
    const { fly, put, zombie, tick, events, cellX } = open()
    const struck = put('wallnut', ROW, 5), beside = put('wallnut', ROW, 4), far = put('wallnut', ROW, 3), own = put('wallnut', ROW, 6, 'zombies'), ally = zombie(cellX(5), { team: 'plants' })
    struck.chilledTicks = 500
    struck.frozenTicks = 500
    // Flying left: its back is 30 from its corner.
    const pea = fly('fire_pea', cellX(5) + 49, { team: 'zombies' })
    for (let each = 0; each < 20 && pea(); each++) tick()
    assert.deepEqual([struck, beside, far, own, ally].map(each => each.maxHealth - each.health), [40, 13, 0, 0, 13])
    assert.equal(events('firePeaBurst').length, 1)
    const alone = open(), plant = alone.put('wallnut', ROW, 5)
    Object.assign(plant, { chilledTicks: 500, frozenTicks: 500 })
    alone.fly('fire_pea', cellX(5) + 60, { team: 'zombies' })
    alone.tick(10)
    assert.deepEqual([plant.maxHealth - plant.health, plant.chilledTicks, plant.frozenTicks, alone.events('firePeaBurst').map(({ data }) => [data.target, data.team])], [40, 0, undefined, [['plant', 'zombies']]])
})

test('a save keeps a fire pea, and which torchwood turned a pea', () => {
    const { server, fly, tick, cellX } = begin()
    fly('pea', cellX(4) + 20)
    fly('snow_pea', cellX(4) + 20)
    tick()
    const restored = new IntegratedGameServer(definitions, levels)
    restored.start(options('pvz:sandbox-day', server.save() as unknown as JsonValue))
    const again = [...session(restored).world.projectiles]
    assert.deepEqual(again.map(each => [each.typeId, each.litColumn, each instanceof FirePea]), [['pvz:fire_pea', 4, true], ['pvz:pea', 4, false]])
    restored.tick()
    assert.equal([...session(restored).world.projectiles][1].typeId, 'pvz:pea')
})

test('a launcher\u2019s own of the pea goes with it as it is lit', () => {
    const base = content(({ plants }) => { plants['pvz:peashooter'].shooter.projectile = { id: 'pvz:pea', damage: 300 } })
    const { put, zombie, tick, world } = begin({ base }), shooter = put('peashooter', ROW, 3) as unknown as { readyAtTick: number }, target = zombie(700)
    shooter.readyAtTick = 0
    tick(60)
    const [pea] = [...world.projectiles]
    assert.deepEqual([pea.typeId, pea.definition.damage], ['pvz:fire_pea', 40])
    tick(100)
    assert.ok(target.maxHealth - target.health <= 80)
})
