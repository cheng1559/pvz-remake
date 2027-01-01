import type { Team } from '@/shared/protocol'
import { animateCurve } from './animation'
import type { BoardDefinition, PlantDefinition, Rect, ZombieDefinition, ZombieRise } from './gameplayTypes'
import { plantFacingRect, zombieFacingRect } from './teams'
import type { ZombieState } from './zombieStates'

/**
 * Plant::GetPlantRect and GetPlantAttackRect: `rect` (its body or its attack) as a plant of `team` faces, from where it
 * stands, at (`x`, `y`): in whole pixels for what the server goes by (mX, mY; plantRect), where it is drawn for the
 * client's views.
 */
export function plantRectAt(rect: Rect, team: Team, x: number, y: number): Rect {
    const facing = plantFacingRect(rect, team)
    return { x: x + facing.x, y: y + facing.y, width: facing.width, height: facing.height }
}

/**
 * Plant::GetPlantAttackRect's rect, as high as the plant's body, before how it faces and where it stands: its
 * `chomper`, `mine`, `squash`, `kelp`, `spikes`, `torch` or `bowling` attack, or a shooter's `range` from where its reach begins, its body's width in
 * (shooterFront). None for a plant without one.
 */
export function plantAttack(definition: PlantDefinition): Rect | undefined {
    const { body } = definition, attack = definition.chomper?.attack ?? definition.mine?.attack ?? definition.squash?.attack ?? definition.kelp?.attack ?? definition.spikes?.attack ?? definition.torch?.attack ?? definition.bowling?.attack
    if (attack) return { x: attack.x, width: attack.width, y: body.y, height: body.height }
    const range = definition.shooter?.range
    return range === undefined ? undefined : { x: body.width, width: range, y: body.y, height: body.height }
}

/**
 * Zombie::GetDrawPos's mBodyY and mClipHeight for a zombie partly hidden: how far below where it stands its body sits,
 * and how much of its bottom is cut off, which its rects lose too (zombieRectAt) and its view does not draw.
 */
export interface ZombieSink { sunk: number, hidden: number }

/**
 * Zombie::GetDrawPos while a zombie rises with `ticks` of its rise left (riseTicks): how far below its body still sits
 * (mBodyY: UpdateZombieRiseFromGrave's mAltitude, from its rise's `depth` below up to none over the last `riseTicks`),
 * and how much of it the ground hides (mClipHeight: as much, and the ticks left, at most `settleTicks`, more).
 */
export function risen(rise: ZombieRise, ticks: number): ZombieSink {
    const sunk = -animateCurve(rise.riseTicks, 0, ticks, -rise.depth, 0)
    return { sunk, hidden: sunk + Math.min(rise.settleTicks, ticks) }
}

/** Zombie::GetDrawPos in water for a zombie whose type says nothing of it (ZombieDefinition.waterLine). */
const WATER_LINE = { below: 7, perScale: 10, eating: 7 }

/**
 * Zombie::GetDrawPos in water (mInPool): its body `sunk` below where it stands (mBodyY: -mAltitude), the water hiding
 * 7 less than that (mClipHeight), 10 more for each whole its size is short of 1 (ZombieDefinition.scale), and 7 more
 * while it eats (mIsEating); or as its type has it (`waterLine`).
 */
export function swum(sunk: number, { scale = 1, waterLine: { below, perScale, eating: more } = WATER_LINE }: Pick<ZombieDefinition, 'scale' | 'waterLine'>,
    eating: boolean): ZombieSink {
    return { sunk, hidden: sunk - below + (perScale - perScale * scale) + (eating ? more : 0) }
}

/**
 * Zombie::GetDrawPos with mAltitude, which the original's water sets as well: a body `altitude` higher than `sink` has
 * it (a bobsled team's, bobsledAltitude). On the ground none of it is hidden; in water as much less is, the water's line
 * where it was.
 */
export function lifted(sink: ZombieSink | undefined, altitude: number): ZombieSink | undefined {
    if (!altitude) return sink
    return sink ? { sunk: sink.sunk - altitude, hidden: sink.hidden - altitude } : { sunk: -altitude, hidden: 0 }
}

