import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { planting } from '@/server/seeds/planting'
import { addZombie } from '@/server/level/waves'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import type { DolphinRider } from '@/server/zombies/DolphinRider'
import { zombieBody, zombiePace } from '@/server/zombies/animation'
import { spawnZombie } from '@/server/zombies/spawn'
import { explode } from '@/server/combat/explosions'
import { chillZombie, damageZombie, isTargetableZombie } from '@/server/zombies/damage'
import { RandomResource } from '@/server/state/resources'
import { ZombieRegistry } from '@/server/zombies/ZombieRegistry'
import { parseGameplayDefinitions, parseGameplayLevels, type ZombieSeedDefinition, zombieRowY } from '@/shared/content/gameplay'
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
const ID = 'pvz:dolphin_rider'

/** The pool sandbox in play, with no mower. */
function play(): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    for (const mower of [...session(server).world.mowers]) session(server).world.destroyEntity(mower.id)
    return server
}

/** A dolphin rider come on in row `row` (from 0) at x `x`, with its dolphin on land, of the zombies' side unless `team` says. */
function walker(row = 2, x = 730, team?: 'plants', server = play()): { server: IntegratedGameServer, zombie: () => DolphinRider, id: number } {
    const world = session(server).world, id = spawnZombie(world, definitions, ID, row, x, zombieRowY(pool, row), { team })
    server.tick()
    server.drainEvents()
    return { server, id, zombie: () => session(server).world.zombies.get(id) as DolphinRider }
}

/** One put down over the water of row 2, left of column `column` (from 0): riding its dolphin at once. */
function rider(column = 7, team?: 'plants'): { server: IntegratedGameServer, zombie: () => DolphinRider, id: number } {
    const server = play(), id = addZombie(session(server).world, session(server).definitions, ID, { row: 2, column, team })[0]
    return { server, id, zombie: () => session(server).world.zombies.get(id) as DolphinRider }
}

const clip = (zombie: DolphinRider) => zombieBody(zombie).clip
const here = (zombie: DolphinRider) => [zombie.phase, zombie.state, clip(zombie)]
const splashes = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => data)
/** Ticks until `until`, at most `most`. */
function run(server: IntegratedGameServer, until: () => boolean, most = 3000): number {
    let ticks = 0
    while (!until() && ticks < most) { server.tick(); ticks++ }
    assert.ok(until(), `not within ${most} ticks`)
    return ticks
}
/** The base's definitions with the dolphin rider's changed. */
const changed = (change: (zombie: any) => void) => {
    const copy = structuredClone(source) as { zombies: Record<string, any> }
    change(copy.zombies[ID])
    return parseGameplayDefinitions(copy)
}
/** `/terrain water` on the cells of a row (both from 0). */
function water(server: IntegratedGameServer, row: number, columns: number[]): void {
    for (const column of columns) {
        assert.equal(executeDebugGameCommand(session(server), { name: 'terrain', args: ['water', `${row + 1}`, `${column + 1}`] }).ok, true)
    }
}

test("the dolphin rider is a zombie of its own kind, with the original's numbers", () => {
    const { kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, squash, unfreezable, dolphin } = definitions.zombies[ID]
    assert.deepEqual([kind, maxHealth, wave, spawn, speedPerTick, body, attack, boardEdgeX, squash, unfreezable], [
        'dolphin', 500, { points: 3, weight: 1500, firstWave: 10 }, { minX: 780, maxX: 819, flagWaveOffset: 40, poolRows: 'only' },
        { min: 0.23, max: 0.37 }, { x: 36, y: 0, width: 42, height: 115 }, { x: 50, y: 0, width: 20, height: 115 }, -100, { behind: 60 }, ['airborne'],
    ])
    assert.deepEqual(dolphin, {
        rideSpeedPerTick: { min: 0.89, max: 0.91 }, rideAttack: { x: -29, y: 0, width: 70, height: 115 },
        jumpAttack: { x: -40, y: 0, width: 100, height: 115 }, swimAttack: { x: 30, y: 0, width: 30, height: 115 }, swimBody: { x: 20, y: 0, width: 42, height: 115 },
    })
    const registry = new ZombieRegistry()
    registry.validate(definitions)
    assert.equal(registry.factory(definitions).create(ID).constructor.name, 'DolphinRider')
    // It has no death to fall on (it falls only in the water); its own clips it needs.
    assert.equal(definitions.zombies[ID].animation.clips.death, undefined)
    for (const [name, why] of [['dolphinWalk', 'walks on its ground'], ['dive', 'is held and has fps'], ['jump', 'is held and has fps'],
        ['ride', 'has fps, without a ground'], ['swim', 'swims on its ground'], ['waterDeath', 'is held and has fps']]) {
        assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips[name] })),
            new RegExp(`zombies\\.pvz:dolphin_rider\\.animation\\.clips\\.${name} must be a clip that ${why}`), name)
    }
})

