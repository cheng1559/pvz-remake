import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalIntegratedGame } from '@/app/LocalIntegratedGame'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { spawnLoot } from '@/server/level/loot'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import { TICK_SECONDS, type StartSessionPacket } from '@/shared/protocol'
import { readGameplaySource } from '../../tools/mod/content'
import { runCommand } from './run-command'
import { startFromSave } from './start-from-save'
import { adventureSeeds } from './adventure-seeds'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)

function start(levelId: string, more: Partial<StartSessionPacket> = {}) {
    const server = new IntegratedGameServer(definitions, levels)
    server.start({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId, randomSeed: 3, initialMoney: 0, firstAdventure: true,
        ownedSeeds: adventureSeeds(levels, levelId), mods: [], ...more })
    return server
}

// gZombieWaves (1096 0x72ACB8), gZombieAllowedLevels (0x72AD80), Board::PickZombieWaves (0x40C7D0), SpawnZombiesFromPool
// (0x415E30), LawnApp::GetAwardSeedForLevel and the scripts (CutScene::StartLevelIntro, Board::DropLootPiece).
const POOL_LEVELS = [
    { level: '3-1', index: 21, waves: 10, pool: ['normal', 'conehead'], fromPool: 2, award: 'pvz:squash', tutorial: 'adventure-3-1' },
    { level: '3-2', index: 22, waves: 20, pool: ['normal', 'conehead', 'buckethead', 'newspaper', 'football'], fromPool: 2, award: 'pvz:threepeater', tutorial: 'adventure-3-2' },
    { level: '3-3', index: 23, waves: 20, pool: ['normal', 'conehead', 'snorkel'], introduced: 'snorkel', fromPool: 3, award: 'pvz:tanglekelp', tutorial: 'adventure-3-3' },
    { level: '3-4', index: 24, waves: 30, pool: ['normal', 'conehead', 'pole_vaulter', 'buckethead', 'newspaper', 'snorkel'], fromPool: 3, award: 'pvz:car-keys', tutorial: 'adventure-3-4' },
    { level: '3-5', index: 25, waves: 20, pool: ['normal', 'conehead', 'football', 'snorkel'], fromPool: 3, award: 'pvz:jalapeno' },
    { level: '3-6', index: 26, waves: 20, pool: ['normal', 'conehead', 'zomboni', 'bobsled'], introduced: 'zomboni', fromPool: 3, award: 'pvz:spikeweed' },
    { level: '3-7', index: 27, waves: 30, pool: ['normal', 'conehead', 'buckethead', 'snorkel', 'zomboni', 'bobsled'], fromPool: 3, award: 'pvz:torchwood' },
    { level: '3-8', index: 28, waves: 20, pool: ['normal', 'conehead', 'dolphin_rider'], introduced: 'dolphin_rider', fromPool: 3, award: 'pvz:tallnut' },
    { level: '3-9', index: 29, waves: 30, pool: ['normal', 'conehead', 'pole_vaulter', 'buckethead', 'zomboni', 'bobsled', 'dolphin_rider'], fromPool: 3, award: 'pvz:zombie-note-3' },
    { level: '3-10', index: 30, waves: 30, pool: ['normal', 'conehead', 'buckethead', 'snorkel', 'zomboni', 'bobsled', 'dolphin_rider'], fromPool: 3, award: 'pvz:seashroom', firstWave: 100 },
]

