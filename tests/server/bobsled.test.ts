import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { planting } from '@/server/seeds/planting'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { launchProjectile } from '@/server/projectiles/Projectile'
import { STRAIGHT } from '@/server/projectiles/motions'
import { LevelStateResource, WaveResource } from '@/server/state/resources'
import type { Bobsled } from '@/server/zombies/Bobsled'
import { zombieBody } from '@/server/zombies/animation'
import { spawnZombie } from '@/server/zombies/spawn'
import { explode } from '@/server/combat/explosions'
import { chillZombie, damageZombie, destroyZombie, isFlattenableZombie, isTargetableZombie } from '@/server/zombies/damage'
import { ZombieRegistry } from '@/server/zombies/ZombieRegistry'
import { plantingRefusal, snapshotLawn } from '@/shared/content/planting'
import { LEVEL_AWARD, mowerY, parseGameplayDefinitions, parseGameplayLevels, streetZombies, zombieRowY, type ZombieSeedDefinition } from '@/shared/content/gameplay'
import { type Team, zombieTeam } from '@/shared/content/teams'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const source = readGameplaySource('definitions')
const definitions = parseGameplayDefinitions(source)
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const pool = definitions.boards['pvz:pool']
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool',
    randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [] }
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session

/** The pool sandbox in play, with no mower: rows 0, 1, 4 and 5 are land, 2 and 3 water. */
function play(): IntegratedGameServer {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    for (const mower of [...session(server).world.mowers]) session(server).world.destroyEntity(mower.id)
    return server
}

/** Ice of `team`'s side down `row` from `edge`, as a zomboni leaves it, lasting the test out. */
function ice(server: IntegratedGameServer, row: number, edge: number, team: Team = 'zombies'): void {
    const level = session(server).world.resources.get(LevelStateResource)
    level.iceTrails = [...level.iceTrails ?? [], { row, team, edge, ticks: 100000 }]
}

/** A team coming on as a wave's does, its leader at `x` in `row`: the leader, then its riders by place. */
function team(server: IntegratedGameServer, row = 1, x = 700): { ids: number[], members: () => Bobsled[] } {
    const { world } = session(server)
    const id = spawnZombie(world, definitions, 'pvz:bobsled', row, x, zombieRowY(pool, row))
    const ids = [id, ...(world.zombies.get(id)!.followers ?? []).map(Number)]
    server.drainEvents()
    return { ids, members: () => ids.map(each => world.zombies.get(each) as Bobsled) }
}

const events = (server: IntegratedGameServer, ...types: string[]) => server.drainEvents().filter(event => types.includes(event.type))
function run(server: IntegratedGameServer, until: () => boolean, most = 3000): number {
    let ticks = 0
    while (!until() && ticks < most) { server.tick(); ticks++ }
    assert.ok(until(), `not within ${most} ticks`)
    return ticks
}
const ticks = (server: IntegratedGameServer, count: number) => { for (let tick = 0; tick < count; tick++) server.tick() }
const changed = (change: (zombie: any) => void) => {
    const copy = structuredClone(source) as { zombies: Record<string, any> }
    change(copy.zombies['pvz:bobsled'])
    return parseGameplayDefinitions(copy)
}

