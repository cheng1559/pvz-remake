import assert from 'node:assert/strict'
import test from 'node:test'
import { LocalIntegratedGame } from '@/app/LocalIntegratedGame'
import { isPoolRow, isWaterCell, parseGameplayDefinitions, parseGameplayLevels, type Terrain, worldTerrain } from '@/shared/content/gameplay'
import { getDebugCliCompletions, getDebugCliSuffix, parseDebugCliCommand } from '@/shared/debug/DebugCli'
import { plantingRefusal, snapshotLawn } from '@/shared/content/planting'
import { TICK_SECONDS, validateWorldSnapshot } from '@/shared/protocol'
import { withFixedBanks } from '../fixedBankLevels'
import { readGameplaySource } from '../../tools/mod/content'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(withFixedBanks(readGameplaySource('levels')), definitions)
const options = { randomSeed: 1, initialMoney: 0, firstAdventure: false, mods: [] }

function play(levelId = 'pvz:sandbox-day') {
    const game = new LocalIntegratedGame(definitions, levels, undefined, true)
    game.start({ ...options, levelId })
    game.command({ type: 'completeIntro' })
    game.update(0)
    return game
}
const run = (game: LocalIntegratedGame, ticks = 1) => { for (let tick = 0; tick < ticks; tick++) game.update(TICK_SECONDS) }
const command = (game: LocalIntegratedGame, value: string) => assert.equal(game.debugCommand(value).ok, true, value)
/** The frame's terrain, as the client has it. */
const terrain = (game: LocalIntegratedGame) => worldTerrain(definitions, levels.levels[game.render().levelId], game.render())
const water = (game: LocalIntegratedGame, row: number) => Array.from({ length: 9 }, (_, column) => isWaterCell(terrain(game), row, column) ? 1 : 0).join('')
const refusal = (game: LocalIntegratedGame, seedId: string, row: number, column: number) =>
    plantingRefusal(snapshotLawn(definitions, levels.levels[game.render().levelId], game.render()), definitions.seeds[seedId], 'plants', row, column)

test('/terrain takes a terrain, a row and a column or none, and completes its terrains', () => {
    assert.deepEqual(parseDebugCliCommand('/terrain water 2 5'), { name: 'terrain', args: ['water', '2', '5'] })
    assert.deepEqual(getDebugCliCompletions('/terrain ', undefined, true), ['/terrain water', '/terrain land'])
    assert.equal(getDebugCliSuffix('/terrain water'), ' {row} [col]')
    const game = play()
    for (const value of ['/terrain water', '/terrain lava 2 5', '/terrain water 2 5 1', '/terrain water 0', '/terrain water 6 1', '/terrain water 2 10', '/terrain land x']) {
        assert.equal(game.debugCommand(value).failure, 'syntax', value)
    }
    assert.equal(game.render().terrain, undefined)
})

test('a cell or a whole row is water or land, a row of water a pool row; a frame tells the terrain only when not its board its own', () => {
    const game = play(), own = definitions.boards['pvz:frontyard'].terrain, before = JSON.stringify(own)
    assert.equal(terrain(game), own)
    command(game, '/terrain WATER 2 5')
    assert.deepEqual([0, 1, 2, 3, 4].map(row => water(game, row)), ['000000000', '000010000', '000000000', '000000000', '000000000'])
    assert.deepEqual([isPoolRow(terrain(game), 1), game.render().terrain!.map(row => row.length)], [false, [9, 9, 9, 9, 9]])
    command(game, '/terrain water 2')
    assert.deepEqual([water(game, 1), isPoolRow(terrain(game), 1)], ['111111111', true])
    command(game, '/terrain land 2 1')
    assert.deepEqual([water(game, 1), isPoolRow(terrain(game), 1)], ['011111111', false])
    assert.doesNotThrow(() => validateWorldSnapshot(game.render()))
    command(game, '/terrain land 2')
    assert.deepEqual([game.render().terrain, JSON.stringify(own)], [undefined, before], "the board's own stays as it was")
    // The pool's own water likewise.
    const pool = play('pvz:sandbox-pool')
    command(pool, '/terrain land 3')
    command(pool, '/terrain land 4 9')
    assert.deepEqual([water(pool, 2), water(pool, 3), isPoolRow(terrain(pool), 3)], ['000000000', '111111110', false])
    command(pool, '/terrain land 4')
    assert.ok([0, 1, 2, 3, 4, 5].every(row => water(pool, row) === '000000000'), 'no water on it at all')
    for (const row of [3, 4]) command(pool, `/terrain water ${row}`)
    assert.equal(pool.render().terrain, undefined)
})

