import { readGameplaySource } from '../../tools/mod/content'
import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalIntegratedGame } from '@/app/LocalIntegratedGame'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import { RAKE, RAKE_HIT_TICK, RAKE_TICKS } from '@/shared/content/rakes'
import { type RakeSnapshot, TICK_SECONDS } from '@/shared/protocol'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)

/**
 * `levelId` started for a player who has `owned` of the store's items (every one when absent, as without a profile), and
 * the first frame after its start. `save`: the level as saved, put back as it stood, without a tick run.
 */
function start(levelId: string, randomSeed: number, owned?: readonly string[], save?: ReturnType<LocalIntegratedGame['saveAtBoundary']>): LocalIntegratedGame {
    const game = new LocalIntegratedGame(definitions, levels, undefined, true)
    game.start({ levelId, randomSeed, initialMoney: 0, firstAdventure: false, mods: [], ...(owned ? { ownedItems: [...owned] } : {}), ...(save ? { save } : {}) })
    game.update(save ? 0 : TICK_SECONDS)
    return game
}

/** Its seeds chosen and confirmed (Let's Rock), where it has a seed chooser. */
function choose(game: LocalIntegratedGame): void {
    if (!game.render().seedChooser) return
    for (const seedId of ['lilypad', 'sunflower', 'peashooter', 'wallnut', 'cherrybomb', 'squash']) game.command({ type: 'chooseSeed', seedId: `pvz:${seedId}` })
    game.command({ type: 'confirmSeeds' })
    game.update(0)
}

/** `levelId` in play (start): its seeds chosen, its intro over and its first tick of play run. */
function play(levelId: string, randomSeed: number, owned?: readonly string[], save?: ReturnType<LocalIntegratedGame['saveAtBoundary']>): LocalIntegratedGame {
    const game = start(levelId, randomSeed, owned, save)
    choose(game)
    if (game.render().phase === 'intro') game.command({ type: 'completeIntro' })
    for (let step = 0; step < 5 && game.render().gameplayTick < 1; step++) game.update(TICK_SECONDS)
    return game
}
const rakes = (game: LocalIntegratedGame) => (game.render().gridItems ?? []).filter((item): item is RakeSnapshot => item.typeId === RAKE)
const events = (game: LocalIntegratedGame, type: string) => game.drainEvents().filter(event => event.type === type)

test('CutScene::PlaceLawnItems: with a seed chooser, a player with a rake left has one laid in column 8 of a land row of the first five as the seeds are confirmed, using it up', () => {
    const rows = new Set<number>()
    for (let seed = 1; seed <= 20; seed++) {
        const game = start('pvz:adventure-3-1', seed, ['pvz:rake'])
        assert.deepEqual([rakes(game), events(game, 'purchaseUsed')], [[], []], 'none while the seeds are chosen')
        choose(game)
        const [rake, ...more] = rakes(game)
        assert.deepEqual([more.length, rake.column, rake.state], [0, 7, 'attracting'])
        rows.add(rake.row)
        assert.deepEqual(events(game, 'purchaseUsed').map(event => event.data), [{ item: 'pvz:rake' }], 'the app takes it off the profile')
    }
    assert.deepEqual([...rows].sort(), [0, 1, 4], 'not in the pool, nor in the sixth row')
    // None without one left, nor where no zombie walks in from the right: Whack-a-Zombie, a level without waves.
    for (const [levelId, owned] of [['pvz:adventure-3-1', []], ['pvz:adventure-3-1', undefined], ['pvz:adventure-2-5', ['pvz:rake']], ['pvz:sandbox-day', ['pvz:rake']]] as const) {
        assert.deepEqual(rakes(play(levelId, 1, owned)), [], `${levelId} ${owned}`)
    }
})

test('CutScene::PlaceLawnItems: without a seed chooser it is laid as the level starts, there through the intro, and its event comes with no gap', () => {
    const game = start('pvz:adventure-3-10', 1, ['pvz:rake'])
    assert.deepEqual([game.render().seedChooser, game.render().phase, rakes(game).length], [undefined, 'intro', 1])
    assert.deepEqual(events(game, 'purchaseUsed').map(event => event.data), [{ item: 'pvz:rake' }], "in a frame of the start's tick")
    game.command({ type: 'completeIntro' })
    assert.ok(game.debugCommand('/zombie normal 1 9').ok)
    assert.equal(events(game, 'zombieSpawned').length, 1, 'the events after it follow on')
})