test("the bobsled team is a zombie of its own kind, with the original's numbers, kept off the street", () => {
    const { kind, maxHealth, wave, spawn, speedPerTick, helm, body, offStreet, facingRightOffsetX, bobsled } = definitions.zombies['pvz:bobsled']
    assert.deepEqual([kind, maxHealth, wave, spawn, speedPerTick, helm, body, offStreet, facingRightOffsetX], [
        'bobsled', 270, { points: 3, weight: 2000, firstWave: 10 }, { minX: 880, maxX: 880, flagWaveOffset: 0 }, { min: 0.23, max: 0.37 },
        { type: 'bobsled', health: 300 }, { x: 36, y: 0, width: 42, height: 115 }, true, -5.6])
    assert.deepEqual(bobsled, {
        speed: 0.6, spacing: 50, pushTicks: 500, crashTicks: 150, rideAltitude: 18,
        places: [{ altitude: -10, jumpFrom: -9 }, { altitude: 9, jumpFrom: 8 }, { altitude: -7, jumpFrom: -9 }, { altitude: 9, jumpFrom: 8 }],
        sled: { body: { x: -50, y: 0, width: 275, height: 115 }, poolProbe: { front: -48, back: 230 }, splashBack: 36 },
        ice: { keepTicks: 500, inset: 10, damage: 6, waveX: 700 }, withoutIce: { zombie: 'pvz:normal', count: 4 },
    })
    const { sunCost, placement, hidden } = definitions.seeds['pvz:bobsled'] as ZombieSeedDefinition
    assert.deepEqual([sunCost, placement, hidden, definitions.almanac['pvz:bobsled']], [100, 'ice', true, { place: 13, startingLevel: 26, spawnedOnly: true }])
    const registry = new ZombieRegistry()
    registry.validate(definitions)
    assert.equal(registry.factory(definitions).create('pvz:bobsled').constructor.name, 'Bobsled')
    assert.throws(() => registry.validate(changed(zombie => {
        delete zombie.animation.clips.push.fps
        zombie.animation.clips.push.ground = Array.from({ length: 24 }, (_, frame) => frame)
    })), /clips\.push must be a clip that has fps/)
    assert.throws(() => registry.validate(changed(zombie => { delete zombie.animation.clips.jump.hold })), /clips\.jump must be a clip that is held and has fps/)
    assert.throws(() => changed(zombie => { zombie.bobsled.places = [] }), /bobsled\.places must not be empty/)
    assert.throws(() => changed(zombie => { delete zombie.helm }), /bobsled requires a helm/)
    // CutScene::PlaceStreetZombies: none of it stands in the street before a level.
    const street = streetZombies(levels.levels['pvz:sandbox-day'], { 'pvz:bobsled': 5, 'pvz:conehead': 5 }, definitions)
    assert.deepEqual(new Set(street), new Set(['pvz:conehead']))
})

test('Zombie::ZombieInitialize: the leader brings its three riders on 50 behind each other, all pushing the sled at 0.6 for 500 ticks, then jumping on and riding it', () => {
    const server = play(), { world } = session(server)
    ice(server, 1, 0)
    const { ids, members } = team(server, 1, 700)
    assert.deepEqual(members().map(member => [member.position.x, member.phase, member.phaseTicks, member.speedPerTick, member.helmHealth, member.leader, zombieBody(member).clip]), [
        [700, 'push', 500, 0.6, 300, undefined, 'push'], [750, 'push', 500, 0.6, 0, ids[0], 'push'],
        [800, 'push', 500, 0.6, 0, ids[0], 'push'], [850, 'push', 500, 0.6, 0, ids[0], 'push'],
    ])
    assert.deepEqual(members()[0].followers, ids.slice(1))
    // Zombie::mAltitude: each its own as it pushes; the leader's body is the sled's.
    assert.deepEqual(members().map(member => member.sink(pool)), [{ sunk: 10, hidden: 0 }, { sunk: -9, hidden: 0 }, { sunk: 7, hidden: 0 }, { sunk: -9, hidden: 0 }])
    assert.deepEqual(members().map(member => member.bodyRect()), [{ x: -50, y: 0, width: 275, height: 115 }, ...Array(3).fill({ x: 36, y: 0, width: 42, height: 115 })])
    assert.deepEqual(server.snapshot().zombies.map(zombie => zombie.own), [0, 1, 2, 3].map(place => ({ place, phase: 'push', ...place ? { leader: ids[0] } : {} })))
    server.tick()
    assert.deepEqual(members().map(member => member.position.x), [699.4, 749.4, 799.4, 849.4])
    const pushed = run(server, () => members()[0].phase === 'board')
    assert.deepEqual(members().map(member => [member.phase, zombieBody(member).clip]), Array(4).fill(['board', 'jump']))
    assert.equal(pushed, 499)
    // Up from its jumpFrom to 18 over its jump, held as it rides, on at 0.6 whatever its clip.
    assert.deepEqual(members().map(member => member.sink(pool)), [{ sunk: 9, hidden: 0 }, { sunk: -8, hidden: 0 }, { sunk: 9, hidden: 0 }, { sunk: -8, hidden: 0 }])
    ticks(server, 120)
    assert.deepEqual(members().map(member => member.sink(pool)), Array(4).fill({ sunk: -18, hidden: 0 }))
    const x = members()[0].position.x
    server.tick()
    assert.ok(Math.abs(x - members()[0].position.x - 0.6) < 1e-9)
    // It keeps its row's ice 500 ticks at least.
    const trail = world.resources.get(LevelStateResource).iceTrails![0]
    trail.ticks = 20
    server.tick()
    assert.ok(trail.ticks >= 499, String(trail.ticks))
})

