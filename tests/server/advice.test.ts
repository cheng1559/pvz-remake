import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { spawnLoot } from '@/server/level/loot'
import { announceHugeWave, nextWaveComing } from '@/server/level/waves'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { clearAdvice, showAdvice } from '@/server/tutorials/advice'
import { WaveResource } from '@/server/state/resources'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import type { JsonValue, StartSessionPacket } from '@/shared/protocol'
import { readGameplaySource } from '../../tools/mod/content'
import { runCommand } from './run-command'
import { startFromSave } from './start-from-save'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:sandbox-pool', randomSeed: 1,
    initialMoney: 0, firstAdventure: false, mods: [] }

function play(): { server: IntegratedGameServer, session: Session } {
    const server = new IntegratedGameServer(definitions, levels)
    server.start(options)
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    return { server, session: (server as unknown as { session: Session }).session }
}
const ticks = (server: IntegratedGameServer, count: number) => { for (let tick = 0; tick < count; tick++) server.tick() }
const shown = (server: IntegratedGameServer) => server.snapshot().advice

test('the board keeps its hint (Board::mAdvice): another takes its place at once, and it goes as its style\'s ticks run out', () => {
    const { server, session: { world } } = play()
    showAdvice(world, 'ADVICE_CLICK_ON_SUN', 'hint')
    assert.deepEqual(shown(server), { key: 'ADVICE_CLICK_ON_SUN', style: 'hint', shownTicks: 0, totalTicks: 500 })
    ticks(server, 499)
    assert.equal(shown(server)?.shownTicks, 499)
    server.tick()
    assert.equal(shown(server), undefined, 'MessageWidget::SetLabel: 500 ticks')
    showAdvice(world, 'ADVICE_CLICK_ON_SUN', 'hint-stay')
    ticks(server, 20000)
    assert.deepEqual(shown(server), { key: 'ADVICE_CLICK_ON_SUN', style: 'hint-stay', shownTicks: 20000 }, 'a staying one stays')
    showAdvice(world, 'ACHIEVEMENT_ACHIEVED', 'achievement', ['ACHIEVEMENT_HOME_LAWN_SECURITY'])
    assert.deepEqual(shown(server), { key: 'ACHIEVEMENT_ACHIEVED', args: ['ACHIEVEMENT_HOME_LAWN_SECURITY'], style: 'achievement', shownTicks: 0, totalTicks: 250 })
})

test("MessageWidget's huge wave: a hint given meanwhile waits for it to leave, which it now does; its countdown's end clears it unless one waits", () => {
    const { server, session: { world } } = play()
    announceHugeWave(world)
    assert.deepEqual(shown(server), { key: 'ADVICE_HUGE_WAVE', style: 'huge-wave', shownTicks: 0, totalTicks: 750 })
    ticks(server, 100)
    // ClearLabel: it leaves within 101 ticks and its slide-off, the original's words' 138.
    showAdvice(world, 'ADVICE_CLICK_ON_SUN', 'hint')
    assert.deepEqual(shown(server), { key: 'ADVICE_HUGE_WAVE', style: 'huge-wave', shownTicks: 100, totalTicks: 339 })
    // Board::NextWaveComing's ClearAdvice(ADVICE_HUGE_WAVE) finds the waiting one the board's: it leaves as it was.
    world.resources.get(WaveResource).announcedWave = undefined
    nextWaveComing(world, true)
    assert.equal(shown(server)?.totalTicks, 339)
    ticks(server, 239)
    assert.deepEqual(shown(server), { key: 'ADVICE_CLICK_ON_SUN', style: 'hint', shownTicks: 0, totalTicks: 500 }, 'then the one that waited')
    // With none waiting, the countdown's end sends it on its way.
    ticks(server, 500)
    announceHugeWave(world)
    ticks(server, 10)
    world.resources.get(WaveResource).announcedWave = undefined
    nextWaveComing(world, true)
    assert.deepEqual([shown(server)?.key, shown(server)?.totalTicks], ['ADVICE_HUGE_WAVE', 10 + 239])
})

test('Board::ClearAdvice: a hint goes only as what made it is done with (a plant planted), not for another', () => {
    const { server, session } = play(), { world } = session
    for (const [name, ...args] of [['seed', '1', 'pvz:peashooter'], ['sun', 'set', '1000']]) assert.equal(executeDebugGameCommand(session, { name, args }).ok, true)
    assert.equal(runCommand(server, { type: 'selectSeed', seedId: 'pvz:peashooter' }), undefined)
    assert.equal(runCommand(server, { type: 'placePlant', row: 2, column: 4 }), 'cell-needs-lily-pad')
    assert.equal(shown(server)?.key, 'ADVICE_PLANT_NOT_ON_WATER')
    clearAdvice(world, 'ADVICE_NOT_PASSED_LINE')
    assert.equal(shown(server)?.key, 'ADVICE_PLANT_NOT_ON_WATER', 'another\'s clear leaves it')
    assert.equal(runCommand(server, { type: 'placePlant', row: 0, column: 4 }), undefined)
    assert.equal(shown(server), undefined)
})

/** The sandbox with the mini-games' present flown all but to its place, its hint up: the server and the present's entity. */
function presentShown(): { server: IntegratedGameServer, session: Session, present: () => unknown } {
    const game = play(), { world } = game.session
    const id = spawnLoot(world, definitions, world, 'pvz:present-minigames', 400, 200, true)
    const present = () => [...world.items].find(item => item.id === id)
    ticks(game.server, 300)
    const { position } = present() as { position: { x: number, y: number } }
    assert.equal(runCommand(game.server, { type: 'collectItemAt', x: position.x + 1, y: position.y - 15 }), undefined)
    for (let tick = 0; tick < 300 && !shown(game.server); tick++) game.server.tick()
    assert.deepEqual([shown(game.server)?.key, (present() as { state: string }).state], ['UNLOCKED_MINIGAMES', 'collecting'])
    return { ...game, present }
}

test('Coin::UpdateCollected (1096 0x434BD0): the present lies opened on the board while its hint shows, gone the tick it no longer is the board\'s or shows', () => {
    const replaced = presentShown()
    ticks(replaced.server, 100)
    assert.ok(replaced.present(), 'while its hint shows')
    showAdvice(replaced.session.world, 'ADVICE_CLICK_ON_SUN', 'hint')
    replaced.server.tick()
    replaced.server.tick()
    assert.equal(replaced.present(), undefined, 'another hint in its place')
    // It came up as the tick it was shown in ran out: 1 of its 500 shown.
    const ran = presentShown()
    ticks(ran.server, 498)
    assert.ok(ran.present() && shown(ran.server)?.shownTicks === 499)
    ran.server.tick()
    assert.equal(shown(ran.server), undefined)
    ran.server.tick()
    ran.server.tick()
    assert.equal(ran.present(), undefined, 'its hint run out')
})

test('a save keeps the board\'s hint as it is, the present on its last stretch with it', () => {
    const { server, present } = presentShown()
    ticks(server, 200)
    const restored = new IntegratedGameServer(definitions, levels)
    startFromSave(restored, JSON.parse(JSON.stringify(server.save())) as JsonValue)
    assert.deepEqual([restored.snapshot().advice, restored.snapshot().items], [server.snapshot().advice, server.snapshot().items])
    assert.ok(present())
    for (let tick = 0; tick < 310; tick++) {
        server.tick()
        restored.tick()
        assert.deepEqual([restored.snapshot().advice, restored.snapshot().items], [server.snapshot().advice, server.snapshot().items], `at ${tick}`)
    }
    assert.deepEqual([server.snapshot().advice, present()], [undefined, undefined])
})
