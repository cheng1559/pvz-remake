import { ENTITY_LISTS, type EntityAllocatorSnapshot, type EntityId, type Position } from '@/server/state/World'
import { ADVICE_STYLES, jsonRoundTrip, TEAMS, type JsonObject, type EnabledMod, type ServerEvent, type Team, assertJsonValue } from '@/shared/protocol/index'
import { type IceTrail, parseIceTrails, parseTerrain, type TerrainTable } from '@/shared/content/gameplay'
import { isQualifiedId } from '@/shared/mod'
import { array, boolean, exact, finite, integer, nonEmptyString, nonNegativeFinite, nonNegativeInteger, oneOf, positiveInteger, record, trueFlag, uint32 } from '@/shared/validate'
import { DeterministicRng, type DeterministicRngState } from '../state/DeterministicRng'
import type { EventQueue } from '../state/events'
import type { GridItem } from '../gridItems/gridItems'
import {
    type AdviceLabel,
    type AdviceState,
    type SeedBankState,
    type SeedPacketState,
    type SkySunState,
    TUTORIAL_STEPS,
    type TutorialState,
    type TutorialStep,
    type WaveState,
} from '../state/resources'
import type { Item } from '../items/items'
import type { SavedProjectile } from '../projectiles/Projectile'
import type { MowerFields } from '../mowers/Mower'
import type { SavedPlant } from '../plants/Plant'
import type { SavedZombie } from '../zombies/Zombie'
import type { SavedExtensions } from '../registry/EntityExtensions'
import { SAVED_LISTS, type SavedList } from './savedLists'

/** An object of one of the world's typed lists as its save has it beside what SavedEntity holds. */
export type SavedOfList<T> = T extends unknown ? Omit<T, 'id' | 'position' | 'extensions'> : never

/** What every saved entity of a list has beside its fields: its id, its position (none for a cell's) and its Mods' data. */
export interface SavedEntity {
    id: EntityId
    position?: Position
    extensions?: SavedExtensions
}

/** The fields each typed list's entities are saved with, by the list's name. */
export interface SavedFields {
    /** A plant's fields as they are (Plant), restored as its kind. */
    plants: SavedPlant
    /** A zombie's fields as they are (Zombie), restored as its kind. */
    zombies: SavedZombie
    /** A projectile's fields as they are (Projectile), restored as its kind: a mower set off is one. */
    projectiles: SavedProjectile
    /** A row's mower waiting at its house end (Mower). */
    mowers: MowerFields
    /** What stands in a cell. */
    gridItems: SavedOfList<GridItem>
    items: SavedOfList<Item>
}

/** Each typed list as it is saved, in slot order (EntityList): an entity's id is unique across them all. */
export type SavedLists = { [K in keyof SavedFields]: (SavedEntity & SavedFields[K])[] }

export interface ServerSaveSnapshot extends SavedLists {
    schemaVersion: 7
    /** Recreates the board's per-cell artwork, including cells with no current grave. */
    boardSeed: number
    levelId: string
    mods: EnabledMod[]
    tick: number
    gameplayTick: number
    allocator: EntityAllocatorSnapshot
    random: DeterministicRngState
    /**
     * `iceTrap`: LevelState.iceTrap, a side the board keeps frozen; `time`: LevelState.time, when `/time` put it at
     * another than its own; `timeChange`: LevelState.timeChange, the lawn turning; `terrain`: LevelState.terrain, when
     * `/terrain` made another of its board's; `noSleep`: LevelState.noSleep (`/nosleep`); `iceTrails`: LevelState.iceTrails.
     */
    level: {
        phase: 'intro' | 'gameplay', result: 'playing' | 'won' | 'lost', paused: boolean, iceTrap?: Partial<Record<Team, number>>, time?: string
        timeChange?: { from: string, to: string, ticks: number }
        terrain?: TerrainTable
        noSleep?: true
        iceTrails?: IceTrail[]
    }
    economy: { sun: number, money: number, pendingSunSpend: number, packetUpgrades: number }
    /** Crazy Dave's seed-slot offer of a game started with one, so a restored intro can still sell it. */
    packetUpgradeOffer?: { cost: number }
    seedBank: SeedBankState
    tutorial: TutorialState
    skySun: SkySunState
    wave: WaveState
    eventQueue: EventQueue
    /** Each achievement's trigger state in the level (AchievementState.progress). */
    achievementProgress: Record<string, JsonObject>
}

