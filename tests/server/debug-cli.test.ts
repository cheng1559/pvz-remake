import { withFixedBanks } from '../fixedBankLevels'
import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalIntegratedGame } from '@/app/LocalIntegratedGame'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import { debugCliCatalog, getDebugCliCompletions, getDebugCliSuffix, parseDebugCliCommand } from '@/shared/debug/DebugCli'
import { TICK_SECONDS, type GraveSnapshot } from '@/shared/protocol'
import { plantingRefusal, snapshotLawn } from '@/shared/content/planting'
import { startFromSave } from './start-from-save'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(withFixedBanks(readGameplaySource('levels')), definitions)
function setup(debug = true, levelId = 'pvz:adventure-1-1', content = definitions) {
    const game = new LocalIntegratedGame(content, levels, undefined, debug)
    game.start({ levelId, randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [] })
    game.command({ type: 'completeIntro' })
    game.command({ type: 'pause' })
    game.update(0)
    return game
}

test('CLI accepts old syntax, completes installed content and rejects malformed arguments', () => {
    assert.deepEqual(parseDebugCliCommand(' /PLANT "Pea Shooter" 3 1 '), { name: 'plant', args: ['Pea Shooter', '3', '1'] })
    assert.deepEqual(parseDebugCliCommand('sun set 100'), { name: 'sun', args: ['set', '100'] })
    assert.deepEqual(parseDebugCliCommand('/seed 1 snowpea'), { name: 'seed', args: ['1', 'snowpea'] })
    assert.deepEqual(parseDebugCliCommand('/griditem grave 3 2'), { name: 'griditem', args: ['grave', '3', '2'] })
    assert.deepEqual(parseDebugCliCommand('/mod'), { name: 'mod', args: [] })
    assert.deepEqual(getDebugCliCompletions('/mod ', undefined, true), [])
    assert.equal(getDebugCliSuffix('/mod'), '')
    assert.equal(getDebugCliSuffix('/'), '', 'a bare slash suggests nothing until a letter is typed')
    assert.deepEqual(getDebugCliCompletions('/', undefined, true), [], 'nor does Tab')
    assert.equal(getDebugCliSuffix('/mod ins'), '')
    for (const args of ['install', 'load local:widescreen', 'unload all', 'uninstall local:hd', 'list']) {
        assert.equal((parseDebugCliCommand('/mod ' + args) as { failure: string }).failure, 'syntax')
    }
    for (const command of ['/unknown', '/grave 3 2', '/griditem rock 3 2', '/raisezombies 1', '/win extra', '/cooldown yes', '/mod invalid', '/item sun 3', '/sun remove 1', '/griditem grave', '/griditem grave 3', '/griditem grave 3 2 1']) {
        assert.equal((parseDebugCliCommand(command) as { failure: string }).failure, 'syntax')
    }
    const catalog = debugCliCatalog(definitions, levels)
    assert.ok(getDebugCliCompletions('/level 1-', catalog).includes('/level 1-1'), 'levels by the names /level takes')
    // Every installed plant seed, hidden ones too, by the name /plant takes: without the base namespace.
    const plantSeeds = Object.keys(definitions.seeds).filter(id => definitions.seeds[id].kind === 'plant')
    assert.deepEqual(catalog.plants, plantSeeds.map(id => id.replace(/^pvz:/, '')))
    assert.deepEqual(catalog.zombies, ['flag', 'normal', 'conehead', 'buckethead', 'pole_vaulter', 'newspaper', 'screendoor', 'football', 'dancer', 'backup_dancer', 'ducky_tube', 'snorkel', 'zomboni', 'bobsled', 'bobsledder', 'dolphin_rider'])
    assert.deepEqual(getDebugCliCompletions('/plant re', catalog), ['/plant repeater'])
    assert.deepEqual(getDebugCliCompletions('/griditem ', catalog, true), ['/griditem grave', '/griditem crater', '/griditem rake'])
    assert.deepEqual(getDebugCliCompletions('/raise'), ['/raisezombies'])
    assert.deepEqual(getDebugCliCompletions('/seed 1 sn', catalog), ['/seed 1 snowpea', '/seed 1 snorkel'])
    assert.deepEqual(getDebugCliCompletions('/collect ', catalog, true), ['/collect auto', '/collect click', '/collect move'])
    assert.deepEqual(getDebugCliCompletions('/plantinvincible ', catalog, true), [], 'a switch takes nothing: it turns over')
    assert.equal((parseDebugCliCommand('/plantinvincible true') as { failure: string }).failure, 'syntax', 'nor takes a state')
    assert.deepEqual(getDebugCliCompletions('/perf ', catalog, true), ['/perf plants', '/perf zombies', '/perf particles', '/perf sfx', '/perf logic'])
    assert.equal(getDebugCliSuffix('/plant repeater', catalog), ' {row} {col} [team]')
    assert.throws(() => setup(false).debugCommand('/sun set 999'), /unsupported-command/)
})

