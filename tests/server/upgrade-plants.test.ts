import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { countSunFlowers } from '@/server/level/lawn'
import { planting } from '@/server/seeds/planting'
import { seedChooserSnapshot } from '@/server/seeds/seedChooser'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { EconomyStateResource, SeedBankResource } from '@/server/state/resources'
import type { Producer } from '@/server/plants/Producer'
import type { Shooter } from '@/server/plants/Shooter'
import { spawnZombie } from '@/server/zombies/spawn'
import { parseGameplayDefinitions, parseGameplayLevels, zombieRowY } from '@/shared/content/gameplay'
import type { StartSessionPacket } from '@/shared/protocol'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const session = (server: IntegratedGameServer) => (server as unknown as { session: Session }).session

/** A sandbox in play (the night's: no sun from the sky), with `seeds` in the bank, ready, and sun to spare. */
function begin(seeds: string[], levelId = 'pvz:sandbox-night') {
    const server = new IntegratedGameServer(definitions, levels)
    server.start({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [] } as StartSessionPacket)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const game = session(server), { world } = game
    world.resources.get(SeedBankResource).packets = seeds.map(seedId => ({ seedId, readyAtTick: 0, cooldownTotal: 0 }))
    world.resources.get(EconomyStateResource).sun = 1000
    const put = (typeId: string, row: number, column: number, team?: 'zombies') => world.plants.get(planting.createPlant(game, typeId, row, column, team))!
    server.drainEvents()
    return { server, game, world, put }
}

test('Plant::IsUpgradableTo: an upgrade goes only onto the plant of its side it upgrades, which it replaces; its packet waits for one on the lawn', () => {
    const seed = (id: string) => definitions.seeds[id] as { position: number, sunCost: number, cooldownTicks: number, initialCooldownTicks?: number }
    assert.deepEqual(['pvz:gatlingpea', 'pvz:twinsunflower'].map(id => [seed(id).position, seed(id).sunCost, seed(id).cooldownTicks, seed(id).initialCooldownTicks]),
        [[40, 250, 5000, 3500], [41, 150, 5000, 3500]], "gPlantDefs' costs and recharges; SeedPacket::SetPacketType's 3500 to start")
    const { server, world, put } = begin(['pvz:gatlingpea'])
    const packet = () => server.snapshot().seedPackets[0]!.availability
    // Board::PlantingRequirementsMet: no repeater of the plants' side yet (one of the zombies' side counts for nothing).
    const hostile = put('pvz:repeater', 1, 3, 'zombies')
    assert.deepEqual(packet(), { reason: 'needs-upgrade', warningKey: 'REQUIRES_REPEATER' })
    assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'pvz:gatlingpea' }), 'needs-upgrade')
    assert.deepEqual([server.snapshot().advice?.key, server.snapshot().advice?.style, server.snapshot().advice?.totalTicks], ['ADVICE_PLANT_NEEDS_REPEATER', 'hint-long', 1500])
    const repeater = put('pvz:repeater', 2, 3)
    assert.deepEqual(packet(), {})
    const place = (row: number, column: number) => {
        assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'pvz:gatlingpea' }), undefined)
        return runCommand(server, { type: 'placePlant', row, column })
    }
    // PLANTING_NEEDS_UPGRADE: an empty cell, another plant, the other side's repeater.
    put('pvz:peashooter', 0, 3)
    assert.deepEqual([place(2, 5), place(0, 3), place(1, 3)], ['cell-needs-upgrade', 'cell-needs-upgrade', 'cell-needs-upgrade'])
    assert.equal(server.snapshot().advice?.key, 'ADVICE_ONLY_ON_REPEATERS')
    repeater.health = 100
    assert.equal(place(2, 3), undefined)
    const upgraded = [...world.plants].filter(plant => plant.position.row === 2 && plant.column === 3)
    assert.deepEqual(upgraded.map(plant => [plant.typeId, plant.health]), [['pvz:gatlingpea', 300]], 'the repeater is gone, the Gatling Pea new and whole')
    assert.deepEqual([world.resources.get(EconomyStateResource).sun, world.plants.has(hostile.id)], [750, true])
})

test("UpdateProductionPlant: the Twin Sunflower throws two suns at a time, heard once; UpdateShooting: the Gatling Pea's four peas in one firing", () => {
    const { server, game, world, put } = begin([])
    const twin = put('pvz:twinsunflower', 1, 2) as Producer
    const before = new Set([...world.items].map(item => item.id))
    twin.readyAtTick = game.gameplayTick + 1
    server.tick()
    assert.equal([...world.items].filter(item => !before.has(item.id) && item.typeId === 'pvz:sun').length, 2)
    assert.equal(server.drainEvents().filter(event => event.type === 'sunProduced').length, 1)

    const gatling = put('pvz:gatlingpea', 2, 0) as Shooter, board = definitions.boards[levels.levels['pvz:sandbox-night'].board]
    world.zombies.get(spawnZombie(world, definitions, 'pvz:normal', 2, 600, zombieRowY(board, 2)))!.speedPerTick = 0
    gatling.readyAtTick = game.gameplayTick + 1
    const heard: [string, number][] = []
    for (let tick = 0; tick < 120; tick++) {
        server.tick()
        for (const event of server.drainEvents()) if (event.type === 'plantFiring' || event.type === 'projectileFired') heard.push([event.type, tick])
    }
    const [[, firing], ...shots] = heard
    assert.deepEqual([heard[0][0], shots.map(([type, tick]) => [type, tick - firing])],
        ['plantFiring', [['projectileFired', 32], ['projectileFired', 49], ['projectileFired', 65], ['projectileFired', 82]]], 'at 68, 51, 35 and 18 of its 100')
})

test('SeedChooserScreen::CheckSeedUpgrade: an upgrade chosen without the plant it goes onto is warned of, naming both', () => {
    const { game, world } = begin(['pvz:sunflower', 'pvz:gatlingpea', 'pvz:twinsunflower'])
    const upgradeWarnings = () => (seedChooserSnapshot(world, game.definitions).warnings ?? []).filter(warning => typeof warning !== 'string')
    assert.deepEqual(upgradeWarnings(), [{ key: 'SEED_CHOOSER_UPGRADE_WARNING', plants: { UPGRADE_TO: 'pvz:gatlingpea', UPGRADE_FROM: 'pvz:repeater' } }])
    world.resources.get(SeedBankResource).packets.push({ seedId: 'pvz:repeater', readyAtTick: 0, cooldownTotal: 0 })
    assert.deepEqual(upgradeWarnings(), [])
})

test('Board::CountSunFlowers: the sunflower tutorials count every plant that makes sun (Plant::MakesSun)', () => {
    const { world, put } = begin([])
    for (const [typeId, column] of [['pvz:sunflower', 0], ['pvz:twinsunflower', 1], ['pvz:sunshroom', 2], ['pvz:peashooter', 3]] as const) put(typeId, 1, column)
    assert.equal(countSunFlowers(world), 3)
})