export function parseServerSaveSnapshot(value: unknown): ServerSaveSnapshot {
    assertJsonValue(value)
    const save = exact(value, [
        'schemaVersion', 'boardSeed', 'levelId', 'mods', 'tick', 'gameplayTick', 'allocator', 'random', 'level', 'economy',
        'seedBank', 'tutorial', 'skySun', 'wave', 'eventQueue', 'achievementProgress', ...SAVED_LISTS.map(list => list.key),
    ], 'server save', ['packetUpgradeOffer'])
    if (save.schemaVersion !== 7) throw new TypeError('server save.schemaVersion must be 7')

    const allocatorSource = exact(save.allocator, ['nextEntity', 'slots'], 'server save.allocator')
    const nextEntity = positiveInteger(allocatorSource.nextEntity, 'server save.allocator.nextEntity')
    // Each list's slots (EntityList): restoring checks they hold its entities.
    const slotsSource = exact(allocatorSource.slots, [...ENTITY_LISTS], 'server save.allocator.slots')
    const allocator = { nextEntity, slots: Object.fromEntries(ENTITY_LISTS.map(key => {
        const name = `server save.allocator.slots.${key}`, source = exact(slotsSource[key], ['slots', 'free', 'freeing', 'reserved'], name)
        const slots = array(source.slots, `${name}.slots`).map((id, slot) => id === null ? null : positiveInteger(id, `${name}.slots[${slot}]`))
        if (slots.some(id => id !== null && id >= nextEntity)) throw new TypeError(`${name}.slots must hold entities below allocator.nextEntity`)
        const empty = (field: 'free' | 'freeing' | 'reserved') => array(source[field], `${name}.${field}`).map((slot, index) => {
            const parsed = nonNegativeInteger(slot, `${name}.${field}[${index}]`)
            if (parsed >= slots.length) throw new TypeError(`${name}.${field}[${index}] is past the slots`)
            return parsed
        })
        return [key, { slots, free: empty('free'), freeing: empty('freeing'), reserved: empty('reserved') }]
    })) as EntityAllocatorSnapshot['slots'] }
    const randomSource = exact(save.random, ['algorithm', 'state'], 'server save.random')
    const random = {
        algorithm: randomSource.algorithm,
        state: integer(randomSource.state, 'server save.random.state'),
    } as DeterministicRngState
    DeterministicRng.restore(random)

    const levelSource = exact(save.level, ['phase', 'result', 'paused'], 'server save.level', ['iceTrap', 'time', 'timeChange', 'terrain', 'noSleep', 'iceTrails'])
    const level = {
        phase: oneOf(levelSource.phase, ['intro', 'gameplay'] as const, 'server save.level.phase'),
        result: oneOf(levelSource.result, ['playing', 'won', 'lost'] as const, 'server save.level.result'),
        paused: boolean(levelSource.paused, 'server save.level.paused'),
        ...(levelSource.iceTrap === undefined ? {} : { iceTrap: parseIceTrap(levelSource.iceTrap, 'server save.level.iceTrap') }),
        ...(levelSource.time === undefined ? {} : { time: nonEmptyString(levelSource.time, 'server save.level.time') }),
        ...(levelSource.timeChange === undefined ? {} : { timeChange: parseTimeChange(levelSource.timeChange, 'server save.level.timeChange') }),
        ...(levelSource.terrain === undefined ? {} : { terrain: parseTerrain(levelSource.terrain, 'server save.level.terrain') }),
        ...(levelSource.noSleep === undefined ? {} : { noSleep: trueFlag(levelSource.noSleep, 'server save.level.noSleep') }),
        ...(levelSource.iceTrails === undefined ? {} : { iceTrails: parseIceTrails(levelSource.iceTrails, 'server save.level.iceTrails') }),
    }

    const economySource = exact(save.economy, ['sun', 'money', 'pendingSunSpend', 'packetUpgrades'], 'server save.economy', ['firstCoinDropped', 'mowerCoinTicks'])
    const economy = {
        sun: integer(economySource.sun, 'server save.economy.sun'),
        money: integer(economySource.money, 'server save.economy.money'),
        pendingSunSpend: integer(economySource.pendingSunSpend, 'server save.economy.pendingSunSpend'),
        packetUpgrades: nonNegativeInteger(economySource.packetUpgrades, 'server save.economy.packetUpgrades'),
        ...(economySource.firstCoinDropped === undefined ? {} : { firstCoinDropped: trueFlag(economySource.firstCoinDropped, 'server save.economy.firstCoinDropped') }),
        ...(economySource.mowerCoinTicks === undefined ? {} : { mowerCoinTicks: nonNegativeInteger(economySource.mowerCoinTicks, 'server save.economy.mowerCoinTicks') }),
    }
    const seedBank = parseSeedBank(save.seedBank)
    const tutorial = parseTutorial(save.tutorial)
    const skySunSource = exact(save.skySun, ['fallen'], 'server save.skySun', ['atTick'])
    const skySun: SkySunState = {
        fallen: nonNegativeInteger(skySunSource.fallen, 'server save.skySun.fallen'),
        ...(skySunSource.atTick === undefined ? {} : { atTick: nonNegativeInteger(skySunSource.atTick, 'server save.skySun.atTick') }),
    }
    const wave = parseWave(save.wave)
    const eventQueue = parseEventQueue(save.eventQueue)
    const achievementProgress = Object.fromEntries(Object.entries(record(save.achievementProgress, 'server save.achievementProgress'))
        .map(([id, state]) => [nonEmptyString(id, 'server save.achievementProgress key'), record(state, `server save.achievementProgress.${id}`) as JsonObject]))
    const lists = Object.fromEntries(SAVED_LISTS.map(list => [list.key, array(save[list.key], `server save.${list.key}`)
        .map((entity, index) => parseSavedEntity(list, entity, `server save.${list.key}[${index}]`, allocator.nextEntity))])) as SavedLists
    const entityIds = SAVED_LISTS.flatMap(list => lists[list.key].map(entity => entity.id))
    if (new Set(entityIds).size !== entityIds.length) throw new TypeError('server save has duplicate entity IDs')
    const mods = array(save.mods, 'server save.mods').map((value, index) => {
        const name = `server save.mods[${index}]`
        const mod = exact(value, ['id', 'version', 'contentHash'], name)
        return {
            id: nonEmptyString(mod.id, `${name}.id`),
            version: nonEmptyString(mod.version, `${name}.version`),
            contentHash: nonEmptyString(mod.contentHash, `${name}.contentHash`),
        }
    })
    if (new Set(mods.map(mod => mod.id)).size !== mods.length) {
        throw new TypeError('server save.mods has duplicate IDs')
    }
    const tick = nonNegativeInteger(save.tick, 'server save.tick')
    const gameplayTick = nonNegativeInteger(save.gameplayTick, 'server save.gameplayTick')
    if (gameplayTick > tick) throw new TypeError('server save.gameplayTick must not exceed tick')

    return {
        schemaVersion: 7,
        boardSeed: uint32(save.boardSeed, 'server save.boardSeed'),
        levelId: nonEmptyString(save.levelId, 'server save.levelId'),
        mods,
        tick,
        gameplayTick,
        allocator,
        random,
        level,
        economy,
        ...(save.packetUpgradeOffer === undefined ? {} : {
            packetUpgradeOffer: { cost: nonNegativeInteger(exact(save.packetUpgradeOffer, ['cost'], 'server save.packetUpgradeOffer').cost, 'server save.packetUpgradeOffer.cost') },
        }),
        seedBank,
        tutorial,
        skySun,
        wave,
        eventQueue,
        achievementProgress,
        ...lists,
    }
}