test('CLI graves rise from where they are told, replace a grave in their cell, block planting, survive saves and open after the last wave', () => {
    const game = setup()
    const tick = game.render().gameplayTick
    for (const command of ['/griditem grave 0 1', '/griditem grave 6 1', '/griditem grave 1 10', '/griditem grave nope 1']) {
        assert.equal(game.debugCommand(command).failure, 'syntax')
    }
    assert.equal(game.debugCommand('/griditem grave 3 2').ok, true)
    assert.equal(game.debugCommand('/griditem grave 1 9').ok, true, 'debug commands can use inactive board rows')
    assert.deepEqual((game.render().gridItems as GraveSnapshot[]).map(({ row, column, riseAtTick }) => [row, column, riseAtTick]), [[2, 1, tick], [0, 8, tick]],
        'they rise from the current gameplay tick')
    assert.equal(game.render().paused, true)
    assert.equal(game.render().gameplayTick, tick)
    assert.equal(game.debugCommand('/griditem grave 3 2 plants').ok, true, 'a grave in the cell is replaced')
    assert.equal(game.render().gridItems!.find(grave => grave.row === 2 && grave.column === 1)!.team, 'plants', "`plants`: on the plants' side")
    assert.equal(game.debugCommand('/griditem grave 3 2 zombies').ok, true)
    assert.equal(game.render().gridItems!.find(grave => grave.row === 2 && grave.column === 1)!.team, undefined)
    assert.equal(game.debugCommand('/plant wallnut 3 3').ok, true)
    assert.equal(game.debugCommand('/griditem grave 3 3').ok, true, 'plants do not stop a debug grave')
    assert.ok(!game.render().plants.some(plant => plant.row === 2 && plant.column === 2), 'Challenge::GraveDangerSpawnGraveAt kills the plants in the cell')
    assert.equal(game.debugCommand('/plant bowling-wallnut 2 3').ok, true)
    assert.equal(game.debugCommand('/griditem grave 2 3').ok, true)
    assert.ok(game.render().plants.some(plant => plant.typeId === 'pvz:bowling-wallnut'), 'a bowling nut holds no cell, so it rolls on')
    const graves = game.render().gridItems!
    assert.deepEqual(graves.map(({ row, column }) => [row, column]), [[0, 8], [2, 1], [2, 2], [1, 2]])
    const save = game.saveAtBoundary()
    const restored = new LocalIntegratedGame(definitions, levels, undefined, true)
    restored.start({ levelId: 'pvz:adventure-1-1', randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], save })
    assert.deepEqual(restored.render(), game.render())
    // The cell keeps its look even through a save with a crater where the grave stood.
    const look = (item: GraveSnapshot) => [item.variant, item.offsetX, item.offsetY]
    const original = graves.find(item => item.row === 2 && item.column === 1) as GraveSnapshot
    assert.ok(restored.debugCommand('/griditem crater 3 2').ok)
    const craterSave = restored.saveAtBoundary()
    restored.start({ levelId: 'pvz:adventure-1-1', randomSeed: 999, initialMoney: 0, firstAdventure: false, mods: [], save: craterSave })
    assert.ok(restored.debugCommand('/griditem grave 3 2').ok)
    const regrown = restored.render().gridItems!.find(item => item.row === 2 && item.column === 1) as GraveSnapshot
    assert.deepEqual(look(regrown), look(original))
    game.command({ type: 'resume' })
    game.command({ type: 'selectSeed', seedId: 'pvz:peashooter' })
    game.command({ type: 'placePlant', row: 2, column: 1 })
    game.update(0)
    assert.equal(game.lastRejection?.code, 'cell-has-grave')

    const finalSave = JSON.parse(JSON.stringify(save))
    finalSave.wave.index = finalSave.wave.plan.length - 1
    finalSave.wave.nextWaveAtTick = finalSave.gameplayTick + 1
    finalSave.wave.hugeWaveAnnounced = true
    finalSave.level.paused = false
    const final = new IntegratedGameServer(definitions, levels)
    startFromSave(final, finalSave)
    for (let tick = 0; tick < 300; tick++) final.tick()
    assert.equal(final.snapshot().wave.index, final.snapshot().wave.total)
    assert.deepEqual(final.snapshot().gridItems, graves)
    const risen = final.snapshot().zombies.filter(zombie => zombie.riseTicks !== undefined)
    assert.deepEqual(risen.map(zombie => [zombie.row, zombie.typeId]).sort(), graves.map(grave => [grave.row, 'pvz:normal']).sort(),
        'Board::SpawnZombieWave opens every grave after the last wave, on a day lawn too')

    // Board::SpawnZombiesFromGraves skips a grave whose mGridItemCounter is still below 100 when they open.
    const opensAt = finalSave.gameplayTick + 1 + 200
    const rising = JSON.parse(JSON.stringify(finalSave))
    const late = graves.slice(0, 2).map(grave => grave.entityId)
    rising.gridItems = rising.gridItems.flatMap((grave: any) => !late.includes(grave.id) ? [] : [{ ...grave,
        riseAtTick: opensAt - grave.riseDelay - 99 - late.indexOf(grave.id) }])
    const partial = new IntegratedGameServer(definitions, levels)
    startFromSave(partial, rising)
    for (let tick = 0; tick < 300; tick++) partial.tick()
    assert.deepEqual(partial.snapshot().zombies.filter(zombie => zombie.riseTicks !== undefined).map(zombie => zombie.row), [graves[1].row],
        'only the grave at counter 100 raises a zombie')
})

