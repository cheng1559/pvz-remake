import { parseReanimPlaybackSnapshot, type ReanimPlaybackSnapshot } from '@/client/reanim/ReanimPlaybackSnapshot'
import { boolean, exact, finite, nonEmptyString, nonNegativeInteger, positiveFinite, positiveInteger } from '@/shared/validate'

/** How one of the board's remains is drawn: turned round, at its size or another (`scaleY` as `scaleX` without one). */
export interface RemainsLook { mirrored?: boolean, scaleX?: number, scaleY?: number }

/** Where it is on the board, at a draw order: among what is drawn with an entity, or after the rest. */
export interface RemainsPlace extends RemainsLook { name: string, x: number, y: number, order: number, entityId?: number }

/** A place with how it is drawn there in full. */
export type DrawnPlace = Omit<RemainsPlace, keyof RemainsLook> & Required<RemainsLook>

/** A flame of the board's fires that burns (BoardFires): where it stands, and that it is the `index`th to go out of the `of` lit with it. */
export interface FlameMark { place: string, index: number, of: number }

/** One of the board's remains as a save keeps it: where it is, the presentation's clip it plays and how far into it it is. */
export interface RemainsSnapshot extends DrawnPlace { clip: string, playback: ReanimPlaybackSnapshot, flame?: FlameMark }

export function parseRemainsSnapshot(value: unknown, name: string): RemainsSnapshot {
    const source = exact(value, ['name', 'x', 'y', 'order', 'mirrored', 'scaleX', 'scaleY', 'clip', 'playback'], name, ['entityId', 'flame'])
    return {
        name: nonEmptyString(source.name, `${name}.name`),
        x: finite(source.x, `${name}.x`),
        y: finite(source.y, `${name}.y`),
        order: finite(source.order, `${name}.order`),
        ...(source.entityId === undefined ? {} : { entityId: positiveInteger(source.entityId, `${name}.entityId`) }),
        mirrored: boolean(source.mirrored, `${name}.mirrored`),
        scaleX: positiveFinite(source.scaleX, `${name}.scaleX`),
        scaleY: positiveFinite(source.scaleY, `${name}.scaleY`),
        clip: nonEmptyString(source.clip, `${name}.clip`),
        playback: parseReanimPlaybackSnapshot(source.playback),
        ...(source.flame === undefined ? {} : { flame: parseFlame(source.flame, `${name}.flame`) }),
    }
}

/** The `index`th of the `of` to go out: one past them would never go out (BoardFires.sync). */
function parseFlame(value: unknown, name: string): FlameMark {
    const source = exact(value, ['place', 'index', 'of'], name)
    const index = nonNegativeInteger(source.index, `${name}.index`), of = positiveInteger(source.of, `${name}.of`)
    if (index >= of) throw new TypeError(`${name}.index must be below ${name}.of`)
    return { place: nonEmptyString(source.place, `${name}.place`), index, of }
}

/** A squished plant as a save keeps it: what it was, where it stood, its side when the zombies', and the gameplay tick it is gone at. */
export interface SquishedSnapshot { typeId: string, x: number, y: number, row: number, team?: 'zombies', goneTick: number }

export function parseSquishedSnapshot(value: unknown, name: string): SquishedSnapshot {
    const source = exact(value, ['typeId', 'x', 'y', 'row', 'goneTick'], name, ['team'])
    if (source.team !== undefined && source.team !== 'zombies') throw new TypeError(`${name}.team must be zombies when present`)
    return {
        typeId: nonEmptyString(source.typeId, `${name}.typeId`), x: finite(source.x, `${name}.x`), y: finite(source.y, `${name}.y`),
        row: nonNegativeInteger(source.row, `${name}.row`), ...(source.team ? { team: 'zombies' as const } : {}),
        goneTick: nonNegativeInteger(source.goneTick, `${name}.goneTick`),
    }
}