test('3-1 to 3-10 play the day pool with its waves, introduced zombies, zombies from the pool, awards and scripts; 2-10 leads on to them', () => {
    assert.equal(levels.levels['pvz:adventure-2-10'].nextLevel, 'pvz:adventure-3-1')
    for (const [place, expected] of POOL_LEVELS.entries()) {
        const id = `pvz:adventure-${expected.level}`, level = levels.levels[id]
        assert.deepEqual([level.adventureIndex, level.board, level.time, level.activeRows, level.startingSun, level.firstWaveTicks, level.lawnMower],
            [expected.index, 'pvz:pool', 'day', [0, 1, 2, 3, 4, 5], 50, expected.firstWave ?? 1800, 'pvz:lawnmower'], id)
        assert.deepEqual(level.zombiePool!.map(entry => entry.id), expected.pool.map(zombie => `pvz:${zombie}`), id)
        assert.equal(level.poolZombies ?? 3, expected.fromPool, id)
        assert.equal(level.award.id, expected.award, id)
        assert.equal(level.tutorial, expected.tutorial, id)
        assert.equal(level.nextLevel, POOL_LEVELS[place + 1] && `pvz:adventure-${POOL_LEVELS[place + 1].level}`, `${id}: 3-10 is the last installed level`)
        assert.equal(level.rules?.kind, 'adventure')
        for (const seed of [1, 2]) {
            const plan = start(id, { randomSeed: seed }).save().wave.plan.map(wave => wave.zombies)
            assert.equal(plan.length, expected.waves, id)
            assert.deepEqual(plan.flatMap((zombies, wave) => zombies.includes('pvz:flag') ? [wave + 1] : []),
                [10, 20, 30].filter(wave => wave <= expected.waves), `${id}: the last of every ten waves is a flag wave`)
            if (expected.introduced) {
                const introduced = `pvz:${expected.introduced}`
                assert.ok(plan[expected.waves / 2].includes(introduced) && plan.at(-1)!.includes(introduced), `${id}: waves 11 and 20 bring the ${expected.introduced}`)
            }
        }
    }
    const keys = levels.levels['pvz:adventure-3-4'].award
    assert.deepEqual(keys, { kind: 'unlock', id: 'pvz:car-keys', titleKey: 'FOUND_KEYS', nameKey: 'KEYS', descriptionKey: 'KEYS_DESCRIPTION', width: 80, height: 80,
        opens: { page: 'store', buttonKey: 'CONTINUE_BUTTON', dialog: 301 }, unlocks: 'store' })
})

test("3-1 opens with Dave's 501-505 on a first adventure and asks about lily pads; 3-2 to 3-4 offer the seed slots", () => {
    const first = start('pvz:adventure-3-1')
    for (let line = 501; line <= 505; line++) {
        assert.deepEqual(first.snapshot().dialog, { index: line })
        assert.equal(runCommand(first, { type: 'advanceDialog' }), undefined)
    }
    const land = ['sunflower', 'peashooter', 'wallnut', 'cherrybomb', 'snowpea', 'repeater']
    const warnings = (server: IntegratedGameServer) => {
        for (const seedId of land) assert.equal(runCommand(server, { type: 'chooseSeed', seedId: `pvz:${seedId}` }), undefined)
        return server.snapshot().seedChooser!.warnings
    }
    assert.deepEqual(warnings(first), ['SEED_CHOOSER_LILY_WARNING'], 'SeedChooserScreen::OnStartButton on level 21')
    const replay = start('pvz:adventure-3-1', { firstAdventure: false })
    assert.equal(replay.snapshot().dialog, undefined)
    assert.deepEqual(warnings(replay), ['SEED_CHOOSER_POOL_WARNING'])
    // CutScene::StartLevelIntro offers the first seed slot on levels 13-24 but 15, 20 and 21, to one who can afford it.
    for (const level of ['3-1', '3-2', '3-3', '3-4', '3-5', '3-6', '3-7', '3-8', '3-9', '3-10']) {
        const dialog = start(`pvz:adventure-${level}`, { initialMoney: 100, packetUpgradeOffer: { cost: 75 } }).snapshot().dialog
        assert.deepEqual(dialog, level === '3-1' ? { index: 501 } : ['3-2', '3-3', '3-4'].includes(level) ? { index: 1501 } : undefined, level)
    }
})

/** 3-2 in play after its seeds are chosen, the player's unlocked modes as `unlockedModes` has them. */
function play32(unlockedModes?: string[]): LocalIntegratedGame {
    const game = new LocalIntegratedGame(definitions, levels, undefined, true)
    game.start({ levelId: 'pvz:adventure-3-2', randomSeed: 3, initialMoney: 0, firstAdventure: true, mods: [], ...(unlockedModes ? { unlockedModes } : {}) })
    for (const seedId of ['lilypad', 'sunflower', 'peashooter', 'wallnut', 'cherrybomb', 'squash']) game.command({ type: 'chooseSeed', seedId: `pvz:${seedId}` })
    game.command({ type: 'confirmSeeds' })
    game.command({ type: 'completeIntro' })
    game.update(0)
    return game
}
const presents = (game: LocalIntegratedGame) => game.render().items.filter(item => item.typeId === 'pvz:present-minigames')