test('CLI grid items replace the terrain in their cell and craters use the crater seed lifetime', () => {
    const game = setup()
    game.debugCommand('/griditem grave 3 3')
    game.debugCommand('/plant wallnut 3 3')
    assert.equal(game.debugCommand('/griditem crater 3 3 zombies').ok, true)
    const [crater] = game.render().gridItems!
    const seed = definitions.seeds['pvz:crater']
    assert.ok(crater?.typeId === 'pvz:crater' && seed.kind === 'gridItem')
    assert.deepEqual([crater.row, crater.column, crater.team, crater.ticks], [2, 2, 'zombies', seed.ticks])
    assert.equal(game.render().plants.length, 0)
    assert.equal(game.debugCommand('/griditem crater 3 3').ok, true)
    assert.deepEqual(game.render().gridItems!.map(item => [item.typeId, item.team]), [['pvz:crater', undefined]])
    assert.equal(game.debugCommand('/griditem grave 3 3 plants').ok, true)
    assert.deepEqual(game.render().gridItems!.map(item => [item.typeId, item.team]), [['pvz:grave', 'plants']])
})

test('CLI grave zombies rise from newly placed graves on their own side, even while paused with an award on the lawn', () => {
    const game = setup()
    assert.deepEqual(game.debugCommand('/raisezombies'), { ok: true, message: 'Raised 0 zombie(s)' })
    game.debugCommand('/griditem grave 3 2 plants')
    game.debugCommand('/griditem grave 3 4')
    assert.equal(game.debugCommand('/item award').ok, true)
    const tick = game.render().gameplayTick
    assert.equal(game.debugCommand('/raisezombies').ok, true)
    assert.equal(game.render().gameplayTick, tick)
    const risen = game.render().zombies.filter(zombie => zombie.riseTicks !== undefined)
    assert.deepEqual(risen.map(zombie => [zombie.typeId, zombie.team, zombie.riseTicks]),
        [['pvz:normal', 'plants', 150], ['pvz:normal', undefined, 150]])
    // Each names the cell of the grave it comes up through, whose dirt turns with the grave.
    assert.deepEqual(game.drainEvents().filter(event => event.type === 'zombieRoseFromGrave').map(event => [event.data.row, event.data.column]),
        [[2, 1], [2, 3]])
})

