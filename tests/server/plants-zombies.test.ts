import { withProjectileMotions } from '../projectileMotions'
import { withFixedBanks } from '../fixedBankLevels'
import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'

import { Schedule, World } from '@/server/state/World'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import { DeterministicRng } from '@/server/state/DeterministicRng'
import { EventQueueResource, createEventQueue } from '@/server/state/events'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import { LevelStateResource, RandomResource } from '@/server/state/resources'
import { createPlantAttackSystem } from '@/server/plants/attacks'
import { createPlantAbilitySystem } from '@/server/plants/abilities'
import type { Chomper } from '@/server/plants/Chomper'
import type { PotatoMine } from '@/server/plants/PotatoMine'
import { createProjectileSystem } from '@/server/projectiles/projectiles'
import { createZombieSystem } from '@/server/zombies/system'
import { damageZombie } from '@/server/zombies/damage'
import { spawnZombie } from '@/server/zombies/spawn'
import { explode } from '@/server/combat/explosions'
import { findAbilityTarget } from '@/server/plants/targeting'
import type { JsonValue } from '@/shared/protocol/index'
import { withZombieTypes } from '../zombieTypes'
import { newPlant, withPlantTypes } from '../plantTypes'
import type { Dancer } from '@/server/zombies/Dancer'
import type { PoleVaulter } from '@/server/zombies/PoleVaulter'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(withFixedBanks(readGameplaySource('levels')), definitions)
const board = definitions.boards['pvz:frontyard']

function game(config = definitions) {
    const world = withPlantTypes(withZombieTypes(new World(), config), config)
    withProjectileMotions(world, config).resources.set(RandomResource, new DeterministicRng(7))
    world.resources.set(EventQueueResource, createEventQueue())
    world.resources.set(LevelStateResource, {
        id: 'pvz:test',
        definition: { ...levels.levels['pvz:adventure-1-1'], activeRows: [0, 1, 2, 3, 4] },
        board,
        terrain: board.terrain,
        time: 'day',
        phase: 'gameplay',
        result: 'playing' as const,
        paused: false,
    })
    const schedule = new Schedule()
    schedule.add('plant', createPlantAttackSystem(config))
    schedule.add('plant', createPlantAbilitySystem(config))
    schedule.add('zombie', createZombieSystem(config))
    schedule.add('projectile', createProjectileSystem(config))
    let tick = 0
    const run = (ticks = 1) => { for (let index = 0; index < ticks; index++) schedule.run(world, ++tick) }
    const plant = (typeId: string, row: number, column: number) => {
        const entity = world.createEntity()
        // Put down as planting.createPlant puts it down.
        const planted = newPlant(world, typeId, { id: entity, position: { x: board.origin.x + column * board.cell.width, y: board.origin.y + row * board.cell.height, row }, column })
        world.insert(world.plants, planted)
        planted.start(world.resources.get(RandomResource), tick)
        return entity
    }
    const zombie = (typeId: string, row: number, x: number) =>
        spawnZombie(world, config, typeId, row, x, board.origin.y + row * board.cell.height - 30)
    const events = (type: string) => world.resources.get(EventQueueResource).events.filter(event => event.type === type)
    return { world, run, plant, zombie, events }
}



test('an explosion counts the zombies it takes out, not a tougher one that survives its burn', () => {
    const { world, zombie } = game()
    const tough = zombie('pvz:normal', 2, 360), weak = zombie('pvz:normal', 2, 380)
    world.zombies.get(tough)!.health = 2000
    const blast = definitions.plants['pvz:cherrybomb'].fuse!.explosion!
    assert.equal(explode(world, definitions, { x: board.origin.x + 4 * board.cell.width, y: board.origin.y + 2 * board.cell.height, row: 2 }, blast, world), 1)
    assert.equal(world.zombies.get(tough)!.health, 200, 'it took the blast and lives')
    assert.equal(world.hasEntity(weak), false)
})