test('Zombie::UpdateZombieDolphinRider: with its dolphin it jumps in at 720 where it stands, splashing 0.56 of the way, and rides 70 further left at the speed it walked', () => {
    const { server, zombie } = walker()
    assert.deepEqual(here(zombie()), ['land', 'walking', 'dolphinWalk'])
    const speed = zombie().speedPerTick
    assert.ok(speed >= 0.89 && speed <= 0.91, `${speed}`)
    run(server, () => zombie().phase !== 'land')
    assert.deepEqual([...here(zombie()), Math.trunc(zombie().position.x), zombie().sunk], ['diving', 'airborne', 'dive', 720, undefined])
    assert.deepEqual(server.snapshot().zombies[0].own, { phase: 'diving' }, 'its view sees its phase')
    // In the air nothing hits it but what burns, and nothing freezes it.
    assert.equal(isTargetableZombie(zombie(), 'plants'), false)
    const x = zombie().position.x
    let ticks = 0, splashed: unknown[] = []
    server.drainEvents()
    while (zombie().phase === 'diving' && ticks < 500) {
        server.tick()
        ticks++
        for (const data of splashes(server)) splashed = [ticks, data.x, data.dive, data.into]
        if (zombie().phase === 'diving') assert.equal(zombie().position.x, x, 'its jump in goes nowhere')
    }
    // 45 frames at 16 a second; PARTICLE_PLANTING_POOL 46 left of it 0.56 of the way.
    assert.deepEqual([ticks, splashed], [282, [158, 720 - 46, true, true]])
    // In the water (mInPool) 70 further left, riding at the speed it walked (not picked again), on from the tick it is in.
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().speedPerTick, zombie().attackRect()], ['riding', 'walking', 'ride', 0, speed, definitions.zombies[ID].dolphin!.rideAttack])
    assert.ok(Math.abs(zombie().position.x - (x - 70 - speed)) < 1e-9)
    const from = zombie().position.x
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.ok(Math.abs(from - zombie().position.x - 10 * speed) < 1e-9)
    // Chilled, 0.4 of it (CHILLED_SPEED_FACTOR), its ride at half its pace.
    chillZombie(session(server).world, definitions, zombie(), 1000)
    const chilled = zombie().position.x
    for (let tick = 0; tick < 10; tick++) server.tick()
    assert.ok(Math.abs(chilled - zombie().position.x - 4 * speed) < 1e-9)
    assert.equal(zombiePace(zombie()), 0.5)
    // Zombie::UpdateAnimSpeed: chill does not slow its jump in, whose ground stands still.
    const cold = walker()
    run(cold.server, () => cold.zombie().phase === 'diving')
    chillZombie(session(cold.server).world, definitions, cold.zombie(), 1000)
    assert.equal(zombiePace(cold.zombie()), 1)
    assert.equal(run(cold.server, () => cold.zombie().phase !== 'diving'), 282)
})