test('Zombie::UpdateZombieBobsled: past its ice by more than 10 the leader wears the sled down 6 a tick; broken, the team walks off the wreck 150 ticks together, then each goes its way', () => {
    const server = play()
    ice(server, 1, 600)
    const { ids, members } = team(server, 1, 600)
    run(server, () => members()[0].helmHealth < 300)
    // As it stood that tick, before it went on.
    assert.ok(members()[0].position.x + 10.6 < 600 && members()[0].position.x + 11.2 >= 600, String(members()[0].position.x))
    const worn: number[] = []
    for (let tick = 0; tick < 5; tick++) {
        const before = members()[0].helmHealth
        server.tick()
        worn.push(before - members()[0].helmHealth)
    }
    assert.deepEqual(worn, [6, 6, 6, 6, 6])
    assert.deepEqual(events(server, 'zombieHelmDropped'), [], 'the sled is no helm to drop')
    run(server, () => members()[0].phase === 'crash')
    // Its riders count theirs down that tick, after it.
    assert.deepEqual(members().map(member => [member.phase, member.phaseTicks, member.health]), [['crash', 150, 270], ...Array(3).fill(['crash', 149, 270])])
    // Its wreck is the client's to show (BobsledView.crashed); the sled is no helm to drop.
    assert.deepEqual(events(server, 'bobsledCrashed', 'zombieHelmDropped').map(({ type, data }) => [type, data]), [['bobsledCrashed', { entityId: ids[0] }]])
    // Zombie::BobsledCrash: down off it, at the leader's new speed and the rate of its last clip, the leader's body its own.
    const [leader, ...riders] = members()
    assert.ok(leader.speedPerTick >= 0.23 && leader.speedPerTick <= 0.37)
    assert.deepEqual(riders.map(rider => [rider.speedPerTick, zombieBody(rider).rate]), Array(3).fill([leader.speedPerTick, zombieBody(leader).rate]))
    assert.deepEqual([members().map(member => member.sink(pool)), leader.bodyRect()], [Array(4).fill(undefined), definitions.zombies['pvz:bobsled'].body])
    assert.deepEqual(server.snapshot().zombies.map(zombie => zombie.own), [0, 1, 2, 3].map(place => ({ place, phase: 'crash', ...place ? { leader: ids[0] } : {}, speed: leader.speedPerTick })))
    // Ground weapons reach none of it now; what reaches off the ground reaches the leader.
    assert.deepEqual(members().map(member => [isTargetableZombie(member), member.outOfReach(true)]), [[false, false], ...Array(3).fill([false, true])])
    assert.equal(run(server, () => members()[0].phase === undefined), 150)
    assert.deepEqual(members().map(member => [member.phase, member.leader, member.followers]), Array(4).fill([undefined, undefined, undefined]))
    assert.ok(members().every(member => isTargetableZombie(member) && member.speedPerTick >= 0.23 && member.speedPerTick <= 0.37))
    assert.deepEqual(server.snapshot().zombies.map(zombie => zombie.own), [0, 1, 2, 3].map(place => ({ place })), 'each still drawn by its place')
})