test('each /item award adds a collectible reward at the current wave and tutorial step', () => {
    const game = new LocalIntegratedGame(definitions, levels, undefined, true)
    game.start({ levelId: 'pvz:adventure-1-1', randomSeed: 1, initialMoney: 0, firstAdventure: true, mods: [] })
    game.command({ type: 'completeIntro' })
    game.update(0)
    const before = game.render()
    for (const alias of ['levelaward', 'finalseedpacket']) assert.equal(game.debugCommand(`/item ${alias}`).failure, 'condition')
    assert.equal(game.debugCommand('/item award 3 2').ok, true)
    assert.equal(game.debugCommand('/item award 3 4').ok, true)
    const after = game.render()
    const awards = after.items.filter(item => item.typeId === 'pvz:level-award')
    assert.equal(awards.length, 2)
    assert.deepEqual([after.wave, after.tutorial], [before.wave, before.tutorial])
    game.command({ type: 'collectItemAt', x: awards[1].x + 1, y: awards[1].y + 1 })
    game.update(0)
    assert.equal(game.render().result, 'won')
})

test("a grave seed puts down a grave in any active cell, on the zombies' side or its packet's, whose zombies rise on that side", () => {
    // 1-2's bank holds two packets.
    const game = setup(true, 'pvz:adventure-1-2')
    assert.equal(game.debugCommand('/seed 1 grave').ok, true)
    assert.equal(game.debugCommand('/seed 2 grave plants').ok, true)
    assert.equal(game.debugCommand('/plant wallnut 3 3').ok, true)
    game.command({ type: 'resume' })
    game.update(0)
    const tick = game.render().gameplayTick
    const place = (slot: number, row: number, column: number) => {
        game.command({ type: 'selectSeed', seedId: 'pvz:grave', slot })
        game.command({ type: 'placePlant', row, column })
        game.update(0)
    }
    place(0, 2, 2)
    assert.equal(game.lastRejection, undefined)
    assert.ok(game.drainEvents().some(event => event.type === 'gridItemPlaced'), 'it goes down with the planting sound (gridItemPlaced)')
    assert.ok(!game.render().plants.some(plant => plant.row === 2 && plant.column === 2), 'the plants in the cell die, as a Grave Danger grave comes')
    place(1, 2, 5)
    place(0, 2, 5)
    const rejection = () => game.lastRejection
    assert.equal(rejection()?.code, 'cell-has-grave', 'unlike /griditem grave, a planted grave leaves a grave there alone')
    place(1, 1, 4)
    assert.deepEqual((game.render().gridItems as GraveSnapshot[]).map(({ row, column, riseAtTick, team }) => [row, column, riseAtTick, team]),
        [[2, 2, tick, undefined], [2, 5, tick, 'plants'], [1, 4, tick, 'plants']])
    assert.equal(game.render().seedPackets[1]!.team, 'plants')

    const save = JSON.parse(JSON.stringify(game.saveAtBoundary()))
    save.wave.index = save.wave.plan.length - 1
    save.wave.nextWaveAtTick = save.gameplayTick + 1
    save.wave.hugeWaveAnnounced = true
    const final = new IntegratedGameServer(definitions, levels)
    startFromSave(final, save)
    for (let step = 0; step < 300; step++) final.tick()
    const risen = final.snapshot().zombies.filter(zombie => zombie.riseTicks !== undefined)
    assert.deepEqual(risen.map(zombie => [zombie.row, zombie.team]).sort(), [[1, 'plants'], [2, 'plants'], [2, undefined]].sort(),
        "a grave of the plants' side raises its zombie on that side")
})