test('riding, with its head it jumps the first plant in its way: 0.5 a tick and up to 10 higher, splashing and going no further 0.49 of the way, and swims on 94 further left without its dolphin', () => {
    const { server, zombie, id } = rider(7)
    planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    server.drainEvents()
    run(server, () => zombie().phase === 'jumping')
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'dolphinJumped').map(({ data }) => data), [{ entityId: id, typeId: ID }])
    assert.deepEqual([zombie().state, clip(zombie()), zombie().speedPerTick, zombie().phaseTicks, isTargetableZombie(zombie(), 'plants')], ['airborne', 'jump', 0.5, 120, false])
    // It went 0.5 on the tick it jumped.
    const from = zombie().position.x + 0.5, sunk: number[] = [], heard: unknown[] = []
    let before = 0, ticks = 0
    while (zombie().phase === 'jumping' && ticks < 500) {
        before = zombie().position.x
        server.tick()
        ticks++
        sunk.push(zombie().sunk!)
        for (const data of splashes(server)) heard.push([ticks, data.x, data.dive])
    }
    // mAltitude: up 10 over 120 ticks, then as high. 23 frames at 10 a second; the splash 26 left of where it stood.
    assert.deepEqual([sunk[59], sunk[119], sunk[200], ticks], [-5, -10, -10, 230])
    assert.deepEqual(heard, [[113, Math.trunc(from - 0.5 * 113) - 26, true]])
    assert.ok(Math.abs(before - (from - 0.5 * 113)) < 1e-9, `${from - before}`)
    // Down without its dolphin, 94 further left, and swimming on from that tick.
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().attackRect(), zombie().bodyRect()],
        ['swimming', 'walking', 'swim', 0, definitions.zombies[ID].dolphin!.swimAttack, definitions.zombies[ID].dolphin!.swimBody])
    const swum = before - 94 - zombie().position.x
    assert.ok(swum >= 0 && swum < 0.5, `${swum}`)
    assert.ok(zombie().speedPerTick >= 0.23 && zombie().speedPerTick <= 0.37)
    // Zombie::UpdateAnimSpeed: chill does not slow its dolphin's jump either.
    const cold = rider(7)
    planting.createPlant(session(cold.server), 'pvz:lilypad', 2, 4)
    run(cold.server, () => cold.zombie().phase === 'jumping')
    chillZombie(session(cold.server).world, definitions, cold.zombie(), 1000)
    assert.equal(run(cold.server, () => cold.zombie().phase !== 'jumping'), 230)
})

test('a tall-nut stops its dolphin 0.3 of the way, 25 right of it and 30 higher; it swims on, coming down a pixel a tick', () => {
    const { server, zombie } = rider(7), { world } = session(server)
    planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    const nut = world.plants.get(planting.createPlant(session(server), 'pvz:tallnut', 2, 4))!
    run(server, () => zombie().phase === 'jumping')
    server.drainEvents()
    const ticks = run(server, () => zombie().phase !== 'jumping')
    const blocked = server.drainEvents().filter(event => event.type === 'zombieVaultBlocked').map(({ data }) => [data.x, data.y])
    // 0.3 of its 23 frames at 10 a second: 6.9 frames, which the 69th tick's step falls short of by the sum's rounding.
    assert.deepEqual([ticks, blocked], [70, [[nut.position.x, nut.position.y]]])
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().poolHeight], ['swimming', 'walking', 'swim', -30, 'in'])
    assert.ok(Math.abs(zombie().position.x - (nut.position.x + 25)) < 0.5, `${zombie().position.x}`)
    // Zombie::UpdateZombieFalling: down a pixel a tick to where it swims; it bites nothing meanwhile.
    assert.equal(run(server, () => zombie().poolHeight === undefined), 30)
    assert.deepEqual([...here(zombie()), zombie().sunk], ['swimming', 'walking', 'swim', 0])
})