function parseSeedBank(value: unknown): SeedBankState {
    const source = exact(value, ['packets', 'selection'], 'server save.seedBank', ['choosing', 'conveyor', 'owned'])
    const selected = record(source.selection, 'seedBank.selection')
    let selection: SeedBankState['selection']
    switch (selected.mode) {
        case 'none': exact(selected, ['mode'], 'selection'); selection = { mode: 'none' }; break
        case 'seed':
            exact(selected, ['mode', 'slot'], 'selection')
            selection = { mode: 'seed', slot: nonNegativeInteger(selected.slot, 'selection.slot') }; break
        case 'conveyor':
            exact(selected, ['mode', 'packetId'], 'selection')
            selection = { mode: 'conveyor', packetId: positiveInteger(selected.packetId, 'selection.packetId') }; break
        case 'tool':
            exact(selected, ['mode', 'toolId'], 'selection')
            selection = { mode: 'tool', toolId: nonEmptyString(selected.toolId, 'selection.toolId') }; break
        default: throw new Error('Invalid saved selection')
    }
    const parsePacket = (value: unknown, name: string): SeedPacketState => {
        const packet = exact(value, ['seedId', 'readyAtTick', 'cooldownTotal'], name, ['team'])
        return {
            seedId: nonEmptyString(packet.seedId, `${name}.seedId`),
            readyAtTick: nonNegativeInteger(packet.readyAtTick, `${name}.readyAtTick`),
            cooldownTotal: nonNegativeInteger(packet.cooldownTotal, `${name}.cooldownTotal`),
            ...(packet.team === undefined ? {} : { team: oneOf(packet.team, TEAMS, `${name}.team`) }),
        }
    }
    const packets = array(source.packets, 'server save.seedBank.packets').map((value, index) =>
        value === null ? null : parsePacket(value, `server save.seedBank.packets[${index}]`))
    let conveyor: SeedBankState['conveyor']
    if (source.conveyor !== undefined) {
        const data = exact(source.conveyor, ['nextId', 'spawnAtTick', 'moveTicks', 'packets'], 'seedBank.conveyor', ['lastSeedId'])
        conveyor = {
            nextId: positiveInteger(data.nextId, 'conveyor.nextId'), spawnAtTick: nonNegativeInteger(data.spawnAtTick, 'conveyor.spawnAtTick'),
            moveTicks: nonNegativeInteger(data.moveTicks, 'conveyor.moveTicks'),
            ...(data.lastSeedId === undefined ? {} : { lastSeedId: nonEmptyString(data.lastSeedId, 'conveyor.lastSeedId') }),
            packets: array(data.packets, 'conveyor.packets').map(value => {
                const packet = exact(value, ['id', 'x', 'card'], 'conveyor packet')
                const card = exact(packet.card, ['seedId'], 'conveyor packet.card', ['team'])
                return { id: positiveInteger(packet.id, 'packet.id'), x: finite(packet.x, 'packet.x'), card: {
                    seedId: nonEmptyString(card.seedId, 'packet.card.seedId'), ...(card.team === undefined ? {} : { team: oneOf(card.team, TEAMS, 'packet.card.team') }) } }
            }),
        }
        if (new Set(conveyor.packets.map(packet => packet.id)).size !== conveyor.packets.length ||
            conveyor.packets.some(packet => packet.id >= conveyor!.nextId)) throw new Error('Invalid saved conveyor packets')
    }
    if (selection.mode === 'conveyor' && !conveyor?.packets.some(packet => packet.id === selection.packetId)) throw new Error('Saved cursor has an invalid conveyor packet')
    return { packets, selection,
        ...(conveyor === undefined ? {} : { conveyor }),
        ...(source.choosing === undefined ? {} : { choosing: boolean(source.choosing, 'server save.seedBank.choosing') }),
        ...(source.owned === undefined ? {} : { owned: array(source.owned, 'server save.seedBank.owned')
            .map((id, index) => nonEmptyString(id, `server save.seedBank.owned[${index}]`)) }) }
}

