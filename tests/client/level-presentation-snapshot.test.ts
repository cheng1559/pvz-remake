import assert from 'node:assert/strict'
import test from 'node:test'
import { parseLevelPresentationSnapshot } from '@/client/level/LevelPresentationSnapshot'
import { loadScript } from '../loadScript'

function reanim(id: string) {
    return {
        id, timeSeconds: 0, playing: true, loop: true, rate: 1, visible: true,
        hideOnFinish: false, extraAdditive: false,
        extraAdditiveColor: { r: 0, g: 0, b: 0, a: 255 },
        blend: null, attachmentTrackId: null, attachmentBasePose: null,
    }
}

function snapshot(): any {
    return {
        schemaVersion: 8,
        flow: { introCompletionSent: true, completionStarted: false },
        intro: {
            ticks: 855,
            previews: [],
        },
        end: { ticks: -1, finalWave: null },
        hud: {
            syncedTick: 20, sunFlashTicks: 0, coinBankTicks: 0, progressWave: 1,
            progressCountdownStart: 10, progressMeterWidth: 20, progressTick: 11,
        },
        audio: {
            music: null, ownsMusic: true, gameplayStarted: true,
        },
        entities: [{
            kind: 'zombie', entityId: 2, data: { body: reanim('pvz:zombie_walk'), mowerDriver: null },
        }, {
            kind: 'item', entityId: 4, data: { animation: null },
        }],
        flashes: [{ entityId: 1, tick: 10, ticks: 25 }, { entityId: 2, tick: 12, ticks: 25, part: 'shield' }],
        remains: [{
            name: 'CharredZombie', x: 400, y: 230, order: 302000, entityId: 7, mirrored: true, scaleX: 1, scaleY: 1,
            clip: 'pvz:charred', playback: reanim('pvz:zombie_charred'),
        }, {
            name: 'Flame', x: 10, y: 270.5, order: 402001, mirrored: false, scaleX: 0.95, scaleY: 1,
            clip: 'pvz:fire', playback: reanim('pvz:fire'), flame: { place: '2 10', index: 0, of: 12 },
        }],
        fireTick: 480,
        squished: [{ typeId: 'pvz:wallnut', x: 200, y: 180, row: 1, goneTick: 700 }, { typeId: 'pvz:sunflower', x: 520, y: 280, row: 2, team: 'zombies', goneTick: 900 }],
        particles: [{
            instanceId: 1,
            owner: { kind: 'entity', entityId: 99, slot: 'award-back-effects', x: 0, y: 0, z: 0 },
            playback: {
                id: 'pvz:peasplat', seed: 1, ageTicks: 2,
                playing: true, visible: true, accumulatorSeconds: 0,
                renderOrder: 1, tint: null, extraAdditive: false, spriteOverride: null, scale: 1,
            },
        }, {
            instanceId: 2,
            owner: { kind: 'screen', slot: 'coin-layer', x: 100, y: 200, z: 1 },
            playback: {
                id: 'pvz:sun', seed: 2, ageTicks: 3, accumulatorSeconds: 0,
                renderOrder: 1, tint: null, extraAdditive: false,
                spriteOverride: null, playing: true, visible: true, scale: 1,
            },
        }],
        extensions: { 'example:weather': { rain: true } },
    }
}

test('Adventure 1-1 presentation snapshot round-trips every owned presentation section', () => {
    const value = snapshot()
    value.intro.hasOpeningDialog = true
    assert.deepEqual(parseLevelPresentationSnapshot(JSON.parse(JSON.stringify(value))), value)
    const previous = JSON.parse(JSON.stringify(value))
    previous.particles[0].backend = 'v2'
    assert.throws(() => parseLevelPresentationSnapshot(previous), /backend is not supported/)
})



test('the rollback snapshot preserves the coin bank countdown after changing money during the intro', () => {
    const { LevelCoinBank } = loadScript('assets/scripts/client/level/LevelCoinBank.ts', () => ({}))
    const bank = new LevelCoinBank({}, { node: { active: false } })
    bank.sync({ phase: 'intro', gameplayTick: 0, money: 10000 }, [{ type: 'moneyChanged' }])
    bank.advance(100 / 60)
    const before = snapshot()
    before.flow.introCompletionSent = false
    before.hud.coinBankTicks = bank.remainingTicks
    const restored = parseLevelPresentationSnapshot(JSON.parse(JSON.stringify(before)))
    bank.restore(restored.hud.coinBankTicks)
    assert.equal(bank.remainingTicks, 1000 - 100 / 60)
})

test('Adventure 1-1 presentation snapshot rejects malformed and cross-linked state', () => {
    const invalid = (change: (value: any) => void) => {
        const value = snapshot()
        change(value)
        return () => parseLevelPresentationSnapshot(value)
    }
    assert.throws(invalid(value => { value.extra = true }), /extra is not supported/)
    assert.throws(invalid(value => { value.intro.hasOpeningDialog = 'yes' }), /hasOpeningDialog/)
    assert.throws(invalid(value => {
        value.intro.ticks = 854
        value.intro.previews = Array.from({ length: 5 }, (_, slot) => ({
            slot, typeId: 'pvz:normal', x: 430 + slot, y: 230, hasTongue: slot === 0, view: { body: reanim('pvz:zombie_idle2'), mowerDriver: null },
        }))
    }), /before the intro ends/)
    assert.throws(invalid(value => { value.entities[1].entityId = 2 }), /entity ID must be unique/)
    assert.throws(invalid(value => { value.flashes[1].entityId = 1; delete value.flashes[1].part }), /flash entity ID and part must be unique/)
    assert.throws(invalid(value => { value.flashes[1].part = 'body' }), /flashes\[1\]\.part must be shield or recoil/)
    assert.throws(invalid(value => { delete value.flashes }), /flashes is required/, 'the board keeps its flashes, not each view')
    assert.throws(invalid(value => { delete value.remains }), /remains is required/)
    assert.throws(invalid(value => { value.remains[0].scaleX = 0 }), /remains\[0\]\.scaleX/)
    assert.throws(invalid(value => { value.remains[0].playback = null }), /reanim snapshot/)
    assert.throws(invalid(value => { value.remains[1].flame.of = 0 }), /remains\[1\]\.flame\.of/)
    assert.throws(invalid(value => { value.remains[1].flame.index = 12 }), /flame\.index must be below/, 'one past them would never go out')
    assert.throws(invalid(value => { value.fireTick = -1 }), /fireTick/)
    assert.throws(invalid(value => { value.particles[1].instanceId = 1 }), /particle instance ID must be unique/)
    assert.throws(invalid(value => { value.hud.progressMeterWidth = 151 }), /progressMeterWidth/)
    assert.throws(invalid(value => { value.hud.progressMeterWidth = 1.5 }), /progressMeterWidth/)
    for (const ticks of [-0.1, 1000.1]) {
        assert.throws(invalid(value => { value.hud.coinBankTicks = ticks }), /coinBankTicks/)
    }
    assert.throws(invalid(value => { value.hud.syncedTick = -1 }), /syncedTick/)
    assert.throws(invalid(value => { value.advice = {} }), /advice is not supported/, 'the hint is the server save\'s')
    assert.throws(invalid(value => { value.schemaVersion = 7 }), /schemaVersion must be 8/)
    assert.throws(invalid(value => { value.entities[0].animations = {} }), /animations is not supported/, 'a view keeps what it saves in its data')
    assert.throws(invalid(value => { value.extensions.bad = {} }), /extension ID is invalid/)
})
