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
import type { Snorkel } from '@/server/zombies/Snorkel'
import { zombieBody } from '@/server/zombies/animation'
import { spawnZombie } from '@/server/zombies/spawn'
import { raiseZombieFromGrave } from '@/server/gridItems/graves'
import { explode } from '@/server/combat/explosions'
import { freezeHostiles } from '@/server/combat/freeze'
import { chillZombie, damageZombie, isTargetableZombie } from '@/server/zombies/damage'
import { ZombieRegistry } from '@/server/zombies/ZombieRegistry'
import { dived } from '@/shared/content/hitRects'
import { parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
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

/** The pool sandbox in play, with no mower. */
function play(): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    for (const mower of [...session(server).world.mowers]) session(server).world.destroyEntity(mower.id)
    return server
}

/** A snorkel zombie come on in row `row` (from 0) at x `x`, on land. */
function walker(row = 2, x = 730): { server: IntegratedGameServer, zombie: () => Snorkel } {
    const server = play(), world = session(server).world, id = spawnZombie(world, definitions, 'pvz:snorkel', row, x, zombieRowY(pool, row))
    server.tick()
    server.drainEvents()
    return { server, zombie: () => session(server).world.zombies.get(id) as Snorkel }
}

/** One put down over the water of row 2, left of column `column` (from 0): swimming under it at once. */
function diver(column = 7, team?: 'plants'): { server: IntegratedGameServer, zombie: () => Snorkel, id: number } {
    const server = play(), id = addZombie(session(server).world, session(server).definitions, 'pvz:snorkel', { row: 2, column, team })[0]
    return { server, id, zombie: () => session(server).world.zombies.get(id) as Snorkel }
}

const splashes = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieSplashed')
    .map(({ data }) => ({ into: data.into, ...(data.dive ? { dive: true } : {}) }))
const clip = (zombie: Snorkel) => zombieBody(zombie).clip
const here = (zombie: Snorkel) => [zombie.phase, zombie.state, clip(zombie)]
/** Ticks until `until`, at most `most`. */
function run(server: IntegratedGameServer, until: () => boolean, most = 2000): number {
    let ticks = 0
    while (!until() && ticks < most) { server.tick(); ticks++ }
    assert.ok(until(), `not within ${most} ticks`)
    return ticks
}
/** The base's definitions with the snorkel zombie's changed. */
const changed = (change: (zombie: any, zombies: Record<string, any>) => void) => {
    const copy = structuredClone(source) as { zombies: Record<string, any> }
    change(copy.zombies['pvz:snorkel'], copy.zombies)
    return parseGameplayDefinitions(copy)
}

test("the snorkel zombie is a zombie of its own kind, with the original's numbers", () => {
    const { kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, waterLine, unfreezable } = definitions.zombies['pvz:snorkel']
    assert.deepEqual([kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, waterLine, unfreezable], [
        'snorkel', 270, { points: 3, weight: 2000, firstWave: 10 }, { minX: 780, maxX: 819, flagWaveOffset: 40, poolRows: 'only' },
        { min: 0.66, max: 0.68 }, { x: 12, y: 0, width: 62, height: 115 }, { x: -5, y: 0, width: 55, height: 115 }, -130,
        { below: 5, perScale: 20, eating: 0 }, ['airborne'],
    ])
    const registry = new ZombieRegistry()
    registry.validate(definitions)
    assert.equal(registry.factory(definitions).create('pvz:snorkel').constructor.name, 'Snorkel')
    // It has no death to fall on, which any other zombie needs; its clips in water are its own.
    assert.equal(definitions.zombies['pvz:snorkel'].animation.clips.death, undefined)
    assert.throws(() => registry.validate(changed((_, zombies) => { delete zombies['pvz:football'].animation.clips.death })),
        /zombies\.pvz:football\.animation\.clips\.death must be a clip that is held, has fps and marks its fall/)
    for (const [name, why] of [['dive', 'is held and has fps'], ['up', 'is held and has fps'], ['down', 'is held and has fps'],
        ['under', 'has fps, without a ground'], ['waterDeath', 'is held and has fps']]) {
        assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips[name] })),
            new RegExp(`zombies\\.pvz:snorkel\\.animation\\.clips\\.${name} must be a clip that ${why}`), name)
    }
    assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips.dive.hold })), /clips\.dive must be a clip that is held/)
})