test('a cherry bomb burns every zombie in its 3x3 area after the fuse, ignoring helms, while zombies cannot hurt it', () => {
    const { world, run, plant, zombie, events } = game()
    const bomb = plant('pvz:cherrybomb', 2, 4)
    const eater = zombie('pvz:buckethead', 2, 340)
    const above = zombie('pvz:normal', 1, 400)
    const farRow = zombie('pvz:normal', 4, 360)
    const farColumn = zombie('pvz:normal', 2, 700)
    run(99)
    assert.equal(world.zombies.get(eater)!.state, 'eating')
    assert.equal(world.plants.get(bomb)!.health, 300, 'a lit cherry bomb is chewed without damage')
    run()
    assert.equal(world.hasEntity(bomb), false)
    assert.deepEqual(events('zombieCharred').map(event => event.data.entityId).sort(), [eater, above].sort())
    assert.equal(world.hasEntity(eater) || world.hasEntity(above), false)
    assert.equal(world.hasEntity(farRow) && world.hasEntity(farColumn), true)
    assert.equal(events('plantExploded')[0].data.typeId, 'pvz:cherrybomb')
})


test('Zombie::ApplyBurn on a zombie coming up out of the ground: it is taken out at once, leaving no charred remains', () => {
    const { world, zombie, events } = game()
    const rising = world.zombies.get(zombie('pvz:normal', 2, 360))!, backup = world.zombies.get(zombie('pvz:backup_dancer', 2, 380))! as Dancer
    rising.riseTicks = backup.riseTicks = 10
    backup.phase = 'rise'
    const blast = definitions.plants['pvz:cherrybomb'].fuse!.explosion!
    explode(world, definitions, { x: board.origin.x + 4 * board.cell.width, y: board.origin.y + 2 * board.cell.height, row: 2 }, blast, world)
    assert.deepEqual([world.hasEntity(rising.id), world.hasEntity(backup.id)], [false, false])
    assert.deepEqual([events('zombieCharred').length, events('zombieBurned').length], [0, 0])
})

test('a blast hits a shield and what is behind it in full (DAMAGE_HITS_SHIELD_AND_BODY), however thick the shield is', () => {
    const source = structuredClone(readGameplaySource('definitions')) as Record<string, any>
    source.zombies['pvz:screendoor'].shield.health = 5000
    const thick = parseGameplayDefinitions(source), origin = { x: board.origin.x + 4 * board.cell.width, y: board.origin.y + 2 * board.cell.height, row: 2 }
    const { world, zombie } = game(thick)
    const doomed = zombie('pvz:screendoor', 2, 360)
    explode(world, thick, origin, thick.plants['pvz:potatomine'].mine!.explosion, world)
    assert.equal(world.hasEntity(doomed), false, 'a potato mine')
    const tough = world.zombies.get(zombie('pvz:screendoor', 2, 360))!
    tough.health = tough.maxHealth = 3000
    explode(world, thick, origin, thick.plants['pvz:cherrybomb'].fuse!.explosion!, world)
    assert.deepEqual([tough.shieldHealth, tough.health], [3200, 1200], 'a burn it survives')
})

test('a potato mine arms after 15 seconds, rises, then blows up the first zombie that reaches it without leaving a body', () => {
    const { world, run, plant, zombie, events } = game()
    const mine = plant('pvz:potatomine', 2, 2)
    const ability = () => world.plants.get(mine) as PotatoMine
    run(1499)
    assert.equal(ability().phase, 'arming')
    run()
    assert.equal(ability().phase, 'rising')
    assert.equal(events('mineRising').length, 1)
    run(106)
    assert.equal(ability().phase, 'armed')

    const vaulter = zombie('pvz:pole_vaulter', 2, 210)
    world.zombies.get(vaulter)!.position.x = 150
    world.zombies.get(vaulter)!.speedPerTick = 0
    run()
    assert.equal(world.hasEntity(mine), true, 'a running pole vaulter does not set the mine off')
    world.destroyEntity(vaulter)

    const bucket = zombie('pvz:buckethead', 2, 220)
    const safe = zombie('pvz:normal', 2, 400)
    for (let tick = 0; tick < 400 && world.hasEntity(mine); tick++) run()
    assert.equal(world.hasEntity(mine), false)
    assert.equal(world.hasEntity(bucket), false, '1800 damage removes the bucket and body together')
    assert.equal(events('zombieDying').length, 0, 'mine victims vanish instead of falling')
    assert.equal(world.hasEntity(safe), true)
})