/** TutorialState.advice: the hint showing, the one waiting, whose it is and the tutorial step's last. */
function parseAdvice(value: unknown, name: string): AdviceState {
    const source = exact(value, [], name, ['shown', 'next', 'helpKey', 'stepKey'])
    const label = (entry: Record<string, unknown>, name: string): AdviceLabel => ({
        key: nonEmptyString(entry.key, `${name}.key`), style: oneOf(entry.style, ADVICE_STYLES, `${name}.style`),
        ...(entry.args === undefined ? {} : { args: array(entry.args, `${name}.args`).map((arg, index) => nonEmptyString(arg, `${name}.args[${index}]`)) }),
    })
    let shown: AdviceState['shown']
    if (source.shown !== undefined) {
        const entry = exact(source.shown, ['key', 'style', 'shownTicks'], `${name}.shown`, ['args', 'totalTicks'])
        shown = { ...label(entry, `${name}.shown`), shownTicks: nonNegativeInteger(entry.shownTicks, `${name}.shown.shownTicks`),
            ...(entry.totalTicks === undefined ? {} : { totalTicks: positiveInteger(entry.totalTicks, `${name}.shown.totalTicks`) }) }
    }
    return {
        ...(shown ? { shown } : {}),
        ...(source.next === undefined ? {} : { next: label(exact(source.next, ['key', 'style'], `${name}.next`, ['args']), `${name}.next`) }),
        ...(source.helpKey === undefined ? {} : { helpKey: nonEmptyString(source.helpKey, `${name}.helpKey`) }),
        ...(source.stepKey === undefined ? {} : { stepKey: nonEmptyString(source.stepKey, `${name}.stepKey`) }),
    }
}