test('Zombie::UpdateZombieSnorkel: it jumps in at 720, going 0.2 a tick in the air, splashes 0.83 of the way and swims on under the water', () => {
    const { server, zombie } = walker()
    assert.deepEqual(here(zombie()), ['land', 'walking', 'walk'])
    run(server, () => zombie().phase !== 'land')
    assert.deepEqual([...here(zombie()), Math.trunc(zombie().position.x)], ['diving', 'airborne', 'dive', 720])
    assert.deepEqual([zombie().sunk, zombie().poolHeight], [undefined, undefined], 'not in the water yet')
    assert.deepEqual(server.snapshot().zombies[0].own, { phase: 'diving' }, 'its view sees its phase')
    // In the air nothing hits it but what burns, and nothing freezes it, though it is chilled (Zombie::HitIceTrap).
    assert.deepEqual([isTargetableZombie(zombie(), 'plants'), isTargetableZombie(zombie(), 'plants', true)], [false, false])
    const iced = walker(), cold = session(iced.server).world
    run(iced.server, () => iced.zombie().phase === 'diving')
    freezeHostiles(cold, definitions, 'plants', definitions.plants['pvz:iceshroom'].fuse!.freeze!, cold)
    assert.deepEqual([iced.zombie().frozenTicks, iced.zombie().chilledTicks], [undefined, 2000])
    // Zombie::UpdateAnimSpeed: its jump's ground stands still, so chill does not slow it: 119 ticks from its start, as unchilled.
    assert.equal(run(iced.server, () => iced.zombie().phase !== 'diving'), 119)
    const from = zombie().position.x
    let ticks = 0, splashed = 0
    server.drainEvents()
    while (zombie().phase === 'diving' && ticks < 500) {
        server.tick()
        ticks++
        const part = Math.min(1, zombieBody(zombie()).time / 19)
        if (zombie().phase === 'diving') assert.deepEqual(zombie().sink(pool), dived(part), `tick ${ticks}`)
        const heard = splashes(server)
        if (heard.length) {
            assert.deepEqual(heard, [{ into: true, dive: true }])
            assert.equal(splashed, 0, 'once')
            splashed = ticks
        }
    }
    // 19 frames at 16 a second; 0.83 of them.
    assert.deepEqual([ticks, splashed], [119, 99])
    assert.ok(Math.abs(from - zombie().position.x - 0.2 * 119) < 1e-6, `${from - zombie().position.x}`)
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().poolHeight], ['swimming', 'walking', 'under', -10, undefined])
    assert.equal(zombieBody(zombie()).rate, 12)
    const x = zombie().position.x
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.ok(Math.abs(x - zombie().position.x - 3) < 1e-6, 'PickRandomSpeed: 0.3 a tick under the water')
    // CHILLED_SPEED_FACTOR: 0.4 of it chilled.
    chillZombie(session(server).world, definitions, zombie(), 1000)
    const chilled = zombie().position.x
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.ok(Math.abs(chilled - zombie().position.x - 1.2) < 1e-6, `${chilled - zombie().position.x}`)
})