test('with no plant in its way it rides out of the water at x 10 with its dolphin, coming up from 40 down', () => {
    const { server, zombie } = rider(1)
    splashes(server)
    let before = 0
    run(server, () => { if (zombie().phase === 'riding') before = Math.trunc(zombie().position.x); return zombie().phase !== 'riding' })
    assert.equal(before, 10)
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().poolHeight], ['land', 'walking', 'dolphinWalk', 40, 'out'])
    assert.ok(zombie().speedPerTick >= 0.89 && zombie().speedPerTick <= 0.91)
    // Zombie::PoolSplash(false) where it stood, as any zombie's coming out.
    assert.deepEqual(splashes(server).map(data => [data.into, data.x, data.dive]), [[false, 10, undefined]])
    assert.equal(run(server, () => zombie().sunk === undefined), 40)
    assert.equal(zombie().phase, 'land')
})

test('Zombie::CheckIfPreyCaught: it eats only swimming without its dolphin, not on land with it nor out of the water without it', () => {
    // With its dolphin on land (no water ahead of it in a row of land), it walks on past a plant.
    const land = walker(1, 500), { world } = session(land.server)
    const nut = world.plants.get(planting.createPlant(session(land.server), 'pvz:wallnut', 1, 4))!, full = nut.health
    run(land.server, () => land.zombie().position.x < nut.position.x - 80)
    assert.deepEqual([land.zombie().phase, nut.health, land.server.drainEvents().filter(event => event.type === 'zombieChewedPlant')], ['land', full, []])
    // Out of the water without it, as well.
    const out = walker(1, 500), dry = session(out.server).world
    out.zombie().phase = 'ashore'
    out.zombie().walkAgain(dry.resources.get(RandomResource))
    const other = dry.plants.get(planting.createPlant(session(out.server), 'pvz:wallnut', 1, 4))!
    run(out.server, () => out.zombie().position.x < other.position.x - 80)
    assert.deepEqual([out.zombie().phase, clip(out.zombie()), other.health], ['ashore', 'walk', full])
    // Swimming, it eats what it comes to, on its eat at 36 a second.
    const swimmer = rider(7)
    planting.createPlant(session(swimmer.server), 'pvz:lilypad', 2, 6)
    run(swimmer.server, () => swimmer.zombie().phase === 'swimming')
    const pad = session(swimmer.server).world.plants.get(planting.createPlant(session(swimmer.server), 'pvz:lilypad', 2, 4))!, whole = pad.health
    run(swimmer.server, () => swimmer.zombie().state === 'eating')
    assert.deepEqual([swimmer.zombie().phase, clip(swimmer.zombie()), zombieBody(swimmer.zombie()).rate], ['swimming', 'eat', 36])
    assert.ok(pad.health < whole)
})

test('what reaches it: in its jumps only what burns; a squash not until it swims, and from 60 behind then; a thrower aims 60 short of it riding', () => {
    const { server, zombie } = rider(7), squash = definitions.plants['pvz:squash'].squash!.targeting.insetKey!, plant = {} as never
    assert.deepEqual([isTargetableZombie(zombie(), 'plants'), zombie().evades(squash, plant), zombie().squashBehind(), zombie().lobShort()], [true, true, 0, 60])
    planting.createPlant(session(server), 'pvz:lilypad', 2, 4)
    run(server, () => zombie().phase === 'jumping')
    assert.deepEqual([isTargetableZombie(zombie(), 'plants'), zombie().evades(squash, plant), zombie().lobShort()], [false, true, 0])
    run(server, () => zombie().phase === 'swimming')
    assert.deepEqual([isTargetableZombie(zombie(), 'plants'), zombie().evades(squash, plant), zombie().squashBehind(), zombie().lobShort()], [true, false, 60, 0])
    const diving = walker()
    run(diving.server, () => diving.zombie().phase === 'diving')
    assert.deepEqual([isTargetableZombie(diving.zombie(), 'plants'), diving.zombie().evades(squash, plant)], [false, true])
    // With its dolphin on land, or out of the water without it, a squash finds it as any zombie, from no further behind.
    assert.deepEqual([walker(1, 500).zombie().evades(squash, plant), walker(1, 500).zombie().squashBehind()], [false, 0])
})

