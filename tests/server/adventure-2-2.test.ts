import assert from 'node:assert/strict'
import test from 'node:test'
import { IntegratedGameServer } from '@/server/session/IntegratedGameServer'
import { parseGameplayDefinitions, parseGameplayLevels } from '@/shared/content/gameplay'
import type { StartSessionPacket } from '@/shared/protocol'
import { readGameplaySource } from '../../tools/mod/content'
import { runCommand } from './run-command'
import { adventureSeeds } from './adventure-seeds'

const definitions = parseGameplayDefinitions(readGameplaySource('definitions'))
const levels = parseGameplayLevels(readGameplaySource('levels'), definitions)
const options: StartSessionPacket = { type: 'startSession', protocolVersion: 1, sequence: 1,
    levelId: 'pvz:adventure-2-2', randomSeed: 3, initialMoney: 0, firstAdventure: true, ownedSeeds: adventureSeeds(levels, 'pvz:adventure-2-2'), mods: [] }
const offer = { cost: 75 }

function start(packet: Partial<StartSessionPacket> = {}) {
    const server = new IntegratedGameServer(definitions, levels)
    server.start({ ...options, ...packet })
    return server
}

/** The lines Dave says, clicked through. */
function lines(server: IntegratedGameServer, count: number): number[] {
    const said: number[] = []
    for (let line = 0; line < count; line++) {
        said.push(server.snapshot().dialog!.index)
        assert.equal(runCommand(server, { type: 'advanceDialog' }), undefined)
    }
    return said
}

test('2-2 tells what has been saved and what Dave will sell once the price is (CutScene::StartLevelIntro, 1401)', () => {
    // The price is the next upgrade's: the first slot's, or the second's to one who owns the first.
    for (const packet of [{ initialMoney: 74, packetUpgradeOffer: offer }, { initialMoney: 499, packetUpgradeOffer: { cost: 500 }, packetUpgrades: 1 }]) {
        const server = start(packet)
        assert.deepEqual(lines(server, 2), [1401, 1402], JSON.stringify(packet))
        assert.equal(server.snapshot().dialog, undefined)
        assert.equal(server.snapshot().tutorial.step, 'complete')
        assert.equal(server.snapshot().seedChooser!.slots, 6 + (packet.packetUpgrades ?? 0))
    }
    for (const packet of [
        { initialMoney: 2000, packetUpgradeOffer: offer, firstAdventure: false },
        { initialMoney: 74 },
        { initialMoney: 2000 },
        { initialMoney: 20000, packetUpgradeOffer: { cost: 2000 }, packetUpgrades: 2 },
    ]) {
        const server = start(packet)
        assert.equal(server.snapshot().dialog, undefined, JSON.stringify(packet))
        assert.equal(server.snapshot().tutorial.step, 'complete')
    }
})

test('2-2 offers the first seed slot to one who can afford it, and the second to one who owns the first, as 2-3 and 2-6 do (not the original, which never gets there)', () => {
    const first = start({ initialMoney: 80, packetUpgradeOffer: offer })
    assert.deepEqual(lines(first, 2), [1501, 1502])
    assert.deepEqual(first.snapshot().dialog, { index: 1503, question: { kind: 'pvz:packetUpgrade', cost: 75, slots: 7 } })
    const second = start({ initialMoney: 600, packetUpgradeOffer: { cost: 500 }, packetUpgrades: 1 })
    assert.deepEqual(lines(second, 2), [1551, 1552])
    assert.deepEqual(second.snapshot().dialog, { index: 1553, question: { kind: 'pvz:packetUpgrade', cost: 500, slots: 8 } })
})