test('on land going right it walks on over the water, and one put down over water swims under it at once, with the splash of any zombie put down there as its splashes under the water are', () => {
    const { server, zombie } = walker(2, 600)
    zombie().team = 'plants'
    for (let tick = 0; tick < 300; tick++) server.tick()
    assert.deepEqual([zombie().phase, zombie().position.x > 600], ['land', true])
    const put = diver(7)
    assert.deepEqual([...here(put.zombie()), put.zombie().sunk, put.zombie().position.x], ['swimming', 'walking', 'under', -10, pool.origin.x + 7 * pool.cell.width - 30])
    // Zombie::PoolSplash under the water: 37 left and 8 down of another zombie's, heard as coming out of the pool.
    assert.deepEqual(put.server.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.into, data.x, data.y]),
        [[false, Math.trunc(put.zombie().position.x) - 37, Math.trunc(put.zombie().position.y) + 8]])
    // So is its splash out of a grave in water.
    const risen = play(), { world } = session(risen), raised = world.zombies.get(raiseZombieFromGrave(world, definitions, { row: 2, column: 5 }, 'pvz:snorkel', 150)) as Snorkel
    assert.deepEqual([raised.phase, risen.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.x, data.y])],
        ['swimming', [[Math.trunc(raised.position.x) - 37, Math.trunc(raised.position.y) + 8]]])
    // On land it stands on land.
    const dry = play(), id = addZombie(session(dry).world, session(dry).definitions, 'pvz:snorkel', { row: 1, column: 7 })[0]
    assert.equal((session(dry).world.zombies.get(id) as Snorkel).phase, 'land')
})

test("under the water only what reaches there hits it (Zombie::EffectedByDamage's submerged)", () => {
    const { server, zombie } = diver(7), { world } = session(server)
    assert.equal(zombie().submerged(), true)
    assert.deepEqual([isTargetableZombie(zombie(), 'plants'), isTargetableZombie(zombie(), 'plants', true)], [false, true])
    // A pea goes over it.
    const { position } = zombie()
    launchProjectile(world, definitions, world, { typeId: 'pvz:pea', position: { x: position.x - 200, y: position.y, row: 2 }, motion: STRAIGHT })
    for (let tick = 0; tick < 300; tick++) server.tick()
    assert.deepEqual([zombie().health, [...world.projectiles].length], [270, 0])
    // No shooter fires at it, but a tangle kelp takes it, as a squash and a potato mine look for it.
    assert.deepEqual(['pvz:squash', 'pvz:tanglekelp', 'pvz:potatomine'].map(id => {
        const plant = definitions.plants[id]
        return (plant.squash ?? plant.kelp ?? plant.mine)!.targeting.submerged
    }), [true, true, true])
    assert.deepEqual([definitions.plants['pvz:potatomine'].mine!.explosion.submerged, definitions.plants['pvz:cherrybomb'].fuse!.explosion!.burn], [true, true])
    assert.deepEqual(['pvz:cabbage', 'pvz:melon', 'pvz:pea'].map(id => definitions.projectiles[id].submerged), [true, true, undefined])
    planting.createPlant(session(server), 'pvz:lilypad', 2, 0)
    planting.createPlant(session(server), 'pvz:peashooter', 2, 0)
    for (let tick = 0; tick < 300; tick++) server.tick()
    assert.equal([...world.projectiles].length, 0, 'no pea for it')
    // A potato mine's blast reaches it, and with its head it is gone (UpdateDamageStates), leaving no body.
    const at = zombie().position
    explode(world, definitions, { x: at.x, y: at.y, row: 2 }, definitions.plants['pvz:potatomine'].mine!.explosion, world)
    assert.equal(zombie(), undefined)
    // A burning blast takes it whatever it does.
    const burned = diver(7), other = session(burned.server).world, where = burned.zombie().position
    explode(other, definitions, { x: where.x, y: where.y, row: 2 }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, other)
    burned.server.tick()
    assert.equal(burned.zombie(), undefined)
})