test('planting goes by it at once, in the preview as on the server', () => {
    const game = play()
    for (const value of ['/cooldown', '/sun set 9990', '/seed 1 lilypad', '/seed 2 peashooter', '/terrain water 3 5']) command(game, value)
    const seeds = ['pvz:lilypad', 'pvz:peashooter']
    const put = (slot: number, row: number, column: number) => {
        const previewed = refusal(game, seeds[slot], row, column)
        game.command({ type: 'selectSeed', seedId: seeds[slot], slot })
        game.command({ type: 'placePlant', row, column })
        run(game)
        return [previewed, game.lastRejection?.code]
    }
    assert.deepEqual(put(1, 2, 4), ['cell-needs-lily-pad', 'cell-needs-lily-pad'])
    assert.deepEqual(put(0, 2, 3), ['cell-needs-water', 'cell-needs-water'])
    assert.equal(refusal(game, seeds[0], 2, 4), undefined)
    put(0, 2, 4)
    assert.deepEqual(game.render().plants.map(plant => [plant.typeId, plant.row, plant.column]), [['pvz:lilypad', 2, 4]])
    // Land again: the pad stays, and the cell takes what any land cell with it does.
    command(game, '/terrain land 3 5')
    assert.deepEqual([refusal(game, seeds[1], 2, 4), refusal(game, seeds[0], 2, 4)], [undefined, 'cell-needs-water'])
})

test('a zombie goes in as its cell is water and comes out as it is land; a wave of a row of water wears tubes', () => {
    const game = play()
    command(game, '/zombie normal 3 6')
    run(game)
    const zombie = () => game.render().zombies[0]
    command(game, '/terrain water 3')
    run(game)
    assert.deepEqual([zombie().sunk, zombie().poolHeight, zombie().tube], [0, 'in', undefined])
    run(game, 40)
    assert.deepEqual([zombie().sunk, zombie().poolHeight], [40, undefined])
    command(game, '/terrain land 3')
    run(game)
    assert.equal(zombie().poolHeight, 'out')
    run(game, 40)
    assert.equal(zombie().sunk, undefined)
    // Its rows 2 to 4 are in play.
    const waves = play('pvz:adventure-1-2')
    command(waves, '/terrain water 3')
    for (let wave = 0; wave < waves.render().wave.total; wave++) command(waves, '/nextwave')
    const tubes = waves.render().zombies.filter(({ typeId }) => definitions.zombies[typeId].tube).map(({ row, tube }) => [row === 2, !!tube])
    assert.ok(new Set(tubes.map(([pool]) => pool)).size === 2 && tubes.every(([pool, tube]) => pool === tube), 'in the rows of water alone')
})

test('what is in a cell stays: a plant with no lily pad does not go under, nor one on land as its pad goes', () => {
    const game = play()
    for (const value of ['/plant wallnut 3 3', '/plant lilypad 2 3', '/plant peashooter 2 3', '/terrain water 3 3', '/terrain water 2 3']) command(game, value)
    run(game, 5)
    const standing = () => game.render().plants.map(plant => plant.typeId.slice(4))
    assert.deepEqual(standing(), ['wallnut', 'lilypad', 'peashooter'])
    command(game, '/terrain land 2 3')
    game.drainEvents()
    const { world } = (game as any).host.server.session, pad = game.render().plants.find(plant => plant.typeId === 'pvz:lilypad')!
    world.destroyEntity(pad.entityId)
    run(game, 2)
    assert.deepEqual(standing(), ['wallnut', 'peashooter'])
    // In water by then, as any pad there.
    for (const value of ['/plant lilypad 2 4', '/plant peashooter 2 4', '/terrain water 2 4']) command(game, value)
    run(game)
    world.destroyEntity(game.render().plants.find(plant => plant.typeId === 'pvz:lilypad')!.entityId)
    run(game, 2)
    assert.deepEqual(standing(), ['wallnut', 'peashooter'])
})

test('a grave in a cell made water raises its zombie out of the water', () => {
    const game = play('pvz:sandbox-night')
    for (const value of ['/griditem grave 3 5', '/terrain water 3 5', '/raisezombies']) command(game, value)
    assert.deepEqual(game.render().zombies.map(({ row, sunk, seaweed }) => [row, sunk, seaweed]), [[2, 40, true]])
})

test('a save keeps it, and a level started again has the board its own', () => {
    const game = play('pvz:sandbox-pool')
    for (const value of ['/terrain water 1 2', '/terrain land 3']) command(game, value)
    const table = game.render().terrain!, save = game.saveAtBoundary() as unknown as { level: { terrain?: Terrain[][] } }
    assert.deepEqual(save.level.terrain, table)
    const restored = new LocalIntegratedGame(definitions, levels, undefined, true)
    restored.start({ ...options, levelId: 'pvz:sandbox-pool', save: JSON.parse(JSON.stringify(save)) })
    assert.deepEqual([restored.render().terrain, water(restored, 0), water(restored, 2)], [table, '010000000', '000000000'])
    command(restored, '/zombie normal 3 5')
    run(restored, 3)
    assert.equal(restored.render().zombies[0].sunk, undefined, 'the server goes by it too')
    for (const terrain of [[['lava', ...table[0].slice(1)], ...table.slice(1)], table.slice(1), table.map(row => row.slice(1)), 'water']) {
        const broken = JSON.parse(JSON.stringify(save))
        broken.level.terrain = terrain
        assert.throws(() => new LocalIntegratedGame(definitions, levels, undefined, true).start({ ...options, levelId: 'pvz:sandbox-pool', save: broken }), /terrain/)
    }
    const again = play('pvz:sandbox-pool')
    assert.deepEqual([again.render().terrain, (again.saveAtBoundary() as unknown as typeof save).level.terrain], [undefined, undefined])
})