test('Zombie::ApplyBurn, PlayDeathAnim and DropArm: a burning blast takes it in the water with its loot; killed but swimming it is gone at once; its arm stays on with its dolphin', () => {
    const burned = rider(7), { world } = session(burned.server), at = burned.zombie().position
    explode(world, definitions, { x: at.x, y: at.y, row: 2 }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, world)
    assert.equal(world.hasEntity(burned.id), false)
    assert.deepEqual(burned.server.drainEvents().filter(event => event.type === 'zombieCharred' || event.type === 'zombieBurned'), [])
    const dying = (server: IntegratedGameServer) => server.drainEvents().filter(event => event.type === 'zombieDying' || event.type === 'zombiePartDropped').map(event => event.data.part ?? event.type)
    const riding = rider(7)
    damageZombie(session(riding.server).world, definitions, riding.zombie().id, 200, {})
    assert.deepEqual([riding.zombie().hasArm, dying(riding.server)], [true, []], 'DropArm: none riding')
    damageZombie(session(riding.server).world, definitions, riding.zombie().id, 5000, {})
    assert.equal(riding.zombie(), undefined, 'riding, gone at once')
    const swimming = rider(7)
    planting.createPlant(session(swimming.server), 'pvz:lilypad', 2, 6)
    run(swimming.server, () => swimming.zombie().phase === 'swimming')
    swimming.server.drainEvents()
    damageZombie(session(swimming.server).world, definitions, swimming.zombie().id, 200, {})
    damageZombie(session(swimming.server).world, definitions, swimming.zombie().id, 5000, {})
    assert.deepEqual([...here(swimming.zombie()), dying(swimming.server)], ['swimming', 'dying', 'waterDeath', ['arm', 'head']])
    const rate = zombieBody(swimming.zombie()).rate
    assert.ok(rate >= 24 && rate <= 30, `${rate}`)
    run(swimming.server, () => swimming.zombie() === undefined, 400)
    assert.deepEqual(dying(swimming.server), [], 'no fall heard in the water')
})

test('Not in the original: one of the plants side is its mirror image, and one swimming right comes out past x 680 as a mind-controlled one does', () => {
    const { server, zombie } = walker(2, -60, 'plants')
    run(server, () => zombie().phase !== 'land')
    // Where its mirror image has it at x 720 (Zombie::mX rounds toward 0).
    const dove = zombie().position.x
    assert.deepEqual([zombie().phase, Math.trunc(dove)], ['diving', -40])
    server.drainEvents()
    run(server, () => zombie().phase !== 'diving')
    // Its splash mirrored across its width (46 left of it facing left), and 70 further right once in.
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.x, data.team]), [[-40 + 166, 'plants']])
    assert.ok(Math.abs(zombie().position.x - (dove + 70 + zombie().speedPerTick)) < 1e-9)
    let before = 0
    run(server, () => { if (zombie().phase === 'riding') before = Math.trunc(zombie().position.x); return zombie().phase !== 'riding' })
    assert.deepEqual([before, zombie().phase], [670, 'land'])
    // Swimming right it comes out where the original's mind-controlled one does.
    const swimmer = rider(7)
    planting.createPlant(session(swimmer.server), 'pvz:lilypad', 2, 6)
    run(swimmer.server, () => swimmer.zombie().phase === 'swimming')
    Object.assign(swimmer.zombie(), { team: 'plants', mindControlled: true })
    let last = 0
    run(swimmer.server, () => { if (swimmer.zombie().phase === 'swimming') last = Math.trunc(swimmer.zombie().position.x); return swimmer.zombie().phase !== 'swimming' }, 6000)
    assert.deepEqual([last, ...here(swimmer.zombie()), swimmer.zombie().poolHeight], [681, 'ashore', 'walking', 'walk', 'out'])
})