test('a tangle kelp drags it down from under the water, its splashes 37 left and 8 down of any other zombie\'s', () => {
    const { server, zombie } = diver(7)
    planting.createPlant(session(server), 'pvz:tanglekelp', 2, 5)
    server.drainEvents()
    let at = { x: 0, y: 0 }
    const splashed: unknown[] = []
    run(server, () => {
        if (zombie()) at = { x: Math.trunc(zombie().position.x), y: Math.trunc(zombie().position.y) }
        for (const { type, data } of server.drainEvents()) if (type === 'zombieSplashed') splashed.push([Number(data.x) - at.x, Number(data.y) - at.y])
        return zombie() === undefined
    }, 1500)
    // Zombie::PoolSplash as it is grabbed and as it is dragged under; it swims on between.
    assert.equal(splashed.length, 2)
    assert.deepEqual(splashed[0], [-37, 8])
    assert.equal([...session(server).world.plants].length, 0, 'and goes with it')
})

test('Projectile::FindCollisionTarget and Plant::Fire: what is thrown at it under the water aims 40 short and hits it only once 45 down', () => {
    const { server, zombie } = diver(7), { world } = session(server), { position } = zombie()
    const thrown = (typeId: string) => {
        const id = launchProjectile(world, definitions, world, { typeId, position: { x: position.x - 300, y: position.y - 40, row: 2 }, motion: 'lob', target: zombie().id })
        return world.projectiles.get(id)!
    }
    const speed = (projectile: ReturnType<typeof thrown>) => (projectile.motionState as { velocityX: number }).velocityX
    const short = thrown('pvz:cabbage')
    // Not down to it yet, as what it hits itself must be; its splash would reach it at any height (IsZombieHitBySplash).
    const under = { zombie: zombie() } as never
    assert.deepEqual([short.canHit({} as never, under, 1), short.downTo(under)], [true, false])
    zombie().phase = 'up'
    const full = thrown('pvz:cabbage')
    zombie().phase = 'swimming'
    assert.ok(Math.abs((speed(full) - speed(short)) * 120 - 40) < 1e-6, `${(speed(full) - speed(short)) * 120}`)
    world.destroyEntity(full.id)
    // It comes down on it: no sooner than 45 below where it set off.
    let depth = 0
    for (let tick = 0; tick < 400 && zombie().health === 270; tick++) {
        depth = (short.motionState as { z: number }).z
        server.tick()
    }
    assert.equal(zombie().health, 230)
    assert.ok(depth > 45 - 10, `it was ${depth} down a tick before`)
    // One that does not reach under the water passes it.
    const pea = thrown('pvz:pea')
    run(server, () => !world.projectiles.has(pea.id), 400)
    assert.equal(zombie().health, 230)
})

test('Plant::GetDamageRangeFlags: a shooter whose projectile reaches under water aims there, as one that homes keeps after it and one that flies level hits it', () => {
    // A peashooter that throws cabbages.
    const thrower = structuredClone(source) as { plants: Record<string, any> }
    Object.assign(thrower.plants['pvz:peashooter'].shooter, { motion: 'lob', projectile: { id: 'pvz:cabbage' } })
    const own = parseGameplayDefinitions(thrower), server = new IntegratedGameServer(own, parseGameplayLevels(readGameplaySource('levels'), own))
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const id = addZombie(session(server).world, session(server).definitions, 'pvz:snorkel', { row: 2, column: 7 })[0], aimed = () => session(server).world.zombies.get(id) as Snorkel
    planting.createPlant(session(server), 'pvz:lilypad', 2, 0)
    planting.createPlant(session(server), 'pvz:peashooter', 2, 0)
    run(server, () => aimed().health < 270, 600)
    assert.deepEqual([aimed().health, aimed().phase], [230, 'swimming'])
    // What reaches there with no height of its own is down to it as it flies (not in the original, which has none).
    const { server: plain, zombie } = diver(7), { world } = session(plain), { position } = zombie()
    const fly = (motion: string, submerged: boolean, from: { x: number, y: number, row: number }) => {
        const before = zombie().health
        const pea = launchProjectile(world, definitions, world, { typeId: 'pvz:pea', position: from, motion, target: zombie().id, ...(submerged ? { overrides: { submerged: true } } : {}) })
        run(plain, () => !world.projectiles.has(pea) || zombie().health < before, 600)
        world.destroyEntity(pea)
        return before - zombie().health
    }
    const behind = () => ({ x: zombie().position.x - 150, y: position.y, row: 2 })
    assert.deepEqual([fly(STRAIGHT, false, behind()), fly(STRAIGHT, true, behind())], [0, 20])
    assert.deepEqual([fly('homing', false, { ...behind(), y: position.y - 100, row: 1 }), fly('homing', true, { ...behind(), y: position.y - 100, row: 1 })], [0, 20])
})