test("of a team only the leader is hit, through the sled; none is chilled, loses parts, is squashed or flattened; it goes as one", () => {
    const server = play(), game = session(server), { world } = game
    ice(server, 1, 0)
    const { ids, members } = team(server, 1, 700)
    assert.deepEqual(members().map(member => isTargetableZombie(member)), [true, false, false, false])
    for (const member of members()) chillZombie(world, definitions, member, 1000)
    assert.deepEqual(members().map(member => member.chilledTicks), [0, 0, 0, 0])
    const squash = world.plants.get(planting.createPlant(game, 'pvz:squash', 0, 0))!
    assert.deepEqual(members().map(member => [member.evades('pvz:squash', squash), member.evades('pvz:jalapeno', squash), isFlattenableZombie(member)]), Array(4).fill([true, false, false]))
    // What the sled does not take goes on to the leader, which keeps its arm and head.
    damageZombie(world, definitions, ids[0], 500, {})
    assert.deepEqual([members()[0].helmHealth, members()[0].health, members()[0].phase, members()[0].hasArm, members()[0].hasHead], [0, 70, 'crash', true, true])
    // Zombie::BobsledDie: one of it gone, all of it goes.
    world.destroyEntity(ids[2])
    assert.deepEqual(ids.map(id => world.zombies.has(id)), [false, false, false, false])
    // A mower takes the team in a puff.
    const mown = play(), lawn = session(mown).world
    ice(mown, 1, 0)
    const set = team(mown, 1, 600)
    launchProjectile(lawn, definitions, lawn, { typeId: 'pvz:lawnmower', position: { x: 400, y: mowerY(pool, 1), row: 1 }, motion: STRAIGHT })
    run(mown, () => !lawn.zombies.has(set.ids[0]), 600)
    assert.deepEqual(set.ids.map(id => lawn.zombies.has(id)), [false, false, false, false])
    assert.deepEqual(events(mown, 'zombiePuffed', 'zombieMowered').map(({ type, data }) => [type, data.zombieId]), [['zombiePuffed', set.ids[0]]])
})

test("Zombie::TrySpawnLevelAward: the last zombies of a level, a team gone as one drops its award from its last rider, at the height it rides, and its leader then no loot", () => {
    for (const [hit, others] of [[{}, 0], [{ leaveBody: false }, 0], [{}, 1]] as const) {
        const server = play(), { world } = session(server), waves = world.resources.get(WaveResource)
        waves.index = waves.plan.length
        world.resources.get(LevelStateResource).definition = { ...world.resources.get(LevelStateResource).definition, waves: [] }
        ice(server, 1, 0)
        const { ids, members } = team(server, 1, 400), { position: { x, y } } = members()[3]
        const [leader] = members()
        if (others) spawnZombie(world, definitions, 'pvz:normal', 0, 400, zombieRowY(pool, 0))
        if ('leaveBody' in hit) damageZombie(world, definitions, ids[0], 1800, hit)
        else destroyZombie(world, definitions, ids[0], world)
        assert.deepEqual([[...world.zombies].length, leader.droppedLoot], others ? [others, true] : [0, undefined])
        // The middle of its body, 36 in and 42 by 115, pushing 9 up.
        const award = [...world.items].filter(item => item.typeId === LEVEL_AWARD)
        assert.deepEqual(award.map(item => [item.position.x, item.position.y]), others ? [] : [[x + 36 + 21, Math.trunc(y) - 9 + 57]])
    }
})

test('Zombie::ApplyBurn and BobsledBurn: a burning blast on the leader burns all of the team where it stands', () => {
    const server = play(), { world } = session(server)
    ice(server, 1, 0)
    const { ids, members } = team(server, 1, 700)
    const { x, y } = members()[0].position
    explode(world, definitions, { x, y, row: 1 }, definitions.plants['pvz:cherrybomb'].fuse!.explosion!, world)
    server.tick()
    assert.deepEqual(members().map(member => member.state), ['burned', 'burned', 'burned', 'burned'])
    assert.deepEqual(events(server, 'zombieBurned', 'zombieCharred').map(({ type, data }) => [type, data.entityId]), ids.map(id => ['zombieBurned', id]))
    run(server, () => ids.every(id => !world.zombies.has(id)), 1000)
})

test("Not in the original: the sled goes into water once its last rider would itself, which stays in it when the sled breaks then", () => {
    const server = play(), { world } = session(server)
    ice(server, 2, 0)
    const { ids, members } = team(server, 2, 880)
    run(server, () => members()[0].sunk !== undefined, 6000)
    // The last rider left of the last column (the original's mX < 680), its x + 75 over water: 150 behind, 80 more.
    assert.deepEqual(members().map(member => Math.round(member.position.x)), [529, 579, 629, 679])
    damageZombie(world, definitions, ids[0], 300, {})
    events(server, 'zombieSplashed')
    ticks(server, 400)
    assert.deepEqual(events(server, 'zombieSplashed'), [])
    assert.ok(members().every(member => member.sunk !== undefined && member.poolHeight === undefined && member.phase === undefined))
})