test('Not in the original: out of the water with its dolphin it jumps in again at water ahead of it; without it it goes back in as it came out, and swims', () => {
    const server = play()
    water(server, 1, [0, 1, 3, 4, 5])
    const { zombie } = walker(1, 700, undefined, server)
    run(server, () => zombie().phase === 'diving')
    assert.equal(Math.trunc(zombie().position.x), 485, 'over water 41 further than another zombie would go in')
    let before = 0
    run(server, () => { if (zombie().phase === 'riding') before = Math.trunc(zombie().position.x); return zombie().phase === 'land' })
    assert.equal(before, 250, 'out at the water’s end')
    run(server, () => zombie().phase === 'diving')
    assert.equal(Math.trunc(zombie().position.x), 165)
    // Without its dolphin, back in where there is water ahead of it by what brings it out.
    const back = play()
    water(back, 1, [0, 1, 2])
    const out = walker(1, 400, undefined, back), { world } = session(back)
    out.zombie().phase = 'ashore'
    out.zombie().walkAgain(world.resources.get(RandomResource))
    back.drainEvents()
    run(back, () => out.zombie().poolHeight === 'in')
    assert.deepEqual([Math.trunc(out.zombie().position.x), out.zombie().sunk, out.zombie().phase, clip(out.zombie())], [220, 0, 'ashore', 'walk'])
    assert.deepEqual(splashes(back).map(data => data.into), [true])
    assert.equal(run(back, () => out.zombie().poolHeight === undefined), 40)
    assert.deepEqual([...here(out.zombie()), out.zombie().sunk], ['swimming', 'walking', 'swim', 0])
    assert.ok(out.zombie().speedPerTick >= 0.23 && out.zombie().speedPerTick <= 0.37)
    let last = 0
    run(back, () => { if (out.zombie().phase === 'swimming') last = Math.trunc(out.zombie().position.x); return out.zombie().phase !== 'swimming' }, 6000)
    assert.deepEqual([last, out.zombie().phase], [10, 'ashore'])
})

test('Not in the original: its seed goes into water cells alone, and puts it down riding its dolphin, with the splash of any zombie put down there', () => {
    const { sunCost, placement, hidden, position } = definitions.seeds[ID] as ZombieSeedDefinition
    assert.deepEqual([sunCost, placement, hidden, position], [75, 'water', true, 22])
    const { server, zombie } = rider(7)
    assert.deepEqual([...here(zombie()), zombie().sunk, zombie().position.x], ['riding', 'walking', 'ride', 0, pool.origin.x + 7 * pool.cell.width - 30])
    assert.deepEqual(server.drainEvents().filter(event => event.type === 'zombieSplashed').map(({ data }) => [data.into, data.x]), [[false, Math.trunc(zombie().position.x)]])
    // Facing right it stands its facingRightOffsetX further.
    const right = rider(7, 'plants')
    assert.ok(Math.abs(right.zombie().position.x - (pool.origin.x + 7 * pool.cell.width - 30 + definitions.zombies[ID].facingRightOffsetX!)) < 1e-9)
})

test('a save keeps its phase and its dolphin’s rise, and takes none it could not be in', () => {
    const jumping = rider(7)
    planting.createPlant(session(jumping.server), 'pvz:lilypad', 2, 4)
    run(jumping.server, () => jumping.zombie().phase === 'jumping')
    for (let tick = 0; tick < 30; tick++) jumping.server.tick()
    const save = jumping.server.save() as unknown as { zombies: Array<Record<string, unknown>> }
    const diving = walker()
    run(diving.server, () => diving.zombie().phase === 'diving')
    for (const { server } of [jumping, diving, rider(7)]) {
        const save = server.save() as unknown as JsonValue, restored = new IntegratedGameServer(definitions, levels)
        restored.start({ ...options, save })
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
        for (let tick = 0; tick < 300; tick++) { server.tick(); restored.tick() }
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies)
    }
    const load = (change: Record<string, unknown>) => () => new IntegratedGameServer(definitions, levels)
        .start({ ...options, save: { ...save, zombies: save.zombies.map(zombie => ({ ...zombie, ...change })) } as unknown as JsonValue })
    assert.deepEqual([save.zombies[0].phase, save.zombies[0].phaseTicks], ['jumping', 90])
    assert.throws(load({ phase: 'flying' }), /phase/)
    assert.throws(load({ phaseTicks: -1 }), /phaseTicks/)
    assert.throws(load({ phase: 'riding' }), /is invalid for its kind/)
})
