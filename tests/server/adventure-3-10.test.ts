import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import type { Session } from '@/server/session/session'
import { taperedWeight } from '@/server/level/conveyor'
import { executeDebugGameCommand } from '@/server/debug/debugCommands'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import { readGameplaySource } from '../../tools/mod/content'
import { runCommand } from './run-command'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)

test("3-10 deals the pool's conveyor (Challenge::UpdateConveyorBelt, level 30) at three times the points, and tapers the Lily Pad", () => {
    const level = levels.levels['pvz:adventure-3-10']
    assert.deepEqual([level.previewCapacity, level.skySun, level.startingSun, level.firstWaveTicks, level.conveyor!.initialDelayTicks, level.rules!.settings.pointsScale],
        [18, null, 50, 100, 200, 3], 'Challenge::InitLevel: the first wave at 100, the first packet at 200; Board::InitLevel: 50 sun')
    assert.deepEqual(level.conveyor!.seeds.map(({ id, weight }) => `${id.slice(4)} ${weight}`),
        ['lilypad 25', 'squash 5', 'threepeater 25', 'tanglekelp 5', 'jalapeno 10', 'spikeweed 10', 'torchwood 10', 'tallnut 10'])
    const server = new IntegratedGameServer(definitions, levels)
    server.start({ type: 'startSession', protocolVersion: 1, sequence: 1, levelId: 'pvz:adventure-3-10', randomSeed: 3, initialMoney: 0, firstAdventure: true, mods: [] })
    assert.equal(runCommand(server, { type: 'completeIntro' }), undefined)
    const session = (server as unknown as { session: Session }).session
    const lily = (onBelt: number) => taperedWeight(session.world, definitions, 'pvz:lilypad', 25, onBelt)
    assert.deepEqual([lily(0), lily(9), lily(18), lily(30)], [25, 13, 1, 1], 'TodAnimateCurve(0, 18, lily pads on the lawn and the belt, 25, 1)')
    for (let column = 1; column <= 9; column++) assert.equal(executeDebugGameCommand(session, { name: 'plant', args: ['lilypad', '3', String(column)] }).ok, true)
    assert.deepEqual([lily(0), lily(9)], [13, 1], 'the lily pads on the lawn count')
    assert.equal(taperedWeight(session.world, definitions, 'pvz:tallnut', 10, 9), 10, 'a seed without a taper keeps its weight')
})

test("3-10's award, the Sea-shroom, is gPlantDefs' SEED_SEASHROOM: a water shooter of short-lived spores", () => {
    assert.deepEqual(definitions.seeds['pvz:seashroom'], { kind: 'plant', id: 'pvz:seashroom', position: 24, sunCost: 0, cooldownTicks: 3000, initialCooldownTicks: 2000,
        placement: 'water', needsWater: 'ADVICE_SEASHROOM_ON_WATER' })
    const { shooter, nocturnal } = definitions.plants['pvz:seashroom']
    assert.deepEqual([shooter!.range, shooter!.windupTicks, shooter!.cadenceTicks, shooter!.offset, nocturnal],
        [230, 29, { min: 136, max: 150 }, { x: 65, y: 83 }, true], 'Plant::GetPlantAttackRect, the shooting counter, the launch rate of 150 and Plant::Fire (45, 63)')
})
