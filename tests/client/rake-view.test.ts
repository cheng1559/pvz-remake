import assert from 'node:assert/strict'
import test from 'node:test'
import { loadScript } from '../loadScript'
import * as animationModule from '@/shared/content/animation'
import * as gameplayModule from '@/shared/content/gameplay'
import * as presentationModule from '@/shared/content/presentation'
import * as rakesModule from '@/shared/content/rakes'
import { RAKE, RAKE_TICKS } from '@/shared/content/rakes'

/**
 * A ReanimPlayer as a rake uses it: REANIM_RAKE, 8 frames at 20 a second, which goes round again past its end until it
 * is told not to, as the real one does (ReanimPlayer.loop).
 */
class Player {
    isValid = true
    fps = 20
    durationSeconds = 0.4
    loop = true
    timeSeconds = 0
    async load() {}
    play(options: { loop?: boolean, timeSeconds?: number }) {
        if (options.loop != null) this.loop = options.loop
        if (options.timeSeconds != null) this.seek(options.timeSeconds)
    }
    pause() {}
    seek(timeSeconds: number) { this.timeSeconds = this.loop ? timeSeconds % this.durationSeconds : Math.min(timeSeconds, this.durationSeconds) }
}

test('a rake set off plays its swing once, at 20 frames a second, and holds its last frame until it goes (REANIM_PLAY_ONCE_AND_HOLD)', async () => {
    let player!: Player
    const { RakeView } = loadScript('assets/scripts/client/gridItems/RakeView.ts', (id: string) => ({
        '@/client/reanim/ReanimPlayer': { ReanimPlayer: Player },
        '@/client/view/uiNode': { uiNode: () => ({ node: { addComponent: (Type: new () => Player) => player = new Type() } }) },
        '@/shared/content/animation': animationModule, '@/shared/content/gameplay': gameplayModule,
        '@/shared/content/presentation': presentationModule, '@/shared/content/rakes': rakesModule,
    } as Record<string, unknown>)[id] ?? {})
    const board = { origin: { x: 40, y: 80 }, cell: { width: 80, height: 100 } }
    const content = { definitions: { boards: { board } }, levels: { levels: { level: { board: 'board' } } }, presentation: { gridItems: { [RAKE]: { cell: [20, 0] } } } }
    const view = new RakeView({ node: { isValid: true, setPosition() {}, setScale() {} }, content, item: { typeId: RAKE }, stage: {} })
    await view.initialize()
    const shown = (rake: object) => { view.sync({ typeId: RAKE, row: 1, column: 7, ...rake }, { levelId: 'level' }); return player.timeSeconds }
    assert.equal(shown({ state: 'attracting' }), 0, 'still until set off')
    const times = Array.from({ length: RAKE_TICKS }, (_, ticks) => shown({ state: 'triggered', ticks }))
    assert.ok(times.every((time, tick) => !tick || time >= times[tick - 1]), 'never back to its start')
    assert.deepEqual([times[20], times.indexOf(0.4), times.at(-1)], [0.2, 40, 0.4], 'through its 8 frames in 40 ticks, then held')
})