test("Not in the original: put down over water, a team is in it as its leader's sled would be on its ticks (`sled.poolProbe`), all of it, riding as high as on the ground, not climbing out at once", () => {
    for (const [column, wet] of [[4, true], [8, false], [0, false]] as const) {
        const server = play(), { world } = session(server), id = planting.placeZombie(session(server), 'pvz:bobsled', 2, column)
        const team = [id, ...world.zombies.get(id)!.followers!.map(Number)].map(each => world.zombies.get(each)!)
        assert.deepEqual(team.map(member => member.sunk), Array(4).fill(wet ? 40 : undefined), `column ${column}`)
        if (wet) {
            // 18 higher than in water alone (swum: 40 down, 33 hidden), its water's line where it is (lifted).
            assert.deepEqual(team.map(member => member.sink(pool)), Array(4).fill({ sunk: 22, hidden: 15 }))
            assert.deepEqual(events(server, 'zombieSplashed').map(({ data }) => [data.entityId, data.sled]), [[id, true]])
        }
        server.tick()
        assert.equal(team[0].poolHeight, undefined, `column ${column}`)
    }
})

test("Not in the original: put down from a seed, a team rides its sled from the start, onto its side's ice alone; the plants' side's is the mirror image", () => {
    const server = play(), game = session(server), level = levels.levels['pvz:sandbox-pool']
    const refusal = (team: Team, row: number, column: number) =>
        plantingRefusal(snapshotLawn(definitions, level, server.snapshot()), definitions.seeds['pvz:bobsled'], team, row, column)
    assert.equal(refusal('zombies', 1, 7), 'cell-needs-ice')
    ice(server, 1, 300)
    ice(server, 4, 300, 'plants')
    assert.deepEqual([refusal('zombies', 1, 7), refusal('plants', 1, 7), refusal('zombies', 0, 7), refusal('plants', 4, 1)], [undefined, 'cell-needs-ice', 'cell-needs-ice', undefined])
    const { world } = game, jump = definitions.zombies['pvz:bobsled'].animation.clips.jump
    for (const [row, column, side, back] of [[1, 7, 'zombies', 50], [4, 1, 'plants', -50]] as const) {
        const id = planting.placeZombie(game, 'pvz:bobsled', row, column, side)
        const team = [id, ...world.zombies.get(id)!.followers!.map(Number)].map(each => world.zombies.get(each) as Bobsled)
        const { x } = team[0].position
        assert.deepEqual(team.map(member => [member.position.x, zombieTeam(member), member.phase, zombieBody(member).clip, zombieBody(member).time, member.sink(pool)]),
            [0, 1, 2, 3].map(place => [x + place * back, side, 'board', 'jump', jump.frames, { sunk: -18, hidden: 0 }]))
        server.tick()
        assert.ok(back > 0 ? team[0].position.x < x : team[0].position.x > x)
    }
})

test("Not in the original: a bobsled zombie on its own is put down in any cell, as one whose team has let it go", () => {
    const { sunCost, placement, hidden } = definitions.seeds['pvz:bobsledder'] as ZombieSeedDefinition
    assert.deepEqual([sunCost, placement, hidden], [50, undefined, true])
    const { spawn: _spawn, wave, animation, ...own } = definitions.zombies['pvz:bobsledder']
    const { spawn: _teamSpawn, wave: teamWave, animation: teamAnimation, bobsled: _bobsled, helm: _helm, kind: _kind, offStreet: _offStreet, ...rider } = definitions.zombies['pvz:bobsled']
    assert.deepEqual([own, animation.clips, wave], [rider, teamAnimation.clips, { points: teamWave.points, weight: 0 }])
    const server = play(), { world } = session(server), before = [...world.zombies].length
    const zombie = world.zombies.get(planting.placeZombie(session(server), 'pvz:bobsledder', 1, 7))! as Bobsled
    assert.deepEqual([[...world.zombies].length - before, zombie.leader, zombie.followers, zombie.phase, zombie.helmHealth, zombieBody(zombie).clip, isTargetableZombie(zombie)],
        [1, undefined, undefined, undefined, 0, 'walk', true])
})