/** LevelState.timeChange: the time of day the lawn turns from, the one it turns to, and how many ticks it has turned. */
function parseTimeChange(value: unknown, name: string): { from: string, to: string, ticks: number } {
    const source = exact(value, ['from', 'to', 'ticks'], name)
    return { from: nonEmptyString(source.from, `${name}.from`), to: nonEmptyString(source.to, `${name}.to`),
        ticks: nonNegativeInteger(source.ticks, `${name}.ticks`) }
}

/** LevelState.iceTrap: the ticks left of a side frozen, by side. */
function parseIceTrap(value: unknown, name: string): Partial<Record<Team, number>> {
    const source = exact(value, [], name, TEAMS)
    return Object.fromEntries(TEAMS.filter(side => source[side] !== undefined).map(side => [side, positiveInteger(source[side], `${name}.${side}`)]))
}

function parseTutorial(value: unknown): TutorialState {
    const source = exact(value, ['firstAdventure', 'step', 'displayedAdvice'], 'server save.tutorial', ['promptAtTick', 'dialogIndex', 'skipped', 'advice'])
    const result: TutorialState = {
        firstAdventure: boolean(source.firstAdventure, 'server save.tutorial.firstAdventure'),
        ...(source.skipped === undefined ? {} : { skipped: trueFlag(source.skipped, 'server save.tutorial.skipped') }),
        step: isQualifiedId(source.step) ? source.step as TutorialStep : oneOf(source.step, TUTORIAL_STEPS, 'server save.tutorial.step'),
        displayedAdvice: array(source.displayedAdvice, 'server save.tutorial.displayedAdvice')
            .map(value => nonEmptyString(value, 'server save.tutorial.displayedAdvice[]')),
        ...(source.dialogIndex === undefined ? {} : { dialogIndex: nonNegativeInteger(source.dialogIndex, 'tutorial.dialogIndex') }),
        ...(source.advice === undefined ? {} : { advice: parseAdvice(source.advice, 'server save.tutorial.advice') }),
    }
    if (source.promptAtTick !== undefined) {
        result.promptAtTick = nonNegativeInteger(source.promptAtTick, 'server save.tutorial.promptAtTick')
    }
    return result
}