/**
 * Zombie::UpdateZombieSnorkel jumping into water (PHASE_SNORKEL_INTO_POOL): its body goes up to `lift` higher over its
 * jump (mAltitude, 0 to 10), and from `cut` of the way through it the water cuts it as far below (mClipHeight -10).
 */
export const DIVE = { lift: 10, cut: 0.8, cutAt: -10 } as const

/** Zombie::GetDrawPos for a snorkel zombie `part` of the way through its jump into water (DIVE). */
export function dived(part: number): ZombieSink {
    return { sunk: -DIVE.lift * part, hidden: part >= DIVE.cut ? DIVE.cutAt : 0 }
}

/** Zombie::UpdateZombieRiseFromGrave in the pool (mInPool): it comes up over its whole rise, from `depth` below. */
export const SURFACING = { ticks: 50, depth: 150 } as const

/**
 * Zombie::GetDrawPos while a zombie comes up out of water with `ticks` of its rise left (SURFACING): from 150 below up to
 * `sunk`, as deep as it swims, at its size (UpdateZombieRiseFromGrave's mAltitude), the water hiding as much (mClipHeight).
 */
export function surfaced(ticks: number, sunk: number, scale: number): ZombieSink {
    const below = -animateCurve(SURFACING.ticks, 0, ticks, -SURFACING.depth, -sunk / scale) * scale
    return { sunk: below, hidden: below }
}

/**
 * Zombie::GetDrawPos for a zombie hidden in part: rising (`riseTicks`), out of water (one in it already: surfaced) or of
 * the ground (as it comes up on `board`, `calledUp` into a troupe or not: zombieRise, risen); in water (`sunk`: swum);
 * and none on the ground.
 */
export function zombieSink(zombie: { readonly riseTicks?: number, readonly sunk?: number, readonly state: ZombieState }, definition: ZombieDefinition,
    board: BoardDefinition, calledUp: boolean): ZombieSink | undefined {
    if (zombie.riseTicks && zombie.sunk !== undefined) return surfaced(zombie.riseTicks, zombie.sunk, definition.scale ?? 1)
    if (zombie.riseTicks) return risen(zombieRise(definition, board, calledUp), zombie.riseTicks)
    if (zombie.sunk !== undefined) return swum(zombie.sunk, definition, zombie.state === 'eating')
    return undefined
}

/**
 * How a zombie comes up out of the ground: one called up into a troupe as its `dance.rise` has it (PHASE_DANCER_RISING),
 * any other out of a grave as its board's `riseFromGrave` has it (PHASE_RISING_FROM_GRAVE).
 */
export function zombieRise(definition: ZombieDefinition, board: BoardDefinition, calledUp: boolean): ZombieRise {
    return calledUp && definition.dance?.rise || board.riseFromGrave
}

/**
 * A pole vaulter's attack rect (Zombie::GetZombieAttackRect): its vault's `attack` while it holds its pole,
 * `airborneAttack` in the air (PHASE_POLEVAULTER_IN_VAULT), `landedAttack` once it is down.
 */
export function vaultAttack(vault: NonNullable<ZombieDefinition['vault']>, state: ZombieState, hasPole: boolean): Rect {
    return hasPole ? vault.attack : state === 'airborne' ? vault.airborneAttack : vault.landedAttack
}

/**
 * Zombie::GetZombieRect and GetZombieAttackRect: `rect` (its body or its attack) as a zombie of `team` faces, from where
 * it stands, at (`x`, `y`): in whole pixels for what the server goes by (mX, mY; zombieRect), where it is drawn for the
 * client's views. Hidden in part (`sink`: rising, in water), the rect is down where its body sits and short by what is
 * hidden of it, or longer by what the water hides less than it sinks.
 */
export function zombieRectAt(rect: Rect, team: Team, x: number, y: number, sink?: ZombieSink): Rect {
    const facing = zombieFacingRect(rect, team), sunk = sink?.sunk ?? 0, hidden = sink?.hidden ?? 0
    return { x: x + facing.x, y: y + facing.y + sunk, width: facing.width, height: Math.max(0, facing.height - hidden) }
}