test("a save keeps the mini-games' present, worth nothing, as it is thrown, as it lies and as it flies to its place", () => {
    const server = start('pvz:sandbox-pool', { firstAdventure: false })
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const { world } = (server as unknown as { session: Session }).session
    spawnLoot(world, definitions, world, 'pvz:present-minigames', 400, 200, true)
    const present = () => server.snapshot().items.find(item => item.typeId === 'pvz:present-minigames')
    const kept = (when: string) => {
        const restored = new IntegratedGameServer(definitions, levels)
        startFromSave(restored, JSON.parse(JSON.stringify(server.save())))
        assert.deepEqual(restored.snapshot().items, server.snapshot().items, when)
        for (let tick = 0; tick < 10; tick++) { server.tick(); restored.tick() }
        assert.deepEqual(restored.snapshot().items, server.snapshot().items, `10 ticks after ${when}`)
    }
    kept('thrown')
    for (let tick = 0; tick < 300 && !present()!.landed; tick++) server.tick()
    kept('lying')
    const { x, y } = present()!
    assert.equal(runCommand(server, { type: 'collectItemAt', x: x + 1, y: y - 15 }), undefined)
    server.tick()
    assert.equal(present()?.state, 'collecting')
    kept('flying to its place')
    assert.equal(present()?.state, 'collecting')
})

test("3-2 drops the mini-games' present in place of the loot after wave 5, which unlocks them as it is picked up and shows its advice where it flies", () => {
    const game = play32()
    for (let wave = 0; wave < 5; wave++) game.debugCommand('/nextwave')
    game.debugCommand('/damage 5000')
    assert.deepEqual(presents(game), [], 'not before wave 6 (mCurrentWave > 5)')
    game.debugCommand('/nextwave')
    game.drainEvents()
    game.debugCommand('/damage 5000')
    const [present, ...more] = presents(game)
    assert.ok(present && !more.length, 'one, as none drops while one lies on the lawn')
    assert.equal(present.arrow, true)
    assert.ok(game.drainEvents().some(event => event.type === 'itemSpawned' && event.data.typeId === 'pvz:present-minigames'))
    for (let tick = 0; tick < 200 && !presents(game)[0].landed; tick++) game.update(TICK_SECONDS)
    const landed = presents(game)[0]
    for (let tick = 0; tick < 2000; tick++) game.update(TICK_SECONDS)
    assert.equal(presents(game)[0]?.state, 'available', 'a present never fades (Coin::IsPresentWithAdvice)')
    // Coin::MouseHitTest takes its clicks 20 px up, where it is drawn.
    game.command({ type: 'collectItemAt', x: landed.x + 1, y: landed.y - 15 })
    game.update(0)
    assert.equal(presents(game)[0]?.state, 'collecting')
    const unlocked = game.drainEvents().filter(event => event.type === 'modeUnlocked').map(event => event.data.mode)
    assert.deepEqual(unlocked, ['minigames'], 'Coin::Collect unlocks the mini-games at once')
    // Where it stands as the server's last frame has it, not as drawn between frames.
    const flying = () => game.currentSnapshot!.items.find(item => item.typeId === 'pvz:present-minigames')
    let last = flying()!, flight = 0
    for (; flight < 700 && game.currentSnapshot!.advice === undefined; flight++) {
        // Coin::UpdateCollected: it flies a twenty-first of the way left each tick, on the board all the way.
        const before = last
        game.update(TICK_SECONDS)
        last = flying()!
        assert.ok(Math.hypot(last.x - 35, last.y - 487) < Math.hypot(before.x - 35, before.y - 487), `closer at ${flight}`)
    }
    // Within 15 px of where it flies it shows its advice, and lies there opened on the board while that shows.
    const { key, style, totalTicks } = game.currentSnapshot!.advice!
    assert.deepEqual([key, style, totalTicks, flying()?.state], ['UNLOCKED_MINIGAMES', 'hint-tall-unlock', 500, 'collecting'])
    assert.ok(flight > 60 && Math.hypot(last.x - 35, last.y - 487) < 15, `it flew ${flight} ticks`)
    for (let tick = 0; tick < 510 && flying(); tick++) game.update(TICK_SECONDS)
    assert.deepEqual([flying(), game.currentSnapshot!.advice], [undefined, undefined], 'gone with its advice')
    game.debugCommand('/nextwave')
    game.debugCommand('/damage 5000')
    assert.deepEqual(presents(game), [], 'none once the mini-games are unlocked')
    const owner = play32(['minigames'])
    for (let wave = 0; wave < 6; wave++) owner.debugCommand('/nextwave')
    owner.debugCommand('/damage 5000')
    assert.deepEqual(presents(owner), [], 'none for a player who has them')
})