test('it comes up to eat (UP_TO_EAT), eats up there where anything hits it, and goes back down (DOWN_FROM_EAT)', () => {
    const { server, zombie } = diver(7), { world } = session(server)
    const pad = planting.createPlant(session(server), 'pvz:lilypad', 2, 5), health = () => world.plants.get(pad)!.health
    run(server, () => zombie().state === 'eating')
    assert.deepEqual(here(zombie()), ['up', 'eating', 'up'])
    assert.deepEqual([zombie().submerged(), isTargetableZombie(zombie(), 'plants')], [false, true])
    const full = health()
    // 12 frames at 24 a second, biting all the while (CheckIfPreyCaught).
    assert.equal(run(server, () => zombie().phase !== 'up'), 50)
    assert.deepEqual(here(zombie()), ['eating', 'eating', 'eat'])
    assert.ok(health() < full - 40, `${full - health()} bitten off coming up`)
    assert.equal(zombieBody(zombie()).rate, 20)
    assert.equal(zombie().sunk, -10, 'as high as it swims')
    // A pea hits it now.
    const { position } = zombie()
    launchProjectile(world, definitions, world, { typeId: 'pvz:pea', position: { x: position.x - 100, y: position.y, row: 2 }, motion: STRAIGHT })
    run(server, () => [...world.projectiles].length === 0, 300)
    assert.equal(zombie().health, 250)
    // Its plant gone, it goes down the way it came up, out of reach again, and swims on.
    world.destroyEntity(pad)
    run(server, () => zombie().phase !== 'eating', 10)
    assert.deepEqual([...here(zombie()), zombie().submerged()], ['down', 'walking', 'down', true])
    const x = zombie().position.x
    assert.equal(run(server, () => zombie().phase !== 'down'), 50)
    assert.deepEqual(here(zombie()), ['swimming', 'walking', 'under'])
    assert.ok(Math.abs(x - zombie().position.x - 0.3) < 1e-6, 'not moving as it goes down, and swimming on the tick it is down')
    // Another plant met as it goes down brings it straight up again.
    const next = planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    run(server, () => zombie().phase === 'eating')
    world.destroyEntity(next)
    run(server, () => zombie().phase === 'down', 10)
    planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    run(server, () => zombie().phase !== 'down', 60)
    assert.deepEqual(here(zombie()), ['up', 'eating', 'up'])
})

test('it leaps out of the water at 25 going left and 641 going right, 15 on and from 90 down, rising two a tick', () => {
    for (const team of [undefined, 'plants'] as const) {
        const { server, zombie } = diver(team ? 7 : 1, team), direction = team ? 1 : -1
        splashes(server)
        let before = zombie().position.x
        run(server, () => { if (zombie().phase === 'swimming') before = zombie().position.x; return zombie().phase !== 'swimming' })
        assert.equal(Math.trunc(before), team ? 641 : 25)
        assert.ok(Math.abs(zombie().position.x - before - direction * 15) < 1e-6, 'its leap')
        assert.deepEqual([...here(zombie()), zombie().sunk, zombie().poolHeight], ['land', 'walking', 'walk', 90, 'out'])
        // Zombie::PoolSplash at mX, where it stood before its leap, as any zombie's coming out.
        assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.into, data.x, data.y]),
            [[false, team ? 641 : 25, Math.trunc(zombie().position.y)]])
        // Still only what reaches under water hits it until it is up (mInPool).
        assert.deepEqual([isTargetableZombie(zombie(), 'plants'), isTargetableZombie(zombie(), 'plants', true)], team ? [false, false] : [false, true])
        assert.equal(run(server, () => zombie().sunk === undefined), 45)
        assert.deepEqual([zombie().poolHeight, zombie().phase], [undefined, 'land'])
        if (!team) assert.equal(isTargetableZombie(zombie(), 'plants'), true)
    }
})

