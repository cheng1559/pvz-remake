import type { LevelPresentationSnapshot } from '@/client/level/LevelPresentationSnapshot'
import type { WorldSnapshot } from '@/shared/protocol/index'

export function reanim(id: string) {
    return {
        id, timeSeconds: 0, playing: true, loop: true, rate: 1, visible: true,
        hideOnFinish: false, extraAdditive: false,
        extraAdditiveColor: { r: 0, g: 0, b: 0, a: 255 },
        blend: null, attachmentTrackId: null, attachmentBasePose: null,
    }
}

export function levelPresentation(current: WorldSnapshot): LevelPresentationSnapshot {
    const complete = current.phase === 'gameplay'
    return {
        schemaVersion: 7,
        flow: { introCompletionSent: complete, completionStarted: current.result === 'won' },
        intro: {
            ticks: complete ? 855 : 0,
            previews: complete ? [] : Array.from({ length: 5 }, (_, slot) => ({
                slot, typeId: 'pvz:normal', x: 430 + slot * 10, y: 230, hasTongue: slot === 0,
                view: { body: reanim('pvz:zombie_idle2'), mowerDriver: null },
            })),
        },
        end: { ticks: current.result === 'won' ? 600 : -1, finalWave: null },
        advice: { lastStatusMessage: '', lastSyncedTick: current.gameplayTick, widget: null },
        hud: {
            sunFlashTicks: 0, coinBankTicks: 0,
            progressWave: current.wave.index, progressCountdownStart: current.wave.countdown,
            progressMeterWidth: 0, progressTick: current.gameplayTick,
        },
        audio: {
            music: null, ownsMusic: true, gameplayStarted: complete,
        },
        entities: [],
        flashes: [],
        remains: [],
        fireTick: 0,
        squished: [],
        particles: [],
        extensions: {},
    }
}