function parseWave(value: unknown): WaveState {
    const source = exact(value, ['index', 'plan', 'zombieIds', 'healthToNextWave', 'hugeWaveAnnounced'], 'server save.wave', ['nextWaveAtTick', 'accelerateAtTick', 'announcedWave', 'rowPicks', 'graveRiseAtTick', 'ruleState'])
    const plan = array(source.plan, 'server save.wave.plan').map((value, index) => {
        const wave = exact(value, ['zombies'], `server save.wave.plan[${index}]`, ['flagWave'])
        return { zombies: array(wave.zombies, `server save.wave.plan[${index}].zombies`).map(id => nonEmptyString(id, 'wave zombie ID')),
            ...(wave.flagWave === undefined ? {} : { flagWave: trueFlag(wave.flagWave, `server save.wave.plan[${index}].flagWave`) }) }
    })
    const result: WaveState = {
        index: nonNegativeInteger(source.index, 'server save.wave.index'),
        plan,
        zombieIds: array(source.zombieIds, 'server save.wave.zombieIds').map((id, index) =>
            positiveInteger(id, `server save.wave.zombieIds[${index}]`)),
        healthToNextWave: nonNegativeFinite(source.healthToNextWave, 'server save.wave.healthToNextWave'),
        hugeWaveAnnounced: boolean(source.hugeWaveAnnounced, 'server save.wave.hugeWaveAnnounced'),
    }
    if (source.announcedWave !== undefined) result.announcedWave = nonNegativeInteger(source.announcedWave, 'server save.wave.announcedWave')
    if (source.graveRiseAtTick !== undefined) result.graveRiseAtTick = nonNegativeInteger(source.graveRiseAtTick, 'wave.graveRiseAtTick')
    // The level's rules check their own state when the session is restored.
    if (source.ruleState !== undefined) result.ruleState = jsonRoundTrip(record(source.ruleState, 'server save.wave.ruleState')) as JsonObject
    if (source.nextWaveAtTick !== undefined) {
        result.nextWaveAtTick = nonNegativeInteger(source.nextWaveAtTick, 'server save.wave.nextWaveAtTick')
    }
    if (source.accelerateAtTick !== undefined) {
        result.accelerateAtTick = nonNegativeInteger(source.accelerateAtTick, 'server save.wave.accelerateAtTick')
    }
    if (source.rowPicks !== undefined) {
        result.rowPicks = array(source.rowPicks, 'server save.wave.rowPicks').map((value, index) => {
            const name = `server save.wave.rowPicks[${index}]`
            const row = exact(value, ['row', 'lastPicked', 'secondLastPicked'], name, ['mowedAtWave'])
            return {
                row: nonNegativeInteger(row.row, `${name}.row`),
                lastPicked: nonNegativeInteger(row.lastPicked, `${name}.lastPicked`),
                secondLastPicked: nonNegativeInteger(row.secondLastPicked, `${name}.secondLastPicked`),
                ...(row.mowedAtWave === undefined ? {} : { mowedAtWave: nonNegativeInteger(row.mowedAtWave, `${name}.mowedAtWave`) }),
            }
        })
        if (new Set(result.rowPicks.map(row => row.row)).size !== result.rowPicks.length) throw new TypeError('Saved wave row history contains duplicate rows')
    }
    return result
}

function parseEventQueue(value: unknown): EventQueue {
    const source = exact(value, ['nextEventId', 'events'], 'server save.eventQueue')
    const nextEventId = positiveInteger(source.nextEventId, 'server save.eventQueue.nextEventId')
    const events = array(source.events, 'server save.eventQueue.events').map((value, index) => {
        const name = `server save.eventQueue.events[${index}]`
        const event = exact(value, ['eventId', 'type', 'data'], name)
        const data = record(event.data, `${name}.data`) as JsonObject
        return {
            eventId: positiveInteger(event.eventId, `${name}.eventId`),
            type: nonEmptyString(event.type, `${name}.type`),
            data,
        } satisfies ServerEvent
    })
    for (let index = 0; index < events.length; index++) {
        if (events[index].eventId >= nextEventId ||
            (index > 0 && events[index - 1].eventId >= events[index].eventId)) {
            throw new TypeError('server save.eventQueue event IDs must be increasing and below nextEventId')
        }
    }
    return { nextEventId, events }
}

/** An entity of a list: its id, its position unless it is a cell's, its fields as the list has them, its Mods' data. */
function parseSavedEntity(list: SavedList, value: unknown, name: string, nextEntity: number): SavedEntity {
    const { id, extensions, ...fields } = record(value, name)
    const entity: SavedEntity = { id: positiveInteger(id, `${name}.id`) }
    if (entity.id >= nextEntity) throw new TypeError(`${name}.id must be below allocator.nextEntity`)
    if (list.positioned) {
        const position = exact(fields.position, ['x', 'y', 'row'], `${name}.position`)
        entity.position = { x: finite(position.x, `${name}.position.x`), y: finite(position.y, `${name}.position.y`), row: integer(position.row, `${name}.position.row`) }
        delete fields.position
    }
    Object.assign(entity, list.parse(fields, name))
    if (extensions !== undefined) {
        entity.extensions = Object.fromEntries(Object.entries(record(extensions, `${name}.extensions`)).map(([id, data]) => {
            if (!isQualifiedId(id)) throw new TypeError(`Invalid extension ID: ${id}`)
            return [id, jsonRoundTrip(record(data, `${name}.extensions.${id}`)) as JsonObject]
        }))
    }
    return entity
}