test('Zombie::PlayDeathAnim and UpdateDamageStates: killed on land or jumping in it is gone at once, swimming it goes with its head, and up eating it dies down into the water', () => {
    const dying = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieDying' || event.type === 'zombiePartDropped').map(event => event.data.part ?? event.type)
    const kill = ({ server, zombie }: { server: IntegratedGameServer, zombie: () => Snorkel }, damage = 5000) => {
        server.drainEvents()
        damageZombie(session(server).world, definitions, zombie().id, damage, {})
        return dying(server)
    }
    const land = walker()
    assert.deepEqual(kill(land), ['head'])
    assert.equal(land.zombie(), undefined, 'on land')
    // It goes as the hit's remover has it: one that takes what dies at the end of its run has this one then.
    const held = walker(), gone: number[] = []
    damageZombie(session(held.server).world, definitions, held.zombie().id, 5000, {}, { destroyEntity: entity => gone.push(entity) })
    assert.deepEqual([gone, held.zombie().health], [[held.zombie().id], 0])
    const jumping = walker()
    run(jumping.server, () => jumping.zombie().phase === 'diving')
    // DropArm: none jumping in.
    assert.deepEqual(kill(jumping, 100), [])
    assert.equal(jumping.zombie().hasArm, true)
    assert.deepEqual(kill(jumping), ['head'])
    assert.equal(jumping.zombie(), undefined, 'jumping in')
    const swimming = diver()
    assert.deepEqual(kill(swimming, 200), ['arm', 'head'])
    assert.equal(swimming.zombie(), undefined, 'swimming, though not dead yet')
    // Up eating: it falls into the water on its own death, 35 frames at 14 a second, and is gone as any in water.
    const eating = diver()
    planting.createPlant(session(eating.server), 'pvz:lilypad', 2, 5)
    run(eating.server, () => eating.zombie().phase === 'eating')
    assert.deepEqual(kill(eating), ['head'])
    assert.deepEqual(here(eating.zombie()), ['eating', 'dying', 'waterDeath'])
    assert.equal(zombieBody(eating.zombie()).rate, 14)
    run(eating.server, () => eating.zombie() === undefined, 400)
    // Its head lost up there, it goes on eating as any headless zombie, and dies up there.
    const headless = diver()
    planting.createPlant(session(headless.server), 'pvz:lilypad', 2, 5)
    run(headless.server, () => headless.zombie().phase === 'eating')
    assert.deepEqual(kill(headless, 200), ['arm', 'head'])
    assert.deepEqual([headless.zombie().hasHead, ...here(headless.zombie())], [false, 'eating', 'eating', 'eat'])
    run(headless.server, () => headless.zombie().state === 'dying', 3000)
    assert.deepEqual(here(headless.zombie()), ['eating', 'dying', 'waterDeath'])
    // Lost as it goes back down, it dies of it once under the water (TakeDamage(1800, 9U)).
    const down = diver(), pad = planting.createPlant(session(down.server), 'pvz:lilypad', 2, 5)
    run(down.server, () => down.zombie().phase === 'eating')
    session(down.server).world.destroyEntity(pad)
    run(down.server, () => down.zombie().phase === 'down', 10)
    assert.deepEqual(kill(down, 200), ['arm', 'head'])
    assert.equal(down.zombie().state, 'walking')
    assert.equal(run(down.server, () => down.zombie().state === 'dying', 100), 51)
    assert.deepEqual(here(down.zombie()), ['swimming', 'dying', 'waterDeath'])
})