test('plant invincibility blocks bites until disabled and does not prevent removal', () => {
    const game = setup()
    assert.equal(game.debugCommand('/plant wallnut 3 2').ok, true)
    assert.equal(game.debugCommand('/zombie normal 3 3').ok, true)
    const on = game.debugCommand('/plantinvincible')
    assert.deepEqual([on.ok, on.enabled, on.advice], [true, true, { key: 'DEBUG_SWITCH_ON', args: ['DEBUG_SWITCH_PLANTINVINCIBLE'] }])
    assert.equal(game.render().paused, true)
    assert.equal(game.debugCommand('/plant wallnut 2 2').ok, true)
    const before = game.render().plants.map(plant => plant.health)
    game.command({ type: 'resume' })
    game.update(8)
    assert.equal(game.render().zombies[0].state, 'eating')
    assert.deepEqual(game.render().plants.map(plant => plant.health), before)
    assert.deepEqual(game.debugCommand('/plantinvincible').enabled, false, 'turned over again')
    game.update(2)
    assert.ok(game.render().plants.find(plant => plant.row === 2)!.health < before[0])
    assert.equal(game.debugCommand('/plantinvincible').enabled, true)
    assert.equal(game.debugCommand('/removeplant 3 2').ok, true)
    assert.equal(game.render().plants.some(plant => plant.row === 2), false)
})

test('/plantanywhere puts any seed into any cell of the board: a dirt row, over a plant, on a grave or a crater', () => {
    // 1-2 plays rows 1-3 (from 0), and its bank holds two packets.
    const game = setup(true, 'pvz:adventure-1-2')
    for (const command of ['/cooldown', '/sun set 9990', '/seed 1 peashooter', '/seed 2 normal', '/griditem grave 3 5', '/griditem crater 3 6']) {
        assert.equal(game.debugCommand(command).ok, true, command)
    }
    game.command({ type: 'resume' })
    game.update(0)
    /** The rejection of putting `seedId` down from `slot` in the cell, if it is refused. */
    const place = (seedId: string, slot: number, row: number, column: number) => {
        const before = game.lastRejection
        game.command({ type: 'selectSeed', seedId, slot })
        game.command({ type: 'placePlant', row, column })
        game.update(0)
        return game.lastRejection === before ? undefined : game.lastRejection!.code
    }
    const plantsAt = (row: number, column: number) => game.render().plants.filter(plant => plant.row === row && plant.column === column)
    const itemsAt = (typeId: string, row: number, column: number) =>
        (game.render().gridItems as GraveSnapshot[]).filter(item => item.typeId === typeId && item.row === row && item.column === column)
    assert.equal(place('pvz:peashooter', 0, 0, 0), 'row-not-active')

    const on = game.debugCommand('/plantanywhere')
    assert.deepEqual([on.ok, on.enabled, on.advice], [true, true, { key: 'DEBUG_SWITCH_ON', args: ['DEBUG_SWITCH_PLANTANYWHERE'] }])
    // The client's planting preview decides by the same rules, the switch read off the snapshot.
    const lawn = snapshotLawn(definitions, levels.levels['pvz:adventure-1-2'], game.render())
    assert.equal(plantingRefusal(lawn, definitions.seeds['pvz:peashooter'], 'plants', 0, 0), undefined)
    assert.equal(place('pvz:peashooter', 0, 0, 0), undefined, 'a dirt row')
    assert.equal(place('pvz:peashooter', 0, 0, 0), undefined, 'over a plant')
    const [bottom, top] = plantsAt(0, 0)
    assert.ok(bottom && top)
    assert.equal(place('pvz:peashooter', 0, 2, 4), undefined, 'on a grave')
    assert.equal(place('pvz:peashooter', 0, 2, 5), undefined, 'on a crater')
    assert.deepEqual([plantsAt(2, 4).length, itemsAt('pvz:grave', 2, 4).length, plantsAt(2, 5).length, itemsAt('pvz:crater', 2, 5).length], [1, 1, 1, 1])
    assert.equal(place('pvz:normal', 1, 4, 8), undefined, 'a zombie seed in a dirt row')
    assert.deepEqual(game.render().zombies.map(zombie => zombie.row), [4])

    // The shovel digs up the top plant, the one zombies eat first.
    game.command({ type: 'selectTool', toolId: 'pvz:shovel' })
    game.command({ type: 'useToolAt', row: 0, column: 0 })
    game.update(0)
    assert.deepEqual(plantsAt(0, 0).map(plant => plant.entityId), [bottom.entityId])

    // A grave seed's grave replaces the grave there and a crater seed's crater the crater there, their plants gone as
    // ever; a grave and a crater share a cell.
    const [grave] = itemsAt('pvz:grave', 2, 4), [crater] = itemsAt('pvz:crater', 2, 5)
    assert.equal(game.debugCommand('/seed 1 grave').ok, true)
    assert.equal(game.debugCommand('/seed 2 crater').ok, true)
    assert.equal(place('pvz:grave', 0, 2, 4), undefined)
    assert.equal(place('pvz:crater', 1, 2, 5), undefined)
    assert.equal(place('pvz:grave', 0, 2, 5), undefined)
    assert.deepEqual([plantsAt(2, 4).length, plantsAt(2, 5).length], [0, 0])
    const graves = itemsAt('pvz:grave', 2, 4), craters = itemsAt('pvz:crater', 2, 5)
    assert.deepEqual([graves.length, craters.length, itemsAt('pvz:grave', 2, 5).length], [1, 1, 1])
    assert.ok(graves[0].entityId !== grave.entityId && craters[0].entityId !== crater.entityId, 'each a new one')

    assert.equal(game.debugCommand('/plantanywhere').enabled, false)
    assert.equal(place('pvz:grave', 0, 0, 3), 'row-not-active', 'off, the rules hold again')
})