test('a chomper swallows a zombie in reach, digests for 40 seconds and misses pole vaulters still holding the pole', () => {
    const { world, run, plant, zombie, events } = game()
    const chomper = plant('pvz:chomper', 2, 2)
    const ability = () => world.plants.get(chomper) as Chomper
    const meal = zombie('pvz:conehead', 2, 250)
    for (let tick = 0; tick < 300 && ability().phase === 'ready'; tick++) run()
    assert.equal(ability().phase, 'biting')
    run(70)
    assert.equal(world.hasEntity(meal), false)
    assert.equal(ability().phase, 'got-one')
    assert.equal(events('chomperBit')[0].data.ate, true)
    run(35)
    assert.equal(ability().phase, 'digesting')
    run(4000)
    assert.equal(ability().phase, 'swallowing')
    run(234)
    assert.equal(ability().phase, 'ready')

    const vaulter = zombie('pvz:pole_vaulter', 2, 260)
    world.zombies.get(vaulter)!.speedPerTick = 0
    run()
    assert.equal(ability().phase, 'biting')
    run(70)
    assert.equal(world.hasEntity(vaulter), true)
    assert.equal(ability().phase, 'missed')
    run(35)
    assert.equal(ability().phase, 'ready')
})

test('a chomper takes the zombie in reach furthest left in whole pixels and, of two on one pixel, the first in slot order', () => {
    const { world, plant, zombie } = game()
    const chomper = world.plants.get(plant('pvz:chomper', 2, 2))!, config = definitions.plants['pvz:chomper'].chomper!
    // Zombie::mX: 250.2 and 250.7 stand on one pixel. The last one takes the slot the first one freed, before the second's.
    const freed = zombie('pvz:normal', 2, 250.7), second = zombie('pvz:normal', 2, 250.2)
    world.destroyEntity(freed)
    world.freeSlots()
    const last = zombie('pvz:normal', 2, 250.7)
    assert.equal(findAbilityTarget(world, definitions, chomper, config), last, 'not the nearer by a part of a pixel, nor the lower id')
    world.zombies.get(second)!.position.x = 249.9
    assert.equal(findAbilityTarget(world, definitions, chomper, config), second, 'a pixel further left')
})

test('helms absorb damage first and drop once, and snow peas chill through them, halving walking and biting', () => {
    const { world, run, zombie, events } = game()
    const cone = zombie('pvz:conehead', 0, 600)
    damageZombie(world, definitions, cone, 360)
    assert.equal(world.zombies.get(cone)!.helmHealth, 10)
    assert.equal(world.zombies.get(cone)!.health, 270)
    damageZombie(world, definitions, cone, 30, { chillTicks: 1000 })
    assert.equal(world.zombies.get(cone)!.helmHealth, 0)
    assert.equal(world.zombies.get(cone)!.health, 250, 'overflow reaches the body')
    assert.equal(world.zombies.get(cone)!.chilledTicks, 1000)
    assert.deepEqual(events('zombieHelmDropped').map(event => event.data.helm), ['cone'])
    assert.equal(events('zombieChilled').length, 1)

    const warm = zombie('pvz:normal', 1, 600)
    const cold = zombie('pvz:normal', 3, 600)
    world.zombies.get(cold)!.speedPerTick = world.zombies.get(warm)!.speedPerTick
    damageZombie(world, definitions, cold, 1, { chillTicks: 1000 })
    run(200)
    // Walking follows the `_ground` track, so the halved animation also halves the pace.
    const warmFrames = world.zombies.get(warm)!.animations.body.time
    const coldFrames = world.zombies.get(cold)!.animations.body.time
    assert.ok(Math.abs(coldFrames * 2 - warmFrames) < 1e-6, `${coldFrames} should be half of ${warmFrames}`)
    assert.equal(world.zombies.get(cold)!.chilledTicks, 800)

    const plants = game()
    for (const row of [1, 3]) plants.plant('pvz:wallnut', row, 2)
    const biter = plants.zombie('pvz:normal', 1, 180)
    const slowBiter = plants.zombie('pvz:normal', 3, 180)
    damageZombie(plants.world, definitions, slowBiter, 1, { chillTicks: 1000 })
    plants.run(400)
    const bitten = (row: number) => 4000 - [...plants.world.plants].find(plant => plant.position.row === row)!.health
    assert.ok(plants.world.zombies.get(biter)!.state === 'eating' && plants.world.zombies.get(slowBiter)!.state === 'eating')
    assert.ok(Math.abs(bitten(3) * 2 - bitten(1)) <= 8, `chilled bites ${bitten(3)} should be half of ${bitten(1)}`)
})