test('Zombie::CheckIfPreyCaught: on land it eats nothing, and walks on past a plant', () => {
    const { server, zombie } = walker(1, 500), { world } = session(server)
    const nut = world.plants.get(planting.createPlant(session(server), 'pvz:wallnut', 1, 4))!, health = nut.health
    const from = zombie().position.x
    run(server, () => {
        assert.deepEqual(here(zombie()), ['land', 'walking', 'walk'])
        return zombie().position.x < nut.position.x - 80
    }, 3000)
    assert.ok(from > nut.position.x + 80, 'from before it to past it')
    assert.equal(nut.health, health)
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieChewedPlant'), [])
})

test('Not in the original: its seed goes into water cells alone, refused elsewhere without advice; /plantanywhere and /zombie put one down on land', () => {
    const server = play(), game = session(server)
    const debug = (name: string, ...args: string[]) => assert.equal(executeDebugGameCommand(game, { name, args }).ok, true, name)
    assert.equal((definitions.seeds['pvz:snorkel'] as { placement?: string }).placement, 'water')
    debug('seed', '1', 'pvz:snorkel')
    debug('sun', 'set', '9990')
    server.drainEvents()
    const place = (row: number, column: number) => {
        assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'pvz:snorkel' }), undefined)
        const before = JSON.stringify(server.snapshot().advice)
        const rejection = runCommand(server, { type: 'placePlant', row, column }), advice = server.snapshot().advice
        return [rejection, advice && JSON.stringify(advice) !== before ? advice.key : undefined]
    }
    const placed = () => server.snapshot().zombies.map(zombie => [zombie.row, (zombie.own as { phase: string }).phase])
    assert.deepEqual(place(1, 4), ['cell-needs-water', undefined])
    assert.deepEqual(placed(), [])
    assert.deepEqual(place(2, 4), [undefined, undefined])
    assert.deepEqual(placed(), [[2, 'swimming']])
    // A cell of water in a row of land takes it too.
    debug('terrain', 'water', '2', '5')
    assert.deepEqual(place(1, 3), ['cell-needs-water', undefined])
    assert.deepEqual(place(1, 4), [undefined, undefined])
    assert.deepEqual(placed(), [[2, 'swimming'], [1, 'swimming']])
    // The debug commands put one down on land, where it walks.
    debug('zombie', 'snorkel', '1', '3')
    debug('plantanywhere')
    assert.deepEqual(place(4, 4), [undefined, undefined])
    assert.deepEqual(placed().slice(2), [[0, 'land'], [4, 'land']])
})

test('a save keeps its phase, and takes none it could not be in', () => {
    const jumping = walker()
    run(jumping.server, () => jumping.zombie().phase === 'diving')
    for (let tick = 0; tick < 30; tick++) jumping.server.tick()
    const up = diver()
    planting.createPlant(session(up.server), 'pvz:lilypad', 2, 5)
    run(up.server, () => up.zombie().phase === 'up')
    const save = jumping.server.save() as unknown as { zombies: Array<Record<string, unknown>> }
    for (const { server } of [jumping, diver(), up]) {
        const save = server.save() as unknown as JsonValue, restored = new IntegratedGameServer(definitions, levels)
        restored.start({ ...options, save })
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
        for (let tick = 0; tick < 200; tick++) { server.tick(); restored.tick() }
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
    }
    const load = (change: Record<string, unknown>) => () => new IntegratedGameServer(definitions, levels)
        .start({ ...options, save: { ...save, zombies: save.zombies.map(zombie => ({ ...zombie, ...change })) } as unknown as JsonValue })
    assert.equal(save.zombies[0].phase, 'diving')
    assert.throws(load({ phase: 'flying' }), /phase/)
    assert.throws(load({ phase: undefined }), /phase/)
    assert.throws(load({ phase: 'land' }), /is invalid for its kind/)
    assert.throws(load({ state: 'walking' }), /is invalid for its kind|invalid animation state/)
})