test("Board::SpawnZombieWave: a wave's team comes down a row with the zombies' ice, while some reaches nearer the house than 700; without, four normal zombies in its place", () => {
    const levelSource = readGameplaySource('levels')
    levelSource.levels['pvz:sandbox-pool'] = { ...levelSource.levels['pvz:sandbox-pool'], waves: Array(9).fill({ zombies: ['pvz:bobsled'] }) }
    const server = new IntegratedGameServer(definitions, parseGameplayLevels(levelSource, definitions))
    server.start({ ...options, randomSeed: 7 })
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    server.drainEvents()
    const wave = () => {
        assert.equal(executeDebugGameCommand(session(server), { name: 'nextwave', args: [] }).ok, true)
        return events(server, 'zombieSpawned').map(({ data }) => [data.typeId, data.row])
    }
    assert.deepEqual(wave().map(([typeId]) => typeId), Array(4).fill('pvz:normal'))
    ice(server, 4, 700)
    assert.deepEqual(wave().map(([typeId]) => typeId), Array(4).fill('pvz:normal'), 'not nearer than 700')
    ice(server, 0, 699, 'plants')
    assert.deepEqual(wave().map(([typeId]) => typeId), Array(4).fill('pvz:normal'), "nor the plants' side's")
    ice(server, 5, 699)
    const rows = new Set<unknown>()
    for (let count = 0; count < 5; count++) {
        const [[typeId, row], ...more] = wave()
        assert.deepEqual([typeId, more], ['pvz:bobsled', []])
        rows.add(row)
    }
    assert.deepEqual([...rows].sort(), [4, 5], 'down the rows with ice alone')
    // The wave is the whole team; its health to the next, the leader's and its sled's alone.
    const waves = session(server).world.resources.get(WaveResource)
    assert.equal(waves.zombieIds.length, 4)
    assert.ok(waves.healthToNextWave >= 0.5 * 570 && waves.healthToNextWave <= 0.65 * 570, String(waves.healthToNextWave))
})

test('a save keeps a team as it is: pushing, riding, walking off its wreck; none has a team that never was', () => {
    const server = play()
    ice(server, 1, 600)
    team(server, 1, 880)
    let at = 0
    for (const until of [100, 510, 600, 700]) {
        for (; at < until; at++) server.tick()
        const restored = new IntegratedGameServer(definitions, levels)
        restored.start({ ...options, save: server.save() as unknown as JsonValue })
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies, `at ${until}`)
        for (let tick = 0; tick < 30; tick++, at++) { server.tick(); restored.tick() }
        assert.deepEqual(restored.snapshot().zombies, server.snapshot().zombies, `30 ticks after ${until}`)
    }
    const save = (() => { const fresh = play(); ice(fresh, 1, 0); team(fresh); return fresh.save() as unknown as { zombies: Array<Record<string, unknown>> } })()
    const load = (change: (zombie: Record<string, unknown>, index: number) => Record<string, unknown>) => () => new IntegratedGameServer(definitions, levels)
        .start({ ...options, save: { ...save, zombies: save.zombies.map((zombie, index) => change({ ...zombie }, index)) } as unknown as JsonValue })
    assert.doesNotThrow(load(zombie => zombie))
    assert.throws(load((zombie, index) => index === 0 ? { ...zombie, followers: (zombie.followers as number[]).slice(1) } : zombie), /is invalid for its kind/)
    assert.throws(load((zombie, index) => { if (index === 1) delete zombie.phase; return zombie }), /is invalid for its kind/)
    assert.throws(load((zombie, index) => index === 0 ? { ...zombie, phase: 'board' } : zombie), /is invalid for its kind/)
    for (const [index, place] of [[0, 1], [1, 0], [3, 4]]) assert.throws(load((zombie, at) => at === index ? { ...zombie, place } : zombie), /is invalid for its kind/)
})

test("Not in the original: with its sled the team goes into water and out of it as one, the leader by the sled's middle, its splash the sled's, 36 nearer its back", () => {
    const server = play(), { world } = session(server)
    ice(server, 2, 0)
    const { ids, members } = team(server, 2, 880)
    // Where it stood as the tick it went in began (Zombie::mX), as its splash goes by.
    let stood = 0
    run(server, () => members()[0].sunk !== undefined || (stood = Math.trunc(members()[0].position.x), false), 6000)
    const splashed = events(server, 'zombieSplashed')
    assert.deepEqual(splashed.map(({ data }) => [data.entityId, data.sled]), [[ids[0], true]])
    assert.equal(Number(splashed[0].data.x), stood + 36)
    for (let tick = 0; tick < 60; tick++) {
        server.tick()
        assert.deepEqual(members().map(member => member.sunk), Array(4).fill(members()[0].sunk))
    }
    assert.equal(world.zombies.get(ids[3])!.poolHeight, undefined)
})