test('a pole vaulter runs at the first plant, vaults past it and walks on slowly to eat the next one', () => {
    const { world, run, plant, zombie, events } = game()
    const wall = plant('pvz:wallnut', 2, 5)
    const behind = plant('pvz:peashooter', 2, 1)
    const vaulter = zombie('pvz:pole_vaulter', 2, 700)
    const state = () => world.zombies.get(vaulter)!
    assert.ok(state().speedPerTick >= 0.66 && state().speedPerTick <= 0.68)
    assert.equal(state().animations.body.clip, 'run')
    for (let tick = 0; tick < 2000 && state().state !== 'airborne'; tick++) run()
    assert.equal(state().state, 'airborne')
    assert.equal((state() as PoleVaulter).hasPole, false)
    const takeoff = world.zombies.get(vaulter)!.position.x
    for (let tick = 0; tick < 400 && state().state === 'airborne'; tick++) run()
    assert.equal(state().animations.body.clip, 'walk')
    assert.ok(world.zombies.get(vaulter)!.position.x < world.plants.get(wall)!.position.x - 40, 'lands behind the wall-nut')
    // Takeoff is about 79px right of the plant, so the original formula adds almost nothing to the 150px landing.
    assert.ok(takeoff - world.zombies.get(vaulter)!.position.x > 140)
    assert.ok(state().speedPerTick >= 0.23 && state().speedPerTick <= 0.37)
    assert.deepEqual(events('zombieVaultSound').map(event => event.data.sound), ['grassstep', 'polevault'])
    assert.equal(world.plants.get(wall)!.health, 4000)
    for (let tick = 0; tick < 4000 && state().state !== 'eating'; tick++) run()
    assert.equal(state().state, 'eating', 'after landing it eats the next plant')
    assert.equal(world.hasEntity(behind), true)
    const behindX = world.plants.get(behind)!.position.x
    // Each run is one it looks for prey on (CheckIfPreyCaught).
    const looksNext = () => { state().age = definitions.zombies['pvz:pole_vaulter'].bite.cadenceTicks - 1 }
    world.zombies.get(vaulter)!.position.x = behindX + 1
    looksNext(); run()
    assert.equal(state().state, 'walking', 'the narrow post-vault attack needs 20px overlap before eating')
    world.zombies.get(vaulter)!.position.x = behindX
    looksNext(); run()
    assert.equal(state().state, 'eating', 'the post-vault attack reaches the plant at x + 50')
})




test('plant abilities and new zombie state survive a server save', () => {
    const server = new IntegratedGameServer(definitions, levels)
    server.start({
        protocolVersion: 1, sequence: 1, type: 'startSession', levelId: 'pvz:adventure-1-2',
        randomSeed: 3, initialMoney: 0, firstAdventure: false, mods: [],
    })
    server.enqueueCommand(2, { type: 'completeIntro' })
    server.tick()
    for (const command of ['/plant potatomine 3 3', '/plant chomper 3 5', '/plant cherrybomb 1 9', '/zombie pole_vaulter 3', '/zombie buckethead 2']) {
        server.enqueueDebugCommand(3, command)
    }
    for (let tick = 0; tick < 20; tick++) server.tick()
    const saved = server.save()
    const restored = new IntegratedGameServer(definitions, levels)
    const snapshot = restored.start({
        protocolVersion: 1, sequence: 1, type: 'startSession', levelId: 'pvz:adventure-1-2',
        randomSeed: 3, initialMoney: 0, firstAdventure: false, mods: [], save: saved as unknown as JsonValue,
    })
    assert.deepEqual(restored.save(), saved)
    assert.deepEqual(snapshot.plants.map(plant => plant.own?.phase).sort(), ['arming', 'ready', undefined])
    assert.deepEqual(snapshot.zombies.find(zombie => zombie.typeId === 'pvz:pole_vaulter')?.own, { hasPole: true })
    assert.equal(snapshot.zombies.find(zombie => zombie.typeId === 'pvz:buckethead')?.helmHealth, 1100)
    assert.equal([...(restored as unknown as { session: { world: World } }).session.world.projectiles].map(projectile => projectile.id).length, 0)
})
