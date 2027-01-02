import type { GameSystem, World } from '@/server/state/World'
import { type AdviceStyle, adviceTicks } from '@/shared/protocol'
import { type AdviceLabel, type AdviceState, LevelStateResource, TutorialResource } from '../state/resources'
import { getActiveTutorial } from './index'

/**
 * MessageWidget::ClearLabel of the huge wave's message: it leaves within 101 ticks and its slide-off (LayoutReanimText: the
 * bytes of its words and 100), the original's words' 38.
 */
const HUGE_WAVE_LEAVE = 101 + 38 + 100

function state(world: World): AdviceState {
    return world.resources.get(TutorialResource).advice ??= {}
}

/** Whether `key` has been shown this game (Board::mHelpDisplayed). */
export function adviceShown(world: World, key: string): boolean {
    return world.resources.get(TutorialResource).displayedAdvice.includes(key)
}

/**
 * Board::DisplayAdvice and MessageWidget::SetLabel: `key`'s string, its placeholders filled with the strings of `args`, shows
 * in `style` in place of the one showing; while the huge wave's shows, once it has left (mLabelNext), which it now does. It is
 * the board's advice from now on (mHelpIndex).
 */
export function showAdvice(world: World, key: string, style: AdviceStyle, args?: readonly string[]): void {
    const advice = state(world), label: AdviceLabel = { key, style, ...(args?.length ? { args: [...args] } : {}) }
    advice.helpKey = key
    if (advice.shown?.style === 'huge-wave') {
        advice.next = label
        leave(advice)
        return
    }
    start(advice, label)
}

/**
 * Board::DisplayAdvice with a help index: advice that shows once a game, remembered with the save. Without a `style`
 * it is only noted as shown (one a tutorial step puts up itself). Says whether it was new.
 */
export function displayAdviceOnce(world: World, key: string, style?: AdviceStyle): boolean {
    const displayed = world.resources.get(TutorialResource).displayedAdvice
    if (displayed.includes(key)) return false
    displayed.push(key)
    if (style) showAdvice(world, key, style)
    return true
}

/** Board::ClearAdvice: the advice goes if it is `key`'s (mHelpIndex); without a key, whichever it is. */
export function clearAdvice(world: World, key?: string): void {
    const advice = world.resources.get(TutorialResource).advice
    if (!advice || key !== undefined && advice.helpKey !== key) return
    delete advice.helpKey
    clearLabel(advice, false)
}

/** Board::mHelpIndex == `key` and mAdvice->IsBeingDisplayed: `key`'s advice is the board's, showing or waiting to. */
export function adviceShowing(world: World, key: string): boolean {
    const advice = world.resources.get(TutorialResource).advice
    return advice?.helpKey === key && advice.shown !== undefined
}

/** MessageWidget::Update, each tick the level runs: the advice shows a tick more; its ticks through, it goes, and the one waiting shows. */
export function updateAdvice(world: World): void {
    const advice = world.resources.get(TutorialResource).advice, shown = advice?.shown
    if (!shown) return
    shown.shownTicks++
    if (shown.totalTicks === undefined || shown.shownTicks < shown.totalTicks) return
    delete advice.shown
    const next = advice.next
    delete advice.next
    if (next) start(advice, next)
}

/** The hint's ticks as the level runs (updateAdvice), after everything else of the tick. */
export function createAdviceSystem(): GameSystem {
    return { id: 'pvz:advice', run: ({ world }) => updateAdvice(world) }
}

/**
 * Board::SetTutorialState's advice, as the server steps: as the tutorial's step changes, its hint (the level's
 * `tutorialAdvice`) shows in its style, or without one the advice goes; in the intro only where the level says so. A lost
 * level has none (Board::ZombiesWon's ClearAdvice, at once). Only while the tutorial plays (getActiveTutorial): a level
 * played again, or one whose tutorial was skipped, is TUTORIAL_OFF and shows none of them, not its last step's either
 * (1-1's ADVICE_ZOMBIE_ONSLAUGHT, which only SetTutorialState(TUTORIAL_LEVEL_1_COMPLETED) gives).
 */
export function syncTutorialAdvice(world: World): void {
    const level = world.resources.get(LevelStateResource), tutorial = world.resources.get(TutorialResource)
    if (level.result === 'lost') {
        if (tutorial.advice) clearLabel(tutorial.advice, true)
        return
    }
    const hints = level.definition.tutorialAdvice
    if (!hints || level.phase !== 'gameplay' && !hints.duringIntro) return
    const key = getActiveTutorial(world) ? hints.steps[tutorial.step] ?? '' : '', advice = state(world)
    if (key === (advice.stepKey ?? '')) return
    if (!key) {
        delete advice.stepKey
        clearAdvice(world)
        return
    }
    advice.stepKey = key
    showAdvice(world, key, hints.style ?? (tutorial.step === 'complete' ? 'tutorial-level1' : 'tutorial-level1-stay'))
}

function start(advice: AdviceState, label: AdviceLabel): void {
    const total = adviceTicks(label.style)
    advice.shown = { ...label, shownTicks: 0, ...(total === undefined ? {} : { totalTicks: total }) }
}

/** MessageWidget::ClearLabel: the huge wave's message is left to go its way (leave); any other, or every one `immediately`, goes now. */
function clearLabel(advice: AdviceState, immediately: boolean): void {
    if (!immediately && advice.shown?.style === 'huge-wave') {
        leave(advice)
        return
    }
    delete advice.shown
    delete advice.next
}

/** The huge wave's message leaves within HUGE_WAVE_LEAVE. */
function leave(advice: AdviceState): void {
    const shown = advice.shown!
    shown.totalTicks = Math.min(shown.totalTicks!, shown.shownTicks + HUGE_WAVE_LEAVE)
}