test('CLI replaces a seed slot while paused, preserves slot order and saves the new packet', () => {
    const game = setup(true, 'pvz:adventure-1-2')
    game.debugCommand('/sun set 500')
    game.command({ type: 'resume' })
    game.command({ type: 'selectSeed', seedId: 'pvz:peashooter' })
    game.command({ type: 'pause' })
    game.update(0)
    assert.equal(game.render().cursor.mode, 'seed')
    const tick = game.render().gameplayTick
    const before = game.render().seedPackets
    for (const command of ['/seed 0 snowpea', '/seed 3 snowpea', '/seed 1 missing']) {
        assert.equal(game.debugCommand(command).ok, false)
        assert.deepEqual(game.render().seedPackets, before)
    }
    assert.equal(game.debugCommand('/seed 1 snowpea').ok, true)
    assert.deepEqual(game.render().seedPackets.map(packet => packet!.seedId), ['pvz:snowpea', 'pvz:sunflower'])
    assert.equal(game.render().seedPackets[0]!.ready, true)
    assert.equal(game.render().cursor.mode, 'none')
    assert.equal(game.render().gameplayTick, tick)
    assert.equal(game.render().paused, true)
    game.command({ type: 'resume' })
    game.command({ type: 'selectSeed', seedId: 'pvz:snowpea' })
    game.command({ type: 'placePlant', row: 2, column: 2 })
    game.update(0)
    assert.equal(game.render().plants[0].typeId, 'pvz:snowpea')
    assert.equal(game.render().sun, 325)
    assert.equal(game.render().seedPackets[0]!.cooldownRemaining, definitions.seeds['pvz:snowpea'].cooldownTicks)
    const restored = new LocalIntegratedGame(definitions, levels, undefined, true)
    restored.start({ levelId: 'pvz:adventure-1-2', randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], save: game.saveAtBoundary() })
    assert.deepEqual(restored.render(), game.render())
})