test('a level left at its seed chooser uses none', () => {
    const game = start('pvz:adventure-3-1', 1, ['pvz:rake'])
    for (let tick = 0; tick < 100; tick++) game.update(TICK_SECONDS)
    assert.deepEqual([rakes(game), events(game, 'purchaseUsed')], [[], []])
})

test('GridItem::UpdateRake: it draws the first zombie into its row, swings as it comes over it, hits it on the 33rd tick and goes on the 200th', () => {
    const game = play('pvz:adventure-3-1', 2, ['pvz:rake'])
    const [{ row }] = rakes(game)
    game.drainEvents()
    assert.ok(game.debugCommand('/nextwave').ok)
    const [first] = events(game, 'zombieSpawned')
    assert.deepEqual([first.data.row, rakes(game)[0].state], [row, 'waiting'], "Board::PickRowForNewZombie: the rake's row")
    let swung = false
    for (let tick = 0; tick < 3000 && !swung; tick++) {
        game.update(TICK_SECONDS)
        swung = events(game, 'rakeSwung').length > 0
    }
    const zombie = () => game.render().zombies.find(candidate => candidate.entityId === first.data.entityId)
    assert.deepEqual([swung, rakes(game)[0].ticks, zombie()?.health], [true, 0, 270])
    // A save keeps it as it swings.
    const restored = play('pvz:adventure-3-1', 2, ['pvz:rake'], game.saveAtBoundary())
    assert.deepEqual([rakes(restored), events(restored, 'purchaseUsed')], [rakes(game), []], 'and lays no other')
    // Each tick's events, as many of each of the rake's as come.
    const seen: Record<string, number> = { rakeSwung: 0, rakeHit: 0 }
    const step = () => {
        game.update(TICK_SECONDS)
        for (const event of game.drainEvents()) if (event.type in seen) seen[event.type]++
    }
    for (let tick = 1; tick < RAKE_HIT_TICK; tick++) step()
    assert.deepEqual([seen.rakeHit, zombie()?.health], [0, 270], 'not yet on the 32nd')
    step()
    assert.equal(seen.rakeHit, 1)
    assert.ok((zombie()?.health ?? 0) <= 0, '1800 is more than a zombie has')
    for (let tick = RAKE_HIT_TICK; tick < RAKE_TICKS - 1; tick++) step()
    assert.equal(rakes(game)[0].ticks, RAKE_TICKS - 1)
    step()
    assert.deepEqual([rakes(game), seen], [[], { rakeSwung: 0, rakeHit: 1 }], 'set off once, it swings no more and hits once')
})

test("the rake seed lays a rake of its packet's side on a land cell without one, using none of the player's", () => {
    const game = play('pvz:sandbox-pool', 1, [])
    assert.ok(game.debugCommand('/seed 1 rake').ok)
    assert.ok(game.debugCommand('/seed 2 rake zombies').ok)
    const place = (slot: number, row: number, column: number) => {
        const before = game.lastRejection
        game.command({ type: 'selectSeed', seedId: RAKE, slot })
        game.command({ type: 'placePlant', row, column })
        game.update(0)
        return game.lastRejection === before ? undefined : game.lastRejection?.code
    }
    assert.equal(place(0, 0, 7), undefined)
    const placed = game.drainEvents()
    assert.deepEqual(placed.filter(event => event.type === 'gridItemPlaced').map(event => event.data), [{ seedId: RAKE, typeId: RAKE, row: 0, column: 7 }])
    assert.ok(!placed.some(event => event.type === 'purchaseUsed'))
    assert.equal(place(0, 0, 7), 'cell-occupied', 'nor onto a rake')
    assert.equal(place(0, 2, 3), 'cell-needs-soil', 'nor into water')
    assert.equal(place(1, 1, 3), undefined)
    assert.deepEqual(rakes(game).map(({ row, column, state, team }) => [row, column, state, team]), [[0, 7, 'attracting', undefined], [1, 3, 'attracting', 'zombies']])
})