test('CLI game mutations go through the channel while paused and preserve valid saves', () => {
    const game = setup()
    const tick = game.render().gameplayTick
    assert.equal(game.debugCommand('/sun set 500').ok, true)
    assert.equal(game.render().sun, 500)
    assert.equal(game.render().paused, true)
    assert.equal(game.render().gameplayTick, tick)
    assert.equal(game.debugCommand('/sun set nope').failure, 'syntax')
    assert.equal(game.debugCommand('/plant repeater 0 1').failure, 'syntax')
    assert.equal(game.debugCommand('/zombie normal 6 1').failure, 'syntax')
    assert.equal(game.debugCommand('/item sun 1 10').failure, 'syntax')
    assert.equal(game.render().sun, 500)
    assert.equal(game.render().plants.length, 0)
    assert.equal(game.debugCommand('/plant repeater 1 1').ok, true)
    assert.equal(game.render().plants[0].typeId, 'pvz:repeater')
    assert.equal(game.render().plants[0].row, 0, 'debug planting accepts any board row')
    assert.equal(game.render().sun, 500, 'debug planting bypasses the seed bank and sun cost')
    assert.equal(game.debugCommand('/zombie NORMAL 1 9').ok, true)
    assert.equal(game.render().zombies[0].row, 0)
    assert.equal(game.debugCommand('/damage 20').ok, true)
    assert.equal(game.render().zombies[0].health, 250)
    const [waiting] = game.render().mowers
    const running = () => game.render().projectiles.filter(projectile => projectile.typeId === 'pvz:lawnmower')
    assert.equal(game.debugCommand('/mower trigger 3').ok, true)
    assert.deepEqual(game.render().mowers, [], 'the mower is gone from its row')
    assert.deepEqual(running().map(projectile => [projectile.row, projectile.x, projectile.entityId !== waiting.entityId]), [[2, waiting.x, true]],
        'running on from where it waited as a projectile of its own')
    assert.equal(game.debugCommand('/mower trigger 3').ok, false, 'none waits there now')
    assert.equal(game.debugCommand('/mower reset 3').ok, true)
    assert.deepEqual([game.render().mowers.map(mower => mower.row), running().length], [[2], 1], 'the row has a new mower waiting, beside the running one')
    assert.equal(game.debugCommand('/item sun 5 4').ok, true)
    game.command({ type: 'resume' })
    game.update(1.2)
    game.command({ type: 'pause' })
    game.update(0)
    assert.ok(game.render().projectiles.some(projectile => projectile.row === 0))
    const save = game.saveAtBoundary()
    const restored = new LocalIntegratedGame(definitions, levels)
    restored.start({ levelId: 'pvz:adventure-1-1', randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], save })
    // The world the save holds; the paused picture stays between the last two ticks, where the pause found it.
    assert.deepEqual(restored.currentSnapshot, game.currentSnapshot)
    assert.equal(game.debugCommand('/kill').ok, true)
    assert.equal(game.render().zombies.length, 0)
    assert.equal(game.debugCommand('/removeplant 1 1').ok, true)
    assert.equal(game.render().plants.length, 0)
    assert.equal(game.debugCommand('/removeplant 1 1').ok, true, 'an empty cell also succeeds')
})

test('CLI can put one seed in two slots; each slot recharges, flashes and restores on its own', () => {
    const game = setup(true, 'pvz:adventure-1-2')
    game.debugCommand('/sun set 500')
    assert.equal(game.debugCommand('/seed 1 sunflower').ok, true)
    game.command({ type: 'resume' })
    game.update(TICK_SECONDS)
    assert.deepEqual(game.render().seedPackets.map(packet => packet!.seedId), ['pvz:sunflower', 'pvz:sunflower'])
    game.command({ type: 'selectSeed', seedId: 'pvz:sunflower', slot: 1 })
    game.update(0)
    assert.deepEqual(game.render().seedPackets.map(packet => packet!.selected), [false, true])
    game.command({ type: 'placePlant', row: 2, column: 0 })
    game.update(0)
    const cooldown = definitions.seeds['pvz:sunflower'].cooldownTicks
    assert.deepEqual(game.render().seedPackets.map(packet => packet!.cooldownRemaining), [0, cooldown])
    // Without a slot, the ready copy is picked over the recharging one.
    game.command({ type: 'selectSeed', seedId: 'pvz:sunflower' })
    game.update(0)
    assert.deepEqual(game.render().seedPackets.map(packet => packet!.selected), [true, false])
    game.command({ type: 'clearCursor' })
    game.drainEvents()
    for (let i = 0; i < cooldown; i++) game.update(TICK_SECONDS)
    const flashes = game.drainEvents().filter(event => event.type === 'seedPacketFlashRequested').map(event => event.data.slot)
    assert.deepEqual(flashes, [1], 'only the recharged slot flashes')
    const restored = new LocalIntegratedGame(definitions, levels, undefined, true)
    restored.start({ levelId: 'pvz:adventure-1-2', randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [], save: game.saveAtBoundary() })
    assert.deepEqual(restored.render().seedPackets, game.render().seedPackets)
})

test('/zombie without a row takes a row as a wave\'s zombie does: a snorkel zombie only a pool row', () => {
    const game = setup(true, 'pvz:sandbox-pool')
    for (let i = 0; i < 20; i++) assert.equal(game.debugCommand('/zombie snorkel').ok, true)
    const rows = game.render().zombies.map(zombie => zombie.row)
    assert.equal(rows.length, 20)
    assert.ok(rows.every(row => row === 2 || row === 3), `rows: ${rows.join(', ')}`)
})

test("a grave buster goes only on a grave of the other side", () => {
    // 1-2 opens rows 2-4 (the CLI's numbering); the four graves stand in row 3.
    const game = setup(true, 'pvz:adventure-1-2')
    for (const command of ['/seed 1 gravebuster', '/seed 2 gravebuster zombies', '/cooldown', '/suncost',
        '/griditem grave 3 4 zombies', '/griditem grave 3 5 plants', '/griditem grave 3 6 zombies', '/griditem grave 3 7 plants']) {
        assert.equal(game.debugCommand(command).ok, true, command)
    }
    game.command({ type: 'resume' })
    game.update(0)
    // What became of the attempt: the grave buster planted, or why not (the last refusal stays after a success).
    const plant = (slot: number, column: number) => {
        game.command({ type: 'selectSeed', seedId: 'pvz:gravebuster', slot })
        game.command({ type: 'placePlant', row: 2, column })
        game.update(0)
        return game.render().plants.some(value => value.column === column) ? 'planted' : game.lastRejection?.code
    }
    assert.equal(plant(0, 4), 'cell-has-own-grave', "the plants' grave buster leaves a plants' grave alone")
    assert.equal(plant(1, 3), 'cell-has-own-grave', "the zombies' grave buster leaves a zombies' grave alone")
    assert.equal(plant(0, 5), 'planted', "the plants' grave buster eats a zombies' grave")
    assert.equal(plant(1, 6), 'planted', "the zombies' grave buster eats a plants' grave")
    assert.deepEqual(game.render().plants.filter(value => value.typeId === 'pvz:gravebuster').map(value => [value.column, value.team]),
        [[5, undefined], [6, 'zombies']])

    // Only a grave eaten by the plants' side pays: not one eaten by the zombies' side, nor a buster put on bare ground.
    assert.equal(game.debugCommand('/plant gravebuster 3 2').ok, true)
    const { landTicks, eatTicks } = definitions.plants['pvz:gravebuster'].graveBuster!
    game.drainEvents()
    for (let tick = 0; tick < landTicks.max + eatTicks + 1; tick++) game.update(TICK_SECONDS)
    assert.ok(!game.render().plants.some(value => value.typeId === 'pvz:gravebuster'), 'every grave buster is done')
    const busted = game.drainEvents().filter(event => event.type === 'graveBusted').map(event => [event.data.column, event.data.team])
    assert.deepEqual(busted.sort(), [[1, undefined], [5, undefined], [6, 'zombies']], "the zombies' buster's dirt turns round with it")
    assert.deepEqual(game.render().gridItems!.map(grave => grave.column).sort(), [3, 4], 'the eaten graves are gone')
    const loot = game.render().items.filter(item => definitions.items[item.typeId]?.kind === 'money')
    assert.equal(loot.length, 1, "one coin, from the plants' grave buster")
})
